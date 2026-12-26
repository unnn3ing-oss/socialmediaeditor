// 分段切換鈕（一排選一個）的滑塊動畫。一般 <script src defer> 載入即可，自動套用到下面的選擇器，
// 之後動態加入的容器也會處理。樣式在 segslide.css。
//
// 選中判定：按鈕有 .is-on／.active／aria-pressed=true／aria-selected=true，或 <label> 裡的 radio 被勾選。
// 滑塊畫白底與陰影（顏色、圓角、陰影在第一次放置時，從選中按鈕的樣式複製），選中按鈕自己的底色由 CSS 拿掉。
// 效能：只動 transform；量測與寫入分開、集中在 rAF；第一次放置、改尺寸、換列、減少動態都直接到位不滑；
// 容器被隱藏（display:none）時不放滑塊，顯示的那一幀由 ResizeObserver 當場放好。
(function () {
  'use strict';
  if (window.SegSlide) return;
  // 已有自己滑塊的（圖片套版／浮水印／尺寸／拼圖：segmented.js；LINE 推播：seg-track）不重做
  const SEL = ['.seg', '.segmented', '.m-tabs', '.bg-toggle', '[role="tablist"].tabs'].join(',');
  const SKIP = '.func-switch, .mode-switch, .seg-track';
  const states = new WeakMap();
  const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const SELECTED = 'button.is-on, button.active, button[aria-pressed="true"], button[aria-selected="true"]';

  const items = c => Array.from(c.children).filter(e => e.tagName === 'BUTTON' || e.tagName === 'LABEL');
  function activeOf(c) {
    return items(c).find(e => e.tagName === 'BUTTON' ? e.matches(SELECTED) : !!e.querySelector('input:checked'));
  }
  // 有 segmented.js 的頁面，.bg-toggle 由它管
  const skipped = c => c.matches(SKIP) || (c.matches('.bg-toggle') && !!window.Segmented);

  function measure(c, st) {
    const a = activeOf(c);
    if (!a || !c.offsetWidth || !a.offsetWidth) return null;
    const m = { x: a.offsetLeft, y: a.offsetTop, w: a.offsetWidth, h: a.offsetHeight };
    if (!st.placed) {                                   // 還沒接手底色（按鈕仍是原樣）時才複製樣式
      const src = a.tagName === 'BUTTON' ? a : (a.querySelector('span') || a);
      const cs = getComputedStyle(src);
      m.style = { bg: cs.backgroundColor, sh: cs.boxShadow, r: cs.borderRadius };
    }
    return m;
  }

  function apply(c, m, animate) {
    const st = states.get(c);
    if (!st) return;
    const t = st.thumb;
    if (!m) { c.classList.remove('seg-slide-ready'); st.placed = false; return; }
    if (m.style) {
      const clear = m.style.bg === 'rgba(0, 0, 0, 0)' || m.style.bg === 'transparent';
      t.style.background = clear ? '' : m.style.bg;
      t.style.boxShadow = m.style.sh === 'none' ? '' : m.style.sh;
      t.style.borderRadius = m.style.r;
    }
    const sameRow = st.placed && Math.abs(m.y - st.y) < 2;
    const willAnimate = animate && st.placed && sameRow && !reduce.matches;
    if (!willAnimate) t.classList.add('seg-slide-notrans');
    t.style.width = m.w + 'px';
    t.style.height = m.h + 'px';
    t.style.transform = `translate3d(${m.x}px, ${m.y}px, 0)`;
    st.y = m.y;
    if (!st.placed) { c.classList.add('seg-slide-ready'); st.placed = true; }
    if (willAnimate) {
      t.classList.add('is-moving');
      clearTimeout(st.timer);
      st.timer = setTimeout(() => t.classList.remove('is-moving'), 320);
    } else {
      requestAnimationFrame(() => requestAnimationFrame(() => t.classList.remove('seg-slide-notrans')));
    }
  }

  const dirty = new Map();
  let raf = 0;
  function schedule(c, animate) {
    dirty.set(c, (dirty.get(c) || false) || animate);
    if (!raf) raf = requestAnimationFrame(flush);
  }
  function flush() {
    raf = 0;
    const jobs = Array.from(dirty, ([c, anim]) => ({ c, anim, m: states.has(c) ? measure(c, states.get(c)) : null }));   // 讀
    dirty.clear();
    for (const j of jobs) apply(j.c, j.m, j.anim);                                                                       // 寫
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    const jobs = entries.map(en => ({ c: en.target, m: states.has(en.target) ? measure(en.target, states.get(en.target)) : null }));
    // 剛換選中鈕、正在滑動時（粗體讓寬度多 1～2px 會觸發這裡）沿用動畫，不直接到位把滑動打斷
    for (const j of jobs) apply(j.c, j.m, !!states.get(j.c)?.thumb.classList.contains('is-moving'));
  }) : null;

  function enhance(c) {
    if (states.has(c) || skipped(c)) return;
    const thumb = document.createElement('span');
    thumb.className = 'seg-slide-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    c.appendChild(thumb);
    c.classList.add('seg-slide');
    if (getComputedStyle(c).position === 'static') c.classList.add('seg-slide-rel');
    const st = { thumb, placed: false, timer: 0, y: 0, mo: null };
    states.set(c, st);
    const watchBtn = b => st.mo.observe(b, { attributes: true, attributeFilter: ['class', 'aria-pressed', 'aria-selected'] });
    st.mo = new MutationObserver(records => {
      for (const r of records) {
        if (r.type !== 'childList') continue;
        if (!thumb.parentNode) c.appendChild(thumb);                      // 容器被 innerHTML 重建：把滑塊放回去
        r.addedNodes.forEach(n => { if (n.tagName === 'BUTTON') watchBtn(n); });
      }
      schedule(c, true);
    });
    st.mo.observe(c, { childList: true });
    items(c).forEach(b => { if (b.tagName === 'BUTTON') watchBtn(b); });
    // radio 用 label 的：勾選變化沒有屬性可看，聽 change／click
    c.addEventListener('change', () => schedule(c, true));
    c.addEventListener('click', () => schedule(c, true));
    if (ro) ro.observe(c);
    schedule(c, false);
  }
  function release(c) {
    const st = states.get(c);
    if (!st) return;
    st.mo.disconnect();
    if (ro) ro.unobserve(c);
    clearTimeout(st.timer);
    states.delete(c);
    dirty.delete(c);
  }
  const each = (node, fn) => {
    if (node.nodeType !== 1) return;
    if (node.matches(SEL)) fn(node);
    if (node.firstElementChild) node.querySelectorAll(SEL).forEach(fn);
  };

  function start() {
    document.querySelectorAll(SEL).forEach(enhance);
    new MutationObserver(records => {
      for (const r of records) {
        r.addedNodes.forEach(n => each(n, enhance));
        r.removedNodes.forEach(n => each(n, c => { if (!c.isConnected) release(c); }));
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.SegSlide = { enhance, SEL };
})();
