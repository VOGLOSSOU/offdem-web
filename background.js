const CHECK_ALARM = 'checkExpiredSites';

// Read the blocked sites list from storage
async function getBlockedSites() {
  const { blockedSites } = await chrome.storage.local.get('blockedSites');
  return blockedSites || [];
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

// Build a declarativeNetRequest rule that redirects a blocked domain to the block page
function buildRule(site, id) {
  return {
    id,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        extensionPath: `/block.html?domain=${encodeURIComponent(site.domain)}&expiresAt=${site.expiresAt}`
      }
    },
    condition: {
      // Matches the domain and any subdomain (e.g. blocking x.com also blocks www.x.com)
      urlFilter: `||${site.domain}^`,
      resourceTypes: ['main_frame']
    }
  };
}

// Recompute the dynamic rules from scratch based on the current blocked sites
async function syncRules() {
  const activeSites = await pruneExpiredSites();

  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existingRules.map(rule => rule.id);
  const addRules = activeSites.map((site, index) => buildRule(site, index + 1));

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (error) {
    console.error('Offdem: failed to update blocking rules', error);
  }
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
  if (alarm.name === CHECK_ALARM) {
    syncRules();
  }
});

// Listen for messages from popup.js
chrome.runtime.onMessage.addListener((message) => {
  if (message.action === 'updateBlockedSites') {
    syncRules();
  }
  return true;
});

// Keep rules in sync whenever the service worker wakes up
syncRules();
ensureAlarm();
