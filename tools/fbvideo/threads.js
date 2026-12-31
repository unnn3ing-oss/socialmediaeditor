// 影片發布 → Threads：帳號列（膠囊＋排程／排2359／立即）、狀態列、送出與追蹤。後端見 server/fb/threadsvideo.js。
import { createDateTime } from '../../ui/datetime.js';
import { toLocalInput, fmt, MIN_S } from './util.js';
import { q2359At, q2359Within, q2359Label } from './rules.js';

const MIN_LEAD = 300, MAX_LEAD = 23 * 3600;

export async function loadThAccounts(tb) {
  try { const l = await tb.api.call('/fb/threads/video/accounts'); return Array.isArray(l) ? l : []; } catch { return []; }
}

// 編輯區的 Threads 列。回傳 { render, syncKind, selected, forSend, drawState, lock }
//   預設（2026-12-30，和 IG 一樣，沒有草稿可選）：直式排2359；排不了或不是直式＝排程但時間留空。不預設立即
export function threadsPicker(el, v, ctx) {
  const row = el.querySelector('.pg-row-th'), list = el.querySelector('.pg-list-th');
  const hint = el.querySelector('.pg-th-hint'), state = el.querySelector('.th-state');
  const rows = new Map();
  // 版面與臉書、IG 膠囊一致：左半勾選、右半顯示方式，點開是浮在下面的「發佈設定」
  let active = '';
  const qAt = () => q2359Within(Date.now(), MIN_S, MAX_LEAD);
  const defaultMode = () => ctx.isTall() && qAt() !== null ? 'q2359' : 'sched';
  function paintOption(r) {
    const tall = ctx.isTall(), why = q2359At(Date.now(), MIN_S) === null ? 'late' : qAt() === null ? 'early' : '';
    const option = r.mode.querySelector('option[value="q2359"]');
    option.hidden = !tall;
    option.disabled = !tall || !!why;
    option.textContent = q2359Label(tall ? why : '');
  }
  // 影片長寬可能晚一點才讀到：使用者沒選過的跟著重算；已送出的不動
  function syncKind() {
    for (const [id, r] of rows) {
      if (isSent(id)) continue;
      if (r.auto) r.mode.value = defaultMode();
      else if (!ctx.isTall() && r.mode.value === 'q2359') r.mode.value = 'sched';
    }
    paint();
  }
  function paint() {
    for (const [id, r] of rows) {
      paintOption(r);
      const on = r.cb.checked, editing = on && active === id && !r.cb.disabled;
      r.li.classList.toggle('on', on);
      r.li.classList.toggle('is-editing', editing);
      r.open.hidden = !on;
      r.panel.hidden = !editing;
      r.schedule.hidden = r.mode.value !== 'sched';
      const text = r.mode.value === 'sched' && r.dt.value ? '排程 ' + fmt(Date.parse(r.dt.value)) : r.mode.value === 'sched' ? '排程' : r.mode.value === 'q2359' ? '排2359' : '立即';
      r.open.textContent = text + (editing ? ' ▴' : ' ▾');
      r.open.setAttribute('aria-label', `${r.name}發佈設定（${text}）`);
      r.open.setAttribute('aria-expanded', String(editing));
    }
  }
  const close = () => { if (active) { active = ''; paint(); } };
  // 點選單外面就收起
  document.addEventListener('pointerdown', (e) => {
    if (!active || !el.isConnected) return;
    if (!rows.get(active)?.li.contains(e.target)) close();
  });
  function render() {
    for (const a of ctx.thAccounts()) {
      if (rows.has(a.id)) continue;
      const name = a.short + ' Threads';
      const li = document.createElement('li'); li.className = 'pg pg-th';
      const lab = document.createElement('label'); lab.className = 'pg-nm';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.th = a.id;
      lab.append(cb, document.createTextNode(name));
      const open = document.createElement('button'); open.type = 'button'; open.className = 'pg-open'; open.hidden = true;
      const panel = document.createElement('section'); panel.className = 'pg-settings'; panel.hidden = true;
      panel.id = `th-settings-${v.id}-${a.id}`;
      const heading = document.createElement('h3'); heading.id = panel.id + '-title'; heading.textContent = name + '的發佈設定';
      panel.setAttribute('aria-labelledby', heading.id);
      open.setAttribute('aria-controls', panel.id);
      const controls = document.createElement('div'); controls.className = 'pg-controls';
      const when = document.createElement('label'); when.className = 'pg-choice'; when.textContent = '發佈方式';
      const mode = document.createElement('select'); mode.className = 'pg-mode th-mode'; mode.setAttribute('aria-label', name + '發佈方式');
      mode.append(new Option('立即', 'now'), new Option('排程', 'sched'), new Option('排2359', 'q2359'));
      mode.value = defaultMode();
      when.append(mode);
      const schedule = document.createElement('div'); schedule.className = 'pg-choice'; schedule.textContent = '排程時間'; schedule.hidden = true;
      schedule.setAttribute('role', 'group'); schedule.setAttribute('aria-label', name + '排程時間');
      const dt = createDateTime({ label: name + '排程', className: 'pg-dt' });
      schedule.append(dt.el);
      controls.append(when, schedule);
      panel.append(heading, controls);
      const entry = { name, li, cb, open, panel, mode, schedule, dt, auto: true };
      const sync = () => { paint(); ctx.changed(v); };
      cb.addEventListener('change', () => { if (!cb.checked && active === a.id) active = ''; sync(); });
      open.addEventListener('click', () => { active = active === a.id ? '' : a.id; paint(); });
      li.addEventListener('keydown', (e) => { if (e.key === 'Escape' && active === a.id) { close(); open.focus(); } });
      mode.addEventListener('focus', paint);
      mode.addEventListener('pointerdown', paint);
      mode.addEventListener('change', () => {
        entry.auto = false;
        if (mode.value === 'sched' && !dt.value) dt.value = toLocalInput(Math.ceil((Date.now() + 30 * 60000) / 600000) * 600000);
        sync();
      });
      dt.addEventListener('input', () => { entry.auto = false; sync(); });
      li.append(lab, open, panel);
      list.append(li);
      rows.set(a.id, entry);
    }
    row.hidden = hint.hidden = !rows.size;
    paint();
  }
  const selected = () => [...rows.entries()].filter(([, r]) => r.cb.checked).map(([id]) => id);
  let isSent = () => false;
  // 已送出的 Threads 帳號反灰鎖住
  function lock(test) {
    isSent = test;
    for (const [id, r] of rows) {
      if (!isSent(id)) continue;
      for (const c of [r.cb, r.open, r.mode, r.dt.date, r.dt.time]) c.disabled = true;
      r.li.classList.add('pg-sent');
    }
    close();
    paint();
  }
  function forSend() {
    const items = [];
    for (const account of selected().filter((id) => !isSent(id))) {
      const r = rows.get(account);
      if (r.mode.value === 'q2359') {
        const at = qAt();
        if (!ctx.isTall() || at === null) return { error: `${r.name}：現在不能排2359（只限直式影片，Threads 要在 5 分鐘後、23 小時內，且 23:49 前）` };
        items.push({ account, name: r.name, at, q2359: true });
        continue;
      }
      if (r.mode.value !== 'sched') { items.push({ account, name: r.name, at: null }); continue; }
      if (!r.dt.value) return { error: `${r.name} 請選排程時間` };
      const at = Math.floor(Date.parse(r.dt.value) / 1000), now = Date.now() / 1000;
      if (!(at >= now + MIN_LEAD && at <= now + MAX_LEAD)) return { error: `${r.name}：排程要在 5 分鐘後、23 小時內` };
      items.push({ account, name: r.name, at });
    }
    return { items };
  }
  // 狀態列放在可停用的欄位之外：送出鎖住後仍能取消排程
  function drawState(onCancel) {
    const jobs = v.th || [];
    state.hidden = !jobs.length;
    state.replaceChildren(...jobs.map((j) => {
      const li = document.createElement('li');
      const text = j.state === 'uploading' ? '傳送中' + (j.pct ? ` ${j.pct}%` : '')
        : j.state === 'processing' ? '處理中' : j.state === 'scheduled' ? '已排程 ' + fmt(j.at * 1000)
          : j.state === 'published' ? '已發布' : j.state === 'canceled' ? '已取消' : '失敗：' + j.error;
      li.textContent = `${j.name}：${text}`;
      if (j.state === 'failed') li.className = 'send-err';
      if (j.state === 'scheduled') {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.textContent = '取消 Threads 排程';
        b.addEventListener('click', () => { b.disabled = true; onCancel(j); });
        li.append(' ', b);
      }
      if (/^https:\/\/(www\.)?threads\.(com|net)\//.test(j.permalink || '')) {
        const a = document.createElement('a'); a.href = j.permalink; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '開啟貼文';
        li.append(' ', a);
      }
      return li;
    }));
  }
  return { render, syncKind, selected, forSend, drawState, lock };
}

export async function sendThreads(tb, v, items, caption, draw) {
  const added = items.map((x) => ({ ...x, state: 'uploading', error: '', permalink: '' }));
  v.th = [...(v.th || []).filter((j) => !items.some((x) => x.account === j.account)), ...added];   // 補送出：保留先前的狀態
  draw();
  for (const j of added) {
    try {
      const body = { ref: v.sentRef || v.uploadId, account: j.account, name: v.name, size: v.size, caption, at: j.at,
        ...(Number.isFinite(v.duration) ? { duration: v.duration } : {}) };
      const start = () => tb.api.call('/fb/threads/video/start', { method: 'POST', body });
      let r = await start();
      if (r.need) {
        for (let from = 0; from < v.size; from += r.chunk) {
          const part = v.file.slice(from, from + r.chunk);
          const up = () => tb.api.call(`/fb/threads/video/chunk?u=${body.ref}&start=${from}`, { method: 'POST', body: part, binary: true, timeout: 300000 });
          try { await up(); } catch { await up(); }
          j.pct = Math.min(99, Math.round((from + part.size) / v.size * 100));
          draw();
        }
        r = await start();
      }
      if (!r.jobId) throw new Error('影片暫存不完整，請重新送出。');
      Object.assign(j, { jobId: r.jobId, state: j.at ? 'scheduled' : 'processing' });
    } catch (e) { Object.assign(j, { state: 'failed', error: e?.message || '送出失敗' }); }
    draw();
  }
}

export async function pollThreads(tb, v, draw) {
  const t0 = Date.now();
  const live = () => (v.th || []).filter((j) => j.state === 'processing');
  while (live().length && Date.now() - t0 < 20 * 60000) {
    await new Promise((res) => setTimeout(res, 8000));
    try {
      const r = await tb.api.call('/fb/threads/video/status?ids=' + live().map((j) => j.jobId).join(','));
      for (const j of live()) {
        const s = r[j.jobId];
        if (s?.status === 'done') Object.assign(j, { state: 'published', permalink: s.result?.permalink || '' });
        else if (s?.status === 'failed') Object.assign(j, { state: 'failed', error: s.error || '發布失敗' });
        else if (s?.status === 'canceled') j.state = 'canceled';
      }
      draw();
    } catch { /* 下次再問 */ }
  }
}

export async function cancelThreads(tb, j, draw) {
  try { await tb.api.call('/fb/threads/video/cancel', { method: 'POST', body: { jobId: j.jobId } }); j.state = 'canceled'; }
  catch (e) { Object.assign(j, { state: 'failed', error: '取消失敗：' + (e?.message || '') }); }
  draw();
}
