// 背景巡檢引擎（每 4 分鐘 cron）：讀各粉專近 24 小時貼文＋互動、輪流讀瀏覽 → 存快照 → 留言巡檢掛點
//   設計：docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §4
//   預算：每輪對外呼叫（Graph＋D1＋KV＋計時器）合計 ≤ 45（Workers 免費版每次執行 50 個 subrequest）
import { graph, GraphError, isRateLimit } from './graph.js';
import { listPages, FbSetupError } from './pages.js';
import { readUsage, liveUsage, busyFrom, flushUsage } from './usage.js';
import { linkFromTimer, linkFromComments } from './source.js';
import { ensureOnce, ensureSettings } from '../core/once.js';
import { TREND_DEFAULTS, mergeSnap, pickInsightIds, articleId, cleanHref, recordBase, Budget } from './trendcalc.js';

export const SWEEP_CRON = '*/4 * * * *';
const MIN = 60000;
const RECENT = 2 * MIN;          // 距上一輪 <2 分鐘不跑（防立即巡檢與 cron 撞在一起）
export const LINK_CAP = 8;       // 每輪最多查幾篇網址（計時器＋留言）
export const LINK_TRIES = 3;     // 每篇最多查幾輪
export const INS_MAX = 6;        // 每粉專每輪最多讀幾篇瀏覽（每篇都算臉書用量）
export const SWEEP_BUSY_PCT = 70; // 用量 ≥70% 巡檢就讓路（發文用的 90% 門檻留給發文）
export const VIEWS_HOLD = 30 * MIN; // 讀瀏覽被限流後，暫停讀瀏覽多久（貼文與互動照讀）
// 臉書最常在這些時候擋下瀏覽讀取（2026-12-14～30 紀錄）：台灣時間 07:56–08:15，以及每個整點那一輪
export const viewsQuiet = (now) => { const tw = Math.floor((now + 8 * 3600000) / MIN) % 1440; return tw % 60 < 4 || (tw >= 7 * 60 + 56 && tw < 8 * 60 + 16); };
// 限流紀錄若是讀瀏覽造成的（逐篇 /…/insights，或整批 ids 查詢的 /），巡檢不因此整輪跳過
const viewsThrottle = (t) => !!t && (t.path === '/' || /\/insights$/.test(t.path || ''));
const sweepBusy = (u, page, now, pct) => busyFrom(viewsThrottle(u.throttle) ? { ...u, throttle: null } : u, page, now, pct);
const YOUNG_MS = 3 * 60 * MIN;
const LAG_KEEP = 30;
const POST_FIELDS = 'id,created_time,message,permalink_url,status_type,full_picture,attachments{type,unshimmed_url},'
  + 'reactions.summary(total_count).limit(0),comments.filter(stream).summary(total_count).limit(0),shares';

// 巡檢錯誤標籤：臉書錯誤帶 HTTP 狀態與訊息片段（-1 才分得出是連不上、讀不到回應還是別的）；其他例外截斷訊息
export const errTag = (e, n = 40) => (e instanceof GraphError ? e.code + (e.status ? ' HTTP ' + e.status : '') + ' ' + String(e.message || '').slice(0, n) : String(e && e.message || e).slice(0, n));

const SNAP_SQL = 'CREATE TABLE IF NOT EXISTS fb_trend_snap (page TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL)';
const ensureSnap = (env) => ensureOnce(env.DB, SNAP_SQL);

async function readRow(env, k) {
  try { const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; } catch { return null; }
}
async function writeRow(env, k, v) {
  await ensureSettings(env);
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
    .bind(k, JSON.stringify(v), Date.now()).run();
}

// ---- 設定（管理頁「趨勢偵測」）----
const RANGES = { surgeX: [1.2, 20], riseX: [1.05, 10], minView: [0, 100000], minEng: [0, 10000], minAgeMin: [4, 120], tickerMax: [1, 30] };
export function cleanTrendCfg(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw;
  const out = { ...TREND_DEFAULTS, on: o.on === true };
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    if (o[k] === undefined) continue;
    const n = Number(o[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) return null;
    out[k] = n;
  }
  return out;
}
export async function readTrendCfg(env) { return cleanTrendCfg(await readRow(env, 'trend')) || { ...TREND_DEFAULTS }; }
export async function saveTrendCfg(env, cfg) { const c = cleanTrendCfg(cfg); if (!c) throw new Error('bad trend cfg'); await writeRow(env, 'trend', c); return c; }

// ---- 快照 ----
// Map<粉專 id, Post[]>；基準樣本在 'base:<粉專 id>'
export async function readSnaps(env) {
  await ensureSnap(env);
  const rows = (await env.DB.prepare('SELECT page, v FROM fb_trend_snap').all()).results || [];
  const m = new Map();
  for (const r of rows) { try { m.set(r.page, JSON.parse(r.v)); } catch { /* 壞掉的列當沒有 */ } }
  return m;
}
const EMPTY_STATE = { at: 0, ms: 0, skipped: '', calls: 0, pages: 0, posts: 0, links: 0, overflow: 0, viewLag: [], error: '', guard: null, viewsHold: 0 };
export async function readSweepState(env) { return { ...EMPTY_STATE, ...((await readRow(env, 'sweep_state')) || {}) }; }

// 留言巡檢掛點（Task 5 的 guard.js 設定）：{ enabled(env) → boolean, run(env, ctx) → 統計 }
let guardHook = null;
export function setGuardHook(h) { guardHook = h; }
export async function guardPollOn(env) { try { return !!(guardHook && (await guardHook.enabled(env))); } catch { return false; } }
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// 管理頁「趨勢偵測」用的摘要
export async function trendAdminState(env) {
  const [cfg, st] = await Promise.all([readTrendCfg(env), readSweepState(env)]);
  const lag = Array.isArray(st.viewLag) ? st.viewLag : [];
  return { cfg, state: { at: st.at, skipped: st.skipped, error: st.error, calls: st.calls, pages: st.pages, posts: st.posts, links: st.links, overflow: st.overflow, lagMedian: median(lag), lagN: lag.length, guard: st.guard } };
}

async function resolveLinks(env, page, posts, budget, cap) {
  let n = 0;
  const todo = posts.filter((p) => !p.url && (p.linkTry || 0) < LINK_TRIES).sort((a, b) => b.created - a.created);
  for (const p of todo) {
    const free = articleId(p.link);
    if (free) { p.url = free; p.href = cleanHref(p.link); continue; }
    if (n >= cap) continue;
    let link = '', tried = false;
    if (env.FB_TIMER && budget.take()) { n++; tried = true; link = await linkFromTimer(env, p.id); }
    if (!link && n < cap && budget.take()) { n++; tried = true; link = await linkFromComments(env, p.id, page.id, page.token); }
    if (!tried) continue;   // 預算不夠：這輪沒查，不消耗次數
    p.linkTry = (p.linkTry || 0) + 1;
    if (link) { p.url = articleId(link); p.href = cleanHref(link); }
  }
  return n;
}

// 整批回 100 時逐篇讀；單篇也回 100＝這篇不支援瀏覽數（標記，之後不再讀）
async function insightsOneByOne(env, page, ids, budget, noIns, st, now) {
  const m = new Map();
  for (const id of ids) {
    if (!budget.take()) break;
    try {
      const d = await graph(env, 'GET', '/' + id + '/insights', { metric: 'post_media_view,post_clicks' }, page.token);
      for (const [k, v] of insightsOf({ [id]: { insights: d } })) m.set(k, v);
    } catch (e) {
      if (e instanceof GraphError && isRateLimit(e)) { st.viewsHold = now + VIEWS_HOLD; break; }
      if (e instanceof GraphError && e.code === 100) noIns.add(id);
      else st.error = st.error || 'insights:' + page.id + ':' + errTag(e, 40);
    }
  }
  return m;
}

function insightsOf(d) {
  const m = new Map();
  for (const [id, o] of Object.entries(d || {})) {
    const list = (o && o.insights && o.insights.data) || [];
    const val = (name) => { const x = list.find((i) => i && i.name === name); const v = x && x.values && x.values.length ? Number(x.values[x.values.length - 1].value) : null; return Number.isFinite(v) ? v : null; };
    m.set(id, { views: val('post_media_view'), clicks: val('post_clicks') });
  }
  return m;
}

// 一輪；回寫進 sweep_state 的內容（沒開＝不寫）
export async function sweep(env, now = Date.now(), { force = false, noViews = false } = {}) {
  const budget = new Budget(45);
  budget.take(5);   // 2＝讀設定；3＝建表（每個執行個體第一次才真的打，保守先預留）
  const [cfg, prev] = await Promise.all([readTrendCfg(env), readSweepState(env)]);
  let hookOn = false;
  if (guardHook) { try { hookOn = !!(await guardHook.enabled(env)); budget.take(); } catch { hookOn = false; } }
  if (!cfg.on && !hookOn) return { ...EMPTY_STATE, skipped: 'off' };
  if (!force && prev.at && now - prev.at < RECENT) return { ...prev, skipped: 'recent' };
  const st = { ...EMPTY_STATE, at: now, viewLag: prev.viewLag || [], viewsHold: prev.viewsHold > now ? prev.viewsHold : 0 };
  const done = async () => {
    st.ms = Date.now() - now;
    st.calls = budget.used + 1;
    try { await writeRow(env, 'sweep_state', st); } catch { /* 寫不了就算了 */ }
    return st;
  };
  budget.take();
  const usage = await readUsage(env);
  const b0 = sweepBusy(usage, '', now);
  if (b0) { st.skipped = b0; return done(); }

  let pages;
  budget.take(3);
  try { pages = await listPages(env, { withToken: true }); } catch (e) {
    if (e instanceof FbSetupError) { st.error = e.code || 'fb_setup'; return done(); }
    throw e;
  }
  budget.take();
  const snaps = await readSnaps(env);
  const out = new Map();
  st.pages = pages.length;
  const linkPer = Math.max(1, Math.floor(LINK_CAP / Math.max(1, pages.length)));
  // 每個粉專處理完就寫自己的兩列（快照＋基準）：中途 CPU 超限或出錯，前面的粉專也已存好
  const save = async (ids) => {
    if (!ids.length || !budget.take()) return;
    await ensureSnap(env);
    await env.DB.batch(ids.filter((k) => out.has(k)).map((k) => env.DB.prepare('INSERT INTO fb_trend_snap (page, at, v) VALUES (?, ?, ?) ON CONFLICT(page) DO UPDATE SET at = excluded.at, v = excluded.v').bind(k, now, JSON.stringify(out.get(k)))));
  };
  for (const page of pages) {
    if (sweepBusy(liveUsage(env, usage), page.id, now, SWEEP_BUSY_PCT)) continue;
    if (budget.left < 5) { st.overflow++; continue; }
    try {
      const prevPosts = snaps.get(page.id) || [];
      let list;
      try {
        budget.take();
        const d = await graph(env, 'GET', '/' + page.id + '/published_posts', { since: Math.floor((now - 24 * 60 * MIN) / 1000), limit: 50, fields: POST_FIELDS }, page.token);
        list = (d && d.data) || [];
      } catch (e) {
        if (e instanceof GraphError && isRateLimit(e)) { st.error = 'throttled'; break; }
        throw e;
      }
      let posts = mergeSnap(prevPosts, list, new Map(), now);
      const ids = !force && (noViews || st.viewsHold > now) ? [] : pickInsightIds(posts, now, INS_MAX);
      let ins = new Map();
      const noIns = new Set();
      if (ids.length && budget.take()) {
        try { ins = insightsOf(await graph(env, 'GET', '/', { ids: ids.join(','), fields: 'insights.metric(post_media_view,post_clicks)' }, page.token)); } catch (e) {
          if (e instanceof GraphError && isRateLimit(e)) st.viewsHold = now + VIEWS_HOLD;
          else if (e instanceof GraphError && e.code === 100) ins = await insightsOneByOne(env, page, ids, budget, noIns, st, now);   // 有一篇不支援就整批失敗 → 逐篇
          else st.error = st.error || 'insights:' + page.id + ':' + errTag(e, 40);
        }
      }
      posts = mergeSnap(prevPosts, list, ins, now);
      for (const p of posts) if (noIns.has(p.id)) p.noInsAt = now;   // 6 小時後再試（可能是剛發還沒有數據、權杖暫缺權限）
      const was = new Map(prevPosts.map((p) => [p.id, p]));
      for (const p of posts) {
        const o = was.get(p.id);
        if (o && !(o.views > 0) && p.views > 0 && now - p.created <= YOUNG_MS) st.viewLag = [...st.viewLag, Math.round((now - p.created) / MIN)].slice(-LAG_KEEP);
      }
      st.links += await resolveLinks(env, page, posts, budget, Math.min(linkPer, LINK_CAP - st.links));
      out.set(page.id, posts);
      out.set('base:' + page.id, recordBase(snaps.get('base:' + page.id), posts, now));
      st.posts += posts.length;
      await save([page.id, 'base:' + page.id]);
    } catch (e) {
      st.error = st.error || 'page:' + page.id + ':' + errTag(e, 60);
    }
    if (st.error === 'throttled') break;
  }

  // 留言巡檢會改快照的 gc／gcCount／viral：回 changed（粉專 id 陣列）再寫一次
  if (hookOn && guardHook) {
    try {
      st.guard = await guardHook.run(env, { snaps: out, pages, budget, now });
      await save((st.guard && st.guard.changed) || []);
    } catch (e) { st.error = st.error || 'guard:' + String(e && e.message || e).slice(0, 80); }
  }

  if (budget.take(2)) await flushUsage(env, now);
  return done();
}
