// 趨勢唯讀 API（數據報表「趨勢」分頁），權限 report
//   GET /fb/trends/fb：讀背景巡檢的快照（不打臉書），算標籤、已發／未發
//   GET /fb/trends/site?view=realtime|today：GA4（記憶體快取 60 秒／5 分鐘，只在有人看時讀）
//   設計：docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §5
import { registerAnalyticsHistory } from './analytics-history.js';
import { ok, fail } from '../core/http.js';
import { listPages, cachedPageNames, pageSettings, pagePictures, FbSetupError } from './pages.js';
import { readSnaps, readTrendCfg, readSweepState } from './sweep.js';
import { rundownReady, readRdDay } from './rundown.js';
import { baseOf, label, hotIdsOf, articleId } from './trendcalc.js';
import { ga4Run, Ga4Error } from '../core/ga4.js';
import { ensureOnce } from '../core/once.js';
import { classifyReport, groupSources, fbByPage, articleShares, GROUPS } from '../core/ga4src.js';

const MAX_ITEMS = 60;
const RANK = { surge: 0, rise: 1, hot: 2, calc: 3, '': 4 };
const r1 = (v) => Math.round(v * 10) / 10;

// 文章 ID → 有發過的粉專（只算顯示中的粉專）
function postedMap(pages, snaps) {
  const m = new Map();
  for (const pg of pages) for (const p of snaps.get(pg.id) || []) {
    if (!p.url) continue;
    if (!m.has(p.url)) m.set(p.url, new Set());
    m.get(p.url).add(pg.id);
  }
  return m;
}
// 每篇在各粉專的狀態：posted＝24 小時內已發布、planned＝今天 RD 已排（[{ id, t }]）、todo＝兩者都沒有
// set＝null（不知道是哪則新聞）時全部留空
function split(pages, set, plan) {
  if (!set) return { posted: [], planned: [], todo: [] };
  const posted = [], planned = [], todo = [];
  for (const p of pages) {
    if (set.has(p.id)) posted.push(p.id);
    else if (plan?.has(p.id)) planned.push({ id: p.id, t: plan.get(p.id) });
    else todo.push(p.id);
  }
  return { posted, planned, todo };
}

// 今天（台北）各粉專 RD 區段排了哪些文章：文章 ID → Map(粉專 ID → 'HH:MM')
// RD 稿格是「文章ID/文字|圖文/SLUG」（排程發布寫入格式）；沒設定 RD、讀不到的區段略過
// RD 走 Apps Script 可能要幾秒：最多等 RD_WAIT，逾時就當沒有 RD（只比對已發布）
const RD_WAIT = 6000;
function rdPlanSoft(env, pages, now) {
  let timer;
  const late = new Promise((ok) => { timer = setTimeout(() => ok(null), RD_WAIT); });
  return Promise.race([rdPlan(env, pages, now).catch(() => null), late]).finally(() => clearTimeout(timer));
}
async function rdPlan(env, pages, now) {
  if (!rundownReady(env)) return null;
  const date = tpe(now).day;
  const codes = [...new Set(pages.map((p) => p.rd).filter(Boolean))];
  if (!codes.length) return null;
  // 輪詢路徑只用記憶體快取、不讀寫 KV（KV 免費版每天只能寫 1,000 次）
  const days = await Promise.all(codes.map((code) => readRdDay(env, date, code, false, { kv: false }).catch(() => ({}))));
  const plan = new Map();
  codes.forEach((code, i) => {
    for (const row of days[i].rows || []) {
      const aid = /^(\d{3,12})\//.exec(row.text)?.[1];
      if (!aid) continue;
      if (!plan.has(aid)) plan.set(aid, new Map());
      for (const p of pages) if (p.rd === code && !plan.get(aid).has(p.id)) plan.get(aid).set(p.id, row.t);
    }
  });
  return plan;
}

export async function trendsFb(env, now = Date.now()) {
  const [pages, snaps, cfg, st] = await Promise.all([listPages(env), readSnaps(env), readTrendCfg(env), readSweepState(env)]);
  const posted = postedMap(pages, snaps);
  const plan = await rdPlanSoft(env, pages, now);
  const items = [];
  for (const pg of pages) {
    const posts = snaps.get(pg.id) || [];
    const base = baseOf(snaps.get('base:' + pg.id));
    const hot = hotIdsOf(posts);
    for (const p of posts) {
      const lab = label(p, base, cfg, hot, now);
      items.push({
        id: p.id, page: pg.id, pageName: pg.short, title: p.title, pic: p.pic || '', type: p.type, created: p.created,
        views: p.views, eng: p.eng, clicks: p.clicks, speed: p.speed, basis: p.basis, hist: p.hist || [],
        acc: p.speed != null && p.prevSpeed > 0 ? r1(p.speed / p.prevSpeed) : null, label: lab, url: p.url || '', href: p.href || '',
        ...split(pages, p.url ? posted.get(p.url) : null, p.url ? plan?.get(p.url) : null)
      });
    }
  }
  items.sort((a, b) => RANK[a.label] - RANK[b.label] || (b.speed || 0) - (a.speed || 0) || b.created - a.created);
  const counts = { all: items.length, surge: 0, rise: 0, hot: 0 };
  for (const x of items) if (counts[x.label] !== undefined) counts[x.label]++;
  return { at: st.at, on: cfg.on, items: items.slice(0, MAX_ITEMS), counts, pages: pages.map((p) => ({ id: p.id, name: p.short })), state: { at: st.at, skipped: st.skipped, error: st.error } };
}

// ---- GA4 ----
//   快取放執行個體記憶體（KV 免費每天只能寫 1,000 次）：即時 60 秒、今天與來源 5 分鐘、7 日基準 1 小時
//   時區：GA4 資源設定為台北（推論），小時以台北時間算
const num = (v) => Number(v) || 0;
const rows = (d) => (d && Array.isArray(d.rows) ? d.rows : []);
const dv = (r, i) => String((r.dimensionValues && r.dimensionValues[i] && r.dimensionValues[i].value) || '');
const mv = (r, i) => num(r.metricValues && r.metricValues[i] && r.metricValues[i].value);
const TPE = 8 * 3600000;
const tpe = (now) => { const d = new Date(now + TPE); return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), min: d.getUTCMinutes() }; };

const mem = new WeakMap();
// 兩層快取：執行個體記憶體（最快）→ D1 一列快照（所有執行個體與所有使用者共用）→ 才打 GA4。
//   只存結果值，不存 Promise（跨請求 await 會被 Workers 拒絕，見 core/once.js）。
//   不用 KV：KV 免費版每天只有約 1,000 次寫入；D1 每天可寫約 10 萬列，這裡每個 key 最多每個 TTL 寫 1 列。
//   GA4 失敗（429／503 等）時，若快照不超過 STALE_MAX 就回舊資料並標 stale，不讓畫面變空。
const SHARED_SQL = 'CREATE TABLE IF NOT EXISTS ga4_cache (k TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL)';
const STALE_MAX = 15 * 60000;
const SHARED_MAX = 900000;       // 一列超過這個大小就不進 D1（D1 單列上限約 2MB），只留記憶體
const PRUNE_EVERY = 6 * 3600000;
let prunedAt = 0;
async function sharedRead(env, key) {
  if (!env.DB) return null;
  try {
    await ensureOnce(env.DB, SHARED_SQL);
    const r = await env.DB.prepare('SELECT at, v FROM ga4_cache WHERE k = ?').bind(key).first();
    return r ? { at: Number(r.at), v: JSON.parse(r.v) } : null;
  } catch { return null; }
}
async function sharedWrite(env, key, at, v, now) {
  if (!env.DB) return;
  try {
    const json = JSON.stringify(v);
    if (json.length > SHARED_MAX) return;
    await ensureOnce(env.DB, SHARED_SQL);
    await env.DB.prepare('INSERT INTO ga4_cache (k, at, v) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at, v = excluded.v').bind(key, at, json).run();
    if (now - prunedAt > PRUNE_EVERY) {   // 帶日期的舊 key（src／base／today）每個執行個體最多每 6 小時清一次兩天前的
      prunedAt = now;
      await env.DB.prepare('DELETE FROM ga4_cache WHERE at < ?').bind(now - 2 * 86400000).run();
    }
  } catch { /* 寫不進去就只用記憶體，不影響回應 */ }
}
// 單飛鎖（D1 一列 'lock:<key>'）：快取過期時只讓一個請求（任何執行個體）去打 GA4，其他人等它寫好再讀（最多 LOCK_WAIT 毫秒）。
//   鎖 LOCK_MS 後自動失效，不需要釋放；D1 讀寫失敗就當拿到鎖（退回各打各的）。
const LOCK_MS = 20000, LOCK_WAIT = 3200, LOCK_STEP = 400;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
async function takeLock(env, key, now) {
  if (!env.DB) return true;
  try {
    await ensureOnce(env.DB, SHARED_SQL);
    const r = await env.DB.prepare('INSERT INTO ga4_cache (k, at, v) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at WHERE ga4_cache.at < ?').bind('lock:' + key, now, '1', now - LOCK_MS).run();
    return !(r && r.meta && r.meta.changes === 0);
  } catch { return true; }
}
// 回 { v, at（資料產生時間）, exp, stale }；快取讀寫失敗都不拋錯
//   env.GA4_EARLY_MS（背景輪詢才設）：把快取視為「提早這麼久過期」，讓每分鐘的輪詢剛好接上 60 秒 TTL，不會因差幾毫秒而跳過一輪
async function cachedMeta(env, key, ttl, now, load) {
  const k = env.DB || env;
  const early = Number(env.GA4_EARLY_MS) || 0;
  if (!mem.has(k)) mem.set(k, new Map());
  const m = mem.get(k), c = m.get(key);
  if (c && c.exp - early > now) return c;
  for (const [k2, entry] of m) if (entry.exp + STALE_MAX <= now) m.delete(k2);
  const row = await sharedRead(env, key);
  const fresh = (r) => r && r.at <= now + 5000 && now - r.at < ttl * 1000 - early;
  if (fresh(row)) {
    const e = { v: row.v, at: row.at, exp: row.at + ttl * 1000, stale: false };
    m.set(key, e);
    return e;
  }
  if (!(await takeLock(env, key, now))) {
    for (let waited = LOCK_STEP; waited <= LOCK_WAIT; waited += LOCK_STEP) {
      await nap(LOCK_STEP);
      const r2 = await sharedRead(env, key);
      if (r2 && (!row || r2.at > row.at) && r2.at <= now + waited + 5000) {
        const e = { v: r2.v, at: r2.at, exp: r2.at + ttl * 1000, stale: false };
        m.set(key, e);
        return e;
      }
    }
    // 等不到：有舊資料就先給舊的（標略舊），沒有才自己查
    if (row && now - row.at < STALE_MAX) return { v: row.v, at: row.at, exp: now + 15000, stale: true };
  }
  try {
    const v = await load();
    const e = { v, at: now, exp: now + ttl * 1000, stale: false };
    m.set(key, e);
    await sharedWrite(env, key, now, v, now);
    return e;
  } catch (err) {
    const prev = row || (c ? { at: c.at, v: c.v } : null);
    if (prev && !(err instanceof Ga4Error && err.code === 'ga4_off') && now - prev.at < STALE_MAX) {
      const e = { v: prev.v, at: prev.at, exp: now + 15000, stale: true };   // 15 秒內不再重試，避免 429 時連打
      m.set(key, e);
      return e;
    }
    throw err;
  }
}
const cached = async (env, key, ttl, now, load) => (await cachedMeta(env, key, ttl, now, load)).v;
// 給前端排下一次輪詢與標示「資料略舊」
const metaOf = (e, now) => ({ fetchedAt: e.at, nextRefreshAt: Math.max(e.exp, now + 5000), cached: e.at !== now, stale: e.stale });
const soft = (p) => p.then((v) => v, (e) => { if (e instanceof Ga4Error && e.code === 'ga4_off') throw e; return null; });   // 輔助資料讀不到不擋整頁

// 今天每小時 × 來源：分組只算一次、先聚合（卡片、占比、粉專導流都從這份算）
//   回 { rows:[{h,c:{group,sub},views}]（≤24×11 列）, fb:[{medium,c,views}]（只有 FB，依 medium 合計） }
const sourcesToday = (env, now) => cached(env, 'src:' + tpe(now).day, 300, now, async () => {
  const d = await ga4Run(env, 'report', {
    dateRanges: [{ startDate: 'today', endDate: 'today' }], dimensions: [{ name: 'hour' }, { name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'screenPageViews' }], limit: 10000
  });
  const incomplete = num(d?.rowCount) > rows(d).length || d?.metadata?.dataLossFromOtherRow || d?.metadata?.subjectToThresholding;
  const agg = new Map(), fb = new Map();
  for (const r of rows(d)) {
    const h = num(dv(r, 0)), c = classifyReport(dv(r, 1), dv(r, 2), dv(r, 3)), v = mv(r, 0);
    const k = h + '|' + c.group + '|' + c.sub;
    const a = agg.get(k) || { h, c, views: 0 }; a.views += v; agg.set(k, a);
    if (c.sub === 'fb') { const m = dv(r, 2); const f = fb.get(m) || { medium: m, c, views: 0 }; f.views += v; fb.set(m, f); }
  }
  return { rows: [...agg.values()], fb: [...fb.values()], incomplete };
});

// 7 日基準：過去 7 天（不含今天）每小時合計 ÷ 7
const baseline = (env, now) => cached(env, 'base:' + tpe(now).day, 3600, now, async () => {
  const h = new Array(24).fill(0);
  for (const r of rows(await ga4Run(env, 'report', { dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'hour' }], metrics: [{ name: 'screenPageViews' }] }))) {
    const i = num(dv(r, 0)); if (i >= 0 && i < 24) h[i] += mv(r, 0) / 7;
  }
  return h.map((x) => Math.round(x));
});

function groupsOf(src, withHours) {
  const g = groupSources(src);
  if (!withHours) return g.groups.map((x) => ({ key: x.key, name: x.name, share: x.share, subs: x.subs.map((s) => ({ key: s.key, name: s.name, share: s.share })) }));
  const hrs = Object.fromEntries(g.groups.map((x) => [x.key, new Array(24).fill(0)]));
  for (const r of src) { const k = r.c.group; if (r.h >= 0 && r.h < 24) hrs[k][r.h] += r.views; }
  return g.groups.map((x) => ({ ...x, hours: hrs[x.key] }));
}

const topRealtime = (env, now) => cached(env, 'rt-top', 60, now, () => ga4Run(env, 'realtime', {
  dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'screenPageViews' }],
  limit: 100, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }]
}));

async function realtime(env, now) {
  const [mins, act, top, src, base] = await Promise.all([
    ga4Run(env, 'realtime', { dimensions: [{ name: 'minutesAgo' }], metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }] }),
    ga4Run(env, 'realtime', { metrics: [{ name: 'activeUsers' }], minuteRanges: [{ name: 'm5', startMinutesAgo: 4, endMinutesAgo: 0 }] }),
    topRealtime(env, now),
    soft(sourcesToday(env, now)), soft(baseline(env, now))
  ]);
  const by = new Map(rows(mins).map((r) => [num(dv(r, 0)), { views: mv(r, 0), users: mv(r, 1) }]));
  const series = [];
  // 每個時間點附上所屬小時的 7 日均值（PV／分），30 分鐘跨整點時前後小時各用各的
  const baseAt = (m) => (base ? Math.round(base[tpe(now - m * 60000).hour] / 60) : null);
  for (let m = 29; m >= 0; m--) series.push({ min: m, ...(by.get(m) || { views: null, users: null }), base: baseAt(m) });
  const a0 = rows(act)[0], last = series[28];
  const t = tpe(now);
  // 這小時（整點到現在）累計：用 GA4 實際回傳的分鐘（minutesAgo 0＝這一分鐘）；回傳不到整點就從最早那分鐘算，from 標起算時間
  const reach = Math.min(t.min, Math.max(-1, ...by.keys()));
  const hourViews = reach < 0 ? null : Array.from({ length: reach + 1 }, (_, m) => by.get(m)?.views ?? 0).reduce((a, b) => a + b, 0);
  return {
    view: 'realtime', at: now,
    kpi: {
      pv: last.views,
      users: last.users,
      active5: a0 ? mv(a0, 0) : null,
      views30: series.some((x) => x.views != null) ? series.reduce((s, x) => s + (x.views ?? 0), 0) : null,
      hour: { views: hourViews, from: Math.floor(now / 60000) * 60000 - Math.max(0, reach) * 60000, full: reach === t.min }
    },
    series,
    base: base ? { pvMin: Math.round(base[t.hour] / 60), hour: t.hour } : null,
    groups: src && !src.incomplete && src.rows.length ? groupsOf(src.rows, false) : null,
    top: rows(top).slice(0, 20).map((r) => ({ title: dv(r, 0), views: mv(r, 0) })).filter((x) => x.title && x.title !== '(not set)')
  };
}

async function today(env, now) {
  const tr = [{ startDate: 'today', endDate: 'today' }];
  const [src, base, top, fb] = await Promise.all([
    sourcesToday(env, now), soft(baseline(env, now)),
    ga4Run(env, 'report', { dateRanges: tr, dimensions: [{ name: 'hostName' }, { name: 'pagePath' }, { name: 'pageTitle' }], metrics: [{ name: 'screenPageViews' }], limit: 30, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }] }),
    soft(ga4Run(env, 'report', { dateRanges: tr, dimensions: [{ name: 'hostName' }, { name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }], limit: 200,
      dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'CONTAINS', value: 'facebook', caseSensitive: false } } } }))
  ]);
  const t = tpe(now);
  const hv = new Array(24).fill(0);
  for (const r of src.rows) if (r.h >= 0 && r.h < 24) hv[r.h] += r.views;
  const hours = [];
  for (let h = 0; h <= t.hour; h++) hours.push({ h, views: hv[h], base: base ? base[h] : null });
  const total = hv.reduce((a, b) => a + b, 0);
  const baseToNow = base ? Math.round(base.slice(0, t.hour).reduce((a, b) => a + b, 0) + base[t.hour] * (t.min / 60)) : null;
  const fbm = new Map(rows(fb).map((r) => [dv(r, 0) + dv(r, 1), mv(r, 0)]));
  return {
    view: 'today', at: now, hour: t.hour, min: t.min, total, baseToNow, hours,
    groups: groupsOf(src.rows, true),
    fbSrc: src.fb,
    top: rows(top).map((r) => ({ host: dv(r, 0), path: dv(r, 1), title: dv(r, 2), views: mv(r, 0), fb: fbm.get(dv(r, 0) + dv(r, 1)) || 0, id: articleId('https://' + dv(r, 0) + dv(r, 1)) }))
  };
}

export async function trendsSite(env, view, now = Date.now()) {
  const em = view === 'realtime' ? await cachedMeta(env, 'rt', 60, now, () => realtime(env, now)) : await cachedMeta(env, 'today:' + tpe(now).day, 120, now, () => today(env, now));
  const d = em.v;
  if (view !== 'today') return { ...d, ...metaOf(em, now) };
  // 已發／未發、粉專導流每次用最新快照與粉專設定算（不進快取）
  const [pages, snaps] = await Promise.all([listPages(env), readSnaps(env)]);
  const posted = postedMap(pages, snaps);
  const plan = await rdPlanSoft(env, pages, now);
  const { fbSrc, ...rest } = d;
  return {
    ...rest,
    ...metaOf(em, now),
    fbPages: fbByPage(fbSrc, pages).slice(0, 12),
    top: d.top.map((x) => ({ ...x, ...split(pages, x.id ? (posted.get(x.id) || new Set()) : null, x.id ? plan?.get(x.id) : null) })),
    pages: pages.map((p) => ({ id: p.id, name: p.short }))
  };
}

async function readArticleSources(env, titles) {
  const d = await ga4Run(env, 'report', {
    dateRanges: [{ startDate: 'today', endDate: 'today' }],
    dimensions: ['hostName', 'pagePath', 'pageTitle', 'sessionSource', 'sessionMedium', 'sessionDefaultChannelGroup'].map((name) => ({ name })),
    metrics: [{ name: 'screenPageViews' }], limit: 10000,
    orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
    ...(titles ? { dimensionFilter: { filter: { fieldName: 'pageTitle', inListFilter: { values: titles, caseSensitive: true } } } } : {})
  });
  const incomplete = num(d?.rowCount) > rows(d).length || d?.metadata?.dataLossFromOtherRow || d?.metadata?.subjectToThresholding;
  const result = rows(d).map((r) => ({ host: dv(r, 0), path: dv(r, 1), title: dv(r, 2), source: dv(r, 3), medium: dv(r, 4), c: classifyReport(dv(r, 3), dv(r, 4), dv(r, 5)), views: mv(r, 0) }));
  return { rows: result, incomplete };
}
const articleSources = (env, now) => cached(env, 'article-src:' + tpe(now).day, 300, now, () => readArticleSources(env));

const shortRealtime = (env, now) => cached(env, 'rt-short', 60, now, () => ga4Run(env, 'realtime', {
  dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'screenPageViews' }],
  minuteRanges: [{ name: 'm1', startMinutesAgo: 1, endMinutesAgo: 1 }, { name: 'm5', startMinutesAgo: 4, endMinutesAgo: 0 }],
  limit: 200, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }]
}));

const CATEGORY = {
  politics: '政治', local: '社會', entertainment: '娛樂', world: '國際', life: '生活',
  health: '健康', sports: '運動', money: '財經', tech: '科技', cars: '汽車', travel: '旅遊'
};

function snapshotArticles(pages, snaps, now) {
  const articles = new Map();
  for (const page of pages) for (const post of snaps.get(page.id) || []) {
    if (!post.url || !(post.created >= now - 86400000 && post.created <= now)) continue;
    const article = articles.get(post.url) || { pic: '', posts: new Map() };
    if (!article.pic && post.pic) article.pic = post.pic;
    if (!article.posts.has(page.id)) article.posts.set(page.id, []);
    article.posts.get(page.id).push({
      id: post.id, title: post.title, text: post.text || '', views: post.views, type: post.type || '', created: post.created,
      eng: post.eng ?? null, comments: post.ccount ?? null, speed: post.speed ?? null,
      href: /^\d+_\d+$/.test(post.id) ? 'https://www.facebook.com/' + post.id.replace('_', '/posts/') : ''
    });
    articles.set(post.url, article);
  }
  return articles;
}

async function drillPages(env) {
  const [settings, names] = await Promise.all([pageSettings(env), cachedPageNames(env)]);
  const known = new Map(names.map(({ id, name }) => [id, name]));
  return [...(known.size ? known.keys() : settings.keys())]
    .filter((id) => !settings.has(id) || settings.get(id).show)
    .map((id) => {
      const row = settings.get(id);
      return { id, short: row?.short || known.get(id) || id, utm: row?.utm, utmText: row?.utm_text };
    });
}

function byTitle(articles) {
  const titles = new Map();
  for (const article of articles) for (const title of article.aliases) {
    // 兩篇同名時即時 API 無法分開，保留文章標題但不推估。
    titles.set(title, titles.has(title) ? null : article);
  }
  return titles;
}

export async function trendsChannel(env, view, channel, range, now = Date.now()) {
  const realtimeMode = view === 'realtime';
  const [source, src, snaps, rtm, ranked] = await Promise.all([
    articleSources(env, now), sourcesToday(env, now), readSnaps(env),
    realtimeMode ? cachedMeta(env, 'rt', 60, now, () => realtime(env, now)) : null,
    realtimeMode ? range === 30 ? topRealtime(env, now) : shortRealtime(env, now) : null
  ]);
  const rt = rtm ? rtm.v : null;
  const pages = await drillPages(env);
  const articles = articleShares(source.rows, pages);
  const snapshots = snapshotArticles(pages, snaps, now);
  const group = groupSources(src.rows).groups.find((g) => g.key === channel);
  let total = group.views;
  if (realtimeMode) {
    const pv = range === 1 ? rt.kpi.pv : rt.series.reduce((sum, x) => sum + (x.min < range ? x.views ?? 0 : 0), 0);
    total = (pv ?? 0) * group.share;
  }

  const valueOf = (article, title, liveViews) => {
    const source = article?.groups.find((x) => x.key === channel);
    const views = source ? (realtimeMode ? liveViews * source.share : source.views) : null;
    return { article, title, views, source };
  };
  const toItem = ({ article, title, views, source: g }) => {
    const href = article ? 'https://' + article.host + article.path : '';
    const snap = snapshots.get(articleId(href));
    const category = article?.path.split('/')[1];
    return {
      title, href, pic: snap?.pic || '',
      category: Object.hasOwn(CATEGORY, category) ? CATEGORY[category] : '',
      views, articleShare: g?.share ?? null, channelShare: views != null && total > 0 ? views / total : null,
      sources: channel === 'social'
        ? (article?.fbPages || []).map((p) => ({ ...p, posts: (snap?.posts.get(p.page) || []).map(({ title, views, href }) => ({ title, views, href })) }))
        : (g?.subs || []).map((s) => ({ name: s.name, views: s.views, share: g.views ? s.views / g.views : 0 }))
    };
  };

  let items;
  if (realtimeMode) {
    const titles = byTitle(articles);
    const rangeIndex = ranked.dimensionHeaders?.findIndex((h) => h.name === 'dateRange') ?? -1;
    const titleIndex = ranked.dimensionHeaders?.findIndex((h) => h.name === 'unifiedScreenName') ?? -1;
    const index = range === 1 ? '0' : '1';
    const buckets = new Set(['m' + range, index, 'date_range_' + index]);
    const live = new Map();
    for (const row of rows(ranked)) {
      if (range !== 30 && !buckets.has(dv(row, rangeIndex >= 0 ? rangeIndex : 1))) continue;
      const title = dv(row, titleIndex >= 0 ? titleIndex : 0);
      if (!title || title === '(not set)') continue;
      const article = titles.get(title);
      const key = article || title;
      const entry = live.get(key) || { article, title, views: 0 };
      entry.views += mv(row, 0);
      live.set(key, entry);
    }
    items = [...live.values()].map(({ article, title, views }) => valueOf(article, title, views));
  } else {
    items = articles.map((article) => valueOf(article, article.title, 0));
  }
  return {
    view, channel, range, at: now, ...(rtm ? metaOf(rtm, now) : {}),
    items: items.filter((x) => x.views === null || x.views > 0)
      .sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).slice(0, 50).map(toItem)
  };
}

// GA4 即時只提供頁面標題。用已處理來源報表辨識同名唯一的文章及 UTM。
const liveWindows = (env, now) => cached(env, 'rt-windows', 60, now, () => ga4Run(env, 'realtime', {
  dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'screenPageViews' }],
  minuteRanges: [{ name: 'recent', startMinutesAgo: 5, endMinutesAgo: 1 }, { name: 'previous', startMinutesAgo: 10, endMinutesAgo: 6 }],
  limit: 250, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }]
}));

// 各文章在顯示中粉專的狀態（即時文章、內容成效分析共用）：先看今天 RD 有沒有排，再比對近 24 小時已發布貼文
// （同臉書即時飆升）；快照讀不到就不標，避免全部誤標成沒發。snaps 傳 undefined 時自己讀。
// pages 只回 id／簡稱／頭貼，粉專 token 只在後端用
export async function pageStatus(env, now = Date.now(), snaps) {
  const [shown, snap] = await Promise.all([
    listPages(env, { withToken: true }).catch(() => null),
    snaps === undefined ? readSnaps(env).catch(() => null) : snaps
  ]);
  const posted = snap && shown ? postedMap(shown, snap) : null;
  const [plan, pics] = await Promise.all([posted ? rdPlanSoft(env, shown, now) : null, shown ? pagePictures(env, shown).catch(() => ({})) : {}]);
  const statusOf = (id) => {
    if (!posted || !id) return { todo: null, planned: [] };
    const { todo, planned } = split(shown, posted.get(id) || new Set(), plan?.get(id));
    return { todo, planned };
  };
  return { statusOf, pages: (shown || []).map((page) => ({ id: page.id, name: page.short, pic: pics[page.id] || '' })) };
}

// 這篇文章各粉專近 24 小時的貼文（來自巡檢快照，不另外打臉書）：{ 粉專 id: [{ 形式、時間、內文標題、瀏覽、互動、留言、速度、連結 }] }，每粉專最多 6 則、新的在前
const POSTS_PER_PAGE = 6, POSTS_ITEMS = 40;
function postsOf(article) {
  const out = {};
  for (const [page, list] of article?.posts || []) out[page] = [...list].sort((a, b) => b.created - a.created).slice(0, POSTS_PER_PAGE);
  return out;
}

export async function realtimeArticles(env, now = Date.now()) {
  const [top, windows, source, pages, snaps] = await Promise.all([
    topRealtime(env, now), soft(liveWindows(env, now)), soft(articleSources(env, now)),
    drillPages(env).catch(() => []), readSnaps(env).catch(() => null)
  ]);
  const { statusOf, pages: shownPages } = await pageStatus(env, now, snaps);
  const titles = [...new Set(rows(top).map((row) => dv(row, 0)))].filter((title) => title && title !== '(not set)').slice(0, 100);
  const matched = source?.incomplete && titles.length ? await soft(cached(
    env, 'rt-source:' + tpe(now).day, 60, now, () => readArticleSources(env, titles)
  )) : source;
  const articles = byTitle(articleShares(matched?.incomplete ? [] : matched?.rows || [], pages));
  const pictures = snapshotArticles(pages, snaps || new Map(), now);
  const shownPosts = snapshotArticles(shownPages, snaps || new Map(), now);   // 貼文清單跟「已發／還沒發」用同一批顯示中的粉專
  const counts = new Map();
  const names = windows?.dimensionHeaders || [];
  const titleColumn = names.findIndex((h) => h.name === 'unifiedScreenName');
  const rangeColumn = names.findIndex((h) => h.name === 'dateRange');
  for (const row of rows(windows)) {
    const title = dv(row, Math.max(0, titleColumn));
    const name = dv(row, rangeColumn < 0 ? 1 : rangeColumn);
    const set = counts.get(title) || { recent: null, previous: null };
    if (['recent', '0', 'date_range_0'].includes(name)) set.recent = mv(row, 0);
    if (['previous', '1', 'date_range_1'].includes(name)) set.previous = mv(row, 0);
    counts.set(title, set);
  }
  const items = [];
  const seen = new Set();
  for (const row of rows(top)) {
    const title = dv(row, 0);
    if (!title || title === '(not set)' || seen.has(title)) continue;
    seen.add(title);
    const article = articles.get(title);
    const href = article ? 'https://' + article.host + article.path : '';
    const id = articleId(href);
    const views = mv(row, 0);
    const { recent, previous } = counts.get(title) || { recent: null, previous: null };
    const shares = {};
    for (const group of article?.groups || []) {
      shares[group.key] = group.share;
      for (const sub of group.subs) shares[sub.key] = sub.share;
    }
    items.push({
      title, href, id, category: CATEGORY[article?.path.split('/')[1]] || '',
      pic: pictures.get(id)?.pic || '', views, recent, previous, shares: article ? shares : null, ...statusOf(id),
      posts: items.length < POSTS_ITEMS ? postsOf(shownPosts.get(id)) : {},   // 前端最多列 30 篇，只替排行前段的文章附貼文，回應不隨文章數膨脹
      pages: (article?.fbPages || []).map((page) => ({
        name: page.name, page: page.page, share: article.total > 0 ? page.views / article.total : null
      }))
    });
  }
  return { at: now, items, rankLimit: 100, windowsAvailable: !!windows, sourceAvailable: !!matched && !matched.incomplete,
    pages: shownPages };
}

// 排程發布頁首「社群即時」跑馬燈（值班新聞時顯示）：社群每分鐘流量＋社群流量明顯衝起來的文章
//   衝起來＝社群近 5 分鐘 PV ≥ TICKER_MIN_PV，且是前 5 分鐘的 TICKER_ACCEL 倍以上（前 5 分鐘是 0 也算）
//   社群 PV＝文章即時 PV × 該文章今天的社群占比（GA4 即時沒有來源維度，屬估算，前端標「約」）
//   算好的結果整份存 D1 共用 60 秒（cachedMeta），多人開著也只算一次
export const TICKER_MIN_PV = 30;
export const TICKER_ACCEL = 1.5;
async function buildTickerItems(env, now) {
  const art = await realtimeArticles(env, now);
  const items = [];
  if (art.windowsAvailable) {
    for (const a of art.items) {
      const share = a.shares && a.shares.social;
      if (!a.href || !(share > 0) || a.recent == null) continue;
      const recent = Math.round(a.recent * share), previous = Math.round((a.previous || 0) * share);
      if (recent < TICKER_MIN_PV || (previous > 0 && recent / previous < TICKER_ACCEL)) continue;
      items.push({ id: a.id, title: a.title, href: a.href, recent, previous, accel: previous > 0 ? r1(recent / previous) : null });
    }
    items.sort((x, y) => y.recent - x.recent);
  }
  return { items, windowsAvailable: !!art.windowsAvailable };
}
// 社群PV（每分鐘）＝跟即時頁「社群」卡片同一份 'rt' 快取、同一個算式（上一分鐘全站 PV × 今天社群占比），
// 且更新時間（nextRefreshAt／fetchedAt）也用 'rt' 的，兩邊同一分鐘換數字；文章清單另外快取 60 秒。
export async function socialTicker(env, now = Date.now()) {
  const cfg = await readTrendCfg(env);
  const [rtm, itm] = await Promise.all([
    cachedMeta(env, 'rt', 60, now, () => realtime(env, now)),
    cachedMeta(env, 'ticker', 60, now, () => buildTickerItems(env, now))
  ]);
  const rt = rtm.v;
  const social = (rt.groups || []).find((g) => g.key === 'social');
  // 社群只算社群分類（FB／Threads／IG／其他社群），不含 LINE（2026-12 使用者決定：含 LINE 數值偏離過高）
  const pvMin = social && rt.kpi && rt.kpi.pv != null ? Math.round(rt.kpi.pv * social.share) : null;
  return { pvMin, items: itm.v.items.slice(0, cfg.tickerMax), windowsAvailable: itm.v.windowsAvailable, ...metaOf(rtm, now), stale: rtm.stale || itm.stale };
}

// 排程暖快取（每 20 分鐘由 cron 呼叫一次）：把總站即時／今天與跑馬燈的資料先查好寫進 D1，
// 隔了很久第一個開頁面的人就不用等 GA4。各自失敗不影響其他（GA4 沒設定或 429 都吞掉，不記錯誤）。
export async function warmGa4(env, now = Date.now()) {
  const r = await Promise.allSettled([trendsSite(env, 'realtime', now), trendsSite(env, 'today', now), socialTicker(env, now)]);
  return r.filter((x) => x.status === 'fulfilled').length;
}

// 有人看才輪詢（2026-12-11）：趨勢頁、排程發布頁的社群 PV 跑馬燈每次向後端要資料，就把「最後有人看的時間」記進 D1；
//   cron 每分鐘看一眼，DEMAND_MS 內有人看就把 rt／今天／跑馬燈刷新（所有人共用同一份快取），沒人看就不碰 GA4。
//   使用者按重新整理仍走 cachedMeta：快取還新就直接用，過期才即時查。
export const DEMAND_MS = 10 * 60000;
const DEMAND_KEY = 'demand', DEMAND_GAP = 60000, EARLY_MS = 20000;
const demandAt = new WeakMap();
async function markDemand(env, now = Date.now()) {
  const k = env.DB || env;
  if ((demandAt.get(k) || 0) > now - DEMAND_GAP) return;   // 每個執行個體最多每分鐘寫一次
  demandAt.set(k, now);
  await sharedWrite(env, DEMAND_KEY, now, 1, now);
}
export async function pollActive(env, now = Date.now()) {
  const row = await sharedRead(env, DEMAND_KEY);
  return !!row && now - row.at < DEMAND_MS;
}
// 回 true＝這次有輪詢；false＝沒人看，沒碰 GA4
export async function pollGa4(env, now = Date.now()) {
  if (!(await pollActive(env, now))) return false;
  await warmGa4(Object.assign(Object.create(env), { GA4_EARLY_MS: EARLY_MS }), now);
  return true;
}

export function registerTrends(route) {
  route('GET', /^\/fb\/trends\/social-ticker$/, async (request, env) => {
    await markDemand(env).catch(() => {});
    try { return ok(request, env, await socialTicker(env)); }
    catch (e) { if (e instanceof Ga4Error) return fail(request, env, e.code, e.code === 'ga4_error' ? 'GA4 回應錯誤：' + e.message : undefined); throw e; }
  }, 'ticker');
  registerAnalyticsHistory(route, { status: pageStatus });
  route('GET', /^\/fb\/trends\/live-articles$/, async (request, env) => {
    await markDemand(env).catch(() => {});
    try { return ok(request, env, await realtimeArticles(env)); }
    catch (e) { if (e instanceof Ga4Error) return fail(request, env, e.code); throw e; }
  }, 'report');
  route('GET', /^\/fb\/trends\/fb$/, async (request, env) => {
    try { return ok(request, env, await trendsFb(env)); } catch (e) { if (e instanceof FbSetupError) return fail(request, env, e.code || 'fb_off'); throw e; }
  }, 'report');
  route('GET', /^\/fb\/trends\/site$/, async (request, env) => {
    const params = new URL(request.url).searchParams;
    const view = params.get('view'), channel = params.get('ch'), range = params.get('r');
    if (view !== 'realtime' && view !== 'today') return fail(request, env, 'bad_request');
    if (channel !== null && !GROUPS.some((g) => g.key === channel)) return fail(request, env, 'bad_request');
    if (range !== null && (!channel || view !== 'realtime' || !['1', '5', '30'].includes(range))) return fail(request, env, 'bad_request');
    await markDemand(env).catch(() => {});
    try {
      const data = channel ? await trendsChannel(env, view, channel, Number(range || 1)) : await trendsSite(env, view);
      return ok(request, env, data);
    } catch (e) {
      if (e instanceof Ga4Error) return fail(request, env, e.code, e.code === 'ga4_error' ? 'GA4 回應錯誤：' + e.message : undefined);
      if (e instanceof FbSetupError) return fail(request, env, e.code || 'fb_off');
      throw e;
    }
  }, 'report');
}
