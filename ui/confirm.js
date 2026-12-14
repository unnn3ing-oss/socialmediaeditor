// 全站共用確認框（GLOBAL-01、SETTINGS-04）：取代 window.confirm 與各頁自己做的確認區。
//   askConfirm({ title, message, okText, cancelText, danger }) → Promise<boolean>
//   danger＝不可逆操作：確定鈕紅色、預設焦點在「先不要」；Esc、點背景＝取消。
//   樣式 ui/confirm.css 由本檔自動載入（頁面要先載 ui/tokens.css）。一般腳本可用 window.tbxConfirm。
let dlg = null, resolver = null;

function build() {
  if (!document.querySelector('link[data-tbx-confirm]')) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('./confirm.css', import.meta.url).href;
    l.dataset.tbxConfirm = ''; document.head.append(l);
  }
  dlg = document.createElement('dialog');
  dlg.className = 'tbx-confirm'; dlg.id = 'tbxConfirm';
  dlg.setAttribute('role', 'alertdialog'); dlg.setAttribute('aria-labelledby', 'tbxCfTitle'); dlg.setAttribute('aria-describedby', 'tbxCfMsg');
  dlg.innerHTML = '<h2 id="tbxCfTitle"></h2><p id="tbxCfMsg"></p>'
    + '<div class="tbx-cf-actions"><button type="button" class="btn btn-secondary" id="tbxCfNo"></button>'
    + '<button type="button" class="btn btn-primary" id="tbxCfYes"></button></div>';
  document.body.append(dlg);
  dlg.querySelector('#tbxCfNo').addEventListener('click', () => close(false));
  dlg.querySelector('#tbxCfYes').addEventListener('click', () => close(true));
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
  dlg.addEventListener('click', (e) => { if (e.target !== dlg) return; const r = dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(false); });
}
function close(v) {
  if (dlg.open) dlg.close();
  const r = resolver; resolver = null; if (r) r(v);
}

export function askConfirm({ title = '確定嗎？', message = '', okText = '確定', cancelText = '先不要', danger = false } = {}) {
  if (!dlg) build();
  if (resolver) close(false);
  dlg.querySelector('#tbxCfTitle').textContent = title;
  const m = dlg.querySelector('#tbxCfMsg'); m.textContent = message; m.hidden = !message;
  const yes = dlg.querySelector('#tbxCfYes'), no = dlg.querySelector('#tbxCfNo');
  yes.textContent = okText; no.textContent = cancelText;
  yes.classList.toggle('tbx-cf-danger', !!danger);
  dlg.showModal();
  (danger ? no : yes).focus();
  return new Promise((res) => { resolver = res; });
}
if (typeof window !== 'undefined') window.tbxConfirm = askConfirm;   // Node 單元測試 import 到 util 時沒有 window
