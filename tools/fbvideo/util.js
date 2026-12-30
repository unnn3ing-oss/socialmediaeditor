// 影片發布：共用小工具（確認視窗、提示、時間格式）
import { askConfirm } from '../../ui/confirm.js';
export const $ = (id) => document.getElementById(id);
export const errText = (e) => (e && e.message) || '失敗';
const pad = (n) => String(n).padStart(2, '0');
export const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fmt = (ms) => { const d = new Date(ms); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const taipeiDateTime = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export const failureTime = (ms) => Number.isFinite(ms) && ms > 0 ? '．失敗時間 ' + taipeiDateTime.format(ms) + '（台灣時間）' : '';
export const dateStr = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const timeStr = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const sizeText = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB');
export const durText = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}` : '');
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const MIN_S = 600;
export const MAX_S = { video: 180 * 86400, reel: 29 * 86400 };
export const rangeText = (kind) => (kind === 'reel' ? 'Reels 排程要在 10 分鐘到 29 天之間' : '影片排程要在 10 分鐘到 6 個月之間');

let toastTimer = 0;
export function toast(text, action = null, ms = 4000) {
  const t = $('toast');
  t.textContent = text; t.hidden = false;
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm toast-act'; b.textContent = action.label;
    b.addEventListener('click', action.onClick);
    t.append(' ', b);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// 確認框：全站共用的 ui/confirm.js；danger＝紅色確定鈕、預設焦點在「先不要」
export function confirmBox(title, body, yes = '確定', opts = {}) {
  return askConfirm({ title, message: body, okText: yes, cancelText: '返回', danger: !!opts.danger });
}

// 分段鈕：按鈕有 data-<key>；回傳 set(value)
export function segmented(root, key, onPick) {
  const set = (v) => {
    for (const b of root.querySelectorAll(`[data-${key}]`)) {
      const on = b.dataset[key] === v;
      b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    }
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest(`[data-${key}]`); if (!b || b.disabled) return;
    if (onPick(b.dataset[key]) !== false) set(b.dataset[key]);
  });
  return set;
}

// YouTube 清單的上傳時間（epoch 秒，只有近似值）：一天內顯示「約 N 小時前」，其餘顯示月／日（今年以外加年）
// 重新整理當下的觀看次數；沒有就回空字串（舊下載助手、直播、YouTube 沒提供）。
export function viewsText(count) {
  if (!Number.isInteger(count) || count < 0) return '';
  const short = (n) => String(Math.floor(n * 10) / 10);
  const value = count >= 1e8 ? short(count / 1e8) + ' 億次' : count >= 1e4 ? short(count / 1e4) + ' 萬次' : count.toLocaleString('en-US') + ' 次';
  return '觀看 ' + value;
}

export function uploadedText(seconds, now = Date.now()) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const diff = now - seconds * 1000;
  if (diff < 0) return '';
  if (diff < 3600e3) return '約 1 小時內';
  if (diff < 86400e3) return '約 ' + Math.floor(diff / 3600e3) + ' 小時前';
  const d = new Date(seconds * 1000), y = new Date(now).getFullYear();
  return (d.getFullYear() === y ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate() + ' 上傳';
}
