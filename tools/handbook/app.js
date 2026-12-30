// 工作手冊閱讀端。內容全部向後端拿（server/core/handbook.js），只放記憶體；
// 登出、換帳號、撤權或後端回 401／403 就整個清掉。伺服器文字一律用 textContent 放進畫面。
import { tb } from '../../sdk/toolbox.js';
import { toast } from '../../ui/toast.js';
import { onShownChange, isShown } from '../../ui/paneactive.js';
import { createPlayer } from './player.js';
import { createDrill } from './drill.js';
import { renderDoc, platformPills, plainRuns } from './doc.js';
import { TOOL_LINKS } from './links.js';

tb.init('handbook');

const $ = (id) => document.getElementById(id);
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
const btn = (cls, text, onClick, attrs = {}) => el('button', { type: 'button', class: cls, ...attrs, on: { click: onClick } }, text);
const main = $('main'), nav = $('nav');
const narrowToc = matchMedia('(max-width: 1180px)');

let epoch = 0;      // 每次清除＋1：清除前送出的請求回來一律丟掉
let seq = 0;        // 換頁／換搜尋條件＋1
let data = null;    // GET /handbook/index
let view = null;    // { name: 'home' } 或 { name: 'article', res, mode, back }
let owner = '';     // 目前內容是用哪個員工編號讀的
let wanted = new URLSearchParams(location.search).get('q') || '';   // 別的工具帶來的搜尋詞（發文頁欄位說明）
let q = '', incOld = false, searchTimer = 0, prefsQueue = Promise.resolve();
const checked = new Set();
const drills = new Map();          // 直播檢查表的演練內容（只在記憶體）
let players = [], stepTimer = 0;
const stopPlayers = () => { players.forEach((p) => p.destroy()); players = []; };
const shots = new Map();           // 圖片代號 → Promise<blob 網址>（只在記憶體）
const dropShots = () => { shots.forEach((p) => p.then((u) => URL.revokeObjectURL(u), () => {})); shots.clear(); };
function loadShot(ref) {
  if (!ref.startsWith('img:')) return `demo/${ref.slice('demo:'.length)}.svg`;
  if (!shots.has(ref)) {
    const mine = epoch;
    const p = tb.api.call('/handbook/image/' + ref.slice(4), { raw: true }).then((r) => r.blob()).then((blob) => {
      if (mine !== epoch) throw new Error('cleared');
      return URL.createObjectURL(blob);
    });
    shots.set(ref, p);
    p.catch(() => shots.delete(ref));
  }
  return shots.get(ref);
}

const BLOCKED = {
  unauthorized: ['需要登入', '用員工編號登入後就能閱讀工作手冊。'],
  fb_self_pending: ['帳號尚未開通', '帳號還沒指派權限組，請聯絡管理者。'],
  fb_no_perm: ['沒有使用權限', '請聯絡管理者開通「閱讀工作手冊」權限。'],
};

function wipe(code) {
  epoch++; seq++;
  clearTimeout(searchTimer);
  data = null; view = null; owner = ''; q = ''; incOld = false; checked.clear(); drills.clear();
  stopPlayers(); clearTimeout(stepTimer); dropShots();
  main.replaceChildren(); nav.replaceChildren();
  $('app').hidden = true; $('navBtn').hidden = true; $('loading').hidden = true;
  const [title, desc] = BLOCKED[code] || ['讀不到工作手冊', '請稍後再試。'];
  $('blockedTitle').textContent = title; $('blockedDesc').textContent = desc;
  const b = $('blockedBtn');
  b.hidden = code !== 'unauthorized' && !!BLOCKED[code];
  b.textContent = code === 'unauthorized' ? '登入' : '重試';
  b.onclick = () => (code === 'unauthorized' ? tb.company.login() : load());
  $('blocked').hidden = false;
}

// 回 null＝這個結果不能用了（已清除，或剛被後端拒絕）
async function api(path, opts) {
  const mine = epoch;
  try {
    const r = await tb.api.call(path, opts);
    return mine === epoch ? r : null;
  } catch (e) {
    if (mine !== epoch) return null;
    if (BLOCKED[e && e.code]) { wipe(e.code); return null; }
    throw e;
  }
}

async function load() {
  wipe('loading');
  $('blocked').hidden = true; $('loading').hidden = false;
  try {
    const r = await api('/handbook/index');
    if (!r) return;
    data = r;
    owner = (tb.company.staff() || {}).id || '';
    $('loading').hidden = true; $('app').hidden = false; $('navBtn').hidden = false;
    q = wanted.slice(0, 60); wanted = '';   // 只用一次：登出後重新讀取不再帶入
    showHome();
  } catch { wipe('error'); }
}

const article = (id) => data.articles.find((a) => a.id === id);
const updated = (a) => a.id in data.prefs.read && a.ver > data.prefs.read[a.id];

/* ---------- 左側分類 ---------- */
function renderNav() {
  const open = [...nav.querySelectorAll('details')].map((d) => d.open);
  const current = view && view.name === 'article' ? view.res.article.id : '';
  const currentCat = view && view.name === 'article' ? view.res.article.cat : '';
  const item = (a, label) => btn('n', [label || a.title, a.done === '待補充' ? el('span', { class: 'todo' }, '待補充') : null], () => openArticle(a.id), { 'data-art': a.id, 'aria-current': a.id === current && 'page' });
  const list = (key, ids, empty) => {
    const items = ids.map(article).filter(Boolean).map((a) => item(a));
    return el('div', { 'data-list': key }, items.length ? items : el('p', { class: 'small muted empty' }, empty));
  };
  nav.replaceChildren(
    btn('n', '手冊首頁', () => showHome(), { 'aria-current': view && view.name === 'home' && 'page' }),
    el('h4', {}, '收藏'), list('fav', data.prefs.fav, '還沒有收藏'),
    el('h4', {}, '最近閱讀'), list('recent', data.prefs.recent, '還沒有閱讀紀錄'),
    el('h4', {}, '分類'),
    ...data.cats.map((c, i) => el('details', { open: (open.length ? open[i] : c.name === '工作流程') || c.name === currentCat },
      el('summary', {}, c.name),
      c.items.map((name) => {
        const a = data.articles.find((x) => x.cat === c.name && x.nav === name);
        return a ? item(a, name) : el('button', { type: 'button', class: 'n', disabled: true }, name, el('span', { class: 'todo' }, '待補充'));
      }))),
  );
}
function closeDrawer() { nav.classList.remove('open'); $('navBtn').setAttribute('aria-expanded', 'false'); }
$('navBtn').addEventListener('click', () => $('navBtn').setAttribute('aria-expanded', String(nav.classList.toggle('open'))));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { closeDrawer(); $('navBtn').focus(); } });

function swap(node) {
  closeDrawer();
  main.replaceChildren(node);
  main.scrollTop = 0;
  renderNav();
  const h = main.querySelector('h1');
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}
const demoNote = () => (data.demo ? el('div', { class: 'note warn' }, '示例內容：正式手冊還沒發布，以下資料全部虛構。') : null);

/* ---------- 首頁與搜尋 ---------- */
function showHome(restore) {
  seq++;
  stopPlayers();
  view = { name: 'home' };
  const results = el('div', { class: 'panel', 'aria-live': 'polite', hidden: true });
  const rest = el('div', { class: 'stack section' },
    el('div', { class: 'quick' }, data.quick.filter((x) => article(x.article)).map((x) => btn('', [el('b', {}, x.label), el('span', { class: 'small muted' }, x.desc || '')], () => openArticle(x.article, x.block)))),
    el('section', { class: 'stack' }, el('h2', {}, '最近異動'), el('div', { class: 'panel scroll-x' }, el('table', {},
      el('thead', {}, el('tr', {}, ['文章', '分類', '覆核日期', '狀態'].map((t) => el('th', {}, t)))),
      el('tbody', {}, [...data.articles].sort((a, b) => b.ver - a.ver || b.review.localeCompare(a.review)).map((a) => el('tr', {},
        el('td', {}, btn('link', a.title, () => openArticle(a.id)), updated(a) ? el('span', { class: 'chip info' }, '有更新') : null),
        el('td', {}, a.cat), el('td', { class: 'num' }, a.review),
        el('td', {}, el('span', { class: 'chip ' + (a.done === '已驗證' ? 'ok' : 'warn') }, a.done)))))))));
  const input = el('input', { id: 'q', type: 'search', autocomplete: 'off', placeholder: '搜尋標題、別名或內文，例如：純影、SOT、直播' });
  input.value = q;
  const run = async () => {
    const mine = ++seq;
    const has = !!q.trim();
    rest.hidden = has; results.hidden = !has;
    if (!has) return;
    try {
      const r = await api(`/handbook/search?q=${encodeURIComponent(q.trim())}${incOld ? '&old=1' : ''}`);
      if (!r || mine !== seq) return;
      results.replaceChildren(...(r.items.length ? r.items.map((it, i) => btn('hb-result', [
        el('span', { class: 'row' }, el('b', {}, it.title), el('span', { class: 'chip' }, it.cat), it.off ? el('span', { class: 'chip bad' }, '已停用') : null, el('span', { class: 'small muted' }, '› ' + it.blockTitle)),
        el('span', { class: 'small muted' }, it.snippet),
      ], () => openArticle(it.id, it.blockId, { top: main.scrollTop, i })))
        : [el('div', { class: 'stack pad' }, el('p', {}, `找不到「${q.trim()}」。`), el('div', {}, btn('btn btn-secondary btn-sm', '清除搜尋與篩選', () => { q = ''; incOld = false; showHome(); $('q').focus(); })))]));
      if (restore) { main.scrollTop = restore.top; const row = results.children[restore.i]; if (row) row.focus({ preventScroll: true }); restore = null; }
    } catch {
      if (mine === seq) results.replaceChildren(el('div', { class: 'stack pad' }, el('p', {}, '搜尋失敗。'), el('div', {}, btn('btn btn-secondary btn-sm', '重試', run))));
    }
  };
  input.addEventListener('input', () => { q = input.value; seq++; clearTimeout(searchTimer); searchTimer = setTimeout(run, 200); });
  swap(el('div', { class: 'page stack section' },
    el('div', { class: 'stack' },
      el('h1', {}, '工作手冊'), demoNote(),
      el('div', { class: 'search' }, el('label', { class: 'sr', for: 'q' }, '搜尋手冊'), input, btn('btn btn-secondary', '清除', () => { q = ''; input.value = ''; run(); input.focus(); })),
      el('label', { class: 'check small muted' }, el('input', { type: 'checkbox', id: 'incOld', checked: incOld, on: { change: (e) => { incOld = e.target.checked; run(); } } }), '搜尋結果包含已停用的做法')),
    results, rest));
  if (q.trim()) run();
}

/* ---------- 個人偏好（依序送，避免互相蓋掉） ---------- */
function savePref(body) {
  prefsQueue = prefsQueue.then(async () => {
    const r = await api('/handbook/prefs', { method: 'POST', body });
    if (!r || !data) return;
    data.prefs = r;
    renderNav();
    paintFav();
  }).catch(() => toast('收藏或閱讀紀錄沒存到，請再試一次', { type: 'error' }));
}
function paintFav() {
  const b = $('fav');
  if (!b || !view || view.name !== 'article') return;
  const on = data.prefs.fav.includes(view.res.article.id);
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? '★ 已收藏' : '☆ 收藏';
}

/* ---------- 文章 ---------- */
async function copy(text, node) {
  try { await navigator.clipboard.writeText(text); toast('已複製', { type: 'success' }); } catch {
    const r = document.createRange(); r.selectNodeContents(node);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    toast('複製失敗，已選取文字，請按 Ctrl／⌘＋C', { type: 'warn' });
  }
}
function blockBody(b, rules, disabled) {
  if (b.type === 'drill') {
    if (!drills.has(b.id)) drills.set(b.id, {});
    return createDrill(b, drills.get(b.id), disabled);
  }
  if (b.type === 'anim' && b.steps) {
    if (disabled) return el('ol', {}, b.steps.map((s) => el('li', {}, s.note || s.title)));   // 停用：只留文字，不能播放
    const id = view.res.article.id, key = `${id}/${b.id}`;
    const player = createPlayer(b.steps, {
      load: loadShot,
      saved: data.prefs.step[key] || 0,
      onStep: (n) => { clearTimeout(stepTimer); stepTimer = setTimeout(() => savePref({ step: { id, block: b.id, n } }), 800); },
    });
    players.push(player);
    return player.node;
  }
  if (b.type === 'steps') return el('ol', { class: 'steps' }, (b.items || []).map((t, i) => {
    const key = `${b.id}:${i}`;
    return el('li', {}, el('label', { class: 'check' },
      el('input', { type: 'checkbox', disabled, checked: checked.has(key), on: { change: (e) => (e.target.checked ? checked.add(key) : checked.delete(key)) } }),
      el('span', {}, `${i + 1}. ${t}`)));
  }));
  if (b.type === 'checklist') return el('ul', {}, (b.items || []).map((t) => el('li', {}, t)));
  if (b.type === 'anim') return el('ol', {}, (b.items || []).map((t) => el('li', {}, t)));
  if (b.type === 'warning' || b.type === 'tip') return el('div', { class: 'note' + (b.type === 'warning' ? ' warn' : '') }, b.text || '');
  if (b.type === 'rule') { const r = rules[b.rule]; return el('div', { class: 'note' }, el('b', {}, r.name), el('p', {}, r.text)); }
  if (b.type === 'table') {
    const [head = [], ...rows] = b.rows || [];
    return el('div', { class: 'scroll-x' }, el('table', {}, el('thead', {}, el('tr', {}, head.map((c) => el('th', {}, c)))), el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))));
  }
  if (b.type === 'template') {
    const pre = el('pre', {}, b.text || '');
    return el('div', {}, b.when ? el('p', { class: 'small muted' }, '適用：' + b.when) : null, pre, disabled ? null : btn('btn btn-secondary btn-sm', '複製', () => copy(b.text || '', pre)));
  }
  if (b.type === 'link') {
    const shell = window.parent !== window && window.parent.tbxShell;
    const can = !disabled && Object.hasOwn(TOOL_LINKS, b.tool) && shell && shell.focusTool && !(shell.company().hide || []).includes(b.tool);
    return el('div', {}, can ? btn('btn btn-secondary btn-sm', `開啟「${b.text}」`, () => shell.focusTool(b.tool)) : el('p', { class: 'note' }, b.text || ''));
  }
  return el('p', {}, b.text || '');
}

async function openArticle(id, blockId, from) {
  const mine = ++seq;
  try {
    const res = await api('/handbook/article/' + encodeURIComponent(id));
    if (!res || mine !== seq) return;
    const target = res.article.blocks.find((b) => b.id === blockId);
    view = { name: 'article', res, mode: target && !target.off && !target.quick ? 'full' : view && view.mode || 'quick', back: from || null };
    renderArticle(blockId);
    savePref({ read: id });
  } catch {
    toast('這篇讀取失敗，請再試一次', { type: 'error' });
  }
}

function renderArticle(blockId) {
  const { article: a, rules, version } = view.res;
  stopPlayers();
  const rich = a.format === 2;   // 新版文件：整篇連續排版，目錄取小標
  const active = a.blocks.filter((b) => !b.off), old = a.blocks.filter((b) => b.off);
  const shown = rich ? active.filter((b) => b.type === 'heading').map((b) => ({ ...b, title: plainRuns(b.content) })) : active.filter((b) => view.mode === 'full' || b.quick);
  const stopped = a.work === '已停用' || a.work === '已取代';   // 整篇停用：只能看，不能勾選、複製、開工具
  const section = (b, disabled) => el('section', { class: 'hb-block', id: b.id },
    el('h3', {}, b.title, disabled ? ' ' : null, disabled ? el('span', { class: 'chip bad' }, '已停用') : null),
    disabled ? el('p', { class: 'small muted' }, `原因：${b.off.reason}　停用日期：${b.off.date}　替代做法：${b.off.replace}`) : null,
    blockBody(b, rules, disabled || stopped));
  const jump = (id) => {
    const t = document.getElementById(id);
    if (!t) return;
    for (let d = t.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;   // 收合區、停用清單裡的也要打開
    t.scrollIntoView({ block: 'start' });
    t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
  };
  const tocHidden = narrowToc.matches;
  const toc = el('aside', { id: 'toc', 'aria-label': '本頁目錄', hidden: tocHidden },
    el('b', { class: 'small' }, '本頁目錄'),
    shown.map((b) => btn('', b.title, () => jump(b.id))),
    old.length ? btn('', '已停用的做法', () => jump('history')) : null);
  const tocBtn = btn('btn btn-secondary btn-sm', tocHidden ? '展開頁內目錄' : '收合頁內目錄', () => {
    toc.hidden = !toc.hidden;
    wrap.classList.toggle('no-toc', toc.hidden);
    tocBtn.textContent = toc.hidden ? '展開頁內目錄' : '收合頁內目錄';
    tocBtn.setAttribute('aria-expanded', String(!toc.hidden));
  }, { id: 'tocBtn', 'aria-expanded': String(!tocHidden) });
  const setMode = (m) => {
    const top = main.scrollTop;
    view.mode = m;
    renderArticle();
    main.scrollTop = top;
    main.querySelector(`[data-mode="${m}"]`).focus({ preventScroll: true });
  };
  const wrap = el('div', { class: 'article' + (tocHidden ? ' no-toc' : '') },
    el('article', {},
      el('div', { class: 'stack' },
        view.back ? el('div', {}, btn('link', '← 返回搜尋結果', () => showHome(view.back), { id: 'back' })) : null,
        el('div', { class: 'row between' }, el('h1', {}, a.title), btn('btn btn-secondary btn-sm', '☆ 收藏', () => savePref({ fav: { id: a.id, on: !data.prefs.fav.includes(a.id) } }), { id: 'fav', 'aria-pressed': 'false' })),
        rich ? platformPills(a.platforms) : null,
        demoNote(),
        stopped ? el('div', { class: 'note warn' }, `這篇${a.work}，內容只供查閱，不要照做。`) : null,
        el('div', { class: 'row small muted' }, el('span', { class: 'chip' }, a.cat), el('span', { class: 'chip ' + (a.work === '現行' ? 'ok' : 'warn') }, a.work), el('span', { class: 'chip ' + (a.done === '已驗證' ? 'ok' : 'warn') }, a.done),
          el('span', {}, '適用：' + a.audience), el('span', {}, '負責：' + a.owner), el('span', {}, '覆核：' + a.review), el('span', {}, '版本 v' + version)),
        el('div', { class: 'row' }, rich ? null : el('div', { class: 'seg', role: 'group', 'aria-label': '閱讀深度' },
          [['quick', '速查'], ['full', '完整教學']].map(([m, t]) => btn('', t, () => setMode(m), { 'data-mode': m, 'aria-pressed': String(view.mode === m) }))), tocBtn)),
      rich ? renderDoc(a, { load: loadShot, inert: stopped }) : shown.map((b) => section(b, false)),
      !rich && old.length ? el('details', { id: 'history' }, el('summary', {}, `已停用的做法（${old.length}）`, el('span', { class: 'small muted' }, '不能執行或套用')), old.map((b) => section(b, true))) : null),
    toc);
  swap(wrap);
  paintFav();
  if (blockId) requestAnimationFrame(() => jump(blockId));
}

/* ---------- 登入狀態：外殼通知、切回這個工具時重查 ---------- */
try {
  window.parent.tbxShell?.onCompany((c) => {
    if (!c || !c.unlocked) { wipe('unauthorized'); return; }
    if ((c.hide || []).includes('handbook')) { wipe('fb_no_perm'); return; }
    const id = (c.staff || {}).id || '';
    if (!data || (owner && id !== owner)) load();
  });
} catch { /* 單獨開啟時沒有外殼 */ }
onShownChange(async () => {
  if (!isShown()) { players.forEach((p) => p.pause()); return; }
  if (!data) return;
  try { const r = await api('/handbook/index'); if (r && data) { data = r; renderNav(); } } catch { /* 暫時連不上就照舊 */ }
});

load();
