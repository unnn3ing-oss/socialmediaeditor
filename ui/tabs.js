// 分頁列（role=tablist）的鍵盤與 ARIA 補強：目前分頁才在 Tab 順序內（roving tabindex）、←→／Home／End 換分頁、
//   補 aria-controls／tabpanel 關聯。切換本身仍由各工具自己的 click 處理（這裡只轉成 click）。
//   rovingTabs(tablist, { panelPrefix: 'tab-' })：每個 [role=tab][data-tab=x] 對應面板 id＝panelPrefix + x
export function rovingTabs(list, { panelPrefix = '' } = {}) {
  const tabs = () => [...list.querySelectorAll('[role=tab]')];
  const sync = () => {
    for (const t of tabs()) {
      const on = t.getAttribute('aria-selected') === 'true';
      t.tabIndex = on ? 0 : -1;
    }
  };
  for (const t of tabs()) {
    const name = t.dataset.tab;
    if (!t.id && name) t.id = 'tabbtn-' + name;
    const panel = panelPrefix && name ? document.getElementById(panelPrefix + name) : null;
    if (panel) {
      t.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      if (t.id) panel.setAttribute('aria-labelledby', t.id);
    }
  }
  list.addEventListener('keydown', (e) => {
    const all = tabs().filter(t => !t.hidden && !t.disabled), i = all.indexOf(document.activeElement);
    if (i < 0) return;
    let j = i;
    if (e.key === 'ArrowRight') j = (i + 1) % all.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + all.length) % all.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = all.length - 1;
    else return;
    e.preventDefault();
    all[j].focus(); all[j].click();
  });
  new MutationObserver(sync).observe(list, { attributes: true, attributeFilter: ['aria-selected'], subtree: true });
  sync();
}
