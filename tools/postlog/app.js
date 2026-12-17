// 發文紀錄：開啟時查台北時間的前一個整點（沒資料不自動放寬）；其餘依條件搜尋
//   POST /fb/postlog/search；請求序號 seq：換條件後舊回應一律丟掉；狀態只在記憶體
//   所有伺服器文字一律 textContent；貼文連結一律經 safePostUrl
import { tb } from '../../sdk/toolbox.js';
import { initSettings } from './settings.js';
import { prevHourRange, groupRows, fmtTime, rangeLabel, safePostUrl } from './calc.js';

tb.init('postlog');
tb.log.use('open');   // 使用紀錄：進入工具頁

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const FIELDS = { d1: 'dayFrom', d2: 'dayTo', t1: 'timeFrom', t2: 'timeTo', by: 'poster', aid: 'articleId', url: 'url', kw: 'kw' };
const BLOCKED = new Set(['fb_no_perm', 'fb_forbidden', 'fb_self_pending', 'postlog_closed', 'postlog_off']);
let seq = 0;
let lastQ = null;   // 最近一次送出的條件；設定儲存後用它重查

const defaultRange = () => prevHourRange(Date.now());
function fillDefault() {
  const r = defaultRange();
  $('d1').value = r.dayFrom; $('d2').value = r.dayTo; $('t1').value = r.timeFrom; $('t2').value = r.timeTo;
  for (const k of ['by', 'aid', 'url', 'kw']) $(k).value = '';
}
function criteria() {
  const q = {};
  for (const [id, key] of Object.entries(FIELDS)) { const v = $(id).value.trim(); if (v) q[key] = v; }
  if (!q.dayFrom && q.dayTo) q.dayFrom = q.dayTo;
  if (!q.dayTo && q.dayFrom) q.dayTo = q.dayFrom;
  return q;
}

function showBlocked(code, e) {
  $('f').hidden = true; $('paneQ').hidden = true; $('slotChip').hidden = true;
  $('noPerm').hidden = false;
  if (code === 'unauthorized') {
    $('noPermTitle').textContent = '需要登入';
    $('noPermDesc').textContent = '用員工編號登入後就能使用。';
    if (!$('noPerm').querySelector('button')) {
      const b = el('button', 'btn btn-primary', '登入'); b.type = 'button'; b.onclick = () => tb.company.login(); $('noPerm').appendChild(b);
    }
  } else if (code === 'fb_self_pending') {
    $('noPermTitle').textContent = '帳號尚未開通';
    $('noPermDesc').textContent = '帳號還沒指派權限組，請聯絡管理者。';
  } else if (code === 'fb_forbidden') {
    $('noPermTitle').textContent = '沒有使用權限';
    $('noPermDesc').textContent = '目前無法使用發文紀錄，請聯絡管理者。';
  } else if (code === 'fb_no_perm') {
    $('noPermTitle').textContent = '沒有使用權限';
    $('noPermDesc').textContent = '請聯絡管理者開通「發文紀錄」權限。';
  } else {
    $('noPermTitle').textContent = '發文紀錄目前關閉';
    $('noPermDesc').textContent = code === 'postlog_off' ? '後端還沒設定發文紀錄試算表，請聯絡管理者。' : '管理者已暫時關閉這個工具，開放後才能使用。';
  }
}

function skeleton() {
  const sum = $('sum'), out = $('out');
  sum.replaceChildren(el('span', 'sk sk-sum'));
  const art = el('div', 'art');
  const h = el('div', 'art-h'); h.appendChild(el('span', 'sk sk-h')); art.appendChild(h);
  for (let i = 0; i < 2; i++) { const r = el('div', 'row'); for (let j = 0; j < 5; j++) r.appendChild(el('span', 'sk sk-c')); art.appendChild(r); }
  out.replaceChildren(art);
  out.setAttribute('aria-busy', 'true');
}

function rowEl(r) {
  const row = el('div', 'row');
  const pg = el('div', 'c-pg pg', r.pageName || r.page);
  if (r.pageName && r.page && r.pageName !== r.page) pg.appendChild(el('small', null, '試算表：' + r.page));
  const t = el('div', 'c-t t num', fmtTime(r.t));
  const ttl = el('div', 'c-ttl ttl');
  ttl.appendChild(document.createTextNode(r.title || ''));
  ttl.appendChild(el('span', 't num sn', r.sn));
  ttl.appendChild(el('span', 'src ' + (r.source === '工具箱' ? 'tb' : 'sx'), r.source));
  const d = el('details'); d.appendChild(el('summary', null, '小編文')); d.appendChild(el('p', null, r.msg || '')); ttl.appendChild(d);
  const by = el('div', 'c-by by', r.byName || r.by || '');
  if (r.by && r.byName && r.byName !== r.by) by.appendChild(el('small', null, (r.source === '工具箱' ? '員工編號 ' : '帳號 ') + r.by));
  const rd = el('div', 'c-rd rd', r.rd ? 'RD ' + r.rd : '');
  const act = el('div', 'act');
  const href = safePostUrl(r.post);
  if (href) {
    const a = el('a', 'btn btn-secondary btn-sm', '開啟貼文');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', '開啟 ' + (r.pageName || r.page) + ' 的貼文');
    act.appendChild(a);
  } else {
    const c = el('span', 'chip warn', '連結待補'); c.title = 'Threads 發布完成後才補連結'; act.appendChild(c);
  }
  row.append(pg, t, ttl, by, rd, act);
  return row;
}
function cardEl(g) {
  const art = el('article', 'art');
  const h = el('div', 'art-h');
  h.appendChild(el('h2', null, g.title));
  const meta = el('div', 'meta');
  if (g.id) meta.appendChild(el('span', 'num', '文章ID ' + g.id));
  if (g.link) {
    const a = el('a', null, g.link); a.href = /^https?:\/\//i.test(g.link) ? g.link : '#'; a.target = '_blank'; a.rel = 'noopener noreferrer'; meta.appendChild(a);
  }
  meta.appendChild(el('span', null, '已發 ' + g.rows.length + ' 則'));
  h.appendChild(meta);
  art.appendChild(h);
  for (const r of g.rows) art.appendChild(rowEl(r));
  return art;
}

function renderResult(q, res) {
  const out = $('out'), sum = $('sum');
  out.removeAttribute('aria-busy');
  const rows = res.rows || [];
  const groups = groupRows(rows);
  sum.replaceChildren(el('strong', null, `${groups.length} 篇文章・${rows.length} 則貼文`), el('span', 'chip num', rangeLabel(q)));
  if (res.truncated) sum.appendChild(el('span', 'chip warn', '只顯示前 200 列，還有更多，請縮小條件'));
  if (!rows.length) {
    const s = el('div', 'state'); s.appendChild(el('h3', null, '這個條件沒有發文紀錄'));
    s.appendChild(document.createTextNode('開啟時只查前一個小時，不會自動放寬。')); s.appendChild(el('br'));
    s.appendChild(document.createTextNode('可以改日期、時間，或用文章ID、關鍵字搜尋。'));
    out.replaceChildren(s); return;
  }
  out.replaceChildren(...groups.map(cardEl));
}
function renderError(e) {
  const out = $('out');
  out.removeAttribute('aria-busy');
  $('sum').replaceChildren();
  const s = el('div', 'state bad'); s.setAttribute('role', 'alert');
  s.appendChild(el('h3', null, '讀不到發文紀錄'));
  // 沒有錯誤碼＝連線層錯誤（瀏覽器的 Failed to fetch 之類），不顯示原始英文訊息
  s.appendChild(document.createTextNode(e && e.code && e.message ? e.message : '連不上伺服器，請稍後再試')); s.appendChild(el('br'));
  const b = el('button', 'btn btn-secondary btn-sm', '重試'); b.type = 'button'; b.id = 'retry'; b.onclick = () => run();
  s.appendChild(b);
  out.replaceChildren(s);
}

async function run(retry) {
  const my = ++seq;
  const q = retry || criteria();
  if (!q.dayFrom) { $('out').removeAttribute('aria-busy'); $('out').replaceChildren(); $('sum').replaceChildren(el('span', 'chip warn', '請先選擇日期')); return; }
  lastQ = q;
  skeleton();
  try {
    const res = await tb.api.call('/fb/postlog/search', { method: 'POST', body: retry ? { ...q, fresh: true } : q });
    if (my !== seq) return;
    renderResult(q, res || {});
  } catch (e) {
    if (my !== seq) return;
    if (e && (BLOCKED.has(e.code) || e.code === 'unauthorized')) { showBlocked(e.code, e); return; }
    renderError(e);
  }
}

$('f').addEventListener('submit', (ev) => { ev.preventDefault(); run(); });
$('reset').onclick = () => {
  for (const id of Object.keys(FIELDS)) $(id).value = '';
  run();
};
$('prevHour').onclick = () => { fillDefault(); run(); };

fillDefault();
$('slotChip').textContent = '開啟時範圍：' + rangeLabel(defaultRange());
run();

// 設定頁籤：有改設定權限才出現；讀不到設定不影響查詢。
//   儲存成功後以「最近一次條件＋fresh」重查，卡片上的粉專／發文者顯示名即時更新（比逐張改字簡單）
initSettings({ api: tb.api, onChange: () => { if (lastQ) run(lastQ); } });
