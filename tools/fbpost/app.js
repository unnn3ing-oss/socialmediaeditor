// 排程發布（測試版，只給管理員）：只負責組裝各模組與切換分頁。
//   做圖相關模組第一次開視窗才動態載入（開頁請求數少）。
//   進入是已排程／已發佈（manage.js）；「＋ 新增發文」開彈出視窗（dialog.js），裡面是 compose.js 做圖＋帶入、
//   targets.js 粉專膠囊＋timepop.js 排程時間、rd.js 排入 RD、send.js 送出；time.js、slug.js、rules.js 是純規則，util.js 共用小工具
// 工具內切換一律用 hidden，不重建畫面。
import { tb } from '../../sdk/toolbox.js';
import { readCompany } from '../../sdk/api.js';
import { setRdPages, setRdThreads, isNewsPage } from '../../sdk/rdnames.js';
import { rovingTabs } from '../../ui/tabs.js';
import { $, errText, confirmBox, say } from './util.js';
import * as fx from '../../ui/fx.js';
import { createManage } from './manage.js';
import { initConnPill } from '../../ui/connpill.js';
import { createSteps } from './steps.js';
import { initVideoModes } from './video-modes.js';
import { initMobileNew } from './mnew.js';
import { initListBar } from './listbar.js';
import { createDialog } from './dialog.js';
import { createWide } from './wide.js';
import { createDuty } from './duty.js';
import { createReserve } from './reserve.js';
import { createHistory } from './history.js';
import { createLive } from './live.js';
import { createTicker } from './ticker.js';
import { createRdCheck } from './rdcheck.js';
const SYNC_KEY = 'tbx.fbpost.sync';   // 同步發文交接（tools/fbreports/trends.js 寫入）
const SYNC_TTL = 10 * 60 * 1000;
import { createQueue } from './queue.js';
import { createBgqUI } from './bgq.js';

tb.init('fbpost');
// 網頁版滿版三欄（wide.js）：掛點 window.fbpostWide；有新增發文權限（/fb/me 讀完）才進寬版
const wide = createWide();

function showTab(name) {
  for (const t of $('tabs').querySelectorAll('[data-tab]')) {
    const on = t.dataset.tab === name; t.classList.toggle('is-on', on); t.setAttribute('aria-selected', String(on));
    $('tab-' + t.dataset.tab).hidden = !on; $('ctl-' + t.dataset.tab).hidden = !on;
  }
  document.dispatchEvent(new CustomEvent('fbpost:tab', { detail: name }));   // manage.js：切到的列表才讀
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab);
});
rovingTabs($('tabs'), { panelPrefix: 'tab-' });   // ←→ 換分頁、面板關聯

// 啟動：有公司憑證才問 /fb/pages；開放／關閉由後端決定（管理頁切換，關閉＝只有管理員密碼能用），403 就維持停用並顯示關閉原因
// 骨架收掉：ok＝能用（顯示列表），否則顯示停用卡片
initConnPill({ pill: $('connPill'), tip: $('connTip'), label: $('connLbl'), state: $('pagesState') });
initListBar();     // 手機列表工具列（≤820px 才顯示，代理原本的篩選鈕）
initVideoModes();
initMobileNew();   // 手機新增發文 ①：網址卡片、左右滑版型、圖片設定圖示鈕
// 停用頁只顯示其中一張卡片
const netDown = (e) => !e || !e.code || /^http_5/.test(e.code) || e.code === 'bad_response' || e.code === 'misconfigured';
const offOnly = (id) => { for (const b of document.querySelectorAll('#offMain .off-box')) b.hidden = b.id !== id; };
// 沒登入時：外殼（網站或外掛側邊欄）登入成功就重新整理工具，直接進可用畫面
function reloadOnLogin() {
  // 15 秒內只重新整理一次：外殼說已登入、工具自己查卻仍未登入時不會一直重整
  const again = () => { try { const k = 'tbx.loginReload', t = Number(sessionStorage.getItem(k)) || 0; if (Date.now() - t < 15000) return false; sessionStorage.setItem(k, String(Date.now())); } catch { /* 讀不到照樣重整 */ } return true; };
  try {
    const shell = window.parent.tbxShell;
    if (!shell) return;
    const onLogin = (c) => { if (c?.unlocked && again()) location.reload(); };
    shell.onCompany(onLogin);
    onLogin(shell.company()); // 網站可能已在這次未登入請求回來前完成登入
  } catch { /* 單獨開啟時沒有外殼 */ }
}
const booted = (ok) => { $('bootSk').hidden = true; if (!ok) $('offMain').hidden = false; };
(async () => {
  let st;
  // 本機已有登入憑證就先同時送出 /fb/pages 與 /fb/me（同數據報表），不必等前一個回來才送下一個。
  //   判斷順序不變：仍然先看 /auth/status，再看 /fb/pages；沒憑證（沒登入）時不多送，免得白打 401。
  let earlyPages = null, earlyMe = null;
  try {
    if (readCompany(localStorage)) {
      earlyPages = tb.api.call('/fb/pages'); earlyPages.catch(() => {});
      earlyMe = tb.api.call('/fb/me'); earlyMe.catch(() => {});
    }
  } catch { /* 讀不到 localStorage 就走原本的順序 */ }
  // 連不上後端、沒登入：各自顯示專屬卡片，不顯示「功能停用」（免得以為被關閉）
  //   沒登入或憑證失效時後端回 401（unauthorized）會丟例外，要和連不上（沒有錯誤碼、5xx、回應格式不對）分開
  try { st = await tb.api.call('/auth/status'); } catch (e) {
    if (netDown(e)) { offOnly('netFail'); $('netFailBtn').onclick = () => location.reload(); booted(false); return; }
    st = null;
  }
  if (!st || !st.company) { offOnly('needLogin'); $('needLoginBtn').onclick = () => tb.company.login(); reloadOnLogin(); booted(false); return; }
  let pages;
  try { pages = await (earlyPages || tb.api.call('/fb/pages')); } catch (e) {
    // 關閉中：有填關閉原因才顯示；其他（token 過期、沒設定、沒有粉專）把錯誤原因顯示出來
    // 自行註冊、還沒指派權限組：專屬頁面「尚未開通」（不顯示功能停用）
    if (e && e.code === 'fb_self_pending') {
      document.querySelector('#offMain .off-box:not(#selfPend)').hidden = true;
      $('selfPend').hidden = false;
      $('selfPendBtn').onclick = () => location.reload();
      booted(false); return;
    }
    if (e && e.code === 'fb_need_staff') {   // 舊版憑證沒有員工編號：請重新用員工編號登入
      $('needStaff').hidden = false;
      $('needStaffBtn').onclick = () => tb.company.login();
      booted(false); return;
    }
    const why = e && e.code === 'fb_forbidden' ? ((e.detail && e.detail.reason) || '') : errText(e);
    if (why) { $('offReason').textContent = '原因：' + why; $('offReason').hidden = false; }
    booted(false); return;
  }
  // 已開放給公司帳號就不顯示「測試模式」標籤（讀不到維持顯示）
  tb.api.call('/fb/access').then((a) => {
    if (a && a.mode === 'company') for (const el of document.querySelectorAll('.test-pill')) el.hidden = true;
  }).catch(() => {});
  // 依權限顯示：讀不到 /fb/me 就當全部都有（後端仍會擋）；之後才問值班粉專（沒有發文權限不問）
  let canPost = true;
  let ticker = null, tickAllow = null;   // null＝/fb/me 還沒回來（先不顯示）；讀不到 /fb/me 視為有權限   // 頁首「社群即時」（建好前先記權限）
  let fbAdmin = false, setAdminHook = null;   // 系統管理者：列表影片多「探測：限台灣」（manage 建好前先記著）
  (earlyMe || tb.api.call('/fb/me')).then((me) => {
    if (!me) return;
    const perms = me.admin ? ['view', 'post', 'edit', 'delete'] : (me.perms || []);
    canPost = perms.includes('post');
    tickAllow = me.admin === true || perms.includes('ticker');
    if (ticker) { ticker.allow(tickAllow); ticker.refresh(); }
    const app = $('fbpostApp');
    for (const k of ['view', 'post', 'edit', 'delete']) app.classList.toggle('no-' + k, !perms.includes(k));
    $('noView').hidden = perms.includes('view');
    fbAdmin = me.admin === true; if (setAdminHook) setAdminHook(fbAdmin);
    const who = me.admin ? '管理員' : [me.name, me.group].filter(Boolean).join('．');
    if (who) { $('whoAmI').textContent = who; $('whoAmI').hidden = false; }
    // 實驗功能「第一則留言移除連結預覽」：管理頁開啟且這個人適用才顯示（勾選只對這一次送出有效）
    $('npChk').hidden = !me.noPreview || document.documentElement.classList.contains('is-side');
    if (me.tokenWarn && me.tokenWarn.text) { const w = $('tokWarn'); w.textContent = me.tokenWarn.text; w.classList.toggle('bad', me.tokenWarn.level === 'bad'); w.hidden = false; }
  }).catch(() => {}).then(() => {
    if (tickAllow === null) tickAllow = true;
    if (ticker) ticker.allow(tickAllow);
    wide.setCanPost(canPost); if ($('fbpostApp').hidden) reveal();
    $('dutyBtn').hidden = !canPost;
    $('rsvBtn').hidden = !canPost;
    // 先讀 Threads 帳號（值班視窗要列出），再檢查值班；有檢視權限才自動讀列表，還得先選值班粉專（值班視窗開著）就等選完再讀
    const canView = !$('fbpostApp').classList.contains('no-view');
    (canPost || canView ? thLoad() : Promise.resolve()).then(() => {
      duty.check();
      manage.allowView(!$('fbpostApp').classList.contains('no-view'), $('dutyDlg').open);
    });
  });
  // 網頁版（可能進滿版三欄）先等 /fb/me 判斷權限再顯示，不先閃一下舊版面；外掛側邊欄與手機照舊馬上顯示
  const reveal = () => { booted(true); $('fbpostApp').hidden = false; };
  if (!wide.maybe()) reveal();
  $('noPreview').addEventListener('change', () => { $('npNote').hidden = !$('noPreview').checked; });
  // 列表頁只載 manage／dialog；做圖、粉專膠囊、送出、素材、活動留言等到第一次按「＋ 新增發文」才載入（只載一次，之後內容保留）
  let thList = [], thRaw = [], thP = null;   // Threads 帳號（值班視窗可選；管理頁連結過才有）
  setRdPages(pages);
  let currentPages = pages, targets = null, loading = null, composer = null, sender = null, steps = null;
  const history = createHistory();
  const duty = createDuty({ pages: () => currentPages, threads: () => thList, canAsk: () => canPost, onChange: () => { if (targets) targets.applyDefaults(); manage.dutyChanged(); if (rdBoard?.follow) rdBoard.follow(); syncTicker(); } });
  // 頁首「社群即時」：值班粉專含「新聞」才顯示；點一篇文章帶到新增發文（pickArticle）
  createRdCheck({ tb, canRead: () => canPost });   // 新增發文標題列「今日 RD」
  ticker = createTicker({ tb, onPick: (it) => pickArticle(it), canPick: () => canPost });
  if (tickAllow !== null) ticker.allow(tickAllow);
  createReserve({ tb, shiftKey: () => duty.shift(), sections: () => [...new Set(duty.ids().map((id) => (currentPages.find((p) => p.id === id) || {}).rd).filter(Boolean))] });
  const syncTicker = () => ticker.setDuty(duty.ids().some((id) => isNewsPage(currentPages.find((p) => p.id === id), currentPages)));
  const thLoad = () => thP || (thP = tb.api.call('/fb/threads/accounts')
    .then((l) => { thRaw = (Array.isArray(l) ? l : []).filter((x) => !x.broken); setRdThreads(thRaw); thList = thRaw.map((x) => ({ id: 'th:' + x.id, short: `${x.short} Threads`, name: x.short })); duty.paint(); manage.setThreads(thRaw); return thRaw; })
    .catch(() => []));
  const ensureCompose = () => loading || (loading = (async () => {
    const [{ loadComposeAssets }, { createComposer }, { createTargets }, { createSender }, { createTimePop }, { createRd }, { createComments }] =
      await Promise.all([import('../../ui/compose/assets.js'), import('./compose.js'), import('./targets.js'), import('./send.js'),
        import('./timepop.js'), import('./rd.js'), import('./comments.js')]);
    if (wide.isWide()) dialog.useCommentPreview();
    composer = createComposer({ tb, assets: await loadComposeAssets(tb), onState: () => {
      if (sender) sender.updateButton();
      document.dispatchEvent(new Event('fbpost:draft-change'));
    } });
    targets = createTargets({ timePop: createTimePop(), onChange: () => {
      if (sender) sender.updateButton();
      document.dispatchEvent(new Event('fbpost:targets-change'));
      if (!document.documentElement.classList.contains('comment-bubbles')) return;
      const selected = $('pages').querySelector('.chip.on:not([data-page^="th:"])') || $('pages').querySelector('.chip:not([data-page^="th:"])');
      const short = selected && targets.shortOf(selected.dataset.page);
      $('leadBubbleHead').textContent = short ? (short.endsWith('粉專') ? short : short + '粉專') : '第一則留言';
    }, defaults: () => duty.allIds() });
    sender = createSender({ tb, composer, targets, rd: createRd({ tb }), comments: createComments({ tb }), history, queue,
      onRestored: () => { if (!dialog.isOpen || !dialog.isOpen()) dialog.open(); } });
    steps = createSteps({ composer, sender, dialog });   // 手機：① 編輯 → ② 選粉專＋RD
    targets.setPages(currentPages);
    // Threads 帳號（管理頁連結過才有；讀不到就不出現）
    if (canPost) thLoad().then((l) => { if (l.length) targets.setThreads(l); });
  })().catch((e) => { loading = null; throw e; }));
  // 留言失敗：回到列表就切到「已發佈」並讀出錯誤（最新一則失敗的粉專）；外掛側邊欄另有即時狀態燈
  const goFailed = (items) => { if (!items.length || !$('tab-pub')) return; manage.showPub(items[0].page); showTab('pub'); };   // 先換粉專再切分頁：不先讀舊粉專
  // 即時狀態放哪：外掛側邊欄＝列表頁「已連線」右邊（新增發文打開時搬到新增發文標題列）；網頁＝列表頁頂端「● 已連線」右邊（已連線也移到右側）
  function placeLive() {
    const lw = $('liveState').parentElement, cw = $('connPill').parentElement;
    if (document.documentElement.classList.contains('is-side')) {
      // 標題列：排程發布｜值班｜已連線｜即時狀態；新增發文打開時即時狀態搬到新增發文標題列
      const duty = $('dutyBtn'); if (duty.nextElementSibling !== cw) duty.after(cw);
      let open = false; try { open = dialog.isOpen(); } catch { /* 第一次擺放時 dialog 還沒建立＝關著 */ }
      if (open) { const host = $('bgqWrap'); if (lw.nextElementSibling !== host) host.before(lw); }
      else if (cw.nextElementSibling !== lw) cw.after(lw);
    } else {
      const nb = $('newBtn');
      if (cw.nextElementSibling !== lw) nb.before(cw, lw);
      if (lw.nextElementSibling !== nb) nb.before(lw);
    }
  }
  placeLive();
  const live = createLive({ tb, onClick: (items) => { if (!wide.isWide() && dialog.isOpen && dialog.isOpen()) dialog.close(); else { wide.openDrawer('r'); goFailed(items); } },
    onQueueClick: () => bgq.toggle($('liveState')) });
  // 背景送出佇列：開頁面先讀回上次沒送完的；送出中／等待中關分頁要提醒
  const queue = createQueue({ onChange: () => {
    bgq.render();
    const c = queue.counts();
    if (tb.busy) tb.busy(c.active ? `還有 ${c.active} 則發文在背景送出，關掉會中斷` : null);
  } });
  const bgq = createBgqUI({ queue, shortOf: (id) => (targets ? targets.shortOf(id) : ((currentPages.find((p) => p.id === id) || {}).short || id)), live,
    onRestore: async (j) => { await ensureCompose(); await sender.restoreJob(j); },
    onRetry: async (j) => { await ensureCompose(); return sender.retryJob(j); } });
  queue.init().then(async (n) => {
    if (!n) return;
    if (await confirmBox('上次還有發文沒送出', `有 ${n} 則發文在上次關閉前還沒送完，要繼續在背景送出嗎？（已經送出的粉專不會重複發）`, { yes: '繼續送出', no: '先不要' })) {
      try { await ensureCompose(); queue.resume(); } catch (e) { await queue.hold('載入新增發文失敗：' + errText(e)); }
    } else await queue.hold('尚未送出（重新開啟時選擇先不要）');
  });
  // 外掛側邊欄：新增發文標題列的空白放小 Claude。第一次開視窗才載入；視窗關著（跑道寬度 0）、分頁在背景時自己停住，不佔資源
  let buddyStarted = false;
  function startBuddy() {
    if (buddyStarted || !document.documentElement.classList.contains('is-side') || !$('postBuddy')) return;
    buddyStarted = true;
    import('../../ui/buddy.js').then(({ createBuddy }) => { const b = createBuddy($('postBuddy'), { compact: true }); b.attachTyping(document); }).catch(() => { buddyStarted = false; });
  }
  const dialog = createDialog({ beforeOpen: ensureCompose, onOpen: () => { startBuddy(); bgq.close(); placeLive(); if (steps) steps.reset(); live.refresh(); },
    onClose: () => { placeLive(); live.refresh().then(goFailed); } });   // 彈出視窗打開時，貼圖方框由 ResizeObserver 重新量尺寸
  // 寬版：進入＝新增發文常駐中欄（載入時骨架）；離開（變窄、變側邊欄）＝收起來，內容保留
  wide.onChange((on) => { if (on) { dialog.useWideImageToolbar(); dialog.enterWide(); } else { dialog.leaveWide(); placeLive(); } });
  // 寬版左欄 RD 狀態（rdboard.js）：第一次進寬版才建立、讀 RD；預設區段＝值班主要粉專的 RD 區段
  let rdBoard = null;
  const ensureRdBoard = async () => {
    if (rdBoard || !wide.isWide()) return;
    rdBoard = true;
    const { createRdBoard } = await import('./rdboard.js');
    // 值班社群的 RD 區段：臉書粉專優先，其次 Threads 帳號；都沒有區段＝新聞
    const rdOf = (id) => (currentPages.find((p) => p.id === id) || thRaw.find((a) => 'th:' + a.id === id) || {}).rd;
    const defaultPage = () => {
      const all = duty.allIds();
      return [...duty.ids(), ...all.filter((id) => !duty.ids().includes(id))].map(rdOf).find(Boolean) || 'news';
    };
    // 臉書粉專沒有區段、值班又有 Threads：要等 Threads 帳號清單到了才知道區段
    const wait = !duty.ids().some(rdOf) && duty.hasThreads() ? thLoad() : null;
    rdBoard = createRdBoard({ tb, root: $('rdBoardBody'), badge: $('rdRailBadge'), targets: () => targets, mode: () => composer?.mode(), defaultPage, wait });
    manage.setRdBoard(rdBoard);
  };
  wide.onChange((on) => { if (on) ensureRdBoard(); });
  // 再發一次：開新增發文、清空後帶回網址／照片／標題（粉專照值班粉專預勾）；正在編輯的內容先問
  async function resend(rec) {
    try { await ensureCompose(); } catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
    const busy = $('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || composer.snapshot().photo;
    if (busy && !(await confirmBox('要用這則貼文覆蓋嗎？', '新增發文裡已經有內容，重發會清空它（網址、照片、標題、貼文內容、粉專勾選）。'))) return;
    sender.clearAll();
    await composer.restore(rec);
    wide.closeDrawers();
    dialog.open();
  }
  // 頁首「社群即時」點一篇：開新增發文、清空後帶入文章網址（照貼上網址的流程自動帶標題與圖，粉專照值班粉專預勾）；正在編輯的內容先問
  async function pickArticle(it) {
    if (!canPost || !it || !/^https?:\/\//i.test(it.href || '')) return;
    try { await ensureCompose(); } catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
    const busy = $('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || composer.snapshot().photo;
    if (busy && !(await confirmBox('要用這篇文章覆蓋嗎？', '新增發文裡已經有內容，帶入文章會清空它（網址、照片、標題、貼文內容、粉專勾選）。'))) return;
    sender.clearAll();
    wide.closeDrawers();
    dialog.open();
    $('link').value = it.href;
    $('link').dispatchEvent(new Event('input', { bubbles: true }));
    $('link').dispatchEvent(new Event('paste', { bubbles: true }));
  }
  // 外部帶入（熱門新聞庫「立即發布」）：外殼驗證過寄件者（shell/handoff.js）後轉進來 { url, title }。
  // 照 pickArticle 的流程：清空→開新增發文→帶入文章，完成後標題換成帶來的改標。不讀網址參數；只收父層外殼同源送來的訊息。
  async function handoffArticle(url, title) {
    if (!canPost || !/^https:\/\//i.test(url)) return;
    try { await ensureCompose(); } catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
    const busy = $('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || composer.snapshot().photo;
    if (busy && !(await confirmBox('要用熱門新聞庫送來的文章覆蓋嗎？', '新增發文裡已經有內容，帶入文章會清空它（網址、照片、標題、貼文內容、粉專勾選）。'))) return;
    sender.clearAll();
    wide.closeDrawers();
    dialog.open();
    await composer.importUrl(url, title);
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.source !== 'tbx-shell' || d.type !== 'tool-handoff' || typeof d.url !== 'string') return;
    handoffArticle(d.url.trim(), typeof d.title === 'string' ? d.title.replace(/\r\n?/g, '\n').trim().slice(0, 500) : '');
  });
  // 幫直出：讀這則已發佈貼文的文字、圖片、文章連結（後端去 utm），開新增發文帶入；粉專全部不勾
  async function direct(it, page, btn) {
    try { await ensureCompose(); } catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
    const filled = $('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || composer.snapshot().photo;
    if (filled && !(await confirmBox('要用這則貼文覆蓋嗎？', '新增發文裡已經有內容，幫直出會清空它（網址、照片、標題、貼文內容、粉專勾選）。'))) return;
    fx.busy(btn, '讀取中');
    let d;
    try { d = await tb.api.call(`/fb/posts/${encodeURIComponent(it.id)}/source?page=${encodeURIComponent(page)}`); }
    catch (e) { fx.fail(btn, '幫直出'); $('pubHint').textContent = '幫直出失敗：' + errText(e); return; }
    fx.idle(btn, '幫直出');
    const photos = (Array.isArray(d.images) ? d.images : []).filter((x) => x && x.data).map((x) => {
      const bin = atob(x.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type: x.type || 'image/jpeg' });
    });
    const message = String(d.message || '');
    const tl = message.split('\n').map((l) => l.trim()).find((l) => /^【.+】$/.test(l));
    sender.clearAll();
    targets.none();
    const n = await composer.direct({ message, title: tl ? tl.slice(1, -1) : '', link: d.link || '', photos });
    const miss = [];
    if (!d.link) miss.push('找不到文章連結，請自己貼上');
    if (d.imageFailed || n < photos.length) miss.push('有圖片讀取失敗，請自己補上照片');
    wide.closeDrawers();
    say('pullHint', '已帶入已發佈貼文的' + ['貼文內容', n ? `${n} 張圖片` : '', d.link ? '連結' : ''].filter(Boolean).join('、') + '；請勾選要發的粉專' + (miss.length ? '（' + miss.join('；') + '）' : ''), miss.length > 0);
    dialog.open();
  }
  const manage = createManage({ tb, history, onResend: resend, onDirect: direct, getDuty: () => duty.allIds() });
  setAdminHook = (v) => manage.setAdmin(v); manage.setAdmin(fbAdmin);
  const showPages = (list) => { currentPages = list; setRdPages(list); $('pagesState').textContent = `已連線 ${list.length} 個粉專`; if (targets) targets.setPages(list); manage.setPages(list); duty.paint(); syncTicker(); };
  showPages(pages);

  // 同步發文（數據報表「趨勢」）：sessionStorage 交接 {url, pages, at}，10 分鐘內有效、讀完就刪
  let sync = null;
  try { sync = JSON.parse(sessionStorage.getItem(SYNC_KEY) || 'null'); sessionStorage.removeItem(SYNC_KEY); } catch { sync = null; }
  const age = sync ? Date.now() - Number(sync.at) : -1;
  if (canPost && sync && typeof sync.url === 'string' && /^https?:\/\//i.test(sync.url) && age >= -60000 && age < SYNC_TTL) {
    const ids = (Array.isArray(sync.pages) ? sync.pages : []).map(String).filter((id) => currentPages.some((p) => p.id === id));
    (async () => {
      const dd = $('dutyDlg');   // 值班粉專視窗開著：選完再開新增發文
      if (dd && dd.open) await new Promise((r) => dd.addEventListener('close', r, { once: true }));
      try { await ensureCompose(); } catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
      const filled = $('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || composer.snapshot().photo;
      if (filled && !(await confirmBox('要用同步發文覆蓋嗎？', '新增發文裡已經有內容，同步發文會清空它（網址、照片、標題、貼文內容、粉專勾選）。'))) return;
      sender.clearAll();
      targets.only(ids);
      dialog.open();
      $('link').value = sync.url;
      $('link').dispatchEvent(new Event('input', { bubbles: true }));
      $('link').dispatchEvent(new Event('paste', { bubbles: true }));   // 照貼上網址的流程自動帶入標題與圖
    })();
  }

  ensureRdBoard();
  // 通知外殼可以送了（單獨開工具頁時 parent 就是自己，不用通知）
  if (window.parent !== window) { try { window.parent.postMessage({ source: 'tbx-tool', type: 'tool-ready', tool: 'fbpost' }, location.origin); } catch { /* 略過 */ } }
})();
