// 後台版面：分類的「全部」總覽（便當盒／瀑布流）、版面重排（拖曳或 ▲▼）、各人偏好存在自己的瀏覽器。
//   卡片本身（id、事件、載入時機）完全不動：只是把同一分類的卡片搬進一個格網容器，單張檢視時仍是整列寬。
//   純函式（sizeOf、applyOrder、moveId、readPrefs、writePrefs）可在 Node 單元測試。

// 卡片在 12 欄便當盒裡的寬度：s＝4 欄、m＝6 欄、l＝8 欄、xl＝12 欄。沒列到的一律整列（xl），表格與長表單才不會被擠壞
export const SIZES = {
  fsCard: 'm', usCard: 'm', rdCard: 'xl',
  olCard: 'm', msCard: 'm', sfCard: 'xl',
  lpCard: 'm', trCard: 'm',
  acCard: 'm', dcCard: 'm', tvCard: 'm', srCard: 'm', tpCard: 'm', tcCard: 'm', ilCard: 'm', gaCard: 'm', whCard: 'm'
};
export const sizeOf = (id) => SIZES[id] || 'xl';

// 把存下來的順序套到目前看得到的卡片：存的裡面還在的照存的排，新出現的依原順序接在後面
export function applyOrder(ids, saved) {
  const have = new Set(ids);
  const first = (Array.isArray(saved) ? saved : []).filter((id, i, a) => have.has(id) && a.indexOf(id) === i);
  return [...first, ...ids.filter((id) => !first.includes(id))];
}
// 往前（-1）或往後（+1）移一格；到頭回原陣列
export function moveId(order, id, dir) {
  const i = order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order.slice();
  const out = order.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const KEY = 'tbx-admin-layout';
export const MODES = ['bento', 'masonry'];
export function readPrefs(storage, who = '') {
  let o = null;
  try { o = JSON.parse(storage.getItem(KEY + ':' + who)); } catch { o = null; }
  const order = {};
  if (o && o.order && typeof o.order === 'object') {
    for (const [k, v] of Object.entries(o.order)) if (/^[a-z]{2,10}$/.test(k) && Array.isArray(v)) order[k] = v.filter((x) => typeof x === 'string').slice(0, 40);
  }
  return { mode: o && MODES.includes(o.mode) ? o.mode : 'bento', order };
}
export function writePrefs(storage, who, prefs) {
  try { storage.setItem(KEY + ':' + who, JSON.stringify({ mode: prefs.mode, order: prefs.order })); } catch { /* 存不了就當這次有效 */ }
}

// ---- 以下需要瀏覽器 ----
const ICON = {
  bento: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="7" height="5" rx="1.2"/><rect x="10.5" y="2" width="3.5" height="5" rx="1.2"/><rect x="2" y="8.5" width="3.5" height="5.5" rx="1.2"/><rect x="7" y="8.5" width="7" height="5.5" rx="1.2"/></svg>',
  masonry: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="5.5" height="7" rx="1.2"/><rect x="2" y="10.5" width="5.5" height="3.5" rx="1.2"/><rect x="9" y="2" width="5" height="3.5" rx="1.2"/><rect x="9" y="7" width="5" height="7" rx="1.2"/></svg>'
};
const LABEL = { bento: '便當盒版面', masonry: '瀑布流版面' };
const el = (tag, attrs = {}, html = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
};

export function createLayout({ storage = window.localStorage, who = () => '' } = {}) {
  const cats = {};            // cat → { grid, bar, tools, ids }
  let prefs = readPrefs(storage, who());
  let editing = '';           // 正在重排的分類（一次一個）
  const live = el('p', { class: 'bx-live', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(live);
  const say = (t) => { live.textContent = t; };
  const save = () => writePrefs(storage, who(), prefs);
  const titleOf = (card) => { const h = card.querySelector('h2'); return h ? h.textContent.replace(/\s+/g, ' ').trim() : card.id; };
  const idsOf = (c) => [...c.grid.children].filter((x) => x.classList.contains('card')).map((x) => x.id);

  function paintMode(c) {
    c.grid.classList.toggle('is-masonry', prefs.mode === 'masonry');
    for (const b of c.tools.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === prefs.mode));
  }
  function paintEdit(cat) {
    const c = cats[cat], on = editing === cat;
    c.grid.classList.toggle('is-editing', on);
    c.edit.setAttribute('aria-pressed', String(on));
    c.edit.textContent = on ? '完成' : '版面重排';
    c.reset.hidden = !(on || (prefs.order[cat] && prefs.order[cat].length));
    if (on) for (const card of c.grid.children) { const n = card.querySelector && card.querySelector('.bx-name'); if (n) n.textContent = titleOf(card); }   // 標題可能含即時數字，進入重排時才取
  }
  function order(cat, ids) {   // 把存的順序套回 DOM
    const c = cats[cat];
    for (const id of applyOrder(c.ids, ids)) c.grid.appendChild(document.getElementById(id));
  }
  function persist(cat) { prefs.order[cat] = idsOf(cats[cat]); save(); paintEdit(cat); }
  function stopEdit() { const t = editing; editing = ''; if (t && cats[t]) paintEdit(t); }

  function mount(cat, ids, bar) {
    const row = el('div', { class: 'bx-bar' });
    bar.parentNode.insertBefore(row, bar);
    row.appendChild(bar);
    const tools = el('div', { class: 'bx-tools', hidden: '' });
    const seg = el('div', { class: 'bx-seg', role: 'group', 'aria-label': '頁面顯示方式' });
    for (const m of MODES) seg.appendChild(el('button', { type: 'button', 'data-mode': m, 'aria-pressed': 'false', 'aria-label': LABEL[m], title: LABEL[m] }, ICON[m]));
    const edit = el('button', { type: 'button', class: 'bx-edit', 'aria-pressed': 'false' }, '版面重排');
    const reset = el('button', { type: 'button', class: 'bx-reset', hidden: '' }, '還原預設');
    tools.append(seg, edit, reset);
    row.appendChild(tools);
    const grid = el('div', { class: 'bx-grid', id: 'grid-' + cat });
    row.parentNode.insertBefore(grid, row.nextSibling);
    // 照畫面上原本的先後放進格網（SUBS 的順序不一定等於 DOM 順序）
    const cards = ids.map((id) => document.getElementById(id)).filter(Boolean)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    ids = cards.map((x) => x.id);
    for (const card of cards) {
      const id = card.id;
      card.dataset.size = sizeOf(id);
      const strip = el('div', { class: 'bx-strip' });
      const grip = el('span', { class: 'bx-grip', draggable: 'true', 'aria-hidden': 'true', title: '拖曳換位置' }, '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="4" r="1.2"/><circle cx="10.5" cy="4" r="1.2"/><circle cx="5.5" cy="8" r="1.2"/><circle cx="10.5" cy="8" r="1.2"/><circle cx="5.5" cy="12" r="1.2"/><circle cx="10.5" cy="12" r="1.2"/></svg>');
      const name = el('span', { class: 'bx-name' });
      const up = el('button', { type: 'button', 'data-move': '-1', 'aria-label': '往前移' }, '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10L8 5.5l4.5 4.5"/></svg>');
      const dn = el('button', { type: 'button', 'data-move': '1', 'aria-label': '往後移' }, '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6L8 10.5 12.5 6"/></svg>');
      strip.append(grip, name, up, dn);
      card.insertBefore(strip, card.firstChild);
      grid.appendChild(card);
    }
    const c = cats[cat] = { grid, bar, row, tools, edit, reset, ids: ids.slice() };
    seg.onclick = (e) => { const b = e.target.closest('[data-mode]'); if (!b) return; prefs.mode = b.dataset.mode; save(); for (const k of Object.keys(cats)) paintMode(cats[k]); say(LABEL[prefs.mode]); };
    edit.onclick = () => { editing = editing === cat ? '' : cat; paintEdit(cat); say(editing ? '進入版面重排，可拖曳卡片或按上下鈕' : '版面重排完成'); };
    reset.onclick = () => { delete prefs.order[cat]; save(); order(cat, []); paintEdit(cat); say('已還原預設順序'); };
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-move]');
      if (!b || editing !== cat) return;
      const card = b.closest('.card'), ids2 = idsOf(c).filter((id) => !document.getElementById(id).hidden && !document.getElementById(id).classList.contains('sub-off'));
      const next = moveId(ids2, card.id, +b.dataset.move);
      if (next.join() === ids2.join()) return;
      // 只重排看得到的卡片，藏起來的（沒權限）留在原位
      const all = idsOf(c), slots = all.filter((id) => ids2.includes(id)), merged = all.slice();
      slots.forEach((id, i) => { merged[all.indexOf(id)] = next[i]; });
      for (const id of merged) grid.appendChild(document.getElementById(id));
      b.focus(); persist(cat);
      say(titleOf(card) + ' 移到第 ' + (next.indexOf(card.id) + 1) + ' 個');
    });
    let drag = null;
    grid.addEventListener('dragstart', (e) => {
      const g = e.target.closest && e.target.closest('.bx-grip');
      if (!g || editing !== cat) { if (g) e.preventDefault(); return; }
      drag = g.closest('.card'); drag.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', drag.id); e.dataTransfer.setDragImage(drag, 24, 16); } catch { /* 部分瀏覽器不支援 */ }
    });
    grid.addEventListener('dragover', (e) => {
      if (!drag) return;
      e.preventDefault();
      const t = e.target.closest('.card');
      if (!t || t === drag || t.parentNode !== grid) return;
      const r = t.getBoundingClientRect(), d = drag.getBoundingClientRect();
      const sameRow = Math.abs(r.top - d.top) < 24 && !grid.classList.contains('is-masonry');
      const after = sameRow ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      grid.insertBefore(drag, after ? t.nextSibling : t);
    });
    const endDrag = () => { if (!drag) return; drag.classList.remove('is-dragging'); drag = null; persist(cat); say('已調整順序'); };
    grid.addEventListener('dragend', endDrag);
    grid.addEventListener('drop', (e) => { if (drag) e.preventDefault(); });
    order(cat, prefs.order[cat]);
    paintMode(c); paintEdit(cat);
    return c;
  }
  // 這個分類現在是「全部」還是單張卡片檢視
  function show(cat, all) {
    const c = cats[cat];
    if (!c) return;
    c.grid.classList.toggle('is-all', all);
    c.tools.hidden = !all;
    if (!all && editing === cat) stopEdit();
  }
  return { mount, show, stopEdit, setUser() { prefs = readPrefs(storage, who()); for (const k of Object.keys(cats)) { order(k, prefs.order[k]); paintMode(cats[k]); paintEdit(k); } } };
}
