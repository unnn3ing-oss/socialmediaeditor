// 日期區間日曆（全站共用）：在「起日」「迄日」兩個日期欄旁加一顆日曆鈕，點開選區間。
//   不取代原本的日期欄（仍可直接打 8 碼、↑↓ 調整），日曆只是多一種填法：選完會寫回兩個欄位並送 input／change 事件。
//   先點開始日再點結束日；超過 maxDays 或晚於 max 的日子灰掉不能點；Esc、點外面關閉；手機是貼底面板。
//   純函式（monthCells、dayState、quickRange）可在 Node 單元測試。
import { parseYMD, shiftYMD } from './datetime.js';

const pad = (n) => String(n).padStart(2, '0');
export const todayTaipei = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const daysBetween = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);

// 某月的 6 週 × 7 天（週日起），含前後月份的補位日
export function monthCells(year, month) {   // month：1～12
  const first = `${year}-${pad(month)}-01`;
  const offset = new Date(year, month - 1, 1).getDay();
  return Array.from({ length: 42 }, (_, i) => shiftYMD(first, i - offset));
}

// 某一天在目前選取狀態下的樣子。s／e：已選的起迄；hover：選了起日、還沒選迄日時滑鼠停的那天
export function dayState(d, { s = '', e = '', hover = '', max = '', maxDays = 0 } = {}) {
  const picking = !!s && !e;
  const end = e || (picking && hover && hover >= s ? hover : '');
  const disabled = (!!max && d > max) || (picking && (d < s || (maxDays > 0 && daysBetween(s, d) >= maxDays)));
  return { disabled, start: !!s && d === s, end: !!end && end > s && d === end, mid: !!s && !!end && d > s && d < end, hasEnd: !!end && end > s };
}

// 快速選取：今天、昨天、近 N 天（含今天）。超過 maxDays 的不給
export function quickRange(kind, today, maxDays = 0) {
  const n = kind === 'today' ? 1 : kind === 'yesterday' ? 1 : +kind;
  if (maxDays > 0 && n > maxDays) return null;
  if (kind === 'yesterday') { const y = shiftYMD(today, -1); return { from: y, to: y }; }
  return { from: shiftYMD(today, -(n - 1)), to: today };
}

const CHIPS = [['today', '今天'], ['yesterday', '昨天'], ['3', '近 3 天'], ['7', '近 7 天'], ['30', '近 30 天']];
const ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/></svg>';
const PREV = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>';
const NEXT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>';

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById('rc-style')) return;
  const s = document.createElement('style'); s.id = 'rc-style';
  s.textContent = `
.rc-wrap { position: relative; display: inline-flex; }
.rc-btn { display: inline-grid; place-items: center; inline-size: 36px; block-size: 36px; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--surface); color: var(--muted); cursor: pointer; }
.rc-btn:hover, .rc-btn[aria-expanded="true"] { border-color: var(--accent); color: var(--accent); }
.rc-btn svg { inline-size: 16px; block-size: 16px; }
.rc-btn:focus-visible, .rc-nav:focus-visible, .rc-chip:focus-visible, .rc-day:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.rc-pop { position: absolute; z-index: 30; inset-block-start: calc(100% + var(--space-tight)); inset-inline-start: 0; inline-size: 312px; padding: var(--space-snug); background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-card); box-shadow: var(--shadow-menu); color: var(--text); font-size: var(--fs-base); }
.rc-pop.is-end { inset-inline-start: auto; inset-inline-end: 0; }
.rc-head { display: flex; align-items: center; justify-content: space-between; margin-block-end: var(--space-tight); }
.rc-title { margin: 0; font-size: var(--fs-md); font-weight: 600; }
.rc-nav { inline-size: 36px; block-size: 36px; display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--muted); cursor: pointer; }
.rc-nav:hover { background: var(--fill); color: var(--text); }
.rc-nav svg { inline-size: 16px; block-size: 16px; }
.rc-grid { display: grid; grid-template-columns: repeat(7, 1fr); row-gap: 2px; }
.rc-dow { padding-block: var(--space-micro); text-align: center; font-size: var(--fs-xs); color: var(--muted); }
.rc-cell { position: relative; block-size: 40px; display: grid; place-items: center; }
.rc-day { position: relative; z-index: 1; inline-size: 40px; block-size: 40px; display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--radius-control); background: transparent; font: inherit; font-variant-numeric: tabular-nums; color: inherit; cursor: pointer; }
.rc-day:hover { background: var(--fill); }
.rc-cell.is-out .rc-day { color: #98a2b3; }
.rc-cell.is-today .rc-day { font-weight: 700; color: var(--accent); }
.rc-cell.is-dis .rc-day { color: #c6ccd6; text-decoration: line-through; cursor: not-allowed; }
.rc-cell.is-dis .rc-day:hover { background: transparent; }
.rc-cell.is-mid::before, .rc-cell.is-start.has-end::before, .rc-cell.is-end::before { content: ""; position: absolute; inset: 0; background: var(--accent-soft); }
.rc-cell.is-start.has-end::before { inset-inline-start: 50%; }
.rc-cell.is-end::before { inset-inline-end: 50%; }
.rc-cell.is-mid.is-first::before { border-start-start-radius: var(--radius-control); border-end-start-radius: var(--radius-control); }
.rc-cell.is-mid.is-last::before { border-start-end-radius: var(--radius-control); border-end-end-radius: var(--radius-control); }
.rc-cell.is-start .rc-day, .rc-cell.is-end .rc-day { background: var(--accent); color: #fff; font-weight: 600; text-decoration: none; }
.rc-foot { display: flex; flex-direction: column; gap: var(--space-tight); margin-block-start: var(--space-tight); padding-block-start: var(--space-tight); border-block-start: 1px solid var(--line); }
.rc-quick { display: flex; flex-wrap: wrap; gap: var(--space-tight); }
.rc-chip { block-size: 32px; padding: 0 var(--space-snug); border: 1px solid var(--line); border-radius: 999px; background: var(--surface); color: inherit; font: inherit; font-size: var(--fs-sm); cursor: pointer; }
.rc-chip:hover { border-color: var(--accent); color: var(--accent); }
.rc-hint { font-size: var(--fs-xs); color: var(--muted); }
@media (max-width: 480px) {
  .rc-pop { position: fixed; inset-inline: var(--space-default); inset-block: auto var(--space-default); inline-size: auto; }
  .rc-cell, .rc-day { block-size: 44px; } .rc-day { inline-size: 44px; }
  .rc-btn { inline-size: 44px; block-size: 44px; } .rc-chip { block-size: 36px; }
}`;
  document.head.append(s);
}

// startInput／endInput：兩個日期欄（已 enhanceDate 或原生皆可）。after：日曆鈕插在哪個元素後面（預設迄日欄）
// max：最晚可選日（預設今天，台北）；maxDays：區間最多幾天（含起訖，0＝不限）；回傳 { open, close, el }
export function attachRangeCalendar({ startInput, endInput, after = endInput, max = todayTaipei(), maxDays = 0, label = '用日曆選日期區間' } = {}) {
  if (!startInput || !endInput) return null;
  ensureStyle();
  const maxOf = () => (typeof max === 'function' ? max() : max);
  const wrap = document.createElement('span'); wrap.className = 'rc-wrap';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'rc-btn';
  btn.setAttribute('aria-label', label); btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false'); btn.title = label;
  btn.innerHTML = ICON;
  const pop = document.createElement('div'); pop.className = 'rc-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', '選擇日期區間');
  pop.innerHTML = `<div class="rc-head"><button type="button" class="rc-nav" data-nav="-1" aria-label="上個月">${PREV}</button><h3 class="rc-title" aria-live="polite"></h3><button type="button" class="rc-nav" data-nav="1" aria-label="下個月">${NEXT}</button></div>
    <div class="rc-grid" role="grid"></div>
    <div class="rc-foot"><div class="rc-quick"></div><span class="rc-hint" role="status"></span></div>`;
  wrap.append(btn, pop);
  after.after(wrap);
  const $ = (sel) => pop.querySelector(sel);
  const quick = $('.rc-quick');
  quick.innerHTML = CHIPS.filter(([k]) => quickRange(k, '2000-01-01', maxDays)).map(([k, t]) => `<button type="button" class="rc-chip" data-q="${k}">${t}</button>`).join('');

  let s = '', e = '', hover = '', year = 0, month = 0;
  const cells = [];
  const build = () => {
    $('.rc-title').textContent = `${year} 年 ${month} 月`;
    const grid = $('.rc-grid');
    grid.replaceChildren();
    for (const w of '日一二三四五六') { const h = document.createElement('div'); h.className = 'rc-dow'; h.setAttribute('role', 'columnheader'); h.textContent = w; grid.append(h); }
    cells.length = 0;
    monthCells(year, month).forEach((d, i) => {
      const cell = document.createElement('div'); cell.className = 'rc-cell'; cell.setAttribute('role', 'gridcell');
      if (d.slice(0, 7) !== `${year}-${pad(month)}`) cell.classList.add('is-out');
      if (d === todayTaipei()) cell.classList.add('is-today');
      if (i % 7 === 0) cell.classList.add('is-first');
      if (i % 7 === 6) cell.classList.add('is-last');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'rc-day'; b.dataset.d = d; b.textContent = String(+d.slice(8));
      b.setAttribute('aria-label', `${+d.slice(0, 4)} 年 ${+d.slice(5, 7)} 月 ${+d.slice(8)} 日`);
      cell.append(b); grid.append(cell); cells.push([d, cell, b]);
    });
    paint();
  };
  const paint = () => {   // 只改 class，不重建節點（滑鼠移動時不會打斷點擊）
    const opt = { s, e, hover, max: maxOf(), maxDays };
    for (const [d, cell, b] of cells) {
      const st = dayState(d, opt);
      cell.classList.toggle('is-dis', st.disabled); b.toggleAttribute('aria-disabled', st.disabled); if (!st.disabled) b.removeAttribute('aria-disabled');
      cell.classList.toggle('is-start', st.start); cell.classList.toggle('is-end', st.end);
      cell.classList.toggle('is-mid', st.mid); cell.classList.toggle('has-end', st.hasEnd);
      b.setAttribute('aria-pressed', String(st.start || st.end));
    }
    $('.rc-hint').textContent = s && !e ? `再點結束日${maxDays ? `（最多 ${maxDays} 天，含起訖）` : ''}`
      : s && e ? `共 ${daysBetween(s, e) + 1} 天；再點一下可重新選` : `先點開始日，再點結束日${maxDays ? `（最多 ${maxDays} 天）` : ''}`;
  };
  const show = (ymd) => { year = +ymd.slice(0, 4); month = +ymd.slice(5, 7); build(); };
  const commit = () => {
    startInput.value = s; endInput.value = e;
    for (const el of [startInput, endInput]) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  const isOpen = () => !pop.hidden;
  const open = () => {
    const a = parseYMD(startInput.value) || '', b = parseYMD(endInput.value) || '';
    s = a && b && a <= b ? a : ''; e = s ? b : ''; hover = '';
    show(b || a || maxOf());
    pop.hidden = false; pop.classList.remove('is-end'); btn.setAttribute('aria-expanded', 'true');
    if (pop.getBoundingClientRect().right > innerWidth) pop.classList.add('is-end');   // 右側放不下就靠右對齊
    (pop.querySelector('.rc-day[aria-pressed="true"]') || pop.querySelector('.rc-cell:not(.is-out):not(.is-dis) .rc-day'))?.focus();
  };
  const close = (refocus = false) => { if (!isOpen()) return; pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (refocus) btn.focus(); };

  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  pop.addEventListener('click', (ev) => {
    const nav = ev.target.closest('[data-nav]');
    if (nav) { const t = new Date(year, month - 1 + +nav.dataset.nav, 1); year = t.getFullYear(); month = t.getMonth() + 1; build(); return; }
    const chip = ev.target.closest('[data-q]');
    if (chip) { const r = quickRange(chip.dataset.q, maxOf(), maxDays); if (r) { s = r.from; e = r.to; commit(); close(true); } return; }
    const day = ev.target.closest('.rc-day');
    if (!day || day.hasAttribute('aria-disabled')) return;
    const d = day.dataset.d;
    if (!s || e) { s = d; e = ''; hover = ''; paint(); return; }
    e = d; commit(); close(true);
  });
  pop.addEventListener('mouseover', (ev) => {
    const day = ev.target.closest('.rc-day');
    if (!day || !s || e || hover === day.dataset.d) return;
    hover = day.dataset.d; paint();
  });
  pop.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); close(true); return; }
    const day = ev.target.closest?.('.rc-day');
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key];
    if (!day || step == null) return;
    ev.preventDefault();
    const d = shiftYMD(day.dataset.d, step);
    if (d.slice(0, 7) !== `${year}-${pad(month)}`) show(d);
    pop.querySelector(`.rc-day[data-d="${d}"]`)?.focus();
  });
  document.addEventListener('click', (ev) => { if (isOpen() && ev.target.isConnected && !wrap.contains(ev.target)) close(); });
  return { open, close, el: wrap, button: btn };
}
