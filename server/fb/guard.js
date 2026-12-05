// 留言守門（設計 docs/superpowers/specs/2026-11-20-comment-guard-design.md）
//   2026-12-04 起改排程巡檢（不再用 Webhook）：每 4 分鐘跟著 sweep.js 讀規則 1 新文、規則 2 爆文的新留言 → 條件判斷 → 記錄或隱藏
//   設定 D1 fb_settings k='guard'；統計 k='guard_stats'；紀錄表 fb_guard_log（30 天清除）
//   權杖固定用「守門用組別」（不跟著發文使用中組別切換）
//   管理路由 /admin/fb/guard*（卡片 guard，掛在 core/admin.js 的 adminExtras）
import { ok, fail, readBody } from '../core/http.js';
import { graph, GraphError, isRateLimit } from './graph.js';
import { activePageTokens, FbSetupError } from './pages.js';
import { forProfile, readProfiles, userToken, PROFILE_ID_RE } from './tokenstore.js';
import { setGuardHook, readTrendCfg, readSweepState, sweep } from './sweep.js';
import { baseOf, label, hotIdsOf, isViral } from './trendcalc.js';
import { audit } from '../core/staff.js';
import { ensureSettings, ensureOnce, cached, forget } from '../core/once.js';

const KEY = 'guard';
const STATS_KEY = 'guard_stats';
export const MODES = ['off', 'observe', 'hide'];
export const MAX_ITEMS = 50;
export const MAX_ITEM_LEN = 20;
export const MAX_MSG = 500;
export const KEEP_DAYS = 30;
const DAY = 86400000;
export const DEFAULT_RULES = {
  names: ['寶爸', '寳爸'],
  leads: ['老師', '進群', '交流群', '選股', '飆股', '獲利', '追蹤', '帶單', '理財群'],
  allow: [],
  auto: { r1: true, r2: false }
};
const ACTIONS = ['observe', 'hidden', 'failed', 'manual', 'unhidden'];
const ID_RE = /^\d{1,30}$/;
const CID_RE = /^\d{1,30}(_\d{1,30})?$/;

// ---- 規則（純函式）----
// 全形／半形、大小寫統一；去掉空白（洗版常把字拆開：「幸 好 一 直 看」）
export const normText = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

function cleanList(v, re = null) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) {
    const s = String(x == null ? '' : x).trim();
    if (!s) continue;
    if ([...s].length > MAX_ITEM_LEN || (re && !re.test(s))) return null;
    if (!out.includes(s)) out.push(s);
  }
  return out.length > MAX_ITEMS ? null : out;
}
// 管理頁送來的規則；不合格回 null
export function cleanRules(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const names = cleanList(raw.names), leads = cleanList(raw.leads), allow = cleanList(raw.allow, ID_RE);
  if (!names || !leads || !allow) return null;
  const a = raw.auto && typeof raw.auto === 'object' ? raw.auto : {};
  return { names, leads, allow, auto: { r1: a.r1 !== false, r2: a.r2 === true } };
}
const has = (text, list) => list.some((w) => { const n = normText(w); return n && text.includes(n); });

// 不同引導詞出現幾個
const leadCount = (t, leads) => new Set(leads.map(normText).filter((w) => w && t.includes(w))).size;
// 預篩（與規則一致，不會漏抓）：文字含名稱關鍵字（被標註的名稱會出現在文字裡），或含 ≥2 個不同引導詞
export function prefilter(message, rules) {
  const t = normText(message);
  return !!t && (has(t, rules.names) || leadCount(t, rules.leads) >= 2);
}

// 判斷一則留言（Graph 讀回來的 { message, message_tags, from }）
export function judge(c, rules, pageId) {
  const from = c && c.from && c.from.id ? String(c.from.id) : '';
  const tags = (Array.isArray(c && c.message_tags) ? c.message_tags : []).filter((x) => x && x.name && String(x.id || '') !== String(pageId));
  const names = tags.map((x) => String(x.name).slice(0, 60));
  const miss = { hit: false, rule: '', tags: names };
  if (from && from === String(pageId)) return miss;
  if (from && rules.allow.includes(from)) return miss;
  if (!tags.length) return miss;
  if (names.some((n) => has(normText(n), rules.names))) return { hit: true, rule: 'r1', tags: names };
  if (leadCount(normText(c.message), rules.leads) >= 2) return { hit: true, rule: 'r2', tags: names };
  return miss;
}

// ---- 設定 ----
async function readRow(env, k) {
  try { const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; } catch { return null; }
}
async function writeRow(env, k, v) {
  await ensureSettings(env);
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
    .bind(k, JSON.stringify(v), Date.now()).run();
}

export async function readGuard(env) {
  const o = await readRow(env, KEY);
  const rules = (o && cleanRules(o.rules)) || structuredClone(DEFAULT_RULES);
  return {
    mode: o && MODES.includes(o.mode) ? o.mode : 'off',
    profile: o && PROFILE_ID_RE.test(String(o.profile || '')) ? String(o.profile) : '',
    pages: o && Array.isArray(o.pages) ? o.pages.map(String).filter((x) => ID_RE.test(x)).slice(0, 100) : [],
    rules,
    poll: (o && cleanPoll({ ...GUARD_POLL, ...(o.poll || {}) })) || { ...GUARD_POLL }
  };
}
export async function saveGuard(env, cfg) { await writeRow(env, KEY, cfg); forget(env.DB, 'guardCfg'); }
// 巡檢每輪都要讀設定：快取 60 秒（同一執行個體存檔立即生效，其他最多慢 60 秒）
export const CFG_CACHE_MS = 60 * 1000;
const readGuardCached = (env) => cached(env.DB, 'guardCfg', CFG_CACHE_MS, () => readGuard(env));

const STAT_KEYS = ['noText', 'skipped', 'checked', 'observe', 'hidden', 'failed'];
export async function readStats(env) {
  const o = await readRow(env, STATS_KEY) || {};
  const out = { since: Number(o.since) || 0 };
  for (const k of STAT_KEYS) out[k] = Number(o[k]) || 0;
  return out;
}
// ---- 紀錄表 ----
const LOG_SQL = 'CREATE TABLE IF NOT EXISTS fb_guard_log (cid TEXT PRIMARY KEY, page TEXT NOT NULL, post TEXT, uid TEXT, uname TEXT, msg TEXT, tags TEXT, rule TEXT, action TEXT NOT NULL, edited INTEGER NOT NULL DEFAULT 0, exempt INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, link TEXT)';
async function ensureLog(env) { await ensureOnce(env.DB, LOG_SQL); }
async function getLog(env, cid) {
  await ensureLog(env);
  return env.DB.prepare('SELECT * FROM fb_guard_log WHERE cid = ?').bind(cid).first();
}
// 新增或更新（同一則留言只有一列；併發的新增與編輯也不會重複）
async function upsertLog(env, r) {
  await ensureLog(env);
  await env.DB.prepare(`INSERT INTO fb_guard_log (cid, page, post, uid, uname, msg, tags, rule, action, edited, exempt, at, link)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(cid) DO UPDATE SET msg = excluded.msg, tags = excluded.tags, rule = excluded.rule,
      action = CASE WHEN fb_guard_log.exempt = 1 THEN fb_guard_log.action ELSE excluded.action END,
      edited = MAX(fb_guard_log.edited, excluded.edited), at = excluded.at, link = COALESCE(excluded.link, fb_guard_log.link)`)
    .bind(r.cid, r.page, r.post || '', r.uid || '', (r.uname || '').slice(0, 60), (r.msg || '').slice(0, MAX_MSG), JSON.stringify(r.tags || []).slice(0, 1000),
      r.rule || '', r.action, r.edited ? 1 : 0, r.at || Date.now(), r.link || null).run();
}
export async function cleanupGuard(env, nowMs) {
  try { await ensureLog(env); await env.DB.prepare('DELETE FROM fb_guard_log WHERE at < ?').bind(nowMs - KEEP_DAYS * DAY).run(); } catch { /* 靜默 */ }
}

// ---- 權杖與用量 ----
export async function guardProfile(env, cfg) { return cfg.profile || (await readProfiles(env)).active; }
async function guardTokens(env, cfg) {
  try { return await activePageTokens(forProfile(env, await guardProfile(env, cfg))); } catch (e) { if (e instanceof FbSetupError) return new Map(); throw e; }
}
// ---- 排程巡檢（每 4 分鐘，sweep.js 呼叫；設計 2026-12-04-trends-guard-poll-design.md §6）----
// 規則 1＝新文（發文 ≤ fresh 分鐘）、規則 2＝爆文（瀏覽／互動門檻或趨勢飆升，列入 viralHours 小時後移出）
export const GUARD_POLL = { on: false, fresh: 60, viewMain: 30000, viewOther: 10000, engMain: 2000, engOther: 500, mainPage: '', viralHours: 8, hidePerRun: 20 };
const intIn = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : null; };
// 管理頁送來的巡檢設定；不合格回 null
export function cleanPoll(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = {
    on: raw.on === true,
    fresh: intIn(raw.fresh, 15, 180), viralHours: intIn(raw.viralHours, 1, 24), hidePerRun: intIn(raw.hidePerRun, 1, 50),
    viewMain: intIn(raw.viewMain, 0, 1e9), viewOther: intIn(raw.viewOther, 0, 1e9), engMain: intIn(raw.engMain, 0, 1e9), engOther: intIn(raw.engOther, 0, 1e9),
    mainPage: String(raw.mainPage || '')
  };
  if (Object.values(o).some((v) => v === null) || (o.mainPage && !ID_RE.test(o.mainPage))) return null;
  return o;
}
const COMMENT_FIELDS = 'id,created_time,message,message_tags,from,is_hidden,permalink_url';
const tms = (s) => { const t = Date.parse(String(s || '').replace(/\+0000$/, 'Z')); return Number.isFinite(t) ? t : 0; };

// 命中一則留言：依模式隱藏或觀察，寫紀錄。回 action；已處理過（隱藏、手動、豁免）回 ''
async function applyHit(env, cfg, page, cm, j, post, pt, canHide) {
  const prev = await getLog(env, String(cm.id));
  if (prev && (prev.exempt || prev.action === 'hidden' || prev.action === 'manual')) return '';
  let action = 'observe';
  if (cfg.mode === 'hide' && cfg.rules.auto[j.rule] && canHide) {
    try { await graph(env, 'POST', '/' + cm.id, { is_hidden: 'true' }, pt.token); action = 'hidden'; } catch (err) { if (!(err instanceof GraphError)) throw err; action = 'failed'; }
  }
  const from = cm.from || {};
  await upsertLog(env, {
    cid: String(cm.id), page, post, uid: String(from.id || ''), uname: String(from.name || ''), msg: String(cm.message || ''), tags: j.tags, rule: j.rule, action,
    edited: !!(prev && prev.edited), link: typeof cm.permalink_url === 'string' && /^https:\/\//.test(cm.permalink_url) ? cm.permalink_url.slice(0, 300) : null
  });
  return action;
}

// 巡檢掛點：模式不是關、巡檢開著、有打開粉專才跑
export async function guardPollEnabled(env) {
  const cfg = await readGuardCached(env);
  return cfg.mode !== 'off' && cfg.poll.on && cfg.pages.length > 0;
}

// ctx：{ snaps: Map<page, Post[]>（這輪剛更新、會原地改 gc／gcCount／viral）, budget, now }
export async function sweepComments(env, ctx) {
  const { snaps, budget, now } = ctx;
  const res = { posts: 0, read: 0, matched: 0, hidden: 0, observed: 0, failed: 0, overflow: 0, changed: [] };
  budget.take();
  const cfg = await readGuardCached(env);
  const g = cfg.poll;
  const pages = cfg.pages.filter((id) => snaps.has(id));
  if (!pages.length) return res;
  budget.take(3);
  const tokens = await guardTokens(env, cfg);
  budget.take();
  const tcfg = await readTrendCfg(env);
  const main = g.mainPage && cfg.pages.includes(g.mainPage) ? g.mainPage : cfg.pages[0];
  const changed = new Set();
  const queue = [];
  for (const page of pages) {
    const pt = tokens.get(page);
    if (!pt) continue;
    const posts = snaps.get(page);
    const base = baseOf(snaps.get('base:' + page));
    const hot = hotIdsOf(posts);
    for (const p of posts) {
      const fresh = now - p.created <= g.fresh * 60000;
      let viral = false;
      if (!fresh && !(p.viral && p.viral.out)) {
        if (p.viral && p.viral.since) {
          if (now - p.viral.since > g.viralHours * 3600000) { p.viral = { ...p.viral, out: true }; changed.add(page); } else viral = true;
        } else if (isViral(p, g, page === main, label(p, base, tcfg, hot, now))) { p.viral = { since: now }; changed.add(page); viral = true; }
      }
      if (!fresh && !viral) continue;
      if (p.gc && p.ccount === p.gcCount) continue;   // 留言數沒變：不讀
      queue.push({ page, pt, p, fresh, add: (p.ccount || 0) - (p.gcCount || 0) });
    }
  }
  queue.sort((a, b) => (b.fresh - a.fresh) || (b.add - a.add));
  let hides = 0;
  for (let i = 0; i < queue.length; i++) {
    const { page, pt, p, fresh } = queue[i];
    if (budget.left < 4) { res.overflow += queue.length - i; break; }
    budget.take();
    let list;
    try {
      const d = await graph(env, 'GET', '/' + p.id + '/comments', { filter: 'stream', order: 'reverse_chronological', limit: 50, fields: COMMENT_FIELDS }, pt.token);
      list = (d && Array.isArray(d.data)) ? d.data : [];
      // 整頁都比上次巡到的新：新文（或巡過的貼文）再翻 1 頁；預算不夠記漏抓
      const next = d && d.paging && d.paging.cursors && d.paging.cursors.after;
      if (list.length >= 50 && next && list.every((c) => tms(c.created_time) > p.gc) && (p.gc || fresh)) {
        if (budget.left >= 5 && budget.take()) {
          const d2 = await graph(env, 'GET', '/' + p.id + '/comments', { filter: 'stream', order: 'reverse_chronological', limit: 50, fields: COMMENT_FIELDS, after: next }, pt.token);
          list = list.concat((d2 && Array.isArray(d2.data)) ? d2.data : []);
        } else res.overflow++;
      }
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      if (isRateLimit(e)) break;
      continue;
    }
    res.posts++;
    // 由舊到新處理；隱藏到上限就停在這裡（gc 只推到處理完的那則，下輪接著）
    const todo = list.filter((c) => c && c.id && tms(c.created_time) >= p.gc).sort((a, b) => tms(a.created_time) - tms(b.created_time));
    let gc = p.gc, stopped = false;
    for (const c of todo) {
      res.read++;
      const j = c.is_hidden ? { hit: false } : judge(c, cfg.rules, page);
      if (j.hit) {
        const wantHide = cfg.mode === 'hide' && cfg.rules.auto[j.rule];
        if (wantHide && hides >= g.hidePerRun) { stopped = true; break; }
        if (budget.left < 3) { stopped = true; res.overflow++; break; }
        budget.take(wantHide ? 3 : 2);
        const a = await applyHit(env, cfg, page, c, j, p.id, pt, true);
        if (a) {
          res.matched++;
          if (a === 'hidden') { res.hidden++; hides++; } else if (a === 'failed') res.failed++; else res.observed++;
        }
      }
      gc = Math.max(gc, tms(c.created_time));
    }
    if (gc !== p.gc) p.gc = gc;
    if (!stopped) p.gcCount = p.ccount;
    if (!p.gc && !stopped) p.gc = now;   // 沒有留言也記巡過；第一次就停在上限的保留 0，下輪重讀
    changed.add(page);
  }
  res.changed = [...changed];
  if (res.posts && budget.take(2)) {
    try {
      const s = await readStats(env);
      if (!s.since) s.since = now;
      s.checked += res.posts; s.observe += res.observed; s.hidden += res.hidden; s.failed += res.failed;
      await writeRow(env, STATS_KEY, s);
    } catch { /* 統計失敗不影響 */ }
  }
  return res;
}
setGuardHook({ enabled: guardPollEnabled, run: sweepComments });

// ---- 管理路由 ----
async function readJson(request, max) {
  const buf = await readBody(request, max);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}

// 各組別是否有 pages_manage_metadata（只在管理頁打開卡片時查）
async function profileInfo(env) {
  const st = await readProfiles(env);
  const out = [];
  for (const p of st.list) {
    let meta = null;
    try {
      const { token } = await userToken(forProfile(env, p.id));
      if (token) {
        const d = await graph(env, 'GET', '/debug_token', { input_token: token }, token);
        const scopes = d && d.data ? [...(d.data.scopes || []), ...((d.data.granular_scopes || []).map((x) => x && x.scope))] : [];
        meta = scopes.includes('pages_manage_metadata');
      }
    } catch { meta = null; }
    out.push({ id: p.id, name: p.name, active: p.id === st.active, meta });
  }
  return out;
}

const rowOut = (r) => {
  let tags = [];
  try { tags = JSON.parse(r.tags || '[]'); } catch { tags = []; }
  return { cid: r.cid, page: r.page, post: r.post, uid: r.uid, uname: r.uname, msg: r.msg, tags, rule: r.rule, action: r.action, edited: !!r.edited, exempt: !!r.exempt, at: r.at, link: r.link || '' };
};

export async function adminGuard(request, env, path, who) {
  if (!path.startsWith('/admin/fb/guard')) return null;
  try {
    if (path === '/admin/fb/guard' && request.method === 'GET') {
      const cfg = await readGuard(env);
      // 組別權限（debug_token）只在 ?check=1 時查，打開卡片不花呼叫次數
      const check = new URL(request.url).searchParams.get('check') === '1';
      let profiles;
      if (check) profiles = await profileInfo(env);
      else { const st = await readProfiles(env); profiles = st.list.map((p) => ({ id: p.id, name: p.name, active: p.id === st.active, meta: null })); }
      const suggest = cfg.profile || (profiles.find((p) => p.meta) || profiles.find((p) => p.active) || {}).id || '';
      return ok(request, env, { ...cfg, profiles, suggest, stats: await readStats(env), defaults: DEFAULT_RULES, pollDefaults: GUARD_POLL, sweep: (await readSweepState(env)).guard || null, sweepAt: (await readSweepState(env)).at || 0 });
    }
    if (path === '/admin/fb/guard' && request.method === 'POST') {
      const b = await readJson(request, 16384);
      const rules = b && cleanRules(b.rules);
      if (!b || !MODES.includes(b.mode) || !rules) return fail(request, env, 'bad_request', '每類最多 ' + MAX_ITEMS + ' 筆、每筆最多 ' + MAX_ITEM_LEN + ' 字；白名單只能填數字 ID。');
      const profile = String(b.profile || '');
      if (!PROFILE_ID_RE.test(profile) || !(await readProfiles(env)).list.some((p) => p.id === profile)) return fail(request, env, 'bad_request', '找不到這個組別。');
      const cur = await readGuard(env);
      const poll = b.poll === undefined ? cur.poll : cleanPoll(b.poll);
      if (!poll) return fail(request, env, 'bad_request', '巡檢設定超出範圍：新文 15～180 分鐘、爆文列入 1～24 小時、每輪隱藏 1～50 則。');
      const next = { mode: b.mode, profile, pages: profile === cur.profile ? cur.pages : [], rules, poll };
      await saveGuard(env, next);
      if (cur.mode !== next.mode || cur.poll.on !== poll.on) await audit(env, who, 'guard_mode', '', '', 'mode=' + next.mode + ' poll=' + (poll.on ? 'on' : 'off'));
      return ok(request, env, { ...next, stats: await readStats(env) });
    }
    if (path === '/admin/fb/guard/pages' && request.method === 'GET') {
      const cfg = await readGuard(env);
      const pid = await guardProfile(env, cfg);
      const tokens = await guardTokens(env, cfg);
      const out = [...tokens.values()].map((p) => ({ id: p.id, name: p.name, on: cfg.pages.includes(p.id) }));
      return ok(request, env, { profile: pid, pages: out });
    }
    if (path === '/admin/fb/guard/run' && request.method === 'POST') {
      const st = await sweep(env, Date.now(), { force: true });
      return ok(request, env, { at: st.at, skipped: st.skipped, error: st.error, guard: st.guard || null });
    }
    let m = /^\/admin\/fb\/guard\/pages\/(\d{1,30})$/.exec(path);
    if (m && request.method === 'POST') {
      const b = await readJson(request, 1024);
      if (!b || typeof b.on !== 'boolean') return fail(request, env, 'bad_request');
      const cfg = await readGuard(env);
      const pt = (await guardTokens(env, cfg)).get(m[1]);
      if (!pt) return fail(request, env, 'bad_request', '守門用組別沒有這個粉專的權杖。');
      const fresh = await readGuard(env);
      fresh.pages = b.on ? [...new Set([...fresh.pages, m[1]])] : fresh.pages.filter((x) => x !== m[1]);
      await saveGuard(env, fresh);
      return ok(request, env, { id: m[1], on: b.on });
    }
    if (path === '/admin/fb/guard/log' && request.method === 'GET') {
      const q = new URL(request.url).searchParams;
      const action = q.get('action') || '', page = q.get('page') || '', before = Number(q.get('before')) || 0;
      if ((action && !ACTIONS.includes(action)) || (page && !ID_RE.test(page))) return fail(request, env, 'bad_request');
      await ensureLog(env);
      const where = [], args = [];
      if (action) { where.push('action = ?'); args.push(action); }
      if (page) { where.push('page = ?'); args.push(page); }
      if (before) { where.push('at < ?'); args.push(before); }
      const sql = 'SELECT * FROM fb_guard_log' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY at DESC LIMIT 51';
      const rows = (await env.DB.prepare(sql).bind(...args).all()).results || [];
      return ok(request, env, { items: rows.slice(0, 50).map(rowOut), more: rows.length > 50 });
    }
    m = /^\/admin\/fb\/guard\/log\/(\d{1,30}(?:_\d{1,30})?)\/(hide|unhide)$/.exec(path);
    if (m && request.method === 'POST') {
      const row = await getLog(env, m[1]);
      if (!row) return fail(request, env, 'bad_request', '找不到這則紀錄。');
      const cfg = await readGuard(env);
      const pt = (await guardTokens(env, cfg)).get(row.page);
      if (!pt) return fail(request, env, 'bad_request', '守門用組別沒有這個粉專的權杖。');
      const hide = m[2] === 'hide';
      await graph(env, 'POST', '/' + m[1], { is_hidden: hide ? 'true' : 'false' }, pt.token);
      await env.DB.prepare('UPDATE fb_guard_log SET action = ?, exempt = ? WHERE cid = ?').bind(hide ? 'manual' : 'unhidden', hide ? 0 : 1, m[1]).run();
      await audit(env, who, hide ? 'guard_hide' : 'guard_unhide', row.page, m[1]);
      return ok(request, env, rowOut(await getLog(env, m[1])));
    }
    return null;
  } catch (e) {
    if (e instanceof FbSetupError) return fail(request, env, e.code);
    if (e instanceof GraphError) return fail(request, env, 'fb_error', '臉書：' + String(e.message).slice(0, 200));
    throw e;
  }
}
