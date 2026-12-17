// 捲動提示（見 ui/scrollfade.css）：載入後自動處理頁面上所有 .sf 元素，之後新加進來的 .sf 也會處理。
// 只量尺寸、寫 CSS 變數與一個 data 屬性，不改內容、不碰事件以外的行為。
export const FADE = 40;   // 淡出寬度（px）
const EDGE = 1;           // 小數誤差容許

// 純計算：回傳四個方向「還有沒有內容」。元素要有 scroll／client 尺寸（node 單元測試用假物件）
export function scrollState(el) {
  const v = el.scrollHeight > el.clientHeight + EDGE, h = el.scrollWidth > el.clientWidth + EDGE;
  const up = v && el.scrollTop > EDGE, down = v && el.scrollTop + el.clientHeight < el.scrollHeight - EDGE;
  const left = h && el.scrollLeft > EDGE, right = h && el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE;
  return { up, down, left, right, end: !(down || right), scrollable: v || h, noLeft: !left, noRight: !right };
}

const FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex]';
export function update(el) {
  const s = scrollState(el);
  el.style.setProperty('--sf-t', s.up ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-b', s.down ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-l', s.left ? FADE + 'px' : '0px');
  el.style.setProperty('--sf-r', s.right ? FADE + 'px' : '0px');
  el.toggleAttribute('data-sf-end', s.end);
  // 橫向（sf-x）的灰線畫在沒有更多的那一側
  el.toggleAttribute('data-sf-l', s.noLeft);
  el.toggleAttribute('data-sf-r', s.noRight);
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
  el.addEventListener('scroll', later, { passive: true });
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
