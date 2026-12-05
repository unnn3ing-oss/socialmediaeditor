// 數據報表「趨勢」：臉書即時飆升（讀背景巡檢快照）、總站流量（GA4）
//   設計 docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §5
//   只在趨勢開著、子分頁看得到、分頁在前景時才自動更新（飆升 120 秒、即時 75 秒、今天 300 秒）
//   同步發文：寫 sessionStorage['tbx.fbpost.sync']＝{url, pages, at} 再開排程發布（排程發布讀一次就刪）
import { tb } from '../../sdk/toolbox.js';
import * as fx from '../../ui/fx.js';
import { TYPE_NAME } from './calc.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-TW'));
const LAB = { surge: '飆升', rise: '上升', hot: '熱門', calc: '計算中', '': '' };
export const POLL_MS = { fb: 120000, realtime: 75000, today: 300000 };
export const SYNC_KEY = 'tbx.fbpost.sync';

const T = {
  on: false, view: 'fb', site: 'realtime', canPost: false,
  fb: null, rt: null, today: null, loadedAt: { fb: 0, realtime: 0, today: 0 },
  lab: '', page: '', onlyTodo: true, sortSpeed: false,
  off: new Map(),        // 列 key → 取消勾選的粉專 id
  timer: 0, seq: 0
};

function ago(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 60) return m + ' 分鐘前';
  const h = Math.floor(m / 60);
  return h + ' 小時' + (m % 60 ? ' ' + (m % 60) + ' 分' : '') + '前';
}
const hhmm = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
const pageName = (pages, id) => ((pages || []).find((p) => p.id === id) || {}).name || id;
function errMsg(e) {
  if (e && e.code === 'ga4_off') return 'GA4 還沒連結（到管理頁進階設定連結）';
  return (e && e.message) || '讀取失敗';
}

// ---- 同步發文 ----
export function openSync(url, pages) {
  try { sessionStorage.setItem(SYNC_KEY, JSON.stringify({ url, pages, at: Date.now() })); } catch { /* 存不了就只開工具 */ }
  let sh = null;
  try { sh = window.parent !== window && window.parent.tbxShell; } catch { sh = null; }
  if (sh && sh.openInstall && sh.focusTool) sh.focusTool('fbpost');   // 網站外殼
  else location.href = '../fbpost/index.html';                          // 外掛側邊欄或單獨開
}

// 還沒發的粉專膠囊（預設全選、點一下取消）＋同步發文按鈕
function chips(key, todo, pages) {
  const off = T.off.get(key) || new Set();
  return todo.map((id) => `<button type="button" class="tr-pg${off.has(id) ? '' : ' is-sel'}" data-row="${esc(key)}" data-pg="${esc(id)}" aria-pressed="${!off.has(id)}">${off.has(id) ? '' : '<span aria-hidden="true">✓</span>'}${esc(pageName(pages, id))}</button>`).join('');
}
function syncBtn(key, url, todo, primary) {
  if (!T.canPost) return '';
  if (!url) return '<span class="u">網址未知</span>';
  const off = T.off.get(key) || new Set();
  const n = todo.filter((id) => !off.has(id)).length;
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'} btn-sm tr-sync" data-sync="${esc(key)}"${n ? '' : ' disabled'}>同步發文（${n}）</button>`;
}

// ---- 臉書即時飆升 ----
const rowKey = (it) => 'fb:' + it.id;
function fbList() {
  const d = T.fb;
  if (!d) return [];
  let list = d.items.filter((it) => (!T.lab || it.label === T.lab) && (!T.page || it.page === T.page) && (!T.onlyTodo || it.todo.length));
  if (T.sortSpeed) list = [...list].sort((a, b) => (b.speed || 0) - (a.speed || 0));
  return list;
}
function spark(h) {
  const a = (h || []).filter((x) => x != null);
  if (!a.length) return '<span class="u">—</span>';
  const m = Math.max(...a, 1);
  return `<span class="tr-spark" aria-label="最近速度 ${a.join('、')}">${a.map((x) => `<i style="height:${Math.max(3, Math.round(x / m * 22))}px"></i>`).join('')}</span>`;
}
const speedCell = (it) => (it.speed == null ? '<span class="u">—</span>' : `<span class="big">+${num(it.speed)}</span> <span class="u">${it.basis === 'view' ? '瀏覽' : '互動'}</span>`);
const viewsCell = (it) => (it.views > 0 ? `<span class="big">${num(it.views)}</span>` : '<span class="u">入帳中</span>');
const accCell = (it) => (it.acc == null ? '—' : it.acc + '×');
const thumb = (it) => (it.pic ? `<img class="tr-th" src="${esc(it.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="tr-th" aria-hidden="true"></span>');
const meta = (it) => `${esc(it.pageName)}．${esc(TYPE_NAME[it.type] || '貼文')}．${ago(it.created)}`;
const urlOf = (it) => it.href || '';

function renderFb() {
  const d = T.fb;
  const msg = $('trFbMsg');
  if (!d) return;
  // 標籤切換：顯示數量
  const c = d.counts || {};
  for (const b of $('trLab').querySelectorAll('[data-lab]')) {
    const k = b.dataset.lab;
    b.textContent = (k ? LAB[k] : '全部') + ' ' + (k ? (c[k] || 0) : (c.all || 0));
    b.classList.toggle('is-on', k === T.lab); b.setAttribute('aria-pressed', String(k === T.lab));
  }
  const sel = $('trPage'), keep = T.page;
  sel.innerHTML = '<option value="">全部粉專</option>' + (d.pages || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  sel.value = (d.pages || []).some((p) => p.id === keep) ? keep : '';
  T.page = sel.value;
  const th = $('trSortSpeed').closest('th');
  if (T.sortSpeed) th.setAttribute('aria-sort', 'descending'); else th.removeAttribute('aria-sort');
  $('trSortSpeed').textContent = T.sortSpeed ? '每分鐘 ▾' : '每分鐘';
  if (!d.on) { msg.textContent = '背景採樣還沒開（到管理頁「發文設定 → 趨勢設定」打開，之後每 4 分鐘更新）。'; msg.hidden = false; }
  else if (d.state && d.state.error) { msg.textContent = '上次巡檢有錯誤：' + d.state.error; msg.hidden = false; }
  else msg.hidden = true;
  $('trAt').textContent = d.at ? '背景每 4 分鐘更新・上次 ' + hhmm(d.at) : '還沒有巡檢資料';
  const list = fbList();
  $('trEmpty').hidden = !!list.length;
  $('trEmpty').textContent = d.items.length ? '沒有符合條件的貼文。' : '還沒有資料（背景採樣打開後約 4 分鐘出現）。';
  $('trRows').innerHTML = list.map((it) => {
    const k = rowKey(it), hot = it.label === 'surge' || it.label === 'rise' || it.label === 'hot';
    return `<tr class="tr-${it.label || 'none'}" data-key="${esc(k)}">
<td class="l">${it.label ? `<span class="tr-st s-${it.label}">${LAB[it.label]}</span>` : ''}</td>
<td class="l tr-ttl"><div class="tr-post">${thumb(it)}<div><span class="tr-t">${esc(it.title || '（沒有標題）')}</span><small>${meta(it)}</small></div></div></td>
<td>${viewsCell(it)}</td><td>${speedCell(it)}</td><td>${spark(it.hist)}</td><td>${accCell(it)}</td>
<td class="l"><div class="tr-pgs">${it.href ? chips(k, it.todo, d.pages) : ''}</div></td>
<td>${syncBtn(k, urlOf(it), it.todo, hot)}</td></tr>`;
  }).join('');
  $('trCards').innerHTML = list.map((it) => {
    const k = rowKey(it), hot = it.label === 'surge' || it.label === 'rise' || it.label === 'hot';
    return `<article class="tr-card tr-${it.label || 'none'}" data-key="${esc(k)}">
<div class="tr-cl">${it.label ? `<span class="tr-st s-${it.label}">${LAB[it.label]}</span>` : ''}<span class="u">${meta(it)}</span></div>
<h3>${esc(it.title || '（沒有標題）')}</h3>
<div class="tr-mn"><div><b>${it.views > 0 ? num(it.views) : '入帳中'}</b><span>累計瀏覽</span></div><div><b>${it.speed == null ? '—' : '+' + num(it.speed)}</b><span>每分鐘${it.speed == null ? '' : it.basis === 'view' ? '瀏覽' : '互動'}</span></div><div><b>${accCell(it)}</b><span>加速</span></div></div>
${it.href && it.todo.length ? `<div class="tr-pgs"><span class="u">還沒發：</span>${chips(k, it.todo, d.pages)}</div>` : ''}
${syncBtn(k, urlOf(it), it.todo, hot)}</article>`;
  }).join('');
}

// ---- 總站流量 ----
const GCOL = { all: '#155eef', social: '#155eef', search: '#dc6803', line: '#079455', direct: '#667085' };
const SCOL = { FB: '#155eef', Threads: '#101828', IG: '#c11574', 其他社群: '#98a2b3', Google: '#dc6803', Yahoo: '#f79009', Bing: '#fdb022', 其他搜尋: '#fec84b', 新聞: '#079455', 娛樂: '#73e2a3' };
const DIR_NOTE = '直接、AI 助理、其他';
const wan = (v) => (v == null ? '—' : v >= 10000 ? (Math.round(v / 1000) / 10).toLocaleString('zh-TW') + ' 萬' : Math.round(v).toLocaleString('zh-TW'));
const pct = (r) => (r > 0 && r < 0.005 ? '<1%' : Math.round(r * 100) + '%');
const sign = (d) => (d >= 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + '%';
const h2 = (h) => String(h).padStart(2, '0');
// 和 7 日均值比：差 15% 以內＝符合常態
function stateHtml(val, base, small) {
  if (!base) return `<span class="st-p p-ok">還沒有 7 日均值</span>`;
  const d = val / base - 1, p = Math.round(d * 100);   // 用顯示的整數 % 判斷，避免「−15% 卻符合常態」
  const [cls, txt] = p >= 15 ? ['p-up', '▲ 高於常態'] : p <= -15 ? ['p-down', '▼ 低於常態'] : ['p-ok', '符合常態'];
  return `<span class="st-p ${cls}">${txt} ${sign(d)}</span><small>${esc(small)}</small>`;
}
function sparkSvg(pts, c) {
  const n = pts.length, m = Math.max(1, ...pts);
  if (n < 2) return '';
  const d = pts.map((p, i) => `${(i / (n - 1) * 100).toFixed(1)},${(34 - p / m * 28).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,34 ${d} 100,34" fill="${c}" opacity=".14"/><polyline points="${d}" fill="none" stroke="${c}" stroke-width="1.2" opacity=".7" vector-effect="non-scaling-stroke"/></svg>`;
}
// 五張來源卡片：all＝{ head, value, spark, sub }；groups＝後端 groups（null＝讀不到來源）
function srcCards(all, groups, valOf, sparkOf) {
  const card = (k, name, head, v, sp, sub) => `<div class="st-sc c-${k}"><div class="h">${esc(name)}<span>${esc(head)}</span></div><div class="v">${v}</div>${sp}<div class="s">${sub}</div></div>`;
  let h = card('all', '全部', all.head, all.value, sparkSvg(all.spark, GCOL.all), esc(all.sub));
  for (const k of ['social', 'search', 'line', 'direct']) {
    const g = (groups || []).find((x) => x.key === k);
    const name = { social: '社群', search: '搜尋', line: 'LINE', direct: '直接／其他' }[k];
    if (!g) { h += card(k, name, '', '—', '', '<span class="u">來源讀不到</span>'); continue; }
    const sub = k === 'direct' ? esc(DIR_NOTE) : g.subs.filter((x) => x.share > 0).map((x) => `<i style="--c:${SCOL[x.name] || '#98a2b3'}">${esc(x.name)} ${pct(x.share)}</i>`).join('');
    h += card(k, name, pct(g.share), valOf(g), sparkSvg(sparkOf(g), GCOL[k]), sub);
  }
  return h;
}
// 長條圖提示（滑鼠移上；手機不顯示，靠 title）
function bindTip(box, html) {
  box.onmousemove = (e) => {
    const b = e.target.closest('[data-i]');
    let tip = box.querySelector('.st-tip');
    if (!b) { if (tip) { tip.hidden = true; tip.dataset.i = ''; } return; }
    if (!tip) { tip = document.createElement('div'); tip.className = 'st-tip'; tip.setAttribute('aria-hidden', 'true'); box.appendChild(tip); }
    if (tip.dataset.i === b.dataset.i && !tip.hidden) return;   // 同一根長條不重畫
    tip.dataset.i = b.dataset.i;
    tip.innerHTML = html(Number(b.dataset.i));
    tip.hidden = false;
    const r = box.getBoundingClientRect(), x = b.getBoundingClientRect();
    const left = x.left - r.left + x.width / 2;
    tip.style.left = Math.min(Math.max(8, left - tip.offsetWidth / 2), r.width - tip.offsetWidth - 8) + 'px';
  };
  box.onmouseleave = () => { const t = box.querySelector('.st-tip'); if (t) { t.hidden = true; t.dataset.i = ''; } };
}

function renderRt() {
  const d = T.rt;
  if (!d) return;
  const s = d.series || [], k = d.kpi || {}, base = d.base && d.base.pvMin;
  const at = (m) => hhmm(d.at - m * 60000);
  const views = s.map((x) => x.views);
  $('rtSrc').innerHTML = srcCards({ head: 'PV／分', value: num(k.pv), spark: views, sub: '全站．線上約 ' + num(k.active5) + ' 人' },
    d.groups, (g) => '~' + num(Math.round(g.share * k.pv)), (g) => views.map((v) => v * g.share));
  $('rtPv').textContent = num(k.pv);
  $('rtOn').textContent = '線上約 ' + num(k.active5) + ' 人';
  $('rtV30').textContent = '近 30 分 ' + wan(k.views30) + ' PV';
  $('rtState').innerHTML = stateHtml(k.pv, base, base ? `7 日此時均值 ${num(base)} PV／分（${h2(d.base.hour)}:00–${h2(d.base.hour)}:59）` : '');
  const m = Math.max(1, base || 0, ...views) * 1.1;
  $('rtBars').innerHTML = s.map((x, i) => {
    const cls = i === s.length - 1 ? 'now' : base && x.views < base ? 'lo' : '';
    return `<i data-i="${i}" class="${cls}" style="height:${(x.views / m * 100).toFixed(1)}%" title="${at(x.min)}：${num(x.views)} PV"></i>`;
  }).join('') + (base ? `<div class="st-base" style="bottom:${(base / m * 100).toFixed(1)}%"><em>7 日均值</em></div>` : '');
  bindTip($('rtBars'), (i) => {
    const x = s[i];
    const cmp = base ? `<span class="${x.views < base ? 'w' : 'g'}">對比 7 日均值 ${num(base)}（${sign(x.views / base - 1)}）</span>` : '';
    return `${at(x.min)}${x.min === 0 ? '（這分鐘還在累計）' : ''}<b>${num(x.views)} PV／分</b>這分鐘 ${num(x.users)} 人<br>${cmp}`;
  });
  $('rtAxis').innerHTML = s.length ? `<span>${at(s[0].min)}</span><span>${at(s[Math.floor(s.length / 2)].min)}</span><span>${at(0)} 現在</span>` : '';
  const last = s[s.length - 2];
  $('rtFoot').innerHTML = last ? `<b>${at(last.min)}．${num(last.views)} PV／分．線上約 ${num(k.active5)} 人${base ? '．對比 7 日此時 ' + sign(last.views / base - 1) : ''}</b>` : '';
  $('rtTop').innerHTML = (d.top || []).map((x) => `<li><div class="r-line"><span class="r-text">${esc(x.title)}</span><span class="r-val">${num(x.views)}</span></div></li>`).join('') || '<li class="u">目前沒有資料</li>';
  $('trAt').textContent = '同步 ' + hhmm(d.at) + '・每 75 秒自動更新';
}
function renderToday() {
  const d = T.today;
  if (!d) return;
  const h = d.hours || [], cur = d.hour != null ? d.hour : (h.length ? h[h.length - 1].h : 0);
  const now = h2(cur) + ':' + h2(d.min || 0);
  const totSpark = h.map((x) => x.views);
  const vs = d.baseToNow ? '對比 7 日同時段 ' + sign(d.total / d.baseToNow - 1) : '今天 00:00 到現在';
  $('tdRange').textContent = '00:00 到現在（' + now + '）';
  $('tdSrc').innerHTML = srcCards({ head: '今天 PV', value: wan(d.total), spark: totSpark, sub: vs },
    d.groups, (g) => wan(g.views), (g) => (g.hours || []).slice(0, cur + 1));
  $('tdTotal').textContent = wan(d.total);
  const ch = h[cur];
  $('tdHour').textContent = ch ? '這小時 ' + wan(ch.views) + '（進行中）' : '';
  $('tdState').innerHTML = stateHtml(d.total, d.baseToNow, `7 日同時段均值 ${wan(d.baseToNow)} PV（00:00–${now}）`);
  const m = Math.max(1, ...h.map((x) => Math.max(x.views, x.base || 0))) * 1.08;
  let bars = '';
  for (let i = 0; i < 24; i++) {
    const x = h[i];
    if (!x) { bars += '<div class="c"><i class="fut"></i></div>'; continue; }
    const cls = i === cur ? 'now' : x.base && x.views < x.base ? 'lo' : '';
    bars += `<div class="c" data-i="${i}" title="${i} 點：${num(x.views)} PV${x.base ? '，7 日均值 ' + num(x.base) : ''}"><i class="${cls}" style="height:${(x.views / m * 100).toFixed(1)}%"></i>${x.base ? `<b style="bottom:${(x.base / m * 100).toFixed(1)}%"></b>` : ''}</div>`;
  }
  $('tdBars').innerHTML = bars;
  bindTip($('tdBars'), (i) => {
    const x = h[i];
    const cmp = x.base ? `<span class="${x.views < x.base ? 'w' : 'g'}">對比 7 日均值 ${num(x.base)}（${sign(x.views / x.base - 1)}）</span>` : '';
    return `${h2(i)}:00–${h2(i)}:59${i === cur ? '（進行中）' : ''}<b>${num(x.views)} PV</b>${cmp}`;
  });
  $('tdAxis').innerHTML = Array.from({ length: 24 }, (_, i) => `<span>${i % 3 === 0 ? i : ''}</span>`).join('');
  const fbp = d.fbPages || [], fm = Math.max(1, ...fbp.map((x) => x.views));
  $('tdFb').innerHTML = fbp.map((x) => `<div><span title="${esc(x.name)}">${esc(x.name)}</span><s style="width:${(x.views / fm * 100).toFixed(1)}%"></s><em>${wan(x.views)}</em></div>`).join('');
  $('tdFbEmpty').hidden = !!fbp.length;
  $('tdRows').innerHTML = (d.top || []).map((x, i) => {
    const k = 'ga:' + i + ':' + (x.id || x.path);
    const url = 'https://' + x.host + x.path;
    const known = !!x.id;
    return `<tr data-key="${esc(k)}"><td class="l tr-ttl"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(x.title || x.path)}</a><small>${esc(x.host + x.path)}</small></td>
<td><span class="big">${num(x.views)}</span></td><td>${num(x.fb)}</td>
<td class="l"><div class="tr-pgs">${known && x.posted.length ? '<span class="u">已發 ' + x.posted.map((id) => esc(pageName(d.pages, id))).join('、') + '</span>' : ''}${known ? chips(k, x.todo, d.pages) : '<span class="u">網址無法比對</span>'}</div></td>
<td>${known ? syncBtn(k, url, x.todo, true) : ''}</td></tr>`;
  }).join('');
  $('tdEmpty').hidden = !!(d.top || []).length;
  $('trAt').textContent = '同步 ' + hhmm(d.at) + '・每 5 分鐘自動更新（GA4 資料最多晚幾分鐘）';
}

// ---- 讀取 ----
const curKey = () => (T.view === 'fb' ? 'fb' : T.site);
async function load(force = false) {
  const key = curKey();
  const my = ++T.seq;
  const msgEl = key === 'fb' ? $('trFbMsg') : $('trSiteMsg');
  try {
    const d = key === 'fb' ? await tb.api.call('/fb/trends/fb') : await tb.api.call('/fb/trends/site?view=' + key);
    if (my !== T.seq) return;
    T.loadedAt[key] = Date.now();
    if (key === 'fb') { T.fb = d; renderFb(); }
    else {
      msgEl.hidden = true;
      if (key === 'realtime') { T.rt = d; $('siteRt').hidden = false; renderRt(); } else { T.today = d; $('siteToday').hidden = false; renderToday(); }
    }
  } catch (e) {
    if (my !== T.seq) return;
    msgEl.textContent = errMsg(e); msgEl.hidden = false;
    if (key !== 'fb') { $('siteRt').hidden = true; $('siteToday').hidden = true; }
    if (!force) T.loadedAt[key] = Date.now();   // 失敗也等下一輪，不連續重打
  }
}
function schedule() {
  clearTimeout(T.timer); T.timer = 0;
  if (!T.on || document.visibilityState !== 'visible') return;
  const key = curKey(), wait = POLL_MS[key] - (Date.now() - T.loadedAt[key]);
  if (wait <= 0) { load().then(schedule); return; }
  T.timer = setTimeout(() => { load().then(schedule); }, wait);
}

// ---- 切換（hidden，不重建）----
function showView(v) {
  T.view = v;
  for (const b of $('trTabs').querySelectorAll('[data-tv]')) {
    const on = b.dataset.tv === v;
    b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    $('tp-' + b.dataset.tv).hidden = !on;
  }
  if (v === 'fb') renderFb(); else showSite(T.site, true);
  schedule();
}
function showSite(s, noSched) {
  T.site = s;
  for (const b of $('siteTabs').querySelectorAll('[data-site]')) { const on = b.dataset.site === s; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
  $('siteRt').hidden = s !== 'realtime' || !T.rt; $('siteToday').hidden = s !== 'today' || !T.today;
  $('trSiteMsg').hidden = true;
  if (s === 'realtime') renderRt(); else renderToday();
  if (!noSched) schedule();
}
// 外部（app.js）切到／切離趨勢
export function setTrendsActive(on) { T.on = on; if (on) showView(T.view); else schedule(); }

function onChip(e) {
  const pg = e.target.closest('[data-pg]');
  if (pg) {
    const k = pg.dataset.row, off = T.off.get(k) || new Set();
    if (off.has(pg.dataset.pg)) off.delete(pg.dataset.pg); else off.add(pg.dataset.pg);
    T.off.set(k, off);
    if (k.startsWith('fb:')) renderFb(); else renderToday();
    return;
  }
  const s = e.target.closest('[data-sync]');
  if (!s) return;
  const k = s.dataset.sync;
  let url = '', todo = [];
  if (k.startsWith('fb:')) { const it = T.fb.items.find((x) => rowKey(x) === k); if (it) { url = urlOf(it); todo = it.todo; } }
  else { const tr = s.closest('tr'); const i = [...$('tdRows').children].indexOf(tr); const x = T.today.top[i]; if (x) { url = 'https://' + x.host + x.path; todo = x.todo; } }
  const off = T.off.get(k) || new Set();
  const pages = todo.filter((id) => !off.has(id));
  if (!url || !pages.length) return;
  openSync(url, pages);
}

export function initTrends({ canPost }) {
  T.canPost = !!canPost;
  $('trTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tv]'); if (b) showView(b.dataset.tv); });
  $('trTabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault(); const v = T.view === 'fb' ? 'site' : 'fb'; showView(v); $('tv-' + v).focus();
  });
  $('siteTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-site]'); if (b) showSite(b.dataset.site); });
  $('trLab').addEventListener('click', (e) => { const b = e.target.closest('[data-lab]'); if (b) { T.lab = b.dataset.lab; renderFb(); } });
  $('trPage').addEventListener('change', () => { T.page = $('trPage').value; renderFb(); });
  $('trTodo').addEventListener('change', () => { T.onlyTodo = $('trTodo').checked; renderFb(); });
  $('trSortSpeed').addEventListener('click', () => { T.sortSpeed = !T.sortSpeed; renderFb(); });
  $('tp-fb').addEventListener('click', onChip);
  $('siteToday').addEventListener('click', onChip);
  $('trReload').addEventListener('click', async () => {
    const b = $('trReload'); fx.busy(b, '讀取中');
    await load(true); fx.idle(b); schedule();
  });
  document.addEventListener('visibilitychange', schedule);
  window.tbxTrends = { refresh: () => load(true), state: T };
}
