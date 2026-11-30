importScripts('schedule.js', 'categories.js');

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
  const { blockedSites = [], schedules = [], categoryBlocks = [] } =
    await chrome.storage.local.get(['blockedSites', 'schedules', 'categoryBlocks']);
  return { blockedSites, schedules, categoryBlocks };
}

async function getActiveBlocks() {
  const { blockedSites, schedules, categoryBlocks } = await getStored();
  return computeActiveBlocks(blockedSites, schedules, Date.now(), categoryBlocks);
}

// Remove expired entries from a stored list and return the remaining ones
async function pruneExpired(key, items, now) {
  const active = items.filter(item => item.expiresAt > now);
  if (active.length !== items.length) {
    await chrome.storage.local.set({ [key]: active });
  }
  return active;
}

function blockPagePath(block, src) {
  const target = block.category
    ? `category=${encodeURIComponent(block.category)}`
    : `domain=${encodeURIComponent(block.domain)}`;
  let path = `/block.html?${target}&expiresAt=${block.expiresAt}&source=${block.source}`;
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
  return blocks.find(b => b.category
    ? CATEGORIES[b.category] && hostMatchesCategory(hostname, CATEGORIES[b.category])
    : hostname === b.domain || hostname.endsWith('.' + b.domain)) || null;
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

// Rules for a blocked category: its domain list, its keywords, and SafeSearch
function buildCategoryRules(block, firstId) {
  const category = CATEGORIES[block.category];
  if (!category) return [];
  const redirect = { type: 'redirect', redirect: { extensionPath: blockPagePath(block) } };
  const rules = [
    {
      id: firstId,
      priority: 1,
      action: redirect,
      condition: { requestDomains: category.domains, resourceTypes: ['main_frame'] }
    }
  ];
  // One rule per keyword: a single combined regex exceeds Chrome's regex memory limit.
  // The keyword is matched in the host part of the URL only.
  for (const keyword of category.keywords) {
    rules.push({
      id: firstId + rules.length,
      priority: 1,
      action: redirect,
      condition: { regexFilter: `^https?://[^/?#]*${keyword}`, resourceTypes: ['main_frame'] }
    });
  }
  if (category.safeSearch) {
    safeSearchRuleConditions().forEach(({ regexFilter, param }) => {
      rules.push({
        id: firstId + rules.length,
        priority: 2,
        action: {
          type: 'redirect',
          redirect: { transform: { queryTransform: { addOrReplaceParams: [param] } } }
        },
        condition: { regexFilter, resourceTypes: ['main_frame'] }
      });
    });
  }
  return rules;
}

// Chrome rejects the whole update if a single regex is invalid or too big, which would
// silently disable every block. Check them first and skip the bad ones instead.
async function dropUnsupportedRegexRules(rules) {
  const kept = [];
  for (const rule of rules) {
    const regex = rule.condition.regexFilter;
    if (regex) {
      const result = await chrome.declarativeNetRequest.isRegexSupported({ regex });
      if (!result.isSupported) {
        console.error('Offdem: skipping unsupported regex rule', regex, result.reason);
        continue;
      }
    }
    kept.push(rule);
  }
  return kept;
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
async function scheduleNextChange(blockedSites, schedules, categoryBlocks, now) {
  await chrome.alarms.clear(EXPIRY_ALARM);
  const next = nextChangeTime(blockedSites, schedules, now, categoryBlocks);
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

// `domain` is null for category blocks: they count as attempts but are kept out of
// the "most blocked sites" list, which anyone opening the popup can see
function recordAttempt(domain) {
  return enqueue(async () => {
    const now = Date.now();
    const stats = await getStats();
    stats.attempts += 1;
    dayEntry(stats, now).attempts += 1;
    if (domain) stats.byDomain[domain] = (stats.byDomain[domain] || 0) + 1;
    await chrome.storage.local.set({ stats });
  });
}

// ---------- Sync ----------

// Recompute the dynamic rules from scratch based on timers, schedules and categories
async function doSync() {
  const now = Date.now();
  const stored = await getStored();

  if (IS_INCOGNITO) {
    const activeBlocks = computeActiveBlocks(stored.blockedSites, stored.schedules, now, stored.categoryBlocks);
    await scheduleNextChange(stored.blockedSites, stored.schedules, stored.categoryBlocks, now);
    await enforceOnOpenTabs(activeBlocks);
    return;
  }

  const blockedSites = await pruneExpired('blockedSites', stored.blockedSites, now);
  const categoryBlocks = await pruneExpired('categoryBlocks', stored.categoryBlocks, now);
  const schedules = stored.schedules;
  const activeBlocks = computeActiveBlocks(blockedSites, schedules, now, categoryBlocks);
  const siteBlocks = activeBlocks.filter(block => !block.category);

  const addRules = siteBlocks.map((block, index) => buildRule(block, index + 1));
  for (const block of activeBlocks.filter(b => b.category)) {
    addRules.push(...buildCategoryRules(block, addRules.length + 1));
  }

  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingRules.map(rule => rule.id),
    addRules: await dropUnsupportedRegexRules(addRules)
  });

  await scheduleNextChange(blockedSites, schedules, categoryBlocks, now);
  // Long category blocks run around the clock, so they don't count as focus time
  await trackFocusTime(siteBlocks.length > 0, now);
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

function addCategoryBlock(id, expiresAt, message) {
  return enqueue(async () => {
    const category = CATEGORIES[id];
    if (!category) throw new Error('Unknown category');
    const { categoryBlocks } = await getStored();
    const existing = categoryBlocks.find(block => block.id === id);

    if (existing) {
      // Locked: can only be extended
      existing.expiresAt = Math.max(existing.expiresAt, expiresAt);
      if (message) existing.message = message;
    } else {
      categoryBlocks.push({ id, label: category.label, expiresAt, startedAt: Date.now(), message: message || '' });
    }

    await chrome.storage.local.set({ categoryBlocks });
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
  if (area === 'local' && (changes.blockedSites || changes.schedules || changes.categoryBlocks)) {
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
  } else if (message.action === 'blockCategory' && typeof message.category === 'string'
      && Number.isFinite(message.expiresAt)) {
    const note = typeof message.message === 'string' ? message.message.trim().slice(0, 600) : '';
    task = addCategoryBlock(message.category, message.expiresAt, note);
  } else if (message.action === 'recordAttempt') {
    task = recordAttempt(typeof message.domain === 'string' ? message.domain : null);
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
