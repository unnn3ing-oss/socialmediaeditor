// 通知中心：成功訊息用 toast（幾秒就消失）；錯誤或有問題的事用 problem() 放進這裡，
// 不會自動消失（要手動按 ✕ 關閉，或放滿一天自動清掉；存在 localStorage，重新整理仍在），新的往下接（面板貼著送出列、往上長），右下角鈴鐺顯示數量，點開看全部。
import { $, timeStr, dateStr } from './util.js';

const KEY = 'tbx.fbvideo.notices';
const DAY = 24 * 3600e3;   // 歷史訊息保留一天，之後自動清除
const items = [];
let seq = 0;
let ui = null;

function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(items.map(({ id, text, at }) => ({ id, text, at })))); } catch { /* 無痕或容量滿：只是不保留歷史 */ }
}
function purge(now = Date.now()) {
  const keep = items.filter((it) => now - it.at < DAY);
  if (keep.length === items.length) return false;
  items.splice(0, items.length, ...keep);
  return true;
}
const whenText = (at) => (dateStr(at) === dateStr(Date.now()) ? timeStr(at) : dateStr(at) + ' ' + timeStr(at));

function paint() {
  if (purge()) save();
  if (!ui) return;
  ui.badge.textContent = String(items.length);
  ui.badge.hidden = !items.length;
  ui.btn.classList.toggle('has-problem', items.length > 0);
  ui.btn.setAttribute('aria-label', items.length ? `通知，${items.length} 則待處理` : '通知');
  ui.count.textContent = items.length ? `（${items.length}）` : '';
  ui.clear.hidden = items.length < 2;
  ui.empty.hidden = items.length > 0;
  ui.list.replaceChildren(...items.map((it) => {
    const li = el('li', 'notice-item');
    li.dataset.id = String(it.id);
    li.append(el('span', 'notice-time', whenText(it.at)), el('span', 'notice-text', it.text));
    if (it.action) {
      const act = el('button', 'btn btn-secondary btn-sm notice-act', it.action.label);
      act.type = 'button';
      act.addEventListener('click', it.action.onClick);
      li.append(act);
    }
    const x = el('button', 'notice-x', '✕');
    x.type = 'button'; x.setAttribute('aria-label', '關閉這則通知');
    x.addEventListener('click', () => dismiss(it.id));
    li.append(x);
    return li;
  }));
  ui.list.scrollTop = ui.list.scrollHeight;
}

function setOpen(open) {
  if (!ui) return;
  ui.panel.hidden = !open;
  ui.btn.setAttribute('aria-expanded', String(open));
}

export function dismiss(id) {
  const at = items.findIndex((it) => it.id === id);
  if (at >= 0) items.splice(at, 1);
  save(); paint();
  if (!items.length) setOpen(false);
}

export function clearProblems() { items.length = 0; save(); paint(); setOpen(false); }
export const problemCount = () => items.length;

// 有問題：加進通知中心並展開面板（同一句話已經在裡面就不重複加）
export function problem(text, action = null) {
  const msg = String(text || '').trim();
  if (!msg) return;
  if (items.some((it) => it.text === msg)) { setOpen(true); return; }
  items.push({ id: ++seq, text: msg, action, at: Date.now() });
  save(); paint();
  setOpen(true);
}

export function initNotices() {
  const btn = $('noticeBtn'), panel = $('noticePanel');
  ui = { btn, panel, badge: $('noticeBadge'), list: $('noticeList'), empty: $('noticeEmpty'), count: $('noticeCount'), clear: $('noticeClear') };
  btn.addEventListener('click', () => setOpen(panel.hidden));
  $('noticeClose').addEventListener('click', () => { setOpen(false); btn.focus(); });
  ui.clear.addEventListener('click', clearProblems);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setOpen(false); btn.focus(); } });
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (Array.isArray(saved)) for (const it of saved) if (it && typeof it.text === 'string' && Number.isFinite(it.at)) items.push({ id: ++seq, text: it.text, at: it.at, action: null });
  } catch { /* 壞掉的紀錄直接略過 */ }
  paint();
  setInterval(() => { if (purge()) { save(); paint(); } }, 60e3);
}
