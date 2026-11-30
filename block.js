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

const randomMessage = MOTIVATION_MESSAGES[Math.floor(Math.random() * MOTIVATION_MESSAGES.length)];
document.getElementById('motivationMessage').textContent = `"${randomMessage}"`;

const timeInfo = document.getElementById('timeInfo');

function formatRemaining(ms) {
  const totalSeconds = Math.ceil(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

if (expiresAt) {
  const unblockTime = new Date(expiresAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });

  let redirecting = false;
  const tick = async () => {
    const remaining = expiresAt - Date.now();
    if (remaining > 0) {
      timeInfo.textContent = `This site will be available again at ${unblockTime} (${formatRemaining(remaining)} left)`;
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
