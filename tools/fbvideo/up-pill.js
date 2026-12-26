// 嵌在排程發布中欄（桌面）：目前影片的上傳狀態收成頁首右側膠囊，游標移上去／聚焦／點一下才展開明細。
// 明細仍是編輯區那塊 .up-box（裡面有重新上傳、改時間的按鈕，不搬 DOM），只用 CSS 改成浮在膠囊下面。
export function initUpPill({ head, before, panel, mobile }) {
  const root = document.documentElement;
  const wrap = document.createElement('span');
  wrap.className = 'up-wrap'; wrap.hidden = true;
  wrap.innerHTML = '<button type="button" class="up-pill" id="upPill" aria-expanded="false"><i aria-hidden="true"></i><span></span></button>';
  head.insertBefore(wrap, before);
  const pill = wrap.firstElementChild, label = pill.lastElementChild;
  let box = null, hover = false, pinned = false, wasBad = false, timer = 0, queued = 0;

  const paint = () => {
    const open = !wrap.hidden && (hover || pinned);
    pill.setAttribute('aria-expanded', String(open));
    root.classList.toggle('up-open', open);
    if (!open) return;
    const r = pill.getBoundingClientRect();
    root.style.setProperty('--up-top', `${Math.round(r.bottom + 8)}px`);
    root.style.setProperty('--up-right', `${Math.max(8, Math.round(root.clientWidth - r.right))}px`);
  };
  // 目前看得到的那支影片的明細
  const current = () => panel.hidden ? null : [...panel.querySelectorAll('.up-box')].find((el) => !el.hidden && !el.parentElement.closest('[hidden]'));
  const sync = () => {
    queued = 0;
    root.classList.toggle('up-compact', !mobile.matches);
    const next = mobile.matches ? null : current();
    if (next !== box) { box = next; pinned = false; wasBad = false; }
    wrap.hidden = !box;
    if (box) {
      const msg = box.querySelector('.up-msg'), text = msg.textContent.trim();
      const bad = msg.classList.contains('bad') || !!box.querySelector('li.bad');
      const busy = !bad && /上傳中|重新上傳/.test(text);
      label.textContent = text.split(/[（：・]/)[0] || '上傳狀態';
      pill.dataset.state = bad ? 'bad' : busy ? 'busy' : 'ok';
      if (bad && !wasBad) pinned = true;   // 出問題自動打開一次（裡面有重新上傳／改時間）
      wasBad = bad;
    }
    paint();
  };
  const schedule = () => { if (!queued) queued = requestAnimationFrame(sync); };
  new MutationObserver(schedule).observe(panel, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  mobile.addEventListener('change', schedule);
  window.addEventListener('resize', schedule);

  const inside = (el) => !!el && (wrap.contains(el) || !!box?.contains(el));
  const over = (e) => {
    if (inside(e.target)) { clearTimeout(timer); if (!hover) { hover = true; paint(); } }
    else if (hover) { clearTimeout(timer); timer = setTimeout(() => { hover = false; paint(); }, 200); }   // 膠囊到明細中間有縫，晚一點再收
  };
  document.addEventListener('pointerover', over);
  root.addEventListener('pointerleave', () => { clearTimeout(timer); hover = false; paint(); });
  pill.addEventListener('click', () => { pinned = !pinned; if (!pinned) hover = false; paint(); });
  pill.addEventListener('focus', () => { if (pill.matches(':focus-visible')) { hover = true; paint(); } });
  document.addEventListener('focusin', (e) => { if (hover && !inside(e.target)) { hover = false; paint(); } });
  document.addEventListener('pointerdown', (e) => { if (!inside(e.target)) { pinned = false; hover = false; paint(); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (pinned || hover)) { pinned = false; hover = false; paint(); } });
  sync();
}
