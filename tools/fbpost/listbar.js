// 手機版「已排程／已發佈」列表工具列（≤820px、不是外掛側邊欄；樣式在 fbpost.css「手機列表工具列」段）
//   一排：[粉專・類型・排序 摘要鈕（有篩選時帶徽章）] [刷新圖示] [列表／卡片圖示]；點摘要鈕從底部滑出「篩選與排序」抽屜
//   原本的 select／刷新／列表卡片鈕全部保留（手機隱藏），這裡只是代理：改值就送 change、按鈕就 click，資料流與電腦版相同
import { $ } from './util.js';

const I = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  sliders: I('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
  chev: I('<path d="m6 9 6 6 6-6"/>'),
  reload: I('<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>'),
  list: I('<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>'),
  card: I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  close: I('<path d="M6 6l12 12M18 6 6 18"/>'),
};
const KINDS = [['all', '全部'], ['text', '文字'], ['photo', '相片'], ['video', '影片'], ['reel', 'Reels']];
const SORTS = [['near', '時間最近'], ['far', '時間最遠']];

export function initListBar() {
  const row = $('tabsRow'), tabs = $('tabs');
  if (!row || !tabs) return;
  const tab = () => tabs.querySelector('[aria-selected="true"]')?.dataset.tab === 'pub' ? 'pub' : 'sched';
  const sel = (name, t = tab()) => $(`${t}${name}`);                       // schedPage／pubKind…
  const ctl = (t = tab()) => $(`ctl-${t}`);
  const txt = (s) => s?.selectedOptions?.[0]?.textContent.trim() || '';

  const lb = document.createElement('div');
  lb.className = 'lb';
  lb.innerHTML = `<button type="button" class="lb-sum" id="lbSum" aria-haspopup="dialog" aria-expanded="false">${ICON.sliders}<span class="lb-st"></span><b class="lb-badge" hidden></b>${ICON.chev}</button>
    <button type="button" class="lb-ib" id="lbReload" aria-label="刷新貼文" title="刷新貼文">${ICON.reload}</button>
    <div class="lb-view" role="group" aria-label="顯示方式"><button type="button" data-lbview="list" aria-label="列表顯示" title="列表顯示">${ICON.list}</button><button type="button" data-lbview="card" aria-label="卡片顯示" title="卡片顯示">${ICON.card}</button></div>`;
  row.append(lb);
  const sum = $('lbSum'), reload = $('lbReload');

  // ---- 摘要與狀態同步 ----
  const filterCount = (t = tab()) => (sel('Kind', t)?.value !== 'all' ? 1 : 0) + (t === 'sched' && $('schedSort')?.value !== 'near' ? 1 : 0);
  const sync = () => {
    // 只列出不是預設的項目：「新聞」＝新聞粉專、全部類型；有篩選／排序才多一段，摘要才不會被截掉
    const t = tab(), parts = [txt(sel('Page', t)) || '粉專'];
    if (sel('Kind', t)?.value !== 'all') parts.push(txt(sel('Kind', t)));
    if (t === 'sched' && $('schedSort')?.value !== 'near') parts.push(txt($('schedSort')));
    const st = lb.querySelector('.lb-st');
    st.textContent = parts.filter(Boolean).join('・');
    const n = filterCount(t), badge = lb.querySelector('.lb-badge');
    badge.hidden = !n; badge.textContent = String(n);
    sum.classList.toggle('on', n > 0);
    sum.setAttribute('aria-label', `篩選與排序：${st.textContent}${n ? `，已套用 ${n} 項` : ''}`);
    const cur = ctl(t)?.querySelector('[data-view].is-on')?.dataset.view || 'list';
    for (const b of lb.querySelectorAll('[data-lbview]')) b.setAttribute('aria-pressed', String(b.dataset.lbview === cur));
  };
  document.addEventListener('change', (e) => { if (/^(sched|pub)(Page|Kind|Sort)$/.test(e.target.id || '')) sync(); });
  tabs.addEventListener('click', () => setTimeout(sync, 0));
  setInterval(sync, 800);                                                   // 預設粉專（值班）程式帶入、列表／卡片從記憶還原都沒有事件
  sync();

  // ---- 刷新、列表／卡片：點原本的鈕 ----
  reload.addEventListener('click', () => {
    reload.classList.remove('spin'); void reload.offsetWidth; reload.classList.add('spin');
    $(`${tab()}Reload`)?.click();
  });
  // 代理鈕跟著目前分頁的「刷新」鈕變色（讀取中／成功／失敗）
  const mirror = () => {
    const c = $(`${tab()}Reload`)?.classList;
    reload.dataset.state = c?.contains('fx-busy') ? 'busy' : c?.contains('fx-ok') ? 'ok' : c?.contains('fx-bad') ? 'bad' : '';
  };
  for (const id of ['schedReload', 'pubReload']) if ($(id)) new MutationObserver(mirror).observe($(id), { attributes: true, attributeFilter: ['class'] });
  tabs.addEventListener('click', () => setTimeout(mirror, 0));
  lb.querySelector('.lb-view').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lbview]'); if (!b) return;
    ctl()?.querySelector(`[data-view="${b.dataset.lbview}"]`)?.click(); sync();
  });

  // ---- 篩選與排序抽屜 ----
  let sheet = null, scrim = null, draft = null;
  const chipHtml = (g, list, val) => list.map(([v, t]) => `<button type="button" class="lb-opt" role="radio" aria-checked="${v === val}" data-g="${g}" data-v="${v}">${t}</button>`).join('');
  const body = () => {
    const t = tab(), pages = [...(sel('Page', t)?.options || [])].map((o) => [o.value, o.textContent.trim()]);
    return `<div class="lb-grp" role="radiogroup" aria-label="粉專"><h4>粉專</h4><div class="lb-opts">${chipHtml('page', pages, draft.page)}</div></div>
      <div class="lb-grp" role="radiogroup" aria-label="貼文類型"><h4>類型</h4><div class="lb-opts">${chipHtml('kind', KINDS, draft.kind)}</div></div>
      ${t === 'sched' ? `<div class="lb-grp" role="radiogroup" aria-label="排序方式"><h4>排序</h4><div class="lb-opts two">${chipHtml('sort', SORTS, draft.sort)}</div></div>` : ''}`;
  };
  function open() {
    if (sheet) return;
    const t = tab();
    draft = { page: sel('Page', t)?.value, kind: sel('Kind', t)?.value || 'all', sort: $('schedSort')?.value || 'near' };
    scrim = document.createElement('div'); scrim.className = 'lb-scrim';
    sheet = document.createElement('div');
    sheet.className = 'lb-sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'lbTitle');
    sheet.innerHTML = `<div class="lb-grab" aria-hidden="true"></div><div class="lb-sh"><h3 id="lbTitle">篩選與排序</h3><button type="button" class="lb-ib" data-lb="close" aria-label="關閉">${ICON.close}</button></div><div class="lb-body">${body()}</div>
      <div class="lb-foot"><button type="button" class="btn btn-secondary" data-lb="reset">重設</button><button type="button" class="btn btn-primary" data-lb="apply">套用</button></div>`;
    document.body.append(scrim, sheet);
    sum.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => { scrim.classList.add('in'); sheet.classList.add('in'); });
    (sheet.querySelector('[aria-checked="true"]') || sheet.querySelector('button'))?.focus({ preventScroll: true });
    scrim.addEventListener('click', close);
    sheet.addEventListener('click', (e) => {
      const o = e.target.closest('.lb-opt'), a = e.target.closest('[data-lb]');
      if (o) { draft[o.dataset.g] = o.dataset.v; for (const b of sheet.querySelectorAll(`.lb-opt[data-g="${o.dataset.g}"]`)) b.setAttribute('aria-checked', String(b === o)); return; }
      if (!a) return;
      if (a.dataset.lb === 'close') close();
      else if (a.dataset.lb === 'reset') { draft.kind = 'all'; draft.sort = 'near'; sheet.querySelector('.lb-body').innerHTML = body(); }   // 粉專是必選，重設不動
      else if (a.dataset.lb === 'apply') apply();
    });
    sheet.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...sheet.querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent !== null);
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }
  function apply() {
    const t = tab();
    for (const [el, v] of [[sel('Page', t), draft.page], [sel('Kind', t), draft.kind], [t === 'sched' ? $('schedSort') : null, draft.sort]]) {
      if (el && v != null && el.value !== v) { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    close(); sync();
  }
  function close() {
    if (!sheet) return;
    const s = sheet, c = scrim; sheet = scrim = null;
    s.classList.remove('in'); c.classList.remove('in');
    setTimeout(() => { s.remove(); c.remove(); }, 200);
    sum.setAttribute('aria-expanded', 'false'); sum.focus({ preventScroll: true });
  }
  sum.addEventListener('click', open);
  matchMedia('(max-width: 820px)').addEventListener('change', (e) => { if (!e.matches) close(); });
}
