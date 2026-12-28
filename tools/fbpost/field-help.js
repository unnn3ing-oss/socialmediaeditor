// 欄位說明（工作手冊的編輯中查閱）：新增發文裡開對話框嵌入手冊，依正在編輯的欄位帶入搜尋詞。
//   權限、搜尋、閱讀都由手冊與後端處理；這裡只管開關。草稿不動，關閉後游標回到原欄位。
//   手冊 iframe 每次開啟才建立、關閉就移除；登入狀態一有變化就關閉，受限內容不留在頁面上。
//   網站外殼裡、有手冊權限才出現；外掛側邊欄（panel.html）不顯示。
const FIELDS = { link: '網址', title: '標題', msg: '內文', lead: '留言' };

export function initFieldHelp() {
  const $ = (id) => document.getElementById(id);
  const btn = $('helpBtn'), dlg = $('helpDlg'), body = $('helpBody');
  let shell = null;
  try {
    const inPanel = window.parent.location.pathname.endsWith('/panel.html');
    if (!inPanel && !document.documentElement.classList.contains('is-side')) shell = window.parent.tbxShell || null;
  } catch { shell = null; }
  if (!shell || !shell.onCompany) return;

  let last = null;   // 最後編輯的欄位（元素）
  const keyOf = (el) => (el && el.id && Object.hasOwn(FIELDS, el.id) ? el.id : '');
  $('tab-new').addEventListener('focusin', (e) => { if (keyOf(e.target)) last = e.target; });

  const who = (c) => (c && c.unlocked && !(c.hide || []).includes('handbook') && c.staff ? c.staff.id : '');   // 手冊要員工身分
  let openedBy = '';
  const paint = (c) => {
    btn.hidden = !who(c);
    if (dlg.open && who(c) !== openedBy) { body.replaceChildren(); dlg.close(); }   // 內容當下就移除，不等 close 事件
  };

  function show(key) {
    for (const b of $('helpSeg').children) b.setAttribute('aria-pressed', String(b.dataset.help === key));
    const frame = document.createElement('iframe');
    frame.title = '工作手冊';
    frame.src = `../handbook/index.html?q=${encodeURIComponent(FIELDS[key])}`;
    frame.addEventListener('load', () => {
      // 焦點在手冊裡時，Esc 也要能關；手冊自己的分類抽屜開著就先讓它收
      const doc = frame.contentDocument;
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !doc.getElementById('nav')?.classList.contains('open')) { e.preventDefault(); dlg.close(); }
      }, true);
    });
    body.replaceChildren(frame);
  }

  btn.addEventListener('click', () => {
    openedBy = who(shell.company());
    if (!openedBy) return;
    show(keyOf(last) || 'title');
    dlg.showModal();
  });
  $('helpSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-help]'); if (b) show(b.dataset.help); });
  $('helpClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => {
    body.replaceChildren();
    if (last && last.offsetParent) last.focus({ preventScroll: true }); else if (!btn.hidden) btn.focus();
  });
  // 手冊裡的「登入」是送給上一層（這一頁）：關掉對話框再轉給外殼
  window.addEventListener('tbx:company-login', (e) => {
    dlg.close();
    window.parent.dispatchEvent(new window.parent.CustomEvent('tbx:company-login', { detail: e.detail }));
  });
  shell.onCompany(paint);
  paint(shell.company());
}
