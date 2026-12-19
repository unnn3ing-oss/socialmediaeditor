// 全站共用：提醒 toast（取代各工具自刻的底部提醒）與「先做、可復原」
//   樣式在 ui/toast.css（頁面要同時載入）；Token 在 ui/tokens.css（--toast-*、--z-toast），沒載入 tokens 的頁面用 toast.css 內的預設值
//   用法：toast('已複製', { type: 'success' })
//         toast('上傳失敗', { type: 'error', actions: [{ label: '重試', run: retry }] })
//         const u = toastUndo('已清除 6 張照片', { restore, commit, canRestore })   // 清除類：先做，6 秒內可復原
//   時長：成功／資訊 3 秒、警告 5 秒、有動作鈕 6 秒、「復原」依 settings.undoMs（預設 6 秒）、錯誤不自動消失
//   堆疊最多 3 則（超過收掉最舊的）；游標停留或鍵盤聚焦時暫停倒數；Ctrl／⌘＋Z 復原最新一則可復原的提醒
//   規則：只有「瀏覽器本地、能完整還原」的操作才用復原；已送到伺服器的操作（刪除排程貼文等）仍用 ui/confirm.js
//   一般腳本（非模組）可用 window.tbxToast
export const settings = { undoMs: 6000, maxStack: 3, hotkey: true };

const DEFAULT_MS = { success: 3000, info: 3000, warn: 5000 };
const ICON = {
  success: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="8"/><path d="M6.5 10.3l2.4 2.4 4.6-5"/></svg>',
  info: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 6.3v.2"/></svg>',
  warn: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3l8 14H2z"/><path d="M10 8v4M10 14.6v.2"/></svg>',
  error: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="8"/><path d="M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6"/></svg>',
};
const X_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8"/></svg>';

let host = null;
let list = [];
let hotkeyBound = false;

function getHost() {
  if (host && host.isConnected) return host;
  host = document.createElement('div');
  host.className = 'tbx-toast-host';
  document.body.append(host);
  return host;
}

function close(t, reason) {
  if (t.closed) return;
  t.closed = true;
  clearTimeout(t.timer);
  list = list.filter((x) => x !== t);
  if (reason !== 'action' && t.onClose) t.onClose(reason);   // 逾時、手動關掉、被擠掉＝定案
  t.el.classList.remove('in');
  t.el.classList.add('out');
  setTimeout(() => t.el.remove(), 180);
}

function bindHotkey() {
  if (hotkeyBound) return;
  hotkeyBound = true;
  document.addEventListener('keydown', (e) => {
    if (!settings.hotkey || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
    const a = document.activeElement;
    if (a && (/^(input|textarea|select)$/i.test(a.tagName) || a.isContentEditable)) return;   // 輸入框自己的復原優先
    const t = [...list].reverse().find((x) => x.undo);
    if (t) { e.preventDefault(); t.undo(); }
  });
}

// type：success／info／warn／error；actions：[{ label, run, undo? }]（最多 2 顆）；ms：自訂時長（0＝不自動消失）；onClose(reason)：沒按動作鈕就關掉時呼叫
export function toast(text, { type = 'info', actions = [], ms, onClose } = {}) {
  bindHotkey();
  const hasUndo = actions.some((a) => a.undo);
  const dur = ms ?? (hasUndo ? settings.undoMs : type === 'error' ? 0 : actions.length ? 6000 : DEFAULT_MS[type] ?? 3000);
  const el = document.createElement('div');
  el.className = 'tbx-toast t-' + type;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = '<span class="t-ico" aria-hidden="true">' + (ICON[type] || ICON.info) + '</span><span class="t-text"></span><span class="t-acts"></span><button type="button" class="t-x" aria-label="關閉提醒">' + X_ICON + '</button>';
  el.querySelector('.t-text').textContent = text;
  const t = { el, dur, remaining: dur, start: 0, timer: null, paused: false, closed: false, onClose, undo: null, close: (r = 'api') => close(t, r) };
  actions.slice(0, 2).forEach((a) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 't-act'; b.textContent = a.label;
    b.addEventListener('click', () => { if (t.closed) return; try { if (a.run) a.run(); } finally { close(t, 'action'); } });
    el.querySelector('.t-acts').append(b);
    if (a.undo) t.undo = () => b.click();
  });
  el.querySelector('.t-x').addEventListener('click', () => close(t, 'dismiss'));
  if (dur) {
    const bar = document.createElement('i');
    bar.className = 't-bar'; bar.style.animationDuration = dur + 'ms';
    el.append(bar);
  }
  const pause = () => {
    if (!t.dur || t.paused || !t.timer) return;
    clearTimeout(t.timer); t.timer = null; t.remaining -= Date.now() - t.start; t.paused = true; el.classList.add('paused');
  };
  const resume = () => {
    if (!t.dur || !t.paused) return;
    if (el.matches(':hover') || el.contains(document.activeElement)) return;
    t.paused = false; t.start = Date.now(); t.timer = setTimeout(() => close(t, 'timeout'), t.remaining); el.classList.remove('paused');
  };
  el.addEventListener('mouseenter', pause);
  el.addEventListener('mouseleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', () => setTimeout(resume, 0));
  getHost().append(el);
  list.push(t);
  requestAnimationFrame(() => el.classList.add('in'));
  if (dur) { t.start = Date.now(); t.timer = setTimeout(() => close(t, 'timeout'), dur); }
  while (list.length > settings.maxStack) close(list[0], 'evict');
  return t;
}

// 「先做、可復原」：呼叫端已經把畫面清掉，這裡負責倒數與定案。
//   restore()：復原（把清掉前的狀態放回去）；commit()：定案（逾時、手動關掉、被擠掉、或又做了別的清除時，釋放暫存的資源）
//   canRestore()：復原前檢查，回 false 表示使用者已經在清除後加了新內容，不能蓋掉（改成直接定案並提示）
//   回傳 { commitNow }：同一個工具再做下一次清除前先呼叫，前一次直接定案
export function toastUndo(text, { restore, commit, canRestore, type = 'success' } = {}) {
  let done = false;
  const finish = (fn) => { if (done) return false; done = true; if (fn) fn(); return true; };
  const t = toast(text, {
    type,
    actions: [{
      label: '復原', undo: true,
      run() {
        if (canRestore && !canRestore()) { finish(commit); toast('清除後已經有新的內容，無法復原', { type: 'info' }); return; }
        finish(restore);
      },
    }],
    onClose() { finish(commit); },
  });
  return { commitNow() { if (finish(commit)) t.close('flush'); } };
}

if (typeof window !== 'undefined') window.tbxToast = { toast, toastUndo, settings };
