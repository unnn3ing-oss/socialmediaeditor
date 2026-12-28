// 新增發文彈出視窗：× 或 Esc 關閉，內容保留（只是隱藏），下次打開還在
// beforeOpen：第一次開啟前要先等的載入（按鈕顯示「載入中…」）；視窗開著時背景設 inert，Tab 不會跑到背景，焦點落在文章網址
import { $, errText } from './util.js';
import { busy as fxBusy, idle as fxIdle } from '../../ui/fx.js';

// 寬版（html.wide，滿版三欄，wide.js）：新增發文是中欄的一般區塊，常駐、不是遮罩彈窗——
//   不設背景 inert、不鎖捲動、Esc／close() 不關閉；onOpen 只在進入寬版的第一次載入時做；
//   進出寬版用 enterWide()／leaveWide()（離開寬版＝變回彈窗，內容保留，× 可關）
export function createDialog({ beforeOpen, onOpen, onClose } = {}) {
  const veil = $('postDlg'), btn = $('newBtn'), root = document.documentElement;
  const wide = () => root.classList.contains('wide');
  const bg = () => document.querySelectorAll('main.fp, main.off');
  let wideDone = false;   // 這一次寬版的 onOpen 已做過
  const open = () => {
    veil.hidden = false;
    const link = $('link');
    if (wide()) {
      // 常駐：只有第一次載入做 onOpen（收背景送出清單、擺即時狀態…）；再發一次／幫直出帶入後只把焦點給網址
      link.focus({ preventScroll: true });
      if (!wideDone) { wideDone = true; if (onOpen) onOpen(); }
      return;
    }
    document.body.classList.add('no-scroll');
    for (const el of bg()) el.inert = true;
    link.focus(); link.scrollIntoView({ block: 'nearest' });
    if (onOpen) onOpen();
  };
  const close = () => {
    if (wide()) return;   // 寬版常駐，不關
    veil.hidden = true; document.body.classList.remove('no-scroll');
    for (const el of bg()) el.inert = false;
    btn.focus();
    if (onClose) onClose();
  };
  // 窄版（單欄）文章網址放最上面（預覽圖之前）；電腦版兩欄放回右欄最上面。搬移元素，內容不會不見
  const mq = matchMedia('(max-width: 820px)');
  const placeLink = () => {
    const box = document.querySelector('.link-box'), compose = document.querySelector('.compose');
    const hadFocus = document.activeElement === $('link');   // 搬動 DOM 會失焦，搬完補回
    if (document.documentElement.classList.contains('is-side')) { if (box.parentElement !== compose.parentElement) compose.parentElement.prepend(box); }
    else if (mq.matches) { if (box.parentElement !== $('tab-new')) $('tab-new').append(box); }   // 手機：網址是底部輸入卡片（mnew.js），放在有捲動漸層遮罩的 .post-body 外面才不會被漸層蓋住
    else if (box.parentElement !== compose.querySelector('.right')) compose.querySelector('.right').prepend(box);
    // 「今日 RD」：網頁版放模式列分隔線下方整列（橫跨圖片預覽與文章網址），側邊欄放文章網址上面；手機由 mnew.js 放
    // （放標題列會跟模式列搶寬度，比對中整排左右跳）
    if (document.documentElement.classList.contains('is-side')) box.before($('rdCheck'));
    else if (!mq.matches) compose.before($('rdCheck'));
    if (hadFocus && document.activeElement !== $('link')) $('link').focus();
  };
  placeLink(); mq.addEventListener('change', placeLink);
  // 網頁版：左欄預覽縮放到「扣掉按鈕列、色票後剩下的高度」，最小尺寸（13 吋 MacBook）不用捲就看得到全部
  const fitPreview = () => {
    const left = document.querySelector('.compose > .left');
    const area = $('imgArea').offsetHeight ? $('imgArea') : $('noImg'), view = area === $('imgArea') ? $('cvWrap') : $('bgPrev');
    if (document.documentElement.classList.contains('is-side') || mq.matches) return left.style.removeProperty('--fit');
    if (!view.offsetHeight) return;
    const pad = getComputedStyle(left);
    // T寶／馬賽克面板打開時不算（不然預覽會縮到很小、貼圖難放），讓左欄捲動
    const used = area.getBoundingClientRect().bottom - left.getBoundingClientRect().top + left.scrollTop + parseFloat(pad.paddingBottom);
    const rest = used - view.offsetHeight - $('fxBar').offsetHeight;
    left.style.setProperty('--fit', `${Math.max(150, Math.floor(left.clientHeight - rest))}px`);
  };
  const fitWatch = new ResizeObserver(() => requestAnimationFrame(fitPreview));
  for (const el of [document.querySelector('.compose > .left'), $('imgArea'), $('noImg'), $('rdCheck')]) fitWatch.observe(el);
  // Move only the toolbar into the preview header, leaving its editor in the existing DOM.
  function useWideImageToolbar() {
    if (root.classList.contains('is-side')) return;
    const bar = $('sideImageBar');
    bar.hidden = false;
    bar.insertBefore($('fxBtn'), $('sideAddPhoto'));
    $('fxBtn').after($('splitBtn'));
  }
  function useCommentPreview() {
    if (root.classList.contains('comment-bubbles')) return;
    root.classList.add('comment-bubbles');
    $('leadBubbleHead').hidden = false;
    $('leadAvatar').hidden = false;
    $('leadPreviewMeta').hidden = false;
    const actions = $('leadPreviewActions');
    actions.hidden = false;
    $('leadPreviewMeta').closest('.lead-preview-row').after($('extras'), $('warnBox'), $('npNote'), actions);
    actions.append($('addComment'), $('warnBtn').closest('.warn-anchor'));
    $('lead').placeholder = '看更多新聞內容';
    $('leadLabel').textContent = '留言預覽';
    const editHint = document.createElement('small');
    editHint.textContent = '可直接編輯';
    $('leadLabel').append(editHint);
    $('warnBtn').textContent = '警語';
    $('addComment').textContent = '＋ 新增留言';
  }
  // 外掛側邊欄：「＋ 新增發文」搬到「已排程／已發佈」右邊；不能檢視列表（卡片隱藏）時放回標題列
  if (document.documentElement.classList.contains('is-side')) {
    const post = document.querySelector('.post-body');
    post.querySelector(':scope > .link-box').after($('modeSeg'));
    $('sideRawMode').hidden = false;
    $('sideImageBar').hidden = false;
    $('sideImageBar').insertBefore($('fxBtn'), $('sideAddPhoto'));
    $('fxBtn').after($('splitBtn'));
    $('sideImageBar').append($('fxBar'));
    const closeFx = () => {
      $('fxBar').hidden = true;
      $('fxBtn').setAttribute('aria-expanded', 'false');
    };
    document.addEventListener('pointerdown', (event) => {
      if (!$('sideImageBar').contains(event.target)) closeFx();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !$('fxBar').hidden) {
        event.preventDefault();
        closeFx();
        $('fxBtn').focus();
      }
    });
    useCommentPreview();
    const app = $('fbpostApp'), row = $('tabsRow'), head = document.querySelector('.fp-head');
    const placeNew = () => {
      const want = app.classList.contains('no-view') ? head : row;
      if (btn.parentElement !== want) want.append(btn);
    };
    placeNew();
    new MutationObserver(placeNew).observe(app, { attributes: true, attributeFilter: ['class'] });
  }
  let busy = false;
  btn.addEventListener('click', async () => {
    if (busy) return;
    if (beforeOpen) {
      busy = true; const label = btn.textContent; fxBusy(btn, '載入中');
      try { await beforeOpen(); }
      catch (e) { fxIdle(btn, label); busy = false; $('pagesState').textContent = '載入新增發文失敗：' + errText(e); return; }
      fxIdle(btn, label); busy = false;
    }
    open();
  });
  // 進入寬版：先把彈窗狀態收乾淨（inert、鎖捲動），載入新增發文期間中欄顯示骨架，載完才顯示內容
  async function enterWide() {
    document.body.classList.remove('no-scroll');
    for (const el of bg()) el.inert = false;
    wideDone = false;
    veil.hidden = false;
    root.classList.add('wide-loading');
    try { if (beforeOpen) await beforeOpen(); }
    catch (e) { $('pagesState').textContent = '載入新增發文失敗：' + errText(e); }
    root.classList.remove('wide-loading');
    if (wide()) open();   // 載入期間又離開寬版就不開
  }
  // 離開寬版（變窄、變側邊欄）：正在看的新增發文（內容都在）變回彈窗，× 可關；還在載入就先收起來
  //   不呼叫 onClose／onOpen：那是「關掉彈窗後回列表刷新」「開窗時收背景清單」，這裡只是版面換了
  function leaveWide() {
    const loading = root.classList.contains('wide-loading');
    root.classList.remove('wide-loading');
    wideDone = false;
    if (loading || veil.hidden) { veil.hidden = true; return; }
    document.body.classList.add('no-scroll');
    for (const el of bg()) el.inert = true;
  }
  $('dlgClose').addEventListener('click', close);
  // Esc：排程時間小視窗或確認對話開著時由它們自己處理
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key !== 'Escape' || veil.hidden || wide() || !$('timePop').hidden || !$('tpMenu').hidden || !$('bgqPop').hidden || document.querySelector('#tbxConfirm[open]') || $('dutyDlg').open || $('helpDlg').open) return;
    close();
  });
  return { open, close, enterWide, leaveWide, useCommentPreview, useWideImageToolbar, isOpen: () => !veil.hidden };
}
