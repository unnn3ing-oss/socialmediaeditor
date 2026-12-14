// 後台首頁版面：便當盒／瀑布流切換、版面重排（拖曳或 ▲▼）、各人偏好存在自己的瀏覽器。
//   只用在首頁儀表板的狀態方塊；其他分類不使用。純函式（sizeOf、applyOrder、moveId、readPrefs、writePrefs）可在 Node 單元測試。

// 方塊在便當盒（4 欄）裡的寬度：2＝橫跨兩欄；沒列到的一律 1 欄
export const WIDE = { profile: 2, webhook: 2 };
export const sizeOf = (key) => WIDE[key] || 1;

// 把存下來的順序套到目前的方塊：存的裡面還在的照存的排，新出現的依原順序接在後面
export function applyOrder(keys, saved) {
  const have = new Set(keys);
  const first = (Array.isArray(saved) ? saved : []).filter((k, i, a) => have.has(k) && a.indexOf(k) === i);
  return [...first, ...keys.filter((k) => !first.includes(k))];
}
// 往前（-1）或往後（+1）移一格；到頭回原陣列
export function moveId(order, id, dir) {
  const i = order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order.slice();
  const out = order.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const KEY = 'tbx-admin-home';
export const MODES = ['bento', 'masonry'];
export function readPrefs(storage, who = '') {
  let o = null;
  try { o = JSON.parse(storage.getItem(KEY + ':' + who)); } catch { o = null; }
  const order = o && Array.isArray(o.order) ? o.order.filter((x) => typeof x === 'string' && /^[a-z]{2,20}$/.test(x)).slice(0, 60) : [];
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
const GRIP = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="4" r="1.2"/><circle cx="10.5" cy="4" r="1.2"/><circle cx="5.5" cy="8" r="1.2"/><circle cx="10.5" cy="8" r="1.2"/><circle cx="5.5" cy="12" r="1.2"/><circle cx="10.5" cy="12" r="1.2"/></svg>';
const UP = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10L8 5.5l4.5 4.5"/></svg>';
const DOWN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6L8 10.5 12.5 6"/></svg>';
const el = (tag, attrs = {}, html = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
};

// grid：放方塊的容器（子元素 .dash-cell，data-key）；tools：放切換鈕的容器
export function createHomeGrid({ grid, tools, storage = window.localStorage, who = () => '' }) {
  let prefs = readPrefs(storage, who());
  let editing = false;
  const live = el('p', { class: 'bx-live', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(live);
  const say = (t) => { live.textContent = t; };
  const save = () => writePrefs(storage, who(), prefs);
  const cells = () => [...grid.children].filter((x) => x.classList && x.classList.contains('dash-cell'));
  const keys = () => cells().map((c) => c.dataset.key);

  const seg = el('div', { class: 'bx-seg', role: 'group', 'aria-label': '頁面顯示方式' });
  for (const m of MODES) seg.appendChild(el('button', { type: 'button', 'data-mode': m, 'aria-pressed': 'false', 'aria-label': LABEL[m], title: LABEL[m] }, ICON[m]));
  const edit = el('button', { type: 'button', class: 'bx-edit', 'aria-pressed': 'false' }, '版面重排');
  const reset = el('button', { type: 'button', class: 'bx-reset', hidden: '' }, '還原預設');
  tools.append(seg, edit, reset);

  function paint() {
    grid.classList.toggle('is-masonry', prefs.mode === 'masonry');
    grid.classList.toggle('is-editing', editing);
    for (const b of seg.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === prefs.mode));
    edit.setAttribute('aria-pressed', String(editing));
    edit.textContent = editing ? '完成' : '版面重排';
    reset.hidden = !(editing || prefs.order.length);
    tools.hidden = !cells().length;
  }
  // 重新畫完方塊後呼叫：補上重排用的把手、寬度，並套回存的順序
  function apply() {
    for (const c of cells()) {
      if (c.dataset.i === undefined) c.dataset.i = String(cells().indexOf(c));   // 預設順序（重新畫完方塊時還是原順序）
      c.dataset.size = String(sizeOf(c.dataset.key));
      if (!c.querySelector('.bx-strip')) {
        const name = c.querySelector('.nm') ? c.querySelector('.nm').textContent : c.dataset.key;
        const strip = el('div', { class: 'bx-strip' });
        strip.append(el('span', { class: 'bx-grip', draggable: 'true', 'aria-hidden': 'true', title: '拖曳換位置' }, GRIP), el('span', { class: 'bx-name' }), el('button', { type: 'button', 'data-move': '-1', 'aria-label': '往前移' }, UP), el('button', { type: 'button', 'data-move': '1', 'aria-label': '往後移' }, DOWN));
        strip.querySelector('.bx-name').textContent = name;
        c.insertBefore(strip, c.firstChild);
      }
    }
    const base = cells().sort((a, b) => a.dataset.i - b.dataset.i).map((c) => c.dataset.key);
    for (const k of applyOrder(base, prefs.order)) grid.appendChild(grid.querySelector('.dash-cell[data-key="' + k + '"]'));
    paint();
  }
  function persist() { prefs.order = keys(); save(); paint(); }
  seg.onclick = (e) => { const b = e.target.closest('[data-mode]'); if (!b) return; prefs.mode = b.dataset.mode; save(); paint(); say(LABEL[prefs.mode]); };
  edit.onclick = () => { editing = !editing; paint(); say(editing ? '進入版面重排，可拖曳方塊或按上下鈕' : '版面重排完成'); };
  reset.onclick = () => { prefs.order = []; save(); apply(); say('已還原預設順序'); };
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-move]');
    if (!b || !editing) return;
    const cell = b.closest('.dash-cell'), ks = keys(), next = moveId(ks, cell.dataset.key, +b.dataset.move);
    if (next.join() === ks.join()) return;
    for (const k of next) grid.appendChild(grid.querySelector('.dash-cell[data-key="' + k + '"]'));
    b.focus(); persist();
    say(cell.querySelector('.bx-name').textContent + ' 移到第 ' + (next.indexOf(cell.dataset.key) + 1) + ' 個');
  });
  let drag = null;
  grid.addEventListener('dragstart', (e) => {
    const g = e.target.closest && e.target.closest('.bx-grip');
    if (!g || !editing) { if (g) e.preventDefault(); return; }
    drag = g.closest('.dash-cell'); drag.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', drag.dataset.key); e.dataTransfer.setDragImage(drag, 24, 16); } catch { /* 部分瀏覽器不支援 */ }
  });
  grid.addEventListener('dragover', (e) => {
    if (!drag) return;
    e.preventDefault();
    const t = e.target.closest('.dash-cell');
    if (!t || t === drag || t.parentNode !== grid) return;
    const r = t.getBoundingClientRect(), d = drag.getBoundingClientRect();
    const sameRow = Math.abs(r.top - d.top) < 24 && !grid.classList.contains('is-masonry');
    const after = sameRow ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    grid.insertBefore(drag, after ? t.nextSibling : t);
  });
  grid.addEventListener('dragend', () => { if (!drag) return; drag.classList.remove('is-dragging'); drag = null; persist(); say('已調整順序'); });
  grid.addEventListener('drop', (e) => { if (drag) e.preventDefault(); });
  paint();
  return { apply, editing: () => editing, setUser() { prefs = readPrefs(storage, who()); apply(); } };
}
