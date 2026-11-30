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

document.getElementById('siteDomain').textContent = domain;

if (params.get('source') === 'schedule') {
  const reason = document.getElementById('reason');
  reason.textContent = 'Your schedule blocks ';
  const name = document.createElement('span');
  name.className = 'site-name';
  name.textContent = domain;
  reason.append(name, ' right now.');
}

// Count this visit as a blocked attempt, unless the page was only reloaded or
// the tab was redirected by Offdem itself when a block started
const navigation = performance.getEntriesByType('navigation')[0];
const isReload = navigation && (navigation.type === 'reload' || navigation.type === 'back_forward');
if (params.get('domain') && params.get('src') !== 'enforce' && !isReload) {
  chrome.runtime.sendMessage({ action: 'recordAttempt', domain }).catch(() => {});
}

const randomMessage = MOTIVATION_MESSAGES[Math.floor(Math.random() * MOTIVATION_MESSAGES.length)];
document.getElementById('motivationMessage').textContent = `"${randomMessage}"`;

const timeInfo = document.getElementById('timeInfo');

if (expiresAt) {
  const unblockTime = formatUnblockTime(expiresAt);

  let redirecting = false;
  const tick = async () => {
    const remaining = expiresAt - Date.now();
    if (remaining > 0) {
      timeInfo.textContent = `This site will be available again ${unblockTime} (${formatRemaining(remaining)} left)`;
      return;
    }
    if (redirecting) return;
    redirecting = true;
    timeInfo.textContent = 'Block expired, taking you back...';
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
  timeInfo.textContent = 'This site is currently blocked.';
}
