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
if (expiresAt) {
  const unblockTime = new Date(expiresAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });
  timeInfo.textContent = `This site will be available again at ${unblockTime}`;
} else {
  timeInfo.textContent = 'This site is currently blocked.';
}
