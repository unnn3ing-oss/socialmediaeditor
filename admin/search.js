// 後台設定搜尋（Ctrl/⌘ + K）：直接跳到某個分類的某個功能。
//   只列目前看得到的功能（權限由呼叫端決定）；不索引任何設定值。純函式 matchItems 可在 Node 單元測試。
export function matchItems(items, query, limit = 12) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return items.slice(0, limit);
  return items.filter((x) => terms.every((t) => x.text.includes(t))).slice(0, limit);
}

export function createSearch({ getItems, onGo, button }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'srch'; dlg.setAttribute('aria-label', '搜尋設定');
  dlg.innerHTML = '<input type="text" role="combobox" aria-expanded="true" aria-controls="srchList" aria-label="搜尋功能或設定" placeholder="搜尋功能或設定，例如：權杖、webhook、警語" autocomplete="off" spellcheck="false"><ul id="srchList" role="listbox" aria-label="搜尋結果"></ul>';
  document.body.append(dlg);
  const input = dlg.querySelector('input'), list = dlg.querySelector('ul');
  let res = [], sel = 0, opener = null;
  function paint() {
    res = matchItems(getItems(), input.value);
    sel = 0;
    list.textContent = '';
    if (!res.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = '沒有符合的功能。試試：權杖、webhook、警語、LINE、在線'; list.append(li); input.removeAttribute('aria-activedescendant'); return; }
    res.forEach((x, i) => {
      const li = document.createElement('li'); li.id = 'srchItem' + i; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === sel)); li.dataset.i = String(i);
      li.append(document.createTextNode(x.label)); const g = document.createElement('small'); g.textContent = x.group; li.append(g);
      list.append(li);
    });
    input.setAttribute('aria-activedescendant', 'srchItem0');
  }
  function mark() {
    [...list.querySelectorAll('[role=option]')].forEach((l, i) => l.setAttribute('aria-selected', String(i === sel)));
    if (res.length) { input.setAttribute('aria-activedescendant', 'srchItem' + sel); const a = list.querySelector('[aria-selected=true]'); if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); }
  }
  function open() { if (dlg.open) return; opener = document.activeElement; input.value = ''; paint(); dlg.showModal(); input.focus(); }
  function close() { if (dlg.open) dlg.close(); if (opener && opener.focus) opener.focus(); }
  function go(i) { const x = res[i]; if (!x) return; dlg.close(); onGo(x); }
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(res.length - 1, sel + 1); mark(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); mark(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(sel); }
  });
  list.addEventListener('click', (e) => { const l = e.target.closest('[data-i]'); if (l) go(+l.dataset.i); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.getElementById('app').hidden) { e.preventDefault(); open(); } });
  if (button) button.addEventListener('click', open);
  return { open, close };
}
