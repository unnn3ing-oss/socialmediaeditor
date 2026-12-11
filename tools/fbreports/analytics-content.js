// 內容成效分析（GA4 歷史區間）：套用即時數據監控的版面——左側建議先看、來源卡、文章卡（2026-12-08）
//   成長／下滑比對後端 comparison（今天＝昨天同時段，其他＝前一段等長區間），比到上一個完整小時（comparison.until）
//   純計算（contentBrief、sortItems）與畫面分開，計算可單獨測試
import { rollNumbers } from '../../ui/rollnum.js';
import { esc, num, url, cardHtml, heatLevel, heatNames, todoHtml, postBtn, linkBtn } from './analytics-live.js';
import { cuesHtml } from './analytics-brief.js';

export const GROW = 0.5;      // 成長 ≥ +50%
export const DROP = -0.3;     // 下滑 ≤ −30%
export const MIN_PV = 1000;   // 本期（成長）／前期（下滑）未滿 1,000 PV 不提示，避免小數字放大
export const TOP_N = 10;      // 只看前 10 名

const RANGE = { today: '今天', '8h': '近 8 小時', '24h': '近 24 小時', '7d': '近 7 天', custom: '所選期間' };
const CHANNELS = { social: '社群', search: '搜尋', line: 'LINE', direct: '直接／其他' };
const PARENT = { fb: 'social', threads: 'social', ig: 'social', other_social: 'social', line_news: 'line', line_ent: 'line' };
const SCOL = { FB: 'var(--src-fb)', Threads: 'var(--src-threads)', IG: 'var(--src-ig)', 其他社群: 'var(--src-other)', Google: 'var(--src-google)', Yahoo: 'var(--src-yahoo)', Bing: 'var(--src-bing)', 其他搜尋: 'var(--src-search-other)', 新聞: 'var(--src-line)', 娛樂: 'var(--src-line-ent)' };
const $ = (id) => document.getElementById(id);
const hm = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
const md = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const wan = (v) => (v == null ? '—' : v >= 10000 ? (Math.round(v / 1000) / 10).toLocaleString('zh-TW') + ' 萬' : Math.round(v).toLocaleString('zh-TW'));
const sign = (d) => (d >= 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + '%';
const pct = (r) => (r > 0 && r < 0.005 ? '<1%' : Math.round(r * 100) + '%');

// 比較對象與截止：今天 → 「昨天同時段（算到 14:00）」
export function compareText(data) {
  const c = data?.comparison;
  if (!c) return '';
  const name = c.kind === 'yesterday' ? '昨天同時段' : '前一段等長區間';
  return c.until && c.until < data.end ? `${name}（算到 ${hm(c.until)}）` : name;
}
const rangeName = (data) => RANGE[data.range] || '所選期間';
const periodText = (data) => data.range === 'custom' ? `${md.format(data.start)}–${md.format(data.end)}` : `${rangeName(data)} ${data.range === 'today' ? '00:00' : md.format(data.start)}–${hm(data.end)}`;

const pageNames = (todo, pages) => todo.map((id) => pages.find((p) => p.id === id)?.name || id).join('、');

export function contentBrief(data) {
  if (!data) return null;
  const pages = data.pages || [];
  const top = (data.top || []).slice(0, TOP_N).map((x, i) => ({ ...x, rank: i + 1 }));
  const base = (x, extra) => ({ kind: 'article', id: String(x.id ?? ''), href: url(x.href), title: x.title, todo: x.todo ?? null,
    meta: `${wan(x.views)} PV・第 ${x.rank} 名${extra || ''}` });
  const cues = [];
  const shown = new Set();
  const growing = top.filter((x) => x.growth != null && x.growth >= GROW && (x.compared ?? x.views) >= MIN_PV).sort((a, b) => b.growth - a.growth);
  for (const x of growing.slice(0, 3)) { shown.add(x.id); cues.push({ ...base(x), tone: 'hot', label: '成長', badge: sign(x.growth), tip: '比較期間內流量明顯變多，可優先排進社群發文' }); }
  const todo = top.filter((x) => x.todo?.length && !shown.has(x.id));
  for (const x of todo.slice(0, 2)) { shown.add(x.id); cues.push({ ...base(x, '・' + pageNames(x.todo, pages)), tone: 'warn', label: '還沒發', badge: x.todo.length + ' 個', tip: '前 10 名裡還有粉專沒發、今天 RD 也沒排' }); }
  const falling = top.filter((x) => x.growth != null && x.growth <= DROP && x.previous >= MIN_PV && !shown.has(x.id)).sort((a, b) => a.rank - b.rank);
  for (const x of falling.slice(0, 2)) cues.push({ ...base(x), tone: 'cool', label: '下滑', badge: sign(x.growth), tip: '可考慮更新內容、補發或換標題延長流量' });
  return { at: data.at, cues };
}

// 排序：PV 高到低、成長最多（沒得比的排後面）、還沒發優先（再依 PV）
export function sortItems(items, sort) {
  const views = (a, b) => b.views - a.views || String(a.id).localeCompare(String(b.id));
  if (sort === 'growth') return [...items].sort((a, b) => (a.growth == null) - (b.growth == null) || (b.growth ?? 0) - (a.growth ?? 0) || views(a, b));
  if (sort === 'todo') return [...items].sort((a, b) => (b.todo?.length || 0) - (a.todo?.length || 0) || views(a, b));
  return [...items].sort(views);
}

function card(item, index, data, peers, canPost) {
  const { comparison } = data;
  const partial = comparison?.until && comparison.until < data.end;
  const dir = item.growth == null ? 'unknown' : item.growth > 0 ? 'up' : item.growth < 0 ? 'down' : 'steady';
  const level = heatLevel(item.views, peers);
  const href = url(item.href);
  const yesterday = comparison?.kind === 'yesterday';
  const rows = item.previous == null ? [[rangeName(data), item.views, true]]
    : [[yesterday ? '昨天同期' : '前期', item.previous], [(yesterday ? '今天' : '本期') + (partial ? '到 ' + hm(comparison.until) : ''), item.compared ?? item.views, true]];
  return cardHtml({
    id: item.id, dir, level, rank: index + 1, tag: item.category, meta: item.id ? '文章 ID ' + item.id : '', title: item.title,
    sub: `${rangeName(data)} ${num(item.views)} PV`,
    unit: 'PV', rows, big: num(item.views), bigUnit: `PV・${rangeName(data)}累計`,
    trend: item.growth == null ? '缺少比較資料' : (item.growth >= 0 ? '成長 ' : '下滑 ') + sign(item.growth),
    trendUnit: item.growth == null ? '' : '較' + compareText(data).replace(/（.*）/, ''),
    heatName: level ? heatNames[level - 1] + ' ' + level + '／5' : '熱度樣本不足',
    todo: todoHtml(item.todo, item.planned, data.pages || []),
    act: postBtn(canPost, href, item.id, item.todo) + linkBtn(href)
  });
}

function sourceCards(data, source) {
  const on = PARENT[source] || source;
  const all = data.kpi || {};
  const c = (k, name, head, v, sub) => `<button type="button" class="st-sc c-${k}" data-as-source="${k}" aria-pressed="${on === k}"><span class="h">${esc(name)}<span>${esc(head)}</span></span><span class="v" data-roll="v-${k}">${v}</span><span class="s">${sub}</span></button>`;
  const vs = all.growth == null ? `<span class="u">比較資料不足</span>` : `<span class="as-${all.growth >= 0 ? 'up' : 'down'}">${all.growth >= 0 ? '▲' : '▼'} 比${esc(compareText(data).replace(/（.*）/, ''))} ${sign(all.growth)}</span>`;
  let h = c('all', '全部', '100%', wan(all.views), on === 'all' ? vs : '<span class="u">全站</span>');
  for (const k of Object.keys(CHANNELS)) {
    const g = (data.groups || []).find((x) => x.key === k);
    if (!g) { h += c(k, CHANNELS[k], '', '—', '<span class="u">來源讀不到</span>'); continue; }
    const sub = k === 'direct' ? '直接、AI 助理、其他' : (g.subs || []).filter((x) => x.share > 0).map((x) => `<i style="--c:${SCOL[x.name] || 'var(--src-other)'}">${esc(x.name)} ${pct(x.share)}</i>`).join('');
    h += c(k, CHANNELS[k], g.share == null ? '' : pct(g.share), wan(g.views), sub);
  }
  return h;
}

const S = { data: null, source: 'all', canPost: false, html: '' };

export function renderContent(data, { source = 'all', canPost = false } = {}) {
  Object.assign(S, { data, source, canPost });
  $('contentDash').hidden = !data;
  if (!data) return;
  const side = cuesHtml(contentBrief(data), {
    canPost, hint: periodText(data),
    rule: `成長 ≥ +${GROW * 100}%（本期 ≥ ${num(MIN_PV)} PV）、下滑 ≤ −${-DROP * 100}%（前期 ≥ ${num(MIN_PV)} PV），只看前 ${TOP_N} 名；比${compareText(data) || '前期'}。還沒發：今天 RD 沒排、近 24 小時也沒發的粉專。`,
    empty: '前 10 名沒有明顯成長、下滑或還沒發的文章。'
  });
  if ($('ctSide').innerHTML !== side) $('ctSide').innerHTML = side;
  $('ctTitle').textContent = '內容成效｜' + periodText(data);
  $('ctCompare').textContent = data.comparison ? '比較：' + compareText(data) : '';
  const row = $('ctSrc');
  const active = row.contains(document.activeElement) ? document.activeElement.dataset.asSource : '';
  row.innerHTML = sourceCards(data, source);
  rollNumbers(row);
  if (active) row.querySelector(`[data-as-source="${active}"]`)?.focus({ preventScroll: true });
  const label = source === 'all' ? '' : ($('analyticsSource').selectedOptions[0]?.text || '') + '・';
  $('ctRankH').textContent = '文章排行｜' + label + rangeName(data);
  const cov = data.coverage || {};
  $('ctRankNote').textContent = ['GA4 標準報表', data.comparison ? '成長比' + compareText(data) : '', '熱度依本期 PV 在這批文章內分級',
    cov.provisional ? '近期資料仍可能更新' : '', cov.rankingPartial ? '排行只涵蓋 GA4 回傳的部分資料' : ''].filter(Boolean).join('；');
  renderList();
}

function renderList() {
  const data = S.data;
  if (!data) return;
  const q = $('ctSearch').value.trim().normalize('NFKC').toLowerCase();
  const items = data.top || [];
  const peers = items.map((x) => x.views);
  const list = sortItems(items.filter((x) => [x.title, x.category, x.id].some((v) => String(v ?? '').normalize('NFKC').toLowerCase().includes(q))), $('ctSort').value);
  const html = list.slice(0, 30).map((x, i) => card(x, i, data, peers, S.canPost)).join('');
  if (html !== S.html) { $('ctTop').innerHTML = html; S.html = html; rollNumbers($('ctTop')); }
  $('ctTopEmpty').hidden = !!list.length;
  $('ctTopEmpty').textContent = items.length ? '沒有符合條件的文章。' : (data.coverage?.rankingUnavailable ? '文章排行暫時讀不到。' : '這段期間沒有可顯示的文章排行。');
}

export function initContent({ onSource, onBrief }) {
  $('ctSearch').addEventListener('input', renderList);
  $('ctSort').addEventListener('change', renderList);
  $('ctSrc').addEventListener('click', (e) => {
    const b = e.target.closest('[data-as-source]');
    if (!b) return;
    const k = b.dataset.asSource, on = PARENT[S.source] || S.source;
    onSource(k === on && k !== 'all' ? 'all' : k);
  });
  $('ctSide').addEventListener('click', onBrief);
  $('ctTop').addEventListener('click', onBrief);
}
