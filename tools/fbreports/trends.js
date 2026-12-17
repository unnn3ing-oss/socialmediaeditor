// 數據報表「趨勢」：臉書即時飆升（讀背景巡檢快照）、總站流量（GA4）
//   設計 docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §5
//   只在趨勢開著、子分頁看得到、分頁在前景時才自動更新（飆升 120 秒、即時 75 秒、今天 300 秒）
//   同步發文：寫 sessionStorage['tbx.fbpost.sync']＝{url, pages, at} 再開排程發布（排程發布讀一次就刪）
import { tb } from '../../sdk/toolbox.js';
import * as fx from '../../ui/fx.js';
import { replaceDateTime } from '../../ui/datetime.js';
import { setRowsAnimated } from './flip.js';
import { rollNumbers } from '../../ui/rollnum.js';
import { attachRangeCalendar } from '../../ui/rangecal.js';
import { liveRanking, sourceShare, cardHtml, linkBtn, EXT, url as safeHttps, chipList, chipsHtml, focusHtml } from './analytics-live.js';
import { renderAnalyticsHistory } from './analytics-history.js';
import { renderContent, initContent } from './analytics-content.js';
import { initDuty, setDutyActive, loadDuty } from './duty.js';
import { baseline, briefData, cuesHtml } from './analytics-brief.js';
import { isShown, onShownChange } from '../../ui/paneactive.js';
import { createTabShare, tokenScope } from '../../ui/tabshare.js';
import { createIdle, backoffMs, isRateLimited, BREAKER, RATE_COOLDOWN_MS } from '../../ui/pollguard.js';
import { COMPANY_KEY } from '../../sdk/api.js';
import { TYPE_NAME } from './calc.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-TW'));
const LAB = { surge: '飆升', rise: '上升', hot: '熱門', calc: '計算中', '': '' };
export const POLL_MS = { fb: 120000, realtime: 75000, today: 300000, duty: 300000 };
export const SYNC_KEY = 'tbx.fbpost.sync';

const CHANNELS = { social: '社群', search: '搜尋', line: 'LINE', direct: '直接／其他' };
const PARENT = { fb: 'social', threads: 'social', ig: 'social', other_social: 'social', line_news: 'line', line_ent: 'line' };
const RANGE_KEY = 'tbx.fbreports.siteRange';
const CHANNEL_KEY = 'tbx.fbreports.siteChannel';
const CHIP_KEY = 'tbx.fbreports.siteChip';   // 只存管道代號（粉專 ID 或來源代碼），不存資料
const drill = { channel: '', page: '', range: '1', entries: new Map(), panels: {}, open: new Map() };   // page＝選到的粉專膠囊；open＝文章卡貼文展開狀態（'文章|粉專' → 是否展開）

const analytics = { data: new Map(), pending: new Map(), custom: null, error: '', live: null };
const historyParams = () => {
  const range = T.site;
  if (range === 'custom' && !analytics.custom) return null;
  const source = $('analyticsSource').value;
  const params = new URLSearchParams({ range, source });
  if (range === 'custom') Object.entries(analytics.custom).forEach(([key, value]) => params.set(key, value));
  return params.toString();
};
const legacyToday = () => T.site === 'today' && ($('analyticsSource').value === 'all' || Object.hasOwn(CHANNELS, $('analyticsSource').value));
const analysisTab = () => T.view === 'content';

const T = {
  on: false, view: 'site', site: 'realtime', canPost: false,
  fb: null, rt: null, today: null, loadedAt: { fb: 0, realtime: 0, today: 0 },
  lab: '', page: '', onlyTodo: true, sort: '',
  off: new Map(),        // 列 key → 取消勾選的粉專 id
  timer: 0, pending: {}, siteErrors: {}, rtMinute: 1, rtMax: 1, rtRows: '',
  fails: {},             // 檢視 → 連續失敗次數（成功歸零；用來退避與熔斷）
  cool: {},              // 檢視 → 429 冷卻到什麼時候（毫秒時間戳）
  paused: false          // 久未操作而停止自動更新
};

// 多分頁共用：同一個瀏覽器開好幾個分頁時，同一份資料只由一個分頁去抓（ui/tabshare.js，只放記憶體）。
//   maxAge＝別的分頁在這麼久內抓過就直接用；手動重新整理（force）一定重抓。
const SHARE_AGE = { fb: 60000, realtime: 40000, today: 120000 };
const share = createTabShare();
const scopeKey = (path) => {
  let who = '';
  try { who = tokenScope(JSON.parse(localStorage.getItem(COMPANY_KEY))?.token); } catch { /* 沒憑證就不分人 */ }
  return who + '|' + path;
};
const sget = (path, maxAge, force) => share.get(scopeKey(path), () => tb.api.call(path), { maxAge: force ? 0 : maxAge });
// 久未操作：停止自動更新，操作後立刻補抓（見 ui/pollguard.js）
const idle = createIdle({ onWake: () => { T.paused = false; schedule(); } });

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
// 今天 RD 已排的粉專（不列還沒發、不同步）
const plannedTxt = (planned, pages) => (planned || []).length
  ? `<span class="u tr-rd">RD 已排 ${planned.map((x) => esc(pageName(pages, x.id)) + ' ' + esc(x.t)).join('、')}</span>` : '';
function syncBtn(key, url, todo, primary) {
  if (!T.canPost) return '';
  if (!url) return '<span class="u">網址未知</span>';
  const off = T.off.get(key) || new Set();
  const n = todo.filter((id) => !off.has(id)).length;
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'} btn-sm tr-sync" data-sync="${esc(key)}"${n ? '' : ' disabled'}>同步發文（${n}）</button>`;
}

// ---- 臉書即時飆升（左側建議先看＋狀態卡＋貼文卡，2026-12-08）----
const rowKey = (it) => 'fb:' + it.id;
function fbList() {
  const d = T.fb;
  if (!d) return [];
  let list = d.items.filter((it) => (!T.lab || it.label === T.lab) && (!T.page || it.page === T.page) && (!T.onlyTodo || it.todo.length));
  if (T.sort === 'speed') list = [...list].sort((a, b) => (b.speed || 0) - (a.speed || 0));
  return list;
}
const isHot = (it) => it.label === 'surge' || it.label === 'rise' || it.label === 'hot';
const LEVEL = { surge: 5, rise: 4, hot: 3 };
const unitOf = (it) => it.basis === 'view' ? '瀏覽／分' : '互動／分';
const metaTxt = (it) => `${it.pageName}・${TYPE_NAME[it.type] || '貼文'}・${ago(it.created)}`;
const urlOf = (it) => it.href || '';
const postUrl = (it) => /^\d+_\d+$/.test(String(it.id)) ? 'https://www.facebook.com/' + it.id : '';
// 還沒發（可點選取消）｜RD 已排：與文章卡同一列各占一半
function fbTodo(k, it, pages) {
  if (!it.href) return '';
  const rd = (it.planned || []).length ? `<p class="al-planned"><span>RD 已排</span>${it.planned.map((x) => `<b>${esc(pageName(pages, x.id))} ${esc(x.t)}</b>`).join('')}</p>` : '';
  return (it.todo.length ? `<p class="al-todo"><span>還沒發</span>${chips(k, it.todo, pages)}</p>` : '<p class="al-todo is-done">顯示中的粉專都已發或已排</p>') + rd;
}
function fbCard(it, i, pages) {
  const k = rowKey(it);
  const prev = it.acc > 0 && it.speed != null ? Math.round(it.speed / it.acc) : null;
  const dir = it.acc == null ? 'unknown' : it.acc > 1 ? 'up' : it.acc < 1 ? 'down' : 'steady';
  return cardHtml({
    id: it.id, dir, level: LEVEL[it.label] || 0, pic: safeHttps(it.pic), rank: i + 1, tag: LAB[it.label], meta: metaTxt(it),
    title: it.title || '（沒有標題）', sub: it.views > 0 ? `累計 ${num(it.views)} 瀏覽` : '累計瀏覽入帳中',
    unit: unitOf(it), rows: [['前一輪', prev], ['這一輪', it.speed, true]],
    big: it.speed == null ? '—' : '+' + num(it.speed), bigUnit: unitOf(it),
    trend: it.acc == null ? '加速計算中' : '加速 ' + it.acc + '×', trendUnit: it.acc == null ? '' : '較前一輪巡檢',
    heatName: LAB[it.label] || '一般', todo: fbTodo(k, it, pages),
    act: syncBtn(k, urlOf(it), it.todo, isHot(it)) + linkBtn(postUrl(it), '貼文', '開啟臉書貼文')
  });
}
// 建議先看：還有粉專沒發的飆升／上升貼文（最多 3 則）＋還沒發總結
function fbCues(d) {
  const items = d.items.filter((it) => !T.page || it.page === T.page);
  const cues = items.filter((it) => (it.label === 'surge' || it.label === 'rise') && it.todo.length).slice(0, 3).map((it) => {
    const k = rowKey(it);
    const go = `<button type="button" class="btn btn-secondary btn-sm" data-brief-goto="${esc(it.id)}">看貼文</button>`;
    const link = it.href ? `<a class="btn btn-secondary btn-sm sb-link" href="${esc(it.href)}" target="_blank" rel="noopener noreferrer" aria-label="開啟原文（新分頁）" title="開啟原文">${EXT}</a>` : '';
    return { tone: 'hot', label: LAB[it.label], badge: it.speed == null ? '—' : '+' + num(it.speed), title: it.title || '（沒有標題）',
      meta: `${it.pageName}・${unitOf(it)}${it.acc == null ? '' : '・加速 ' + it.acc + '×'}`, act: syncBtn(k, urlOf(it), it.todo, true) + go + link };
  });
  const todo = items.filter((it) => isHot(it) && it.todo.length);
  if (todo.length) {
    const per = new Map();
    for (const it of todo) for (const id of it.todo) per.set(id, (per.get(id) || 0) + 1);
    cues.push({ tone: 'warn', label: '還沒發', badge: todo.length + ' 篇', title: '熱門貼文還有粉專沒發',
      meta: [...per].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${pageName(d.pages, id)} ${n} 篇`).join('、'),
      act: T.onlyTodo ? '' : '<button type="button" class="btn btn-secondary btn-sm" data-fb-only-todo>只看還沒發</button>' });
  }
  return { at: d.at, cues };
}
function fbStatus(d) {
  const items = d.items.filter((it) => !T.page || it.page === T.page);
  const n = (lab) => items.filter((it) => it.label === lab).length;
  const todoPosts = items.filter((it) => it.todo.length);
  const sc = (k, name, head, v, sub, on, attr) => `<button type="button" class="st-sc c-${k}" ${attr} aria-pressed="${on}"><span class="h">${esc(name)}<span>${esc(head)}</span></span><span class="v" data-roll="v-${k}">${v}</span><span class="s">${sub}</span></button>`;
  return sc('all', '全部', items.length + ' 篇', num(items.length), '近 24 小時巡檢到的貼文', !T.lab, 'data-lab=""')
    + sc('surge', '飆升', '', num(n('surge')), '速度遠高於基準', T.lab === 'surge', 'data-lab="surge"')
    + sc('rise', '上升', '', num(n('rise')), '速度高於基準', T.lab === 'rise', 'data-lab="rise"')
    + sc('hot', '熱門', '', num(n('hot')), '累計量大', T.lab === 'hot', 'data-lab="hot"')
    + sc('todo', '還沒發', '', num(todoPosts.reduce((t, it) => t + it.todo.length, 0)) + ' 次', `${todoPosts.length} 篇 × 粉專・點選只看這些`, T.onlyTodo, 'data-fb-todo');
}

function renderFb() {
  const d = T.fb;
  const msg = $('trFbMsg');
  if (!d) return;
  const sel = $('trPage'), keep = T.page;
  sel.innerHTML = '<option value="">全部粉專</option>' + (d.pages || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  sel.value = (d.pages || []).some((p) => p.id === keep) ? keep : '';
  T.page = sel.value;
  $('trTodo').checked = T.onlyTodo;
  $('trSort').value = T.sort;
  if (!d.on) { msg.textContent = '背景採樣還沒開（到管理頁「發文設定 → 趨勢設定」打開，之後每 4 分鐘更新）。'; msg.hidden = false; }
  else if (d.state && d.state.error) { msg.textContent = '上次巡檢有錯誤：' + d.state.error; msg.hidden = false; }
  else msg.hidden = true;
  $('trAt').textContent = d.at ? '背景每 4 分鐘更新・上次 ' + hhmm(d.at) : '還沒有巡檢資料';
  const row = $('trLab');
  const focus = row.contains(document.activeElement) ? [...row.children].indexOf(document.activeElement) : -1;
  row.innerHTML = fbStatus(d);
  rollNumbers(row);
  if (focus >= 0) row.children[focus]?.focus({ preventScroll: true });
  const side = cuesHtml(fbCues(d), { canPost: T.canPost, hint: d.at ? hhmm(d.at) + ' 巡檢' : '',
    rule: '飆升、上升、熱門依各粉專自己的近期基準；還沒發＝今天 RD 沒排、近 24 小時也沒發。', empty: '目前沒有還沒發的飆升、上升貼文。' });
  if ($('fbSide').innerHTML !== side) $('fbSide').innerHTML = side;
  $('fbSide').hidden = !d.items.length;
  const list = fbList();
  $('trEmpty').hidden = !!list.length;
  $('trEmpty').textContent = d.items.length ? '沒有符合條件的貼文。' : '還沒有資料（背景採樣打開後約 4 分鐘出現）。';
  $('trCards').innerHTML = list.map((it, i) => fbCard(it, i, d.pages)).join('');
  rollNumbers($('trCards'));
}

// ---- 總站流量 ----
const GCOL = { all: 'var(--src-fb)', social: 'var(--src-fb)', search: 'var(--src-google)', line: 'var(--src-line)', direct: 'var(--src-direct)' };
const SCOL = { FB: 'var(--src-fb)', Threads: 'var(--src-threads)', IG: 'var(--src-ig)', 其他社群: 'var(--src-other)', Google: 'var(--src-google)', Yahoo: 'var(--src-yahoo)', Bing: 'var(--src-bing)', 其他搜尋: 'var(--src-search-other)', 新聞: 'var(--src-line)', 娛樂: 'var(--src-line-ent)' };
const DIR_NOTE = '直接、AI 助理、其他';
const wan = (v) => (v == null ? '—' : v >= 10000 ? (Math.round(v / 1000) / 10).toLocaleString('zh-TW') + ' 萬' : Math.round(v).toLocaleString('zh-TW'));
const pct = (r) => (r > 0 && r < 0.005 ? '<1%' : Math.round(r * 100) + '%');
const sign = (d) => (d >= 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + '%';
const h2 = (h) => String(h).padStart(2, '0');
// 和 7 日均值比：門檻與快報、智慧洞察共用（analytics-brief.js 的 baseline）
function stateHtml(val, base, small) {
  if (val == null) return '<span class="st-p p-ok">目前無法比較</span>';
  if (!base) return `<span class="st-p p-ok">還沒有 7 日均值</span>`;
  const b = baseline(val, base);
  return `<span class="st-p p-${b.tone}">${b.text} ${sign(b.d)}</span><small>${esc(small)}</small>`;
}
function sparkSvg(pts, c) {
  const n = pts.length, m = Math.max(1, ...pts);
  if (n < 2) return '';
  if (pts.some((v) => v == null)) {
    const d = linePath(pts, (i) => i / (n - 1) * 100, (v) => 100 - v / m * 100);
    return d ? `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" style="fill:none;stroke:${c}" vector-effect="non-scaling-stroke"/></svg>` : '';
  }
  const d = pts.map((p, i) => `${(i / (n - 1) * 100).toFixed(1)},${(34 - p / m * 28).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,34 ${d} 100,34" style="fill:${c}" opacity=".14"/><polyline points="${d}" style="fill:none;stroke:${c}" stroke-width="1.2" opacity=".7" vector-effect="non-scaling-stroke"/></svg>`;
}
// 五張來源卡片：all＝{ head, value, spark, sub }；groups＝後端 groups（null＝讀不到來源）
function srcCards(all, groups, valOf, sparkOf) {
  const card = (k, name, head, v, sp, sub) => `<button type="button" class="st-sc c-${k}" data-channel="${k}" aria-pressed="${(drill.channel || 'all') === k}"><span class="h">${esc(name)}<span>${esc(head)}</span></span><span class="v" data-roll="v-${k}">${v}</span>${sp}<span class="s">${sub}</span></button>`;
  let h = card('all', '全部', all.head, all.value, sparkSvg(all.spark, GCOL.all), esc(all.sub));
  for (const k of ['social', 'search', 'line', 'direct']) {
    const g = (groups || []).find((x) => x.key === k);
    const name = CHANNELS[k];
    if (!g) { h += card(k, name, '', '—', '', '<span class="u">來源讀不到</span>'); continue; }
    const sub = k === 'direct' ? esc(DIR_NOTE) : g.subs.filter((x) => x.share > 0).map((x) => `<i style="--c:${SCOL[x.name] || 'var(--src-other)'}">${esc(x.name)} ${pct(x.share)}</i>`).join('');
    h += card(k, name, pct(g.share), valOf(g), sparkSvg(sparkOf(g), GCOL[k]), sub);
  }
  return h;
}
function renderSourceCards(id, html) {
  const row = $(id);
  const active = row.contains(document.activeElement) ? document.activeElement.dataset.channel : '';
  row.innerHTML = html;
  rollNumbers(row);
  if (active) row.querySelector(`[data-channel="${active}"]`)?.focus({ preventScroll: true });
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

function linePath(views, x, y) {
  return views.map((pv, i) => pv == null ? '' :
    `${views[i - 1] == null ? 'M' : 'L'}${x(i)},${y(pv)}`).join(' ');
}

// 每分鐘占一等寬區間，兩種圖的點選位置相同。
const minuteCenter = (i, count) => (i + .5) * 100 / count;

// 直條用 HTML 方塊畫（SVG 在 preserveAspectRatio=none 下圓角會被拉扁）
// 深淺依流量表現：和近 30 分鐘（完整分鐘）平均差 15% 以上分深／淺；7 日均值改在游標小卡以膠囊顯示
function barLevel(views, ref) {
  if (!ref) return 'mid';
  const p = Math.round((views / ref - 1) * 100);
  return p >= 15 ? 'high' : p <= -15 ? 'low' : 'mid';
}
function rtBars(series, x, y, ref) {
  const width = 68 / Math.max(1, series.length);
  return series.map(({ min, views }, i) => {
    if (views == null) return '';
    const left = x(i) - width / 2, height = 100 - y(views);
    const level = min === 0 ? '' : ' is-' + barLevel(views, ref);
    const from = min === 0 ? curBarFrom(height) : '';   // 本分鐘累計中的直條：從上次的高度長上去
    return `<i class="st-pv-bar${min === 0 ? ' is-current' : level}${views === 0 ? ' is-zero' : ''}" style="left:${left}%;width:${width}%;height:${height}%${from}"></i>`;
  }).join('');
}
let curBarPrev = null;   // 上一次畫的本分鐘直條高度（%）；同高度重畫（例如拖游標）不重播動畫
function curBarFrom(height) {
  const prev = curBarPrev;
  curBarPrev = height;
  return prev != null && prev !== height ? `;--from:${prev}%` : prev === height ? ';animation:none' : '';
}

// 7 日參照膠囊：該時間點所屬小時的 7 日均值（舊版後端沒有逐點 base 時，只有本小時用 d.base）；選來源時沒有均值不顯示
function weekPill(x, d) {
  const hourOf = (ms) => new Date(ms + 8 * 3600000).getUTCHours();
  const week = x.base ?? (d.base && hourOf(d.at - x.min * 60000) === d.base.hour ? d.base.pvMin : null);
  if (!week) return '';
  if (x.views == null || x.min === 0) return `<em class="st-week">近 7 日 ${num(week)}</em>`;
  const b = baseline(x.views, week);
  const p = Math.round(b.d * 100);   // 台股習慣：正紅負綠，依顯示的百分比正負（±0% 不上色）
  return `<em class="st-week${p > 0 ? ' w-pos' : p < 0 ? ' w-neg' : ''}">近 7 日 ${num(week)}・${sign(b.d)}</em>`;
}
function showRtPoint(index) {
  const d = T.rtPlotData;
  const x = d?.series[index];
  if (!x) return;
  const cursor = $('rtCursor');
  const point = $('rtPoint');
  const detail = [
    hhmm(d.at - x.min * 60000) + (x.min === 0 ? '（本分鐘累計中）' : ''),
    x.views == null ? '尚無回傳值' : num(x.views) + ' PV',
    x.users == null ? '' : num(x.users) + ' 位活躍使用者'
  ].filter(Boolean).join(' · ');
  point.value = index;
  point.setAttribute('aria-valuetext', detail);
  cursor.style.left = minuteCenter(index, d.series.length) + '%';
  cursor.style.setProperty('--pv-y', ((1 - (x.views ?? 0) / T.rtMax) * 100) + '%');
  cursor.classList.toggle('no-value', x.views == null);
  // 游標小卡：浮在該時間點上方；太靠上改放下方，靠左右邊緣時對齊邊緣
  const tip = $('rtFoot'), at = minuteCenter(index, d.series.length), top = (1 - (x.views ?? 0) / T.rtMax) * 100;
  tip.innerHTML = `<b>${esc(hhmm(d.at - x.min * 60000))}${x.min === 0 ? '<small>（本分鐘累計中）</small>' : ''}</b>`
    + `<span>${x.views == null ? '尚無回傳值' : num(x.views) + ' PV'}</span>${x.users == null ? '' : `<small>${num(x.users)} 位活躍使用者</small>`}`
    + weekPill(x, d);
  tip.style.left = at + '%';
  tip.style.top = top + '%';
  tip.classList.toggle('is-below', top < 40);
  tip.dataset.edge = at < 15 ? 'start' : at > 85 ? 'end' : '';
  tip.setAttribute('aria-label', detail);
  // 上一分鐘懸浮卡：選到它底下的時間點才隱藏
  const hero = $('rtHero'), plot = $('rtPlot').getBoundingClientRect(), card = hero.getBoundingClientRect();
  const covered = !hero.hidden && card.width > 0 && plot.width * at / 100 <= card.right - plot.left + 8;
  hero.classList.toggle('is-away', covered);
  T.rtMinute = x.min;
}

function renderRtChart(d) {
  const s = d.series || [];
  const views = s.map((x) => x.views);
  const done = s.filter((p) => p.min !== 0 && p.views != null);
  const avg = done.length ? done.reduce((sum, p) => sum + p.views, 0) / done.length : null;
  const max = Math.max(1, avg || 0, ...views);
  const unit = 10 ** Math.floor(Math.log10(max / 5));
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * unit >= max / 5) || 10) * unit);
  const levels = Math.ceil(max / step);
  T.rtMax = step * levels;
  const y = (pv) => 100 - pv / T.rtMax * 100;
  const x = (i) => minuteCenter(i, s.length);
  const ticks = Array.from({ length: levels + 1 }, (_, i) => 100 * i / levels);
  const grid = ticks.map((v) => `<line class="st-grid-line" x1="0" x2="100" y1="${v}" y2="${v}"/>`).join('');
  $('rtGraph').innerHTML = grid
    + (avg == null ? '' : `<line class="st-base-line" x1="0" x2="100" y1="${y(avg)}" y2="${y(avg)}"/>`);
  $('rtBars').innerHTML = rtBars(s, x, y, avg);
  $('rtScale').innerHTML = ticks.map((v) => `<span>${num(Math.round(T.rtMax * (1 - v / 100)))}</span>`).join('');
  const at = (i) => hhmm(d.at - s[i].min * 60000);
  $('rtAxis').innerHTML = s.length ? `<span>${at(0)}</span><span>${at(Math.floor((s.length - 1) / 2))}</span><span>${at(s.length - 1)}</span>` : '';
  $('rtBaseline').hidden = avg == null;
  if (avg != null) $('rtBaseline').textContent = '近 30 分平均 ' + num(Math.round(avg)) + ' PV／分';
  $('rtShade').textContent = '深＝高於平均 15% 以上・淺＝低於 15% 以上';
  $('rtPoint').max = Math.max(0, s.length - 1);
  $('rtPoint').disabled = s.length < 2;
  $('rtCursor').hidden = !s.length;
  if (s.length) {
    const index = s.findIndex((x) => x.min === T.rtMinute);
    showRtPoint(index < 0 ? s.length - 1 : index);
  } else { $('rtFoot').textContent = '目前沒有每分鐘資料'; $('rtFoot').style.left = '50%'; $('rtFoot').style.top = '50%'; }
}

// 即時有文章來源占比時，來源卡（全部／社群／搜尋／LINE／直接）都用同一組文章卡與趨勢指標
const liveCards = () => !!analytics.live;
function renderRtTop() {
  const all = T.rt?.top || [];
  const source = drill.channel || $('analyticsSource').value;
  if (analytics.live) {
    const rows = liveRanking(analytics.live.items, { source, page: drill.page, open: drill.open, sort: $('rtSort').value, pages: analytics.live.pages || [], canPost: T.canPost,
      query: $('rtSearch').value.trim().normalize('NFKC').toLowerCase() });
    if (rows !== T.rtRows) { setRowsAnimated($('rtTop'), rows); T.rtRows = rows; rollNumbers($('rtTop')); }
    $('rtTopEmpty').hidden = !!rows;
    $('rtTopEmpty').textContent = '這個條件沒有可辨識的即時文章。';
    const pageName = drill.page && (analytics.live.pages || []).find((p) => p.id === drill.page)?.name;
    const label = pageName || CHANNELS[source] || $('analyticsSource').selectedOptions[0]?.text || '';
    $('rtRankH').textContent = source === 'all' && !drill.page ? '即時文章排行' : label + '帶來的即時文章（推估）';
    $('rtRankNote').textContent = source === 'all' && !drill.page ? '前 100 個熱門標題內最多顯示 30 筆；熱度依這批可比較文章的速度分級，粉專 PV 為估算。'
      : '依各篇今天的來源占比推估' + label + '的 PV 與速度；熱度在這批文章內分級。';
    return;
  }
  if (source !== 'all') {
    $('rtTop').replaceChildren();
    T.rtRows = '';
    $('rtTopEmpty').hidden = false;
    $('rtTopEmpty').textContent = '目前缺少此來源的文章歸因資料。';
    return;
  }
  $('rtRankH').textContent = '即時文章排行';
  $('rtRankNote').textContent = '依頁面標題彙總的近 30 分鐘 PV，最多 20 筆。';
  const query = $('rtSearch').value.trim().normalize('NFKC').toLowerCase();
  const order = $('rtSort').value === 'asc' ? 1 : -1;
  const list = all.filter((x) => x.title.normalize('NFKC').toLowerCase().includes(query))
    .sort((a, b) => order * (a.views - b.views));
  const rows = list.map((x) => `<li><div class="r-line"><span class="r-text">${esc(x.title)}</span><span class="r-val" data-roll="t:${esc(x.title)}">${num(x.views)}</span></div></li>`).join('');
  if (T.rtRows !== rows) {
    $('rtTop').innerHTML = rows;
    T.rtRows = rows;
    rollNumbers($('rtTop'));
  }
  const empty = $('rtTopEmpty');
  empty.hidden = !!list.length;
  if (!list.length) empty.textContent = all.length ? '沒有符合搜尋的頁面' : '目前沒有熱門頁面資料';
}

function renderRt() {
  const d = T.rt;
  if (!d) return;
  const s = d.series || [], k = d.kpi || {}, base = d.base && d.base.pvMin;
  const views = s.map((x) => x.views);
  const hasGaps = views.some((v) => v == null);
  // 全部卡和其他來源卡同口徑（上一分鐘 PV），近 30 分鐘總量放在副標
  renderSourceCards('rtSrc', srcCards({ head: '100%', value: num(k.pv), spark: views, sub: '近 30 分鐘 ' + num(k.views30) + (hasGaps && k.views30 != null ? ' PV（已回傳）' : ' PV') },
    d.groups, (g) => k.pv == null ? '—' : '~' + num(Math.round(g.share * k.pv)), () => []));
  const selection = drill.channel || $('analyticsSource').value;
  const share = sourceShare(d.groups, selection);
  const selected = selection !== 'all';
  const b = briefData(d, analytics.live?.items);
  const side = cuesHtml(b, { canPost: T.canPost });
  if (side !== T.side) { $('rtSide').innerHTML = side; T.side = side; }
  $('rtSide').hidden = !side;
  const estimate = (n) => n == null || share == null ? null : Math.round(n * share);
  T.rtPlotData = selected ? { ...d, base: null, series: s.map((x) => ({ ...x, views: estimate(x.views), users: null, base: null })) } : d;
  $('rtPv').textContent = selected && estimate(k.pv) != null ? '約 ' + num(estimate(k.pv)) : num(estimate(k.pv));
  rollNumbers($('rtPv'));
  $('rtOn').innerHTML = selected ? esc((CHANNELS[selection] || $('analyticsSource').selectedOptions[0].text) + ' · 依今日來源占比估算') : `近 5 分鐘活躍 <span data-roll="active5">${num(k.active5)}</span> 人`;
  rollNumbers($('rtOn'));
  $('rtGaps').hidden = !hasGaps;
  // 圖表標題右側：所選渠道的即時使用者（近 5 分鐘活躍×今日來源占比）與這小時（整點起）累計 PV；選渠道時為估算
  const hr = k.hour || {};
  const name = selected ? (CHANNELS[selection] || $('analyticsSource').selectedOptions[0].text) : '全站';
  const approx = selected ? '約 ' : '';
  const users = estimate(k.active5), hourPv = estimate(hr.views);
  const span = hr.from ? `${hhmm(hr.from)}${hr.full ? '' : ' 起'}–現在` : '';
  $('rtNow').innerHTML = users == null && hourPv == null ? '' :
    `<span>${esc(name)}即時使用者 <b data-roll="users">${users == null ? '—' : approx + num(users)}</b> 人</span>` +
    `<span title="${hr.full ? '整點到現在' : 'GA4 即時報表回傳的分鐘不到整點，從最早那分鐘算'}">${esc(span)} 累計 <b data-roll="hour">${hourPv == null ? '—' : approx + num(hourPv)}</b> PV</span>`;
  rollNumbers($('rtNow'));
  // 懸浮卡：和近 7 日此時均值比（圖上的虛線與深淺是和近 30 分平均比）
  const week = selected ? null : baseline(k.pv, base);
  const wp = week ? Math.round(week.d * 100) : 0;   // 正紅負綠（台股習慣），依顯示的百分比正負
  $('rtState').innerHTML = week ? `<span class="st-p ${wp > 0 ? 'p-pos' : wp < 0 ? 'p-neg' : 'p-ok'}" title="近 7 日此時均值 ${num(base)} PV／分（${h2(d.base.hour)}:00–${h2(d.base.hour)}:59）">${wp > 0 ? '▲ ' : wp < 0 ? '▼ ' : ''}近 7 日 ${sign(week.d)}</span>`
    : `<span class="st-p p-ok">${selected ? '近 7 日：無來源均值' : '近 7 日：尚無均值'}</span>`;
  renderRtChart(T.rtPlotData);
  renderChips();
  renderRtTop();
  $('trAt').textContent = '資料時間 ' + hhmm(d.fetchedAt || d.at) + (d.stale ? '・資料略舊，稍後自動重查' : '・約每分鐘更新');
}
function renderToday() {
  const d = T.today;
  if (!d) return;
  const h = d.hours || [], cur = d.hour != null ? d.hour : (h.length ? h[h.length - 1].h : 0);
  const now = h2(cur) + ':' + h2(d.min || 0);
  const totSpark = h.map((x) => x.views);
  const vs = d.baseToNow ? '對比 7 日同時段 ' + sign(d.total / d.baseToNow - 1) : '今天 00:00 到現在';
  $('tdRange').textContent = '00:00 到現在（' + now + '）';
  renderSourceCards('tdSrc', srcCards({ head: '今天 PV', value: wan(d.total), spark: totSpark, sub: vs },
    d.groups, (g) => wan(g.views), (g) => (g.hours || []).slice(0, cur + 1)));
  $('tdTotal').textContent = wan(d.total);
  rollNumbers($('tdTotal'));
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
  $('tdRows').innerHTML = (d.top || []).map((x) => {
    const k = 'ga:' + (x.id || x.host + x.path);
    const url = 'https://' + x.host + x.path;
    const known = !!x.id;
    return `<tr data-key="${esc(k)}"><td class="l tr-ttl"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(x.title || x.path)}</a><small>${esc(x.host + x.path)}</small></td>
<td><span class="big">${num(x.views)}</span></td><td>${num(x.fb)}</td>
<td class="l"><div class="tr-pgs">${known && x.posted.length ? '<span class="u">已發 ' + x.posted.map((id) => esc(pageName(d.pages, id))).join('、') + '</span>' : ''}${known ? chips(k, x.todo, d.pages) + plannedTxt(x.planned, d.pages) : '<span class="u">網址無法比對</span>'}</div></td>
<td>${known ? syncBtn(k, url, x.todo, true) : ''}</td></tr>`;
  }).join('');
  $('tdEmpty').hidden = !!(d.top || []).length;
  $('trAt').textContent = '資料時間 ' + hhmm(d.fetchedAt || d.at) + (d.stale ? '・資料略舊，稍後自動重查' : '・每 5 分鐘重查');
}

const drillKey = (view) => [view, drill.channel, view === 'realtime' ? drill.range : ''].join(':');
const precisePct = (v) => (v * 100).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + '%';
const safeUrl = (href) => {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? esc(url.href) : '';
  } catch { return ''; }
};

const barWidth = (share) => Math.min(100, Math.max(0, Number(share) * 100 || 0)) + '%';

function pageRow(source, articleKey) {
  const posts = source.posts || [];
  const values = `<span class="st-page-name">${esc(source.name)}</span>
    <span class="st-meter st-page-meter" aria-hidden="true"><span style="width:${barWidth(source.share)}"></span></span>
    <span class="st-page-value">${wan(source.views)} PV <small>${precisePct(source.share)}</small></span>`;
  if (!source.page) return `<div class="st-page-row st-page-unmarked">${values}</div>`;
  return `<details class="st-posts" data-detail="${articleKey}:${esc(source.page)}">
    <summary class="st-page-row">${values}<span class="st-page-toggle">${posts.length} 則</span></summary>
    ${posts.length ? `<ul>${posts.map((post) => {
      const title = esc(post.title || '臉書貼文');
      const href = safeUrl(post.href);
      return `<li><span>${href ? `<a href="${href}" target="_blank" rel="noopener">${title}</a>` : title}</span><small>瀏覽 ${num(post.views)}</small></li>`;
    }).join('')}</ul>` : '<p class="hint">近 24 小時沒有可比對的貼文。</p>'}
  </details>`;
}

function sourceChart(sources, channel, articleKey, realtime) {
  if (!sources.length) return '';
  if (channel === 'social') {
    const pages = sources.filter((source) => source.page);
    const more = pages.slice(3);
    return `<div class="st-source-row">
      <h5>今日 FB 導流</h5>
      <div class="st-page-list">
        ${pages.slice(0, 3).map((source) => pageRow(source, articleKey)).join('')}
        ${more.length ? `<details class="st-more-pages" data-detail="${articleKey}:more"><summary>更多粉專（${more.length}）</summary>
          ${more.map((source) => pageRow(source, articleKey)).join('')}</details>` : ''}
        ${sources.filter((source) => !source.page).map((source) => pageRow(source, articleKey)).join('')}
      </div>
    </div>`;
  }
  const entries = sources.map((source) => ({ ...source, color: SCOL[source.name] || 'var(--src-direct)' }));
  return `<div class="st-source-row">
    <h5>${realtime ? '今日來源' : '來源分布'}</h5>
    <div class="st-source-bar" aria-hidden="true">${entries.map((source) => `<span style="width:${barWidth(source.share)};--source-color:${source.color}"></span>`).join('')}</div>
    <ul class="st-source-legend">${entries.map((source) => `<li style="--source-color:${source.color}">
      <strong>${esc(source.name)}</strong> <span>${wan(source.views)} PV（${precisePct(source.share)}）</span></li>`).join('')}</ul>
  </div>`;
}

function articleCard(item, view, range, channel) {
  const realtime = view === 'realtime';
  const perMinute = realtime && range === '1';
  const href = safeUrl(item.href), pic = safeUrl(item.pic);
  const articleKey = esc(item.href || item.title);
  const share = item.channelShare;
  return `<article class="st-article">
    <div class="st-article-head${pic ? ' has-pic' : ''}">
      ${pic ? `<img src="${pic}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div class="st-article-copy">
        <div class="st-article-meta">${item.category ? `<span class="st-category">${esc(item.category)}</span>` : ''}
          ${item.articleShare != null ? `<span>${CHANNELS[channel]}佔此文 ${precisePct(item.articleShare)}</span>` : ''}</div>
        <h4>${esc(item.title)}</h4>
      </div>
      <div class="st-article-views">${item.views == null ? '<span>無法推估</span>' : `<strong>${realtime ? '~' : ''}${wan(item.views)}</strong> <span>PV${perMinute ? '／分' : ''}</span>`}</div>
      ${share != null ? `<div class="st-article-share">
        <div class="st-meter" aria-hidden="true"><span style="width:${barWidth(share)}"></span></div>
        <span>佔${CHANNELS[channel]} ${precisePct(share)}</span>
      </div>` : ''}
    </div>
    ${sourceChart(item.sources || [], channel, articleKey, realtime)}
    ${href ? `<a class="st-news-link" href="${href}" target="_blank" rel="noopener">看新聞${EXT}</a>` : ''}
  </article>`;
}

function renderDrill(view) {
  const realtime = view === 'realtime';
  const panel = drill.panels[view];
  if (!panel) return;
  const channel = drill.channel;
  const prefix = realtime ? 'rt' : 'td';
  const pressed = channel || (realtime ? PARENT[$('analyticsSource').value] || $('analyticsSource').value : '') || 'all';
  for (const button of $(prefix + 'Src').querySelectorAll('[data-channel]')) {
    button.setAttribute('aria-pressed', String(button.dataset.channel === pressed));
  }
  const cards = realtime && liveCards();
  panel.hidden = !channel || cards;
  $(prefix + 'Overview').hidden = !realtime && !!channel;
  $(prefix + 'OverviewRank').hidden = !!channel && !cards;
  if (cards) return;
  if (!channel) return;

  panel.querySelector('.st-drill-title').textContent = CHANNELS[channel] + (realtime ? '即時流量來源新聞（推估）' : '今日流量來源新聞');
  panel.querySelector('.st-drill-hint').textContent = realtime ? '依各篇文章今天的來源占比推估。每分鐘取上一個完整分鐘。' : '';
  const ranges = panel.querySelector('.st-drill-ranges');
  ranges.hidden = !realtime;
  for (const button of ranges.querySelectorAll('button')) {
    const selected = button.dataset.range === drill.range;
    button.classList.toggle('is-on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }

  const key = drillKey(view);
  const entry = drill.entries.get(key);
  const status = panel.querySelector('.st-drill-status');
  status.textContent = entry?.error || '';
  status.hidden = !entry?.error;
  panel.querySelector('.st-drill-sk').hidden = !entry?.pending || !!entry?.data;
  const results = panel.querySelector('.st-drill-results');
  for (const child of results.children) child.hidden = child.dataset.key !== key;
  if (!entry?.data) return;
  let list = [...results.children].find((child) => child.dataset.key === key);
  if (!list) {
    list = document.createElement('div');
    list.className = 'st-article-list';
    list.dataset.key = key;
    results.append(list);
  }
  if (entry.renderedData === entry.data && entry.renderedLimit === entry.limit) return;
  const open = new Set([...list.querySelectorAll('details[open]')].map((details) => details.dataset.detail));
  const active = list.contains(document.activeElement) ? document.activeElement.closest('details')?.dataset.detail : null;
  const items = entry.data.items || [];
  list.innerHTML = items.slice(0, entry.limit).map((item) => articleCard(item, view, drill.range, channel)).join('') +
    (items.length > entry.limit ? '<button type="button" class="btn btn-secondary st-load-more">載入更多</button>' : '') +
    (items.length ? '' : '<p class="hint">目前沒有這個渠道的文章流量。</p>');
  rollNumbers(list, 'list:' + key);
  for (const details of list.querySelectorAll('details')) {
    if (open.has(details.dataset.detail)) details.open = true;
    if (active && details.dataset.detail === active) details.querySelector('summary').focus({ preventScroll: true });
  }
  entry.renderedData = entry.data;
  entry.renderedLimit = entry.limit;
}

async function loadDrill(view, refresh = false, force = false) {
  if (!drill.channel || (view === 'realtime' && liveCards())) return;
  const key = drillKey(view);
  const entry = drill.entries.get(key) || { limit: 20 };
  if (entry.pending || (!refresh && entry.data && Date.now() - entry.at < POLL_MS[view])) return;
  drill.entries.set(key, entry);
  entry.pending = true;
  entry.error = '';
  const path = '/fb/trends/site?view=' + view + '&ch=' + drill.channel + (view === 'realtime' ? '&r=' + drill.range : '');
  renderDrill(view);
  try {
    entry.data = await sget(path, SHARE_AGE[view], force);
    entry.at = Date.now();
  } catch (error) {
    entry.error = (entry.data ? '更新失敗，顯示上次結果。' : '') + errMsg(error);
  } finally {
    entry.pending = false;
    if (T.on && T.view === 'site' && T.site === view && drillKey(view) === key) renderDrill(view);
  }
}

function initDrill(view, prefix) {
  const cardRow = $(prefix + 'Src');
  const panel = $('siteDrillTemplate').content.firstElementChild.cloneNode(true);
  if (view === 'realtime') $('siteRt').append(panel);
  else cardRow.after(panel);
  drill.panels[view] = panel;
  cardRow.addEventListener('click', (event) => {
    const button = event.target.closest('[data-channel]');
    if (!button) return;
    const key = button.dataset.channel;
    drill.channel = key === 'all' || key === drill.channel ? '' : key;
    drill.page = '';
    localStorage.setItem(CHANNEL_KEY, drill.channel);
    saveChip();
    if (view === 'realtime') { $('analyticsSource').value = drill.channel || 'all'; renderRt(); }
    renderDrill(view);
    loadDrill(view);
  });
  panel.addEventListener('click', (event) => {
    const range = event.target.closest('[data-range]');
    if (range && drill.range !== range.dataset.range) {
      drill.range = range.dataset.range;
      localStorage.setItem(RANGE_KEY, drill.range);
      renderDrill(view);
      loadDrill(view);
    }
    if (event.target.closest('.st-load-more')) {
      const entry = drill.entries.get(drillKey(view));
      entry.limit = Math.min(50, entry.limit + 20);
      renderDrill(view);
      (panel.querySelector('.st-article-list:not([hidden]) .st-load-more') || panel.querySelector('.st-drill-title')).focus();
    }
  });
}

// ---- 管道膠囊（社群各粉專／Threads／IG、LINE 新聞／娛樂）----
const chipCategory = () => drill.channel || PARENT[$('analyticsSource').value] || '';
const activeChip = () => drill.page || (PARENT[$('analyticsSource').value] ? $('analyticsSource').value : '');
function saveChip() {
  if (curKey() !== 'realtime') return;   // 歷史／分析分頁的來源下拉不是即時頁的管道，不記
  const key = activeChip();
  if (key) localStorage.setItem(CHIP_KEY, key); else localStorage.removeItem(CHIP_KEY);
}
function chooseChip(key) {
  const category = chipCategory();
  const list = chipList(category, analytics.live, T.rt);
  const chip = list.find((c) => c.key === key);
  if (!chip) { chooseSource(category || 'all'); return; }
  if (chip.kind === 'src') { chooseSource(chip.key); return; }
  chooseSource(category);
  drill.page = chip.key;
  saveChip();
  renderAnalytics();
}
function renderChips() {
  const slot = $('rtChips'), box = $('rtFocus');
  const category = chipCategory();
  const list = category === 'social' || category === 'line' ? chipList(category, analytics.live, T.rt) : [];
  // 選到的粉專這一輪沒導流（或 GA4 視窗暫時缺資料）：保留選擇，膠囊列用 0 顯示；粉專已不在顯示清單才退回全部社群
  if (drill.page && !list.some((c) => c.key === drill.page) && analytics.live) {
    const info = (analytics.live.pages || []).find((p) => p.id === drill.page);
    if (info) list.push({ key: info.id, kind: 'page', name: info.name, pic: safeHttps(info.pic || ''), perMin: 0, share: null });
    else { drill.page = ''; saveChip(); }
  }
  const active = activeChip();
  slot.innerHTML = chipsHtml(category, list, active);
  const row = slot.querySelector('.al-chips'), on = row?.querySelector('.al-chip[aria-pressed="true"]');
  if (on) row.scrollLeft = Math.max(0, on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);   // 只捲膠囊列本身，輪詢重繪時不會拉動整頁
  const chip = list.find((c) => c.key === active);
  box.hidden = !chip;
  box.innerHTML = focusHtml(chip);
}
function onPosts(e) {
  const close = e.target.closest('[data-posts-close]');
  const open = e.target.closest('[data-posts]');
  const key = (close || open)?.dataset[close ? 'postsClose' : 'posts'];
  if (!key) return;
  drill.open.set(key, close ? false : open.getAttribute('aria-expanded') !== 'true');
  if (drill.open.size > 200) drill.open.delete(drill.open.keys().next().value);
  renderRtTop();
  if (close) $('rtTop').querySelector(`[data-posts="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

// ---- 讀取 ----
const curKey = () => T.view === 'duty' ? 'duty' : T.view === 'fb' ? 'fb' : T.site === 'realtime' ? 'realtime' : 'history';
const chooseSource = (source) => {
  const input = $('analyticsSource');
  if (![...input.options].some((option) => option.value === source)) return;
  input.value = source;
  drill.page = '';
  // 下拉選大類（社群／搜尋／LINE／直接）＝按該來源卡；選子來源（FB、LINE 新聞…）時亮起所屬大類的卡
  drill.channel = curKey() === 'realtime' && Object.hasOwn(CHANNELS, source) ? source : '';
  if (drill.channel) localStorage.setItem(CHANNEL_KEY, drill.channel); else localStorage.removeItem(CHANNEL_KEY);
  saveChip();
  if (curKey() === 'realtime') { renderAnalytics(); renderDrill('realtime'); loadDrill('realtime'); schedule(); }
  else updateFilters();
};

function renderAnalytics() {
  const key = curKey();
  const query = key === 'history' && historyParams();
  const entry = query ? analytics.data.get(query) : null;
  const historical = entry?.data;
  if (analysisTab()) {
    const status = $('analyticsStatus');
    status.textContent = key === 'history' ? entry?.error || (!query ? '請設定自訂期間。' : '') : T.siteErrors.realtime || '';
    status.hidden = !status.textContent;
    renderContent(historical || null, { source: historical?.source || $('analyticsSource').value, canPost: T.canPost });
    if (!historical && !status.textContent && query) { status.textContent = '正在讀取 GA4 資料…'; status.hidden = false; }
    $('trAt').textContent = historical ? '上次讀取 ' + hhmm(historical.at) + '・每 5 分鐘重查' : '';
    return;
  }
  if (key === 'realtime') { renderSite(); return; }
  $('siteRt').hidden = true;
  $('siteToday').hidden = !(legacyToday() && !historical && T.today);
  $('analyticsHistory').hidden = !historical;
  if (historical) {
    renderAnalyticsHistory($('analyticsHistory'), historical, historical.source, chooseSource);
    $('trAt').textContent = '上次讀取 ' + hhmm(historical.at);
  } else if (!$('siteToday').hidden) {
    renderToday();
    renderDrill('today');
  } else $('trAt').textContent = '';
  $('trSiteMsg').textContent = entry?.error || (!query ? '請設定自訂期間。' : analytics.pending.has(query) ? '正在讀取 GA4 資料…' : '');
  if (!$('siteToday').hidden && !historical) $('trSiteMsg').textContent = entry?.error ? '歷史報表未更新，顯示既有今天總覽。' : $('trSiteMsg').textContent;
  $('trSiteMsg').hidden = !$('trSiteMsg').textContent;
}

function updateFilters() {
  clearTimeout(T.timer);
  renderAnalytics();
  schedule();
}

async function loadHistory(refresh) {
  const query = historyParams();
  if (!query) return;
  if (analytics.pending.has(query)) return analytics.pending.get(query);
  const existing = analytics.data.get(query);
  if (analytics.data.size >= 12 && !existing) analytics.data.delete(analytics.data.keys().next().value);
  const request = (async () => {
    try {
      const data = await tb.api.call('/fb/trends/history?' + query);
      analytics.data.delete(query);
      if (analytics.data.size >= 12) analytics.data.delete(analytics.data.keys().next().value);
      analytics.data.set(query, { data, at: Date.now() });
    } catch (error) {
      if (legacyToday() && historyParams() === query && !analysisTab()) {
        await readTrend('today');
        await loadDrill('today', refresh);
      }
      analytics.data.set(query, { ...existing, at: Date.now(), error: (existing?.data ? '更新失敗，顯示上次資料。' : '') + errMsg(error) });
    } finally {
      analytics.pending.delete(query);
      if (T.on && curKey() === 'history' && historyParams() === query) { renderAnalytics(); schedule(); }
    }
  })();
  analytics.pending.set(query, request);
  renderAnalytics();
  return request;
}
function renderSite() {
  $('analyticsHistory').hidden = true;
  const s = T.site;
  const data = s === 'realtime' ? T.rt : T.today;
  $('siteRt').hidden = s !== 'realtime' || !data;
  $('siteToday').hidden = s !== 'today' || !data;
  const msg = $('trSiteMsg');
  const error = T.siteErrors[s];
  const status = error ? (data ? '更新失敗，顯示 ' + hhmm(data.at) + ' 的上次結果。' : '') + error :
    (!data && T.pending[s] ? '正在讀取 GA4 資料…' : '');
  if (msg.textContent !== status) msg.textContent = status;
  msg.hidden = !status;
  if (!data) $('trAt').textContent = '';
  else if (s === 'realtime') renderRt();
  else renderToday();
  renderDrill(s);
}

async function readTrend(key, force = false) {
  // 即時：文章排行與總站流量互不相依，同時送出（原本要等總站回來才送第二個，載入多一趟往返）
  const livePromise = key === 'realtime' ? sget('/fb/trends/live-articles', SHARE_AGE.realtime, force) : null;
  livePromise?.catch(() => {});   // 先掛上處理，避免總站失敗提早 return 時變成未處理的拒絕
  try {
    const d = key === 'fb' ? await sget('/fb/trends/fb', SHARE_AGE.fb, force) : await sget('/fb/trends/site?view=' + key, SHARE_AGE[key], force);
    if (key === 'fb') T.fb = d;
    else {
      if (key === 'realtime') {
        T.rt = d;
        try { analytics.live = await livePromise; }
        catch { if (analytics.live?.at && Date.now() - analytics.live.at > POLL_MS.realtime * 2) analytics.live = null; }
      }
      else T.today = d;
      delete T.siteErrors[key];
    }
    T.fails[key] = 0; delete T.cool[key];
  } catch (e) {
    T.fails[key] = (T.fails[key] || 0) + 1;
    if (isRateLimited(e)) T.cool[key] = Date.now() + RATE_COOLDOWN_MS;
    if (key !== 'fb') T.siteErrors[key] = errMsg(e);
    else if (T.on && curKey() === key) {
      $('trFbMsg').textContent = errMsg(e);
      $('trFbMsg').hidden = false;
    }
    return false;
  }
  return true;
}

function load(force = false) {
  const key = curKey();
  if (force === true) { T.fails[key] = 0; delete T.cool[key]; T.paused = false; }   // 手動重新整理：清掉退避與熔斷，也不用別的分頁的結果
  if (key === 'history') return loadHistory(true);
  if (key === 'duty') return loadDuty().finally(schedule);
  if (T.pending[key]) return T.pending[key];
  const detail = key !== 'fb' && loadDrill(key, true, force === true);
  T.pending[key] = readTrend(key, force === true).then((ok) => {
    delete T.pending[key];
    T.loadedAt[key] = Date.now();
    if (!T.on || curKey() !== key) return;
    if (key !== 'fb') { renderAnalytics(); if (key === 'realtime' && !analysisTab()) renderDrill('realtime'); }
    else if (ok) renderFb();
  }).finally(schedule);
  if (key !== 'fb' && !T.rt) renderAnalytics();
  return Promise.all([T.pending[key], detail]);
}

function schedule() {
  clearTimeout(T.timer); T.timer = 0;
  if (!T.on || !isShown()) return;
  if (idle.isIdle()) { T.paused = true; $('trAt').textContent = '已暫停自動更新（久未操作），動一下滑鼠或按任意鍵就會繼續'; return; }
  const key = curKey();
  if ((T.fails[key] || 0) >= BREAKER) return;   // 連續失敗太多次：不再自動重試，等使用者按「重新整理」
  if (key === 'duty') { T.timer = setTimeout(load, POLL_MS.duty); return; }
  if (key === 'history') {
    const query = historyParams();
    if (!query || analytics.pending.has(query)) return;
    const entry = analytics.data.get(query);
    if (T.site === 'custom' && entry) return;
    const remaining = POLL_MS.today - (Date.now() - (entry?.at || 0));
    if (remaining <= 0) loadHistory(false);
    else T.timer = setTimeout(() => loadHistory(false), remaining);
    return;
  }
  if (T.pending[key]) return;
  // 後端告訴我們資料何時過期（nextRefreshAt）：即時照它排（加一點隨機避免大家同秒來），今天不早於它；
  // 資料略舊（後端打 GA4 失敗）至少等 30 秒，不在失敗時連打
  const meta = key === 'realtime' ? T.rt : key === 'today' ? T.today : null;
  const dueIn = meta?.nextRefreshAt ? meta.nextRefreshAt - Date.now() + Math.random() * 3000 : 0;
  let wait = POLL_MS[key] - (Date.now() - T.loadedAt[key]);
  if (key === 'realtime' && meta?.nextRefreshAt) wait = Math.min(Math.max(dueIn, 5000), POLL_MS.realtime);
  else if (dueIn > wait) wait = dueIn;
  if (meta?.stale || T.siteErrors[key]) wait = Math.max(wait, 30000);
  if (T.fails[key]) wait = Math.max(wait, backoffMs(T.fails[key]));
  if (T.cool[key] > Date.now()) wait = Math.max(wait, T.cool[key] - Date.now());
  if (wait <= 0) { load(); return; }
  T.timer = setTimeout(load, wait);
}

// ---- 切換（hidden，不重建）----
// 內容成效分析只看歷史區間（即時文章已在即時數據監控）：從即時進來先改看今天，切回即時數據監控再還原
function syncTime(v) {
  const live = $('siteTabs').querySelector('option[value="realtime"]');
  live.disabled = live.hidden = v === 'content';
  const to = v === 'content' && T.site === 'realtime' ? 'today' : v === 'site' && T.autoTime ? 'realtime' : '';
  if (!to) return;
  T.autoTime = to === 'today';
  $('siteTabs').value = to; T.site = to;
  $('analyticsCustom').hidden = true;
}
function showView(v) {
  T.view = v;
  syncTime(v);
  for (const b of $('trTabs').querySelectorAll('[data-tv]')) {
    const on = b.dataset.tv === v;
    b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    if (b.dataset.tv === 'site' || b.dataset.tv === 'fb') $('tp-' + b.dataset.tv).hidden = !on;
  }
  $('analyticsFilters').hidden = v === 'fb' || v === 'duty';
  $('tp-analysis').hidden = !analysisTab();
  if (analysisTab()) $('tp-analysis').setAttribute('aria-labelledby', 'tv-' + v);
  setDutyActive(v === 'duty');
  if (v === 'fb') renderFb(); else if (v !== 'duty') renderAnalytics();
  schedule();
}
function showSite(value) {
  T.site = value;
  $('analyticsCustom').hidden = value !== 'custom';
  updateFilters();
  if (value === 'realtime' && T.rt) loadDrill('realtime');
}
// 外部（app.js）切到／切離趨勢
export function setTrendsActive(on) {
  T.on = on;
  if (on) { showView(T.view); return; }
  for (const b of $('trTabs').querySelectorAll('[data-tv]')) { b.classList.remove('is-on'); b.setAttribute('aria-selected', 'false'); b.tabIndex = -1; }
  setDutyActive(false);
  schedule();
}

function onChip(e) {
  const pg = e.target.closest('[data-pg]');
  if (pg) {
    const k = pg.dataset.row, off = T.off.get(k) || new Set();
    if (off.has(pg.dataset.pg)) off.delete(pg.dataset.pg); else off.add(pg.dataset.pg);
    T.off.set(k, off);
    if (k.startsWith('fb:')) renderFb(); else renderToday();
    return;
  }
  const lab = e.target.closest('#trLab [data-lab]');
  if (lab) { T.lab = lab.dataset.lab; renderFb(); return; }
  if (e.target.closest('[data-fb-todo]')) { T.onlyTodo = !T.onlyTodo; renderFb(); return; }
  if (e.target.closest('[data-fb-only-todo]')) { T.onlyTodo = true; renderFb(); return; }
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

function onBrief(e) {
  const sync = e.target.closest('[data-brief-sync]');
  if (sync) {   // 帶入還沒發的粉專；比對不到（todo 為 null）就不預選，由使用者在排程發布勾選
    const pages = sync.dataset.briefPages;
    openSync(sync.dataset.briefSync, pages ? pages.split(',') : []);
    return;
  }
  const tab = e.target.closest('[data-brief-tab]');
  if (tab) { $('tv-' + tab.dataset.briefTab).click(); return; }
  const go = e.target.closest('[data-brief-goto]');
  if (!go) return;
  // 在同一個版面（.dash）內找卡片；有搜尋字先清掉，讓卡片一定在清單裡
  const dash = go.closest('.dash');
  const search = dash?.querySelector('input[type="search"]');
  if (search?.value) { search.value = ''; search.dispatchEvent(new Event('input')); }
  if (!dash?.querySelector('.al-list [data-id="' + CSS.escape(go.dataset.briefGoto) + '"]') && dash?.id === 'tp-fb' && (T.lab || T.onlyTodo)) { T.lab = ''; T.onlyTodo = false; renderFb(); }
  const card = [...(dash?.querySelector('.al-list')?.children || [])].find((li) => li.dataset.id === go.dataset.briefGoto);
  if (!card) return;
  card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  card.classList.remove('is-flash'); void card.offsetWidth; card.classList.add('is-flash');
}
export function initTrends({ canPost, admin = false }) {
  const aStart = replaceDateTime($('analyticsStart')), aEnd = replaceDateTime($('analyticsEnd'));   // 自訂區間：日期＋時間兩欄，日期固定 YYYY-MM-DD
  attachRangeCalendar({ startInput: aStart.date, endInput: aEnd.date, after: aEnd.el, maxDays: 7, label: '用日曆選查詢日期區間' });   // 日曆選起訖日（時間仍打在右邊）
  T.canPost = !!canPost;
  initDuty({ admin });
  const savedChannel = localStorage.getItem(CHANNEL_KEY);
  const savedRange = localStorage.getItem(RANGE_KEY);
  if (Object.hasOwn(CHANNELS, savedChannel)) drill.channel = savedChannel;
  const savedChip = localStorage.getItem(CHIP_KEY);
  if (savedChip && PARENT[savedChip] && [...$('analyticsSource').options].some((o) => o.value === savedChip)) { $('analyticsSource').value = savedChip; drill.channel = ''; }
  else if (savedChip && /^\d{1,30}$/.test(savedChip) && drill.channel === 'social') drill.page = savedChip;
  if (['1', '5', '30'].includes(savedRange)) drill.range = savedRange;
  initDrill('realtime', 'rt');
  initDrill('today', 'td');
  $('trTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tv]'); if (b) showView(b.dataset.tv); });
  $('trTabs').addEventListener('keydown', (e) => {
    const tabs = [...$('trTabs').querySelectorAll('[role="tab"]')];   // 含最後的「成效報表」
    const index = tabs.indexOf(e.target);
    const next = { ArrowRight:(index + 1) % tabs.length, ArrowLeft:(index + tabs.length - 1) % tabs.length, Home:0, End:tabs.length - 1 }[e.key];
    if (next == null || index < 0) return;
    e.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  });
  $('siteTabs').addEventListener('change', (e) => { T.autoTime = false; showSite(e.target.value); });
  $('analyticsSource').addEventListener('change', (e) => chooseSource(e.target.value));
  $('analyticsCustom').addEventListener('submit', (event) => {
    event.preventDefault();
    const start = $('analyticsStart').value, end = $('analyticsEnd').value;
    const duration = Date.parse(end + '+08:00') - Date.parse(start + '+08:00');
    $('analyticsEnd').setCustomValidity(!start || !end ? '請填完整的日期（YYYY-MM-DD）與時間（HH:mm）。' : duration > 0 && duration <= 7 * 86400000 ? '' : '結束須晚於開始，且最多 7 天。');
    if (!$('analyticsCustom').reportValidity()) return;
    analytics.custom = { start: start + '+08:00', end: end + '+08:00' };
    updateFilters();
  });
  $('analyticsCustom').addEventListener('input', () => $('analyticsEnd').setCustomValidity(''));
  $('rtSearch').addEventListener('input', renderRtTop);
  $('rtSort').addEventListener('change', renderRtTop);
  $('rtSide').addEventListener('click', onBrief);
  $('rtTop').addEventListener('click', onBrief);   // 文章卡的「立即發文」
  $('rtTop').addEventListener('click', onPosts);   // 粉專膠囊展開／收合貼文
  $('rtChips').addEventListener('click', (e) => { const b = e.target.closest('[data-chip]'); if (b) chooseChip(b.dataset.chip); });
  // 粉專頭貼網址會過期：載入失敗就換回首字圓點
  $('rtTop').addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.closest('.al-share-pill')) return;
    const i = document.createElement('i'); i.setAttribute('aria-hidden', 'true'); i.textContent = img.dataset.initial || '';
    img.replaceWith(i);
  }, true);
  const point = $('rtPoint'), plot = $('rtPlot');
  const pickPoint = (e) => {
    const bounds = plot.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - bounds.left) / bounds.width));
    const last = Number(point.max);
    showRtPoint(Math.min(last, Math.floor(ratio * (last + 1))));
  };
  point.addEventListener('input', () => showRtPoint(Number(point.value)));
  addEventListener('resize', () => { if (T.rtPlotData && !$('siteRt').hidden) showRtPoint(Number(point.value)); });
  plot.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') pickPoint(e); });
  plot.addEventListener('click', (e) => { pickPoint(e); point.focus({ preventScroll: true }); });
  $('trPage').addEventListener('change', () => { T.page = $('trPage').value; renderFb(); });
  $('trTodo').addEventListener('change', () => { T.onlyTodo = $('trTodo').checked; renderFb(); });
  $('trSort').addEventListener('change', () => { T.sort = $('trSort').value; renderFb(); });
  $('tp-fb').addEventListener('click', onChip);
  $('tp-fb').addEventListener('click', onBrief);
  initContent({ onSource: chooseSource, onBrief });
  // 圖說：滑鼠移入、鍵盤聚焦即顯示；觸控點一下切換、Esc 關閉
  const legend = document.querySelector('.st-legend-tip');
  legend.querySelector('button').addEventListener('click', () => legend.classList.toggle('is-open'));
  legend.addEventListener('keydown', (e) => { if (e.key === 'Escape') { legend.classList.remove('is-open'); e.target.blur(); } });
  document.addEventListener('pointerdown', (e) => { if (!legend.contains(e.target)) legend.classList.remove('is-open'); });
  $('siteToday').addEventListener('click', onChip);
  $('trReload').addEventListener('click', async () => {
    const b = $('trReload'); fx.busy(b, '讀取中');
    try { await load(true); } finally { fx.idle(b, '重新整理'); }
  });
  onShownChange(() => { if (isShown()) idle.touch(); schedule(); });   // 重新顯示（切回窗格／分頁）算一次操作：外殼的切換不會觸發 iframe 內的輸入事件
  window.addEventListener('storage', (e) => { if (e.key === null || e.key === COMPANY_KEY) share.clear(); });   // 登出或換帳號：清掉共用快取
  window.tbxTrends = { refresh: () => load(true), state: T };   // 對外的 refresh＝手動重新整理（略過分頁共用快取與退避）
}
