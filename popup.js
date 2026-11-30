document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);

  // ---------- Tabs ----------

  const tabs = document.querySelectorAll('.tab');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => {
        const selected = t === tab;
        t.classList.toggle('active', selected);
        t.setAttribute('aria-selected', String(selected));
        $(t.dataset.panel).hidden = !selected;
      });
      render();
    });
  });

  // ---------- Helpers ----------

  function sanitizeDomain(domain) {
    // Remove protocol, www., path, and whitespace
    let sanitized = domain.trim().toLowerCase();
    sanitized = sanitized.replace(/^(https?:\/\/)?(www\.)?/i, '');
    sanitized = sanitized.split('/')[0];
    return sanitized && sanitized.includes('.') ? sanitized : '';
  }

  function shake(input) {
    input.classList.add('shake');
    input.style.borderColor = 'red';
    setTimeout(() => {
      input.classList.remove('shake');
      input.style.borderColor = '';
    }, 500);
  }

  async function send(message) {
    try {
      const response = await chrome.runtime.sendMessage(message);
      return response || { ok: false, error: 'No response from the extension' };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  function clearList(list, emptyText) {
    list.replaceChildren();
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = emptyText;
    list.appendChild(empty);
    return empty;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---------- Block now ----------

  const blockForm = $('blockForm');
  const domainInput = $('domain');
  const durationInput = $('duration');
  const timeUnitSelect = $('timeUnit');

  const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 };

  blockForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const domain = sanitizeDomain(domainInput.value);
    if (!domain) return shake(domainInput);

    const duration = parseInt(durationInput.value, 10);
    if (isNaN(duration) || duration <= 0) return shake(durationInput);

    const minutes = duration * UNIT_MINUTES[timeUnitSelect.value];
    const expiresAt = Date.now() + minutes * 60 * 1000;

    // The background script saves the site and installs the blocking rule
    const response = await send({ action: 'blockSite', domain, expiresAt });
    if (!response.ok) {
      console.error('Offdem: failed to block site', response.error);
      return shake(domainInput);
    }

    domainInput.value = '';
    durationInput.value = '30';
    timeUnitSelect.value = 'minutes';
    render();
  });

  function renderBlocked(blocks) {
    const list = $('blockedList');
    const empty = clearList(list, 'No websites currently blocked');
    empty.hidden = blocks.length > 0;

    blocks
      .sort((a, b) => a.expiresAt - b.expiresAt)
      .forEach((block) => {
        const row = el('div', 'blocked-site fade-in');
        const info = el('div', 'site-info');
        const name = el('div', 'site-domain', block.domain);
        if (block.source === 'schedule') name.appendChild(el('span', 'badge', 'Scheduled'));
        if (block.source === 'category') name.appendChild(el('span', 'badge', 'Locked'));
        const time = el('div', 'site-time',
          `Unblocks ${formatUnblockTime(block.expiresAt)} (${formatRemaining(block.expiresAt - Date.now())} left)`);
        info.append(name, time);
        row.appendChild(info);
        list.appendChild(row);
      });
  }

  // ---------- Category lock (adult content) ----------

  const adult = CATEGORIES.adult;
  const adultDuration = $('adultDuration');
  const adultLock = $('adultLock');
  const adultConfirmHint = $('adultConfirmHint');
  let confirmTimer = null;

  $('adultSummary').textContent =
    `${adult.domains.length} known sites, adult keywords in web addresses, ` +
    'and SafeSearch forced on Google, Bing and DuckDuckGo.';

  // "Tue, 30 Nov 2027" style date, without the time
  function dateOnly(timestamp) {
    return formatUnblockTime(timestamp).replace(/ at .*/, '').replace(/^on /, '');
  }

  function lockUntil() {
    return Date.now() + Number(adultDuration.value) * 86400000;
  }

  function resetConfirm() {
    clearTimeout(confirmTimer);
    confirmTimer = null;
    adultLock.textContent = `Lock adult content for ${adultDuration.selectedOptions[0].textContent}`;
    adultConfirmHint.textContent = "This can't be undone or shortened. Click again to confirm.";
    adultConfirmHint.hidden = true;
  }

  adultDuration.addEventListener('change', resetConfirm);
  resetConfirm();

  // Two clicks: the first one explains it's final, the second one locks
  adultLock.addEventListener('click', async () => {
    if (!confirmTimer) {
      adultLock.textContent = `Confirm: lock until ${dateOnly(lockUntil())}`;
      adultConfirmHint.hidden = false;
      confirmTimer = setTimeout(resetConfirm, 6000);
      return;
    }
    resetConfirm();
    try {
      await saveCategoryLock(lockUntil(), $('adultMessage').value.trim().slice(0, 600));
    } catch (error) {
      console.error('Offdem: failed to lock category', error);
      adultConfirmHint.textContent = `The lock was NOT saved (${error.message || error}). Please try again.`;
      adultConfirmHint.hidden = false;
      return;
    }
    // The background picks the change up through storage.onChanged; this just makes it immediate
    send({ action: 'sync' });
    render();
  });

  // Saved straight from the popup, so the lock never depends on the background answering.
  // Same rule as everywhere else: an existing lock can only be extended.
  async function saveCategoryLock(expiresAt, message) {
    const { categoryBlocks = [] } = await chrome.storage.local.get('categoryBlocks');
    const existing = categoryBlocks.find(block => block.id === adult.id);
    if (existing) {
      existing.expiresAt = Math.max(existing.expiresAt, expiresAt);
      if (message) existing.message = message;
    } else {
      categoryBlocks.push({ id: adult.id, label: adult.label, expiresAt, startedAt: Date.now(), message });
    }
    await chrome.storage.local.set({ categoryBlocks });

    const check = await chrome.storage.local.get('categoryBlocks');
    if (!(check.categoryBlocks || []).some(block => block.id === adult.id && block.expiresAt >= expiresAt)) {
      throw new Error('storage check failed');
    }
  }

  // The note can be changed at any time: it doesn't weaken the lock
  $('noteToggle').addEventListener('click', async () => {
    const editor = $('noteEditor');
    editor.hidden = !editor.hidden;
    if (!editor.hidden) {
      const { categoryBlocks = [] } = await chrome.storage.local.get('categoryBlocks');
      const block = categoryBlocks.find(b => b.id === adult.id);
      $('noteText').value = (block && block.message) || '';
      $('noteStatus').hidden = true;
      $('noteText').focus();
    }
  });

  $('noteSave').addEventListener('click', async () => {
    const status = $('noteStatus');
    try {
      const { categoryBlocks = [] } = await chrome.storage.local.get('categoryBlocks');
      const block = categoryBlocks.find(b => b.id === adult.id);
      if (!block) throw new Error('no active lock');
      block.message = $('noteText').value.trim().slice(0, 600);
      await chrome.storage.local.set({ categoryBlocks });
      status.textContent = 'Note saved.';
      setTimeout(() => {
        $('noteEditor').hidden = true;
        $('noteToggle').textContent = 'Note saved ✓ (edit)';
      }, 1000);
    } catch (error) {
      status.textContent = `Could not save the note (${error.message || error}).`;
    }
    status.hidden = false;
  });

  function renderCategory(categoryBlocks) {
    const now = Date.now();
    const block = categoryBlocks.find(b => b.id === adult.id && b.expiresAt > now);
    $('adultSetup').hidden = Boolean(block);
    $('adultActive').hidden = !block;
    if (!block) return;

    $('adultUntil').textContent = dateOnly(block.expiresAt);
    const totalDays = Math.round((block.expiresAt - block.startedAt) / 86400000);
    const day = Math.min(totalDays, Math.floor((now - block.startedAt) / 86400000) + 1);
    $('adultDay').textContent = `Day ${day} of ${totalDays}. Keep going.`;
  }

  // ---------- Schedules ----------

  const scheduleForm = $('scheduleForm');
  const scheduleDomainInput = $('scheduleDomain');
  const scheduleStart = $('scheduleStart');
  const scheduleEnd = $('scheduleEnd');
  const scheduleError = $('scheduleError');
  const dayBoxes = [...document.querySelectorAll('#dayPicker input')];

  document.querySelectorAll('.presets [data-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const days = btn.dataset.days.split(',');
      dayBoxes.forEach((box) => { box.checked = days.includes(box.value); });
    });
  });

  function showScheduleError(message) {
    scheduleError.textContent = message;
    scheduleError.hidden = !message;
  }

  scheduleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showScheduleError('');

    const domain = sanitizeDomain(scheduleDomainInput.value);
    if (!domain) return shake(scheduleDomainInput);

    const days = dayBoxes.filter((box) => box.checked).map((box) => Number(box.value));
    if (days.length === 0) return showScheduleError('Pick at least one day.');

    const start = scheduleStart.value;
    const end = scheduleEnd.value;
    if (!start || !end) return showScheduleError('Set both a start and an end time.');
    if (start === end) return showScheduleError('Start and end times must be different.');

    const response = await send({ action: 'addSchedule', schedule: { domain, days, start, end } });
    if (!response.ok) return showScheduleError(response.error || 'Could not save the schedule.');

    scheduleDomainInput.value = '';
    render();
  });

  function renderSchedules(schedules) {
    const list = $('scheduleList');
    const empty = clearList(list, 'No schedules yet');
    empty.hidden = schedules.length > 0;
    const now = Date.now();

    schedules.forEach((schedule) => {
      const live = activeWindow(schedule, now);

      const row = el('div', 'blocked-site fade-in');
      const info = el('div', 'site-info');
      const name = el('div', 'site-domain', schedule.domain);
      if (live) name.appendChild(el('span', 'badge live', 'Active'));
      const when = el('div', 'site-time', `${formatDays(schedule.days)} · ${schedule.start}–${schedule.end}`);
      let status;
      if (live) {
        status = el('div', 'site-time', `Blocked until ${formatUnblockTime(live.end)}`);
      } else {
        const next = nextWindowStart(schedule, now);
        status = el('div', 'site-time', next ? `Next block ${formatUnblockTime(next)}` : '');
      }
      info.append(name, when, status);

      const del = el('button', 'delete-btn', 'Delete');
      del.type = 'button';
      if (live) {
        del.disabled = true;
        del.title = "Can't delete a schedule while it's blocking";
      }
      del.addEventListener('click', async () => {
        const response = await send({ action: 'deleteSchedule', id: schedule.id });
        if (!response.ok) showScheduleError(response.error);
        render();
      });

      row.append(info, del);
      list.appendChild(row);
    });
  }

  // ---------- Stats ----------

  function renderStats(stats) {
    const byDay = stats.byDay || {};
    const now = Date.now();
    const today = byDay[dayKey(now)] || { focusMs: 0, attempts: 0 };

    const lastDays = [];
    for (let i = 6; i >= 0; i--) {
      const date = new Date(now);
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() - i);
      const entry = byDay[dayKey(date.getTime())] || { focusMs: 0, attempts: 0 };
      lastDays.push({ date, isToday: i === 0, ...entry });
    }

    $('statFocusToday').textContent = formatDuration(today.focusMs);
    $('statAttemptsToday').textContent = String(today.attempts);
    $('statFocusWeek').textContent = formatDuration(lastDays.reduce((sum, d) => sum + d.focusMs, 0));
    $('statAttemptsTotal').textContent = String(stats.attempts || 0);

    // 7-day focus bar chart
    const chart = $('focusChart');
    chart.replaceChildren();
    const max = Math.max(...lastDays.map((d) => d.focusMs), 1);
    lastDays.forEach((day) => {
      const col = el('div', day.isToday ? 'bar-col today' : 'bar-col');
      const bar = el('div', day.focusMs > 0 ? 'bar' : 'bar empty-bar');
      bar.style.height = `${Math.max(2, (day.focusMs / max) * 72)}px`;
      const label = day.date.toLocaleDateString('en-GB', { weekday: 'short' });
      bar.title = `${label}: ${formatDuration(day.focusMs)} focus, ${day.attempts} blocked`;
      col.append(bar, el('div', 'bar-label', label.slice(0, 2)));
      chart.appendChild(col);
    });

    // Top blocked sites
    const list = $('topSites');
    const top = Object.entries(stats.byDomain || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const empty = clearList(list, 'Nothing blocked yet');
    empty.hidden = top.length > 0;
    top.forEach(([domain, count]) => {
      const row = el('div', 'top-site');
      row.append(el('span', '', domain), el('span', '', `${count} ${count === 1 ? 'time' : 'times'}`));
      list.appendChild(row);
    });
  }

  // ---------- Private windows ----------

  // Chrome only lets the user turn this on, from the extension's details page
  chrome.extension.isAllowedIncognitoAccess((allowed) => {
    $('incognitoNotice').hidden = allowed;
  });

  $('incognitoFix').addEventListener('click', () => {
    chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  });

  // ---------- Render ----------

  async function render() {
    const { blockedSites = [], schedules = [], categoryBlocks = [], stats = {} } =
      await chrome.storage.local.get(['blockedSites', 'schedules', 'categoryBlocks', 'stats']);
    renderBlocked(computeActiveBlocks(blockedSites, schedules, Date.now(), categoryBlocks));
    renderCategory(categoryBlocks);
    renderSchedules(schedules);
    renderStats(stats);
  }

  render();
  setInterval(render, 30000);
});
