// 左欄「RD 狀態」：外觀同排程發布（../fbpost/rdboard.css），跟著所選帳號的 RD 區段；沒有區段就整欄隱藏
import { buildGrid, kindOf } from '../fbpost/rdgrid.js';
import * as fx from '../../ui/fx.js';

const $ = id => document.getElementById(id);
const AUTO_MS = 5 * 60000;
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const pad = n => String(n).padStart(2, '0');

export function button(parent, label, action, active) {
  const b = el('button', 'mini', label);
  b.type = 'button';
  b.onclick = action;
  if (active !== undefined) b.setAttribute('aria-pressed', String(active));
  parent.append(b);
  return b;
}

let folded = matchMedia('(max-width:820px)').matches, openPast = false;
let last, lastKey, lastView, lastData, triedAt = Date.now();

// 只用 RD 原始資料統計，另疊上未送出的計畫。
export function renderBoard(opts) {
  last = opts;
  const { page, days, date, times, disabled, reading } = opts;
  const root = $('rdBoard');
  root.hidden = !page?.rd;
  if (root.hidden) return;
  const data = days.get(date), view = page.id + '|' + date;
  const key = JSON.stringify([view, folded, openPast, disabled, reading, Math.floor(Date.now() / 60000),
    [...times].map(([it, t]) => [it.aid, t.at])]);
  if (lastKey === key && lastData === data) return;
  if (data && data !== lastData) triedAt = Date.now();
  if (view !== lastView) openPast = date < today();
  const old = $('slots');
  const keep = view === lastView && old?.childElementCount ? old.scrollTop : null;
  lastKey = key;
  lastData = data;
  if (data || view !== lastView) lastView = view;
  root.classList.toggle('folded', folded);
  root.replaceChildren();

  const fold = el('button', 'mini', folded ? '› RD 狀態' : '‹');
  fold.type = 'button';
  fold.id = 'fold';
  fold.setAttribute('aria-expanded', String(!folded));
  fold.setAttribute('aria-label', folded ? '展開 RD 狀態' : '收起 RD 狀態');
  fold.onclick = () => { folded = !folded; renderBoard(last); $('fold').focus(); };
  if (folded) { root.append(fold); return; }

  const head = el('div', 'rdb-head');
  head.id = 'rdHead';
  const title = el('h2', 'rdb-title');
  const reload = el('button', 'btn btn-secondary btn-reload rdb-reload');
  reload.type = 'button';
  reload.setAttribute('aria-label', '重新讀取 RD');
  reload.disabled = disabled;
  reload.onclick = () => { triedAt = Date.now(); last.reload(); };
  title.append(fold, 'RD 狀態', reload);
  const nav = (label, step) => {
    const b = el('button', 'btn btn-secondary rdb-nav');
    b.type = 'button';
    b.disabled = disabled;
    b.setAttribute('aria-label', label);
    b.onclick = () => last.shift(step);
    return b;
  };
  const d = new Date(date + 'T00:00');
  const bar = el('div', 'rdb-date');
  bar.append(nav('前一天', -1), el('span', 'rdb-day', `${pad(d.getMonth() + 1)}/${pad(d.getDate())}（${'日一二三四五六'[d.getDay()]}）${date === today() ? '　今天' : ''}`), nav('後一天', 1));
  head.append(title, bar, el('div', 'rdb-meta', page.short + '・' + (data ? `讀取於 ${data.read}・藍色預排尚未寫入` : disabled ? '讀取中…' : 'RD 未讀取，無法確認空檔')));
  const list = el('div', 'rdb-list');
  list.id = 'slots';
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'RD 時間區塊');
  root.append(head, list);
  if (reading) fx.busy(reload, '讀取中');
  else paintCountdown();
  if (data) paintList(list, data, keep);
}

function paintList(list, data, keep) {
  const { page, date, times, disabled } = last;
  const grid = buildGrid(data.rows, { date, range: { from: data.range?.from || page.cfg.open, to: data.range?.to || page.cfg.close } });
  const drafts = new Map([...times].map(([it, t]) => [t.at, it]));
  const past = grid.hours.filter(h => h.past);
  if (past.length) {
    const f = el('button', 'rdb-fold');
    f.type = 'button';
    f.setAttribute('aria-expanded', String(openPast));
    const count = past.reduce((n, h) => n + h.count, 0);
    f.append(el('span', '', openPast ? '已過的時段' : `${pad(past[0].h)}:00–${pad(past.at(-1).h)}:59 已過・${count} 則`), el('b', '', openPast ? '收合 ▴' : '展開 ▾'));
    f.onclick = () => { openPast = !openPast; renderBoard(last); };
    list.append(f);
  }
  let nowRow;
  for (const h of grid.hours) {
    if (h.past && !openPast) continue;
    const gaps = h.slots.filter(s => s.gap && !s.past).length;
    const block = el('section', 'rdb-hour-block'), top = el('div', 'rdb-hour');
    block.classList.toggle('is-current', h.slots.some(s => s.isNow));
    top.append(el('span', '', pad(h.h) + ':00'), el('span', '', h.past ? `${h.count} 則` : gaps ? `空檔 ${gaps}` : '滿'));
    block.append(top);
    list.append(block);
    for (const s of h.slots) {
      const at = Date.parse(date + 'T' + s.m), it = drafts.get(at);
      const filled = s.items.filter(x => x.filled);
      // 排在這一分鐘的列（空格或預排）在前，非整格的稿照實際時間列在下面
      if (it) block.append(draftRow(s, it, filled.some(x => x.t === s.m)));
      else if (s.gap) {
        const row = el('div', 'rdb-row gap empty' + (s.past ? ' past' : ''));
        const text = el('span', 'rdb-tx', '空白');
        if (!disabled && at >= Date.now() + 10 * 60000 && s.m >= page.cfg.open && s.m <= page.cfg.close) {
          const b = el('button', 'rdb-place', '設為起始');
          b.type = 'button';
          b.setAttribute('aria-label', '設為起始 ' + s.m);
          b.onclick = () => last.setStart(at);
          text.append(b);
        }
        row.append(el('span', 'rdb-t', s.m), text);
        block.append(row);
      }
      for (const x of filled) block.append(filledRow(s, x));
      if (s.isNow) {
        nowRow = el('div', 'rdb-now', '現在 ' + new Date().toTimeString().slice(0, 5));
        block.append(nowRow);
      }
    }
  }
  if (!grid.hours.length) list.append(el('p', 'rdb-empty', '這天沒有讀到任何稿子'));
  // #slots 是定位祖先（newsbatch.css），offsetTop 即捲動位置
  list.scrollTop = keep ?? (nowRow ? Math.max(0, nowRow.offsetTop - 8) : 0);
}

function filledRow(slot, item) {
  const row = el('div', 'rdb-row taken' + (slot.past ? ' past' : ''));
  const [label, color] = kindOf(item.text);
  const text = el('span', 'rdb-tx');
  if (label) text.append(el('span', 'badge b-' + color, label), ' ');
  text.append(item.text);
  text.title = item.text;
  row.append(el('span', 'rdb-t', item.t), text);
  return row;
}

function draftRow(slot, item, conflict) {
  const row = el('button', 'rdb-row draft' + (conflict ? ' conflict' : ''));
  row.type = 'button';
  row.disabled = last.disabled;
  row.onclick = () => last.open(item);
  const text = el('span', 'rdb-draft-text');
  text.append(el('small', '', conflict ? '時段衝突 · 尚未送出' : '預排佔位 · 尚未送出'), el('span', '', item.title));
  row.append(el('span', 'rdb-t', slot.m), text);
  return row;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function paintCountdown() {
  const b = document.querySelector('#rdBoard .rdb-reload');
  if (!b || last?.reading) return;
  const left = Math.max(0, AUTO_MS - (Date.now() - triedAt)), sec = Math.ceil(left / 1000);
  b.textContent = `↻ 重讀 ${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
  b.style.setProperty('--rd-progress', (left / AUTO_MS * 100) + '%');
}

// 每 5 分鐘重讀目前檢視的那一天。送出、換帳號、分轉、任何對話框開著時都不讀，避免打斷確認流程
setInterval(() => {
  if (!last || $('rdBoard').hidden || folded || document.hidden) return;
  paintCountdown();
  if (last.disabled || $('app').inert || document.querySelector('dialog[open]')) return;
  if (Date.now() - triedAt < AUTO_MS) return;
  triedAt = Date.now();
  last.reload();
}, 1000);
