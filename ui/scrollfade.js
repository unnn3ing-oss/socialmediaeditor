// 捲動提示（見 ui/scrollfade.css）：載入後自動處理頁面上所有 .sf 元素，之後新加進來的 .sf 也會處理。
// 只量尺寸、寫 CSS 變數與 data 屬性，不改內容。
export const FADE = 40;     // 邊緣淡出寬度（px）
export const HOLD = 3000;   // 滑到盡頭後，內陰影顯示多久（毫秒）
const EDGE = 1;             // 小數誤差容許

// 純計算：回傳四個方向「還有沒有內容」。元素要有 scroll／client 尺寸（node 單元測試用假物件）
export function scrollState(el) {
  const v = el.scrollHeight > el.clientHeight + EDGE, h = el.scrollWidth > el.clientWidth + EDGE;
  const up = v && el.scrollTop > EDGE, down = v && el.scrollTop + el.clientHeight < el.scrollHeight - EDGE;
  const left = h && el.scrollLeft > EDGE, right = h && el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE;
  return { up, down, left, right, vertical: v, horizontal: h, scrollable: v || h };
}

// 「滑到盡頭」：上一次還有內容、這次沒有了，才算到達（一開始就在盡頭、或內容放得下都不算）
export function arrived(prev, now) {
  return {
    b: !!(prev && prev.down && now.vertical && !now.down),
    l: !!(prev && prev.left && now.horizontal && !now.left),
    r: !!(prev && prev.right && now.horizontal && !now.right),
  };
}

const FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex]';
const memo = new WeakMap();   // el → { state, timers }

function show(el, side, m, setT, clearT) {
  clearT(m.timers[side]);
  el.setAttribute('data-sf-' + side, '');
  m.timers[side] = setT(() => el.removeAttribute('data-sf-' + side), HOLD);
}
function hide(el, side, m, clearT) { clearT(m.timers[side]); el.removeAttribute('data-sf-' + side); }

export function update(el, { fromScroll = false, setT = setTimeout, clearT = clearTimeout } = {}) {
  const s = scrollState(el);
  const m = memo.get(el) || { state: null, timers: {} };
  memo.set(el, m);
  el.style.setProperty('--sf-t', s.up ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-b', s.down ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-l', s.left ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-r', s.right ? FADE + 'px' : '0px');
  // 只有真的捲得動的方向才攔滾輪（見 scrollfade.css）
  for (const [k, on] of [['data-sf-v', s.vertical], ['data-sf-h', s.horizontal]]) {
    if (on) el.setAttribute(k, ''); else el.removeAttribute(k);
  }
  const a = fromScroll ? arrived(m.state, s) : { b: false, l: false, r: false };
  for (const side of ['b', 'l', 'r']) {
    const away = side === 'b' ? s.down : side === 'l' ? !s.horizontal || s.left : !s.horizontal || s.right;   // 離開盡頭／放得下就立刻收起
    if (a[side]) show(el, side, m, setT, clearT);
    else if (away || !s.scrollable) hide(el, side, m, clearT);
  }
  m.state = s;
  // 沒有捲軸時鍵盤也要能捲：可捲、裡面又沒有可聚焦的東西，才補 tabindex（自己加的才會拿掉）
  if (s.scrollable && !el.hasAttribute('tabindex') && !el.querySelector(FOCUSABLE)) { el.tabIndex = 0; el.dataset.sfTab = ''; }
  else if (!s.scrollable && 'sfTab' in el.dataset) { el.removeAttribute('tabindex'); delete el.dataset.sfTab; }
}

const seen = new WeakSet();
export function attach(el) {
  if (seen.has(el)) return;
  seen.add(el);
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; update(el); }); };
  el.addEventListener('scroll', () => update(el, { fromScroll: true }), { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(later).observe(el);
  if (typeof MutationObserver === 'function') new MutationObserver(later).observe(el, { childList: true, subtree: true, characterData: true });
  update(el);
}

function scan(root) {
  if (root.nodeType !== 1 && root.nodeType !== 9) return;
  if (root.nodeType === 1 && root.classList.contains('sf')) attach(root);
  for (const el of root.querySelectorAll('.sf')) attach(el);
}

if (typeof document !== 'undefined') {
  scan(document);
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) scan(n); }).observe(document.documentElement, { childList: true, subtree: true });
}
