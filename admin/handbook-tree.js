// 新版編輯器的左側分類樹：搜尋（含草稿）、開啟文章、拖曳或 Alt＋↑↓ 調整讀者選單的順序。
//   順序就是手冊資料裡的 cats／items，改了由後端發一個新版本（見 handbook-admin.js 的 reorder）。
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
const moved = (list, from, to) => { const out = [...list]; const [x] = out.splice(from, 1); out.splice(to > from ? to - 1 : to, 0, x); return out; };

// state：{ q, open: Set, scroll } 由呼叫端保存，重畫時不會收合
export function createTree({ cats, articles, currentId, state, canSort, sortHint, onOpen, onSearch, onOrder, onClose }) {
  let seq = 0, timer = 0;
  const body = el('div', { class: 'hbt-body' });
  const line = el('div', { class: 'hbt-line', hidden: true });

  // 拖曳：同一層的項目才能互換；to＝放到第幾個前面
  function sortable(node, siblings, apply) {
    if (!canSort) return node;
    node.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const list = siblings(), i = list.indexOf(node), j = i + (e.key === 'ArrowUp' ? -1 : 2);
      if (j >= 0 && j <= list.length) apply(i, j);
    });
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const startY = e.clientY;
      let on = false, at = -1;
      const move = (ev) => {
        if (!on && Math.abs(ev.clientY - startY) < 5) return;
        on = true;
        const list = siblings();
        at = list.findIndex((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (at < 0) at = list.length;
        const ref = (list[at] || list[list.length - 1]).getBoundingClientRect(), base = body.getBoundingClientRect();
        line.hidden = false;
        line.style.top = `${(list[at] ? ref.top : ref.bottom) - base.top + body.scrollTop}px`;
      };
      const end = (cancel) => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('keydown', key, true);
        line.hidden = true;
        if (!on) return;
        node.dataset.dragged = '1';   // 拖完不要當成點擊
        setTimeout(() => delete node.dataset.dragged, 0);
        const i = siblings().indexOf(node);
        if (!cancel && at >= 0 && at !== i && at !== i + 1) apply(i, at);
      };
      const up = () => end(false);
      const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(true); } };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('keydown', key, true);
    });
    return node;
  }

  const item = (a) => el('button', { type: 'button', class: 'hbt-item', 'data-id': a.id, 'aria-current': a.id === currentId && 'page', on: { click: (e) => { if (!e.currentTarget.dataset.dragged && a.id !== currentId) onOpen(a.id); } } }, a.title || '（未命名）');
  const catNames = () => [...body.querySelectorAll('.hbt-cat-name')];

  function paintTree() {
    body.replaceChildren(...cats.map((c, ci) => {
      const open = state.open.has(c.name);
      const slots = () => [...list.querySelectorAll('[data-slot]')];
      const reorderItems = (from, to) => onOrder(cats.map((x, i) => (i === ci ? { name: x.name, items: moved(x.items, from, to) } : { name: x.name, items: x.items })));
      const list = el('div', { class: 'hbt-list', hidden: !open });
      const mine = articles.filter((a) => a.cat === c.name);
      list.append(...c.items.map((name) => {
        const a = mine.find((x) => x.nav === name);
        const node = a ? item(a) : el('button', { type: 'button', class: 'hbt-item hbt-empty', 'aria-disabled': 'true', title: '這個位置還沒有文章' }, name, el('span', {}, '待補充'));
        node.dataset.slot = name;
        if (a) node.title = `讀者選單顯示「${name}」`;
        return sortable(node, slots, reorderItems);
      }));
      const loose = mine.filter((a) => !a.nav || !c.items.includes(a.nav));
      if (loose.length) list.append(el('div', { class: 'hbt-sub' }, '未放進選單'), ...loose.map(item));
      const head = el('button', { type: 'button', class: 'hbt-cat-name', 'aria-expanded': String(open), on: { click: (e) => {
        if (e.currentTarget.dataset.dragged) return;
        if (state.open.has(c.name)) state.open.delete(c.name); else state.open.add(c.name);
        list.hidden = !state.open.has(c.name);
        head.setAttribute('aria-expanded', String(!list.hidden));
      } } }, c.name);
      sortable(head, catNames, (from, to) => onOrder(moved(cats, from, to).map((x) => ({ name: x.name, items: x.items }))));
      return el('div', { class: 'hbt-cat', 'data-cat': c.name }, head, list);
    }), line, !canSort && sortHint ? el('p', { class: 'hbt-sub' }, sortHint) : '');
  }
  async function paintHits() {
    const mine = ++seq;
    body.replaceChildren(el('p', { class: 'hbt-sub' }, '搜尋中…'));
    try {
      const items = await onSearch(state.q.trim());
      if (mine !== seq) return;
      body.replaceChildren(...(items.length ? items.map((x) => el('button', { type: 'button', class: 'hbt-hit', on: { click: () => onOpen(x.id) } }, el('b', {}, x.title || '（未命名）'), el('span', {}, x.blockTitle)))
        : [el('p', { class: 'hbt-sub' }, `找不到「${state.q.trim()}」。`)]));
    } catch (e) {
      if (mine === seq) body.replaceChildren(el('p', { class: 'hbt-sub' }, '搜尋失敗，請再試一次。'));
    }
  }
  const paint = () => { if (state.q.trim()) paintHits(); else { seq++; paintTree(); } };
  const search = el('input', { type: 'search', 'aria-label': '搜尋工作事項', placeholder: '搜尋工作事項', autocomplete: 'off', on: { input: (e) => { state.q = e.target.value; clearTimeout(timer); timer = setTimeout(paint, 200); } } });
  search.value = state.q;
  paint();
  return el('aside', { class: 'hbt', 'aria-label': '手冊目錄' },
    el('div', { class: 'hbt-top' }, el('b', {}, '工作手冊'), el('button', { type: 'button', 'aria-label': '收起目錄', title: '收起目錄', on: { click: onClose } }, '«')),
    search, body);
}
