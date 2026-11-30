importScripts('schedule.js');

const CHECK_ALARM = 'checkExpiredSites';
const EXPIRY_ALARM = 'nextExpiry';

// Focus time only counts while the browser is running: a gap longer than this
// between two checks (browser closed, computer asleep) is not counted.
const MAX_FOCUS_GAP_MS = 3 * 60 * 1000;
const STATS_DAYS_KEPT = 90;

// With "incognito": "split", Chrome runs a second copy of this worker for private
// windows (needed so the block page can load in private tabs). Storage and blocking
// rules are shared, so only the regular instance manages rules and focus time; the
// private instance just redirects its own tabs.
const IS_INCOGNITO = Boolean(chrome.extension && chrome.extension.inIncognitoContext);

// All storage/rule mutations go through this queue so they never interleave.
// Concurrent updateDynamicRules calls used to collide on rule IDs and fail.
let queue = Promise.resolve();
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(error => console.error('Offdem:', error));
  return result;
}

async function getStored() {
  const { blockedSites = [], schedules = [] } = await chrome.storage.local.get(['blockedSites', 'schedules']);
  return { blockedSites, schedules };
}

async function getActiveBlocks() {
  const { blockedSites, schedules } = await getStored();
  return computeActiveBlocks(blockedSites, schedules, Date.now());
}

// Remove expired timed blocks from storage and return the remaining ones
async function pruneExpiredSites(blockedSites, now) {
  const active = blockedSites.filter(site => site.expiresAt > now);
  if (active.length !== blockedSites.length) {
    await chrome.storage.local.set({ blockedSites: active });
  }
  return active;
}

function blockPagePath(block, src) {
  let path = `/block.html?domain=${encodeURIComponent(block.domain)}&expiresAt=${block.expiresAt}&source=${block.source}`;
  if (block.startedAt) path += `&startedAt=${block.startedAt}`;
  if (src) path += `&src=${src}`;
  return path;
}

// Returns the active block matching this URL (domain or any subdomain), or null
function findBlock(url, blocks) {
  let hostname;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    hostname = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  return blocks.find(b => hostname === b.domain || hostname.endsWith('.' + b.domain)) || null;
}

// declarativeNetRequest rule redirecting a blocked domain to the block page
function buildRule(block, id) {
  return {
    id,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: { extensionPath: blockPagePath(block) }
    },
    condition: {
      // Matches the domain and any subdomain (e.g. blocking x.com also blocks www.x.com)
      urlFilter: `||${block.domain}^`,
      resourceTypes: ['main_frame']
    }
  };
}

function redirectTab(tabId, block, src) {
  chrome.tabs.update(tabId, { url: chrome.runtime.getURL(blockPagePath(block, src)) }).catch(() => {});
}

// Network rules don't catch tabs that are already open, so redirect them directly.
// These redirects are marked so the block page doesn't count them as attempts.
async function enforceOnOpenTabs(blocks) {
  if (blocks.length === 0) return;
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    const block = tab.url && findBlock(tab.url, blocks);
    if (block) redirectTab(tab.id, block, 'enforce');
  }
}

// Fire an alarm exactly when the set of blocked sites next changes
async function scheduleNextChange(blockedSites, schedules, now) {
  await chrome.alarms.clear(EXPIRY_ALARM);
  const next = nextChangeTime(blockedSites, schedules, now);
  if (next) chrome.alarms.create(EXPIRY_ALARM, { when: next + 500 });
}

// ---------- Statistics ----------

async function getStats() {
  const { stats } = await chrome.storage.local.get('stats');
  return {
    focusMs: 0,
    attempts: 0,
    byDay: {},
    byDomain: {},
    lastTick: 0,
    wasActive: false,
    ...stats
  };
}

function dayEntry(stats, now) {
  const key = dayKey(now);
  if (!stats.byDay[key]) stats.byDay[key] = { focusMs: 0, attempts: 0 };
  return stats.byDay[key];
}

function pruneOldDays(stats, now) {
  const oldest = dayKey(now - STATS_DAYS_KEPT * 86400000);
  for (const key of Object.keys(stats.byDay)) {
    if (key < oldest) delete stats.byDay[key];
  }
}

// Called on every sync: adds the time elapsed since the last check if a block was active
async function trackFocusTime(isActive, now) {
  const stats = await getStats();
  if (stats.wasActive && stats.lastTick) {
    const elapsed = now - stats.lastTick;
    if (elapsed > 0 && elapsed <= MAX_FOCUS_GAP_MS) {
      stats.focusMs += elapsed;
      dayEntry(stats, now).focusMs += elapsed;
    }
  }
  stats.lastTick = now;
  stats.wasActive = isActive;
  pruneOldDays(stats, now);
  await chrome.storage.local.set({ stats });
}

function recordAttempt(domain) {
  return enqueue(async () => {
    const now = Date.now();
    const stats = await getStats();
    stats.attempts += 1;
    dayEntry(stats, now).attempts += 1;
    stats.byDomain[domain] = (stats.byDomain[domain] || 0) + 1;
    await chrome.storage.local.set({ stats });
  });
}

// ---------- Sync ----------

// Recompute the dynamic rules from scratch based on timers and schedules
async function doSync() {
  const now = Date.now();
  const stored = await getStored();

  if (IS_INCOGNITO) {
    const activeBlocks = computeActiveBlocks(stored.blockedSites, stored.schedules, now);
    await scheduleNextChange(stored.blockedSites, stored.schedules, now);
    await enforceOnOpenTabs(activeBlocks);
    return;
  }

  const blockedSites = await pruneExpiredSites(stored.blockedSites, now);
  const schedules = stored.schedules;
  const activeBlocks = computeActiveBlocks(blockedSites, schedules, now);

  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingRules.map(rule => rule.id),
    addRules: activeBlocks.map((block, index) => buildRule(block, index + 1))
  });

  await scheduleNextChange(blockedSites, schedules, now);
  await trackFocusTime(activeBlocks.length > 0, now);
  await enforceOnOpenTabs(activeBlocks);
}

function syncRules() {
  return enqueue(doSync);
}

function addSite(domain, expiresAt) {
  return enqueue(async () => {
    const { blockedSites } = await getStored();
    const existing = blockedSites.find(site => site.domain === domain);

    if (existing) {
      // Never shorten an active block: re-blocking can only extend it
      existing.expiresAt = Math.max(existing.expiresAt, expiresAt);
    } else {
      blockedSites.push({ domain, expiresAt, startedAt: Date.now() });
    }

    await chrome.storage.local.set({ blockedSites });
    await doSync();
  });
}

function addSchedule(schedule) {
  return enqueue(async () => {
    const { schedules } = await getStored();
    schedules.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      domain: schedule.domain,
      days: [...new Set(schedule.days)].sort(),
      start: schedule.start,
      end: schedule.end
    });
    await chrome.storage.local.set({ schedules });
    await doSync();
  });
}

function deleteSchedule(id) {
  return enqueue(async () => {
    const { schedules } = await getStored();
    const schedule = schedules.find(s => s.id === id);
    if (!schedule) return;
    // Same rule as timers: no escape while the block is running
    if (activeWindow(schedule, Date.now())) {
      throw new Error('This schedule is active right now and cannot be deleted until it ends.');
    }
    await chrome.storage.local.set({ schedules: schedules.filter(s => s.id !== id) });
    await doSync();
  });
}

async function ensureAlarm() {
  const alarm = await chrome.alarms.get(CHECK_ALARM);
  if (!alarm) {
    chrome.alarms.create(CHECK_ALARM, { periodInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  syncRules();
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  syncRules();
  ensureAlarm();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CHECK_ALARM || alarm.name === EXPIRY_ALARM) {
    syncRules();
  }
});

// A block or schedule added from the other instance (regular <-> private window)
// needs its rules installed here and its open tabs redirected there.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.blockedSites || changes.schedules)) {
    syncRules();
  }
});

// Catches in-page (SPA) navigations and pages served from a site's service worker
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  const block = findBlock(changeInfo.url, await getActiveBlocks());
  if (block) redirectTab(tabId, block);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let task;
  if (message.action === 'blockSite' && typeof message.domain === 'string' && Number.isFinite(message.expiresAt)) {
    task = addSite(message.domain, message.expiresAt);
  } else if (message.action === 'addSchedule' && isValidSchedule(message.schedule)) {
    task = addSchedule(message.schedule);
  } else if (message.action === 'deleteSchedule' && typeof message.id === 'string') {
    task = deleteSchedule(message.id);
  } else if (message.action === 'recordAttempt' && typeof message.domain === 'string') {
    task = recordAttempt(message.domain);
  } else if (message.action === 'sync') {
    task = syncRules();
  } else {
    return false;
  }

  task.then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
  );
  return true; // response is sent asynchronously
});

// Keep rules in sync whenever the service worker wakes up
syncRules();
ensureAlarm();
