// Shared blocking logic: recurring schedules + combining them with timed blocks.
// Loaded by the service worker (importScripts) and by the popup (<script>).

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

function parseHM(value) {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

// Concrete time windows of a schedule, from yesterday to a week ahead.
// A window whose end is <= its start runs overnight into the next day.
function scheduleWindows(schedule, now) {
  const startMin = parseHM(schedule.start);
  const endMin = parseHM(schedule.end);
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);

  const windows = [];
  for (let offset = -1; offset <= 8; offset++) {
    const day = new Date(base);
    day.setDate(base.getDate() + offset);
    if (!schedule.days.includes(day.getDay())) continue;

    const start = new Date(day);
    start.setHours(0, startMin, 0, 0);
    const end = new Date(day);
    if (endMin <= startMin) end.setDate(end.getDate() + 1);
    end.setHours(0, endMin, 0, 0);

    windows.push({ start: start.getTime(), end: end.getTime() });
  }
  return windows;
}

// The window covering `now` (back-to-back windows merged), or null
function activeWindow(schedule, now) {
  const windows = scheduleWindows(schedule, now);
  const index = windows.findIndex(w => w.start <= now && now < w.end);
  if (index === -1) return null;

  const current = { ...windows[index] };
  for (const next of windows.slice(index + 1)) {
    if (next.start > current.end) break;
    current.end = Math.max(current.end, next.end);
  }
  return current;
}

function nextWindowStart(schedule, now) {
  const next = scheduleWindows(schedule, now).find(w => w.start > now);
  return next ? next.start : null;
}

// Every domain blocked right now, from timers, schedules and categories, one entry per
// domain with the latest expiry. `source` is 'timer', 'schedule' or 'category' (category
// entries also carry `category`, and use the category label as `domain`); `startedAt` may be
// missing for timers created before it was recorded.
function computeActiveBlocks(blockedSites, schedules, now, categoryBlocks = []) {
  const byDomain = new Map();
  const add = (domain, expiresAt, source, startedAt) => {
    const existing = byDomain.get(domain);
    if (!existing || expiresAt > existing.expiresAt) {
      byDomain.set(domain, { domain, expiresAt, source, startedAt });
    }
  };

  for (const site of blockedSites) {
    if (site.expiresAt > now) add(site.domain, site.expiresAt, 'timer', site.startedAt);
  }
  for (const schedule of schedules) {
    const window = activeWindow(schedule, now);
    if (window) add(schedule.domain, window.end, 'schedule', window.start);
  }
  for (const block of categoryBlocks) {
    if (block.expiresAt > now) {
      byDomain.set('category:' + block.id, {
        domain: block.label,
        category: block.id,
        expiresAt: block.expiresAt,
        source: 'category',
        startedAt: block.startedAt
      });
    }
  }
  return [...byDomain.values()];
}

// Next moment the set of blocked domains can change (timer ends, schedule starts/ends)
function nextChangeTime(blockedSites, schedules, now, categoryBlocks = []) {
  const times = [];
  for (const site of [...blockedSites, ...categoryBlocks]) {
    if (site.expiresAt > now) times.push(site.expiresAt);
  }
  for (const schedule of schedules) {
    const window = activeWindow(schedule, now);
    if (window) times.push(window.end);
    const next = nextWindowStart(schedule, now);
    if (next) times.push(next);
  }
  return times.length ? Math.min(...times) : null;
}

// "Every day", "Weekdays", "Weekends" or "Mon, Wed, Fri"
function formatDays(days) {
  const set = new Set(days);
  if (set.size === 7) return 'Every day';
  if (set.size === 5 && [1, 2, 3, 4, 5].every(d => set.has(d))) return 'Weekdays';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends';
  return WEEK_ORDER.filter(d => set.has(d)).map(d => DAY_SHORT[d]).join(', ');
}

function isValidSchedule(schedule) {
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  return !!schedule
    && typeof schedule.domain === 'string' && schedule.domain.includes('.')
    && Array.isArray(schedule.days) && schedule.days.length > 0
    && schedule.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)
    && typeof schedule.start === 'string' && timeRe.test(schedule.start)
    && typeof schedule.end === 'string' && timeRe.test(schedule.end);
}

// Local-date key used for daily statistics, e.g. "2026-11-30"
function dayKey(timestamp) {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
