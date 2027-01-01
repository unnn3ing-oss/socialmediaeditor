// 排程發布：各模組共用的小工具（時間格式、錯誤文字、確認對話、留言狀態文字）
import { platformSvg } from '../../ui/platformicon.js';
import { askConfirm } from '../../ui/confirm.js';
export const $ = (id) => document.getElementById(id);
export const MIN_S = 10 * 60, MAX_S = 30 * 24 * 3600;   // 排程：10 分鐘～30 天

const pad = (n) => String(n).padStart(2, '0');
export const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fmt = (ms) => { if (!Number.isFinite(ms)) return '時間不明'; const d = new Date(ms); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const errText = (e) => (e && e.message) || '失敗';
export const bounds = () => { const n = Date.now(); return { min: toLocalInput(n + MIN_S * 1000), max: toLocalInput(n + MAX_S * 1000) }; };
export const inRange = (at) => { const n = Math.floor(Date.now() / 1000); return Number.isFinite(at) && at >= n + MIN_S && at <= n + MAX_S; };

export const COMMENT = { done: '已留言', queued: '幾秒內自動留言', armed: '排程後補留言', retry: '第 1 則稍後重試', pending: '等待補留言', posting: '等待補留言', none: '不留言', failed: '留言失敗', canceled: '已取消', retrying: '重新留言中' };
// 貼文還沒發布（等發布中／遲遲未發布）：不是留言失敗，提醒文字不寫「第 N 則留言失敗」（2026-12-01）
export const postWait = (error) => /^貼文(尚未|還沒|遲遲未)發布/.test(String(error || ''));
// 即時狀態／清單的一行：「粉專｜第 N 則留言失敗：原因」或「粉專｜貼文尚未發布，發布後會補留言」
export const alertLine = (x) => (postWait(x.error) ? `${x.pageName}｜${x.error}` : `${x.pageName}｜第 ${x.seq} 則留言${x.failed ? '失敗' : '重試中'}${x.error ? '：' + x.error : ''}`);
export const commentState = (c) => {
  if (!c) return '';
  if (typeof c === 'string') return '留言：' + (COMMENT[c] || c);
  // 失敗提醒（後端 alert）：第 N 則失敗／重試中，附原因
  if (c.alert && postWait(c.error)) return '留言：' + c.error;
  if (c.alert) return '留言：' + (c.failed ? '留言失敗' : '留言重試中') + '（第 ' + c.seq + ' 則' + (c.error ? '：' + c.error : '') + '）';
  const hid = c.preview === 'tried' ? '．第 1 則已試移除預覽' : c.preview === 'failed' ? '．第 1 則移除預覽失敗' : '';
  return '留言：' + (COMMENT[c.status] || c.status || '') + (c.error ? '（' + c.error + '）' : '') + hid;
};

export function say(id, text, bad) { $(id).textContent = text; $(id).classList.toggle('bad', !!bad); }

// opts：{ yes, no, danger }＝按鈕文字（預設 確定／返回）與「確定」用紅色
// 確認框：全站共用的 ui/confirm.js（Esc／點背景＝取消；danger＝紅色確定鈕、預設焦點在「先不要」）
export function confirmBox(title, body, opts = {}) {
  return askConfirm({ title, message: body, okText: opts.yes || '確定', cancelText: opts.no || '返回', danger: !!opts.danger });
}

// 分段切換鈕（隱藏切換用）：buttons 有 data-<key>；回傳 set(value)
export function segmented(root, key, onPick) {
  const set = (v) => {
    for (const b of root.querySelectorAll(`[data-${key}]`)) {
      const on = b.dataset[key] === v;
      b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    }
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest(`[data-${key}]`); if (!b || b.disabled) return;
    set(b.dataset[key]); onPick(b.dataset[key]);
  });
  return set;
}

// 複製文字：先用 clipboard API，不行（iframe、權限）退回舊方式；回傳是否成功
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 退回舊方式 */ }
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;left:-9999px';
  (document.querySelector('dialog[open]') || document.body).append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  t.remove();
  return ok;
}

// 貼文開頭的空白行（帶入時留給小編文，沒填就不送）
export const stripLead = (t) => String(t).replace(/^(?:[ \t\u3000]*\n)+/, '');

// 一列左右滑（選色列、粉專列）：滾輪上下 → 左右捲；左右還有東西時邊緣淡出（.fade-l／.fade-r）；鍵盤焦點移到看不到的項目會自動捲過去
export function hscroll(el) {
  const sync = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('fade-l', max > 2 && el.scrollLeft > 2);
    el.classList.toggle('fade-r', max > 2 && el.scrollLeft < max - 2);
  };
  const reveal = (child) => {
    if (!child || !el.clientWidth) return;
    const l = child.offsetLeft - el.offsetLeft, r = l + child.offsetWidth;
    if (l < el.scrollLeft) el.scrollLeft = Math.max(0, l - 32);
    else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth + 32;   // 多留過淡出寬度（28px），選到的不會被淡掉
    sync();
  };
  el.addEventListener('scroll', sync, { passive: true });
  el.addEventListener('wheel', (e) => {
    if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); el.scrollLeft += e.deltaY;
  }, { passive: false });
  el.addEventListener('focusin', (e) => { const c = [...el.children].find((x) => x.contains(e.target)); reveal(c); });
  new ResizeObserver(sync).observe(el);
  new MutationObserver(sync).observe(el, { childList: true });
  sync();
  return { sync, reveal };
}

// Threads 文字長度：上限 500，emoji 以 UTF-8 位元組計（官方文件），其他字元算 1（後端 threadsLen 同規則）
export const TH_MAX = 500;
export function threadsLen(text) {
  let n = 0;
  for (const ch of String(text || '')) n += /\p{Extended_Pictographic}/u.test(ch) ? new TextEncoder().encode(ch).length : 1;
  return n;
}

// 勾選項目（發布膠囊、值班視窗）的名稱：Threads 帳號只寫管理後台的簡稱，前面放 Threads icon 和同名粉專分開。
// 其他地方（訊息、發文紀錄）仍用 short「〇〇 Threads」。
export function accountName(p) {
  const s = document.createElement('span'); s.className = 'acct';
  if (!p.threads) { s.textContent = p.short; return s; }
  const ic = document.createElement('span'); ic.className = 'acct-th'; ic.title = 'Threads';
  ic.setAttribute('role', 'img'); ic.setAttribute('aria-label', 'Threads');
  ic.append(platformSvg('th'));
  s.append(ic, p.name);
  return s;
}
