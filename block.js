const MOTIVATION_MESSAGES = [
  "Stay focused! Your future self will thank you.",
  "Small distractions lead to big setbacks. Keep going!",
  "Productivity is a habit. You're building it right now.",
  "Every minute of focus is a step toward your goals.",
  "You've got this! Remember why you started."
];

const params = new URLSearchParams(window.location.search);
const domain = params.get('domain') || 'this site';
const expiresAt = Number(params.get('expiresAt'));
const startedAt = Number(params.get('startedAt'));

document.getElementById('siteDomain').textContent = domain;

if (params.get('source') === 'schedule') {
  document.getElementById('eyebrow').textContent = 'Scheduled focus';
  document.getElementById('reason').textContent = 'is blocked by your schedule right now.';
}

// Count this visit as a blocked attempt, unless the page was only reloaded or
// the tab was redirected by Offdem itself when a block started
const navigation = performance.getEntriesByType('navigation')[0];
const isReload = navigation && (navigation.type === 'reload' || navigation.type === 'back_forward');
if (params.get('domain') && params.get('src') !== 'enforce' && !isReload) {
  chrome.runtime.sendMessage({ action: 'recordAttempt', domain }).catch(() => {});
}

const randomMessage = MOTIVATION_MESSAGES[Math.floor(Math.random() * MOTIVATION_MESSAGES.length)];
document.getElementById('motivationMessage').textContent = `“${randomMessage}”`;

const timeInfo = document.getElementById('timeInfo');
const countdown = document.getElementById('countdown');
const ringProgress = document.getElementById('ringProgress');
const circumference = 2 * Math.PI * ringProgress.r.baseVal.value;
ringProgress.style.strokeDasharray = String(circumference);

// The ring empties as the block runs out (stays full if the start time is unknown)
function setRing(remaining) {
  const total = startedAt && expiresAt > startedAt ? expiresAt - startedAt : 0;
  const fraction = total ? Math.min(1, Math.max(0, remaining / total)) : 1;
  ringProgress.style.strokeDashoffset = String(circumference * (1 - fraction));
}

if (expiresAt) {
  timeInfo.textContent = `Available again ${formatUnblockTime(expiresAt)}`;

  let redirecting = false;
  const tick = async () => {
    const remaining = expiresAt - Date.now();
    setRing(Math.max(0, remaining));
    if (remaining > 0) {
      countdown.textContent = formatRemaining(remaining);
      return;
    }
    if (redirecting) return;
    redirecting = true;
    countdown.textContent = '0:00';
    timeInfo.textContent = 'Block finished, taking you back…';
    // Make sure the blocking rule is removed before going back to the site
    try {
      await chrome.runtime.sendMessage({ action: 'sync' });
    } catch (error) {
      console.error('Offdem: sync failed', error);
    }
    if (params.get('domain')) {
      window.location.replace(`https://${domain}`);
    }
  };

  tick();
  setInterval(tick, 1000);
} else {
  document.getElementById('ring').hidden = true;
  timeInfo.textContent = 'This site is currently blocked.';
}
