const CHECK_ALARM = 'checkExpiredSites';
const EXPIRY_ALARM = 'nextExpiry';

// All storage/rule mutations go through this queue so they never interleave.
// Concurrent updateDynamicRules calls used to collide on rule IDs and fail.
let queue = Promise.resolve();
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(error => console.error('Offdem:', error));
  return result;
}

async function getBlockedSites() {
  const { blockedSites } = await chrome.storage.local.get('blockedSites');
  return blockedSites || [];
}

async function getActiveSites() {
  const now = Date.now();
  return (await getBlockedSites()).filter(site => site.expiresAt > now);
}

// Remove expired sites from storage and return the still-active ones
async function pruneExpiredSites() {
  const sites = await getBlockedSites();
  const now = Date.now();
  const active = sites.filter(site => site.expiresAt > now);

  if (active.length !== sites.length) {
    await chrome.storage.local.set({ blockedSites: active });
  }

  return active;
}

function blockPagePath(site) {
  return `/block.html?domain=${encodeURIComponent(site.domain)}&expiresAt=${site.expiresAt}`;
}

// Returns the blocked site matching this URL (domain or any subdomain), or null
function findBlockedSite(url, sites) {
  let hostname;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    hostname = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  return sites.find(site => hostname === site.domain || hostname.endsWith('.' + site.domain)) || null;
}

// declarativeNetRequest rule redirecting a blocked domain to the block page
function buildRule(site, id) {
  return {
    id,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: { extensionPath: blockPagePath(site) }
    },
    condition: {
      // Matches the domain and any subdomain (e.g. blocking x.com also blocks www.x.com)
      urlFilter: `||${site.domain}^`,
      resourceTypes: ['main_frame']
    }
  };
}

function redirectTab(tabId, site) {
  chrome.tabs.update(tabId, { url: chrome.runtime.getURL(blockPagePath(site)) }).catch(() => {});
}

// Network rules don't catch tabs that are already open, pages served by a site's
// service worker, or in-page (SPA) navigations, so enforce on tabs directly too.
async function enforceOnOpenTabs(sites) {
  if (sites.length === 0) return;
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    const site = tab.url && findBlockedSite(tab.url, sites);
    if (site) redirectTab(tab.id, site);
  }
}

// Fire an alarm exactly when the next block expires, instead of waiting up to a minute
async function scheduleNextExpiry(sites) {
  await chrome.alarms.clear(EXPIRY_ALARM);
  if (sites.length > 0) {
    const next = Math.min(...sites.map(site => site.expiresAt));
    chrome.alarms.create(EXPIRY_ALARM, { when: next + 500 });
  }
}

// Recompute the dynamic rules from scratch based on the current blocked sites
async function doSync() {
  const activeSites = await pruneExpiredSites();

  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingRules.map(rule => rule.id),
    addRules: activeSites.map((site, index) => buildRule(site, index + 1))
  });

  await scheduleNextExpiry(activeSites);
  await enforceOnOpenTabs(activeSites);
}

function syncRules() {
  return enqueue(doSync);
}

function addSite(domain, expiresAt) {
  return enqueue(async () => {
    const sites = await getBlockedSites();
    const existing = sites.find(site => site.domain === domain);

    if (existing) {
      // Never shorten an active block: re-blocking can only extend it
      existing.expiresAt = Math.max(existing.expiresAt, expiresAt);
    } else {
      sites.push({ domain, expiresAt });
    }

    await chrome.storage.local.set({ blockedSites: sites });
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

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  const site = findBlockedSite(changeInfo.url, await getActiveSites());
  if (site) redirectTab(tabId, site);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let task;
  if (message.action === 'blockSite' && typeof message.domain === 'string' && Number.isFinite(message.expiresAt)) {
    task = addSite(message.domain, message.expiresAt);
  } else if (message.action === 'sync') {
    task = syncRules();
  } else {
    return false;
  }

  task.then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: String(error) })
  );
  return true; // response is sent asynchronously
});

// Keep rules in sync whenever the service worker wakes up
syncRules();
ensureAlarm();
