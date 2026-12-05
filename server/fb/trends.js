// 趨勢唯讀 API（數據報表「趨勢」分頁），權限 report
//   GET /fb/trends/fb：讀背景巡檢的快照（不打臉書），算標籤、已發／未發
//   GET /fb/trends/site?view=realtime|today：GA4（KV 快取 60 秒／5 分鐘，只在有人看時讀）
//   設計：docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §5
import { ok, fail } from '../core/http.js';
import { listPages, FbSetupError } from './pages.js';
import { readSnaps, readTrendCfg, readSweepState } from './sweep.js';
import { baseOf, label, hotIdsOf, articleId } from './trendcalc.js';
import { ga4Run, Ga4Error } from '../core/ga4.js';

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
const split = (pages, set) => ({ posted: pages.filter((p) => set && set.has(p.id)).map((p) => p.id), todo: set ? pages.filter((p) => !set.has(p.id)).map((p) => p.id) : [] });

export async function trendsFb(env, now = Date.now()) {
  const [pages, snaps, cfg, st] = await Promise.all([listPages(env), readSnaps(env), readTrendCfg(env), readSweepState(env)]);
  const posted = postedMap(pages, snaps);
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
        ...split(pages, p.url ? posted.get(p.url) : null)
      });
    }
  }
  items.sort((a, b) => RANK[a.label] - RANK[b.label] || (b.speed || 0) - (a.speed || 0) || b.created - a.created);
  const counts = { all: items.length, surge: 0, rise: 0, hot: 0 };
  for (const x of items) if (counts[x.label] !== undefined) counts[x.label]++;
  return { at: st.at, on: cfg.on, items: items.slice(0, MAX_ITEMS), counts, pages: pages.map((p) => ({ id: p.id, name: p.short })), state: { at: st.at, skipped: st.skipped, error: st.error } };
}

// ---- GA4 ----
const num = (v) => Number(v) || 0;
const rows = (d) => (d && Array.isArray(d.rows) ? d.rows : []);
const dv = (r, i) => String((r.dimensionValues && r.dimensionValues[i] && r.dimensionValues[i].value) || '');
const mv = (r, i) => num(r.metricValues && r.metricValues[i] && r.metricValues[i].value);

async function cached(env, key, ttl, load) {
  if (env.CACHE) { try { const c = await env.CACHE.get(key, 'json'); if (c) return c; } catch { /* 讀不到就重抓 */ } }
  const v = await load();
  if (env.CACHE) { try { await env.CACHE.put(key, JSON.stringify(v), { expirationTtl: ttl }); } catch { /* 寫不了就算了 */ } }
  return v;
}

async function realtime(env, now) {
  const [tot, mins, top] = await Promise.all([
    ga4Run(env, 'realtime', { metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] }),
    ga4Run(env, 'realtime', { dimensions: [{ name: 'minutesAgo' }], metrics: [{ name: 'activeUsers' }] }),
    ga4Run(env, 'realtime', { dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'activeUsers' }], limit: 20, orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] })
  ]);
  const t0 = rows(tot)[0];
  return {
    view: 'realtime', at: now,
    kpi: { active: t0 ? mv(t0, 0) : 0, views30: t0 ? mv(t0, 1) : 0 },
    series: rows(mins).map((r) => ({ min: num(dv(r, 0)), active: mv(r, 0) })).sort((a, b) => b.min - a.min),
    top: rows(top).map((r) => ({ title: dv(r, 0), active: mv(r, 0) })).filter((x) => x.title && x.title !== '(not set)')
  };
}

async function today(env, now) {
  const tr = [{ startDate: 'today', endDate: 'today' }];
  const [hours, top, fb] = await Promise.all([
    ga4Run(env, 'report', { dateRanges: [{ startDate: 'today', endDate: 'today' }, { startDate: '7daysAgo', endDate: '7daysAgo' }], dimensions: [{ name: 'hour' }], metrics: [{ name: 'screenPageViews' }] }),
    ga4Run(env, 'report', { dateRanges: tr, dimensions: [{ name: 'hostName' }, { name: 'pagePath' }, { name: 'pageTitle' }], metrics: [{ name: 'screenPageViews' }], limit: 30, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }] }),
    ga4Run(env, 'report', { dateRanges: tr, dimensions: [{ name: 'hostName' }, { name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }], limit: 200,
      dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'CONTAINS', value: 'facebook', caseSensitive: false } } } })
  ]);
  const hm = new Map();
  for (const r of rows(hours)) {
    const h = num(dv(r, 0)), which = dv(r, 1);
    if (!hm.has(h)) hm.set(h, { h, views: 0, base: 0 });
    hm.get(h)[which === 'date_range_1' ? 'base' : 'views'] += mv(r, 0);
  }
  const fbm = new Map(rows(fb).map((r) => [dv(r, 0) + dv(r, 1), mv(r, 0)]));
  return {
    view: 'today', at: now,
    hours: [...hm.values()].sort((a, b) => a.h - b.h),
    top: rows(top).map((r) => ({ host: dv(r, 0), path: dv(r, 1), title: dv(r, 2), views: mv(r, 0), fb: fbm.get(dv(r, 0) + dv(r, 1)) || 0, id: articleId('https://' + dv(r, 0) + dv(r, 1)) }))
  };
}

export async function trendsSite(env, view, now = Date.now()) {
  const d = view === 'realtime' ? await cached(env, 'ga4:rt', 60, () => realtime(env, now)) : await cached(env, 'ga4:today', 300, () => today(env, now));
  if (view !== 'today') return d;
  // 已發／未發每次用最新快照算（不進快取）
  const [pages, snaps] = await Promise.all([listPages(env), readSnaps(env)]);
  const posted = postedMap(pages, snaps);
  return { ...d, top: d.top.map((x) => ({ ...x, ...split(pages, x.id ? (posted.get(x.id) || new Set()) : null) })), pages: pages.map((p) => ({ id: p.id, name: p.short })) };
}

export function registerTrends(route) {
  route('GET', /^\/fb\/trends\/fb$/, async (request, env) => {
    try { return ok(request, env, await trendsFb(env)); } catch (e) { if (e instanceof FbSetupError) return fail(request, env, e.code || 'fb_off'); throw e; }
  }, 'report');
  route('GET', /^\/fb\/trends\/site$/, async (request, env) => {
    const view = new URL(request.url).searchParams.get('view');
    if (view !== 'realtime' && view !== 'today') return fail(request, env, 'bad_request');
    try { return ok(request, env, await trendsSite(env, view)); } catch (e) {
      if (e instanceof Ga4Error) return fail(request, env, e.code, e.code === 'ga4_error' ? 'GA4 回應錯誤：' + e.message : undefined);
      if (e instanceof FbSetupError) return fail(request, env, e.code || 'fb_off');
      throw e;
    }
  }, 'report');
}
