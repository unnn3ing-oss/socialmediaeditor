// 臉書速率限制用量（管理頁「臉書用量」卡片）
//   臉書沒有查用量的 API，只會附在每次回應的標頭：
//     X-App-Usage：使用者／App 權杖的呼叫，{ call_count, total_time, total_cputime }（%）
//     X-Business-Use-Case-Usage：粉專權杖的呼叫，{ <粉專ID>: [{ type, call_count, total_cputime, total_time, estimated_time_to_regain_access(分鐘) }] }
//   graph() 每次回應都交給 noteUsage；被限流（4／17／32／613／80001）交給 noteThrottle
//   存 D1 fb_settings k='rate_usage'：{ app, pages:{ id: {...} }, throttle }；每個執行個體最多每 60 秒寫一次，被限流或 ≥75% 立即寫
import { ensureSettings } from '../core/once.js';
import { logEvent } from '../core/logs.js';
const KEY = 'rate_usage';
const WRITE_GAP = 60 * 1000;
const URGENT_GAP = 10 * 1000;   // 高用量時也至少隔 10 秒才寫（限流紀錄與立即查詢除外）
const URGENT_PCT = 75;
const KEEP_MS = 7 * 86400000;
const MAX_PAGES = 100;

const pct = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 1000) : 0; };
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// 標頭 → 用量更新（純函式，方便測試）：{ app?, pages: { id: {...} } }
export function parseUsage(headers, now = Date.now()) {
  const out = { app: null, pages: {} };
  const a = parse(headers.get('x-app-usage'));
  if (a && typeof a === 'object') out.app = { callCount: pct(a.call_count), totalTime: pct(a.total_time), totalCputime: pct(a.total_cputime), at: now };
  const b = parse(headers.get('x-business-use-case-usage'));
  if (b && typeof b === 'object') {
    for (const [id, list] of Object.entries(b)) {
      if (!/^\d{1,30}$/.test(id) || !Array.isArray(list)) continue;
      const x = list.find((y) => y && y.type === 'pages') || list[0];
      if (!x || typeof x !== 'object') continue;
      out.pages[id] = {
        type: String(x.type || '').slice(0, 30), callCount: pct(x.call_count), totalCputime: pct(x.total_cputime), totalTime: pct(x.total_time),
        regainMin: pct(x.estimated_time_to_regain_access), at: now
      };
    }
  }
  return out;
}
const peak = (u) => Math.max(u.callCount, u.totalTime, u.totalCputime);

// 每個 D1 綁定一份待寫入的更新
const state = new WeakMap();
function st(env) {
  let s = state.get(env.DB);
  if (!s) state.set(env.DB, (s = { app: null, pages: {}, throttle: null, last: 0, dirty: false }));
  return s;
}

async function readRow(env) {
  try {
    const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(KEY).first();
    const o = r ? parse(r.v) : null;
    return o && typeof o === 'object' ? { app: o.app || null, pages: o.pages && typeof o.pages === 'object' ? o.pages : {}, throttle: o.throttle || null } : { app: null, pages: {}, throttle: null };
  } catch { return { app: null, pages: {}, throttle: null }; }
}

async function flush(env, now) {
  const s = st(env);
  if (!s.dirty) return;
  s.last = now; s.dirty = false;
  const pend = { app: s.app, pages: s.pages, throttle: s.throttle };
  s.app = null; s.pages = {}; s.throttle = null;
  try {
    await ensureSettings(env);
    const cur = await readRow(env);
    if (pend.app) cur.app = pend.app;
    Object.assign(cur.pages, pend.pages);
    if (pend.throttle) cur.throttle = pend.throttle;
    const ids = Object.keys(cur.pages).filter((id) => now - (Number(cur.pages[id].at) || 0) < KEEP_MS)
      .sort((x, y) => (cur.pages[y].at || 0) - (cur.pages[x].at || 0)).slice(0, MAX_PAGES);
    cur.pages = Object.fromEntries(ids.map((id) => [id, cur.pages[id]]));
    await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
      .bind(KEY, JSON.stringify(cur), now).run();
  } catch { /* 記不了就算了，不影響發文 */ }
}

// graph() 每次回應呼叫；force＝管理頁「立即查詢」
export async function noteUsage(env, headers, { force = false, now = Date.now() } = {}) {
  if (!env || !env.DB || !headers) return;
  const u = parseUsage(headers, now);
  const s = st(env);
  let urgent = false;
  if (u.app) { s.app = u.app; s.dirty = true; if (peak(u.app) >= URGENT_PCT) urgent = true; }
  for (const [id, p] of Object.entries(u.pages)) { s.pages[id] = p; s.dirty = true; if (peak(p) >= URGENT_PCT || p.regainMin > 0) urgent = true; }
  const gap = now - s.last;
  if (s.dirty && (force || gap >= WRITE_GAP || (urgent && gap >= URGENT_GAP))) await flush(env, now);
}

// 被限流：記最後一次（立即寫）
const THROTTLE_LOG_GAP = 5 * 60 * 1000;   // 錯誤日誌同一個執行個體每 5 分鐘最多記一筆限流，避免洗版
const lastThrottleLog = new WeakMap();
// extra：{ path, kind }＝哪一種呼叫、用的是粉專權杖（page）還是使用者權杖（user）；只為了事後找出限流來源，不影響任何行為
export async function noteThrottle(env, code, message, now = Date.now(), extra = {}) {
  if (!env || !env.DB) return;
  const s = st(env);
  const path = typeof extra.path === 'string' ? extra.path.slice(0, 80) : '';
  const kind = extra.kind === 'page' || extra.kind === 'user' ? extra.kind : '';
  s.throttle = { code: Number(code) || 0, message: String(message || '').slice(0, 200), at: now, ...(path ? { path } : {}), ...(kind ? { kind } : {}) };
  s.dirty = true;
  await flush(env, now);
  const prev = lastThrottleLog.get(env.DB);
  if (!prev || now - prev >= THROTTLE_LOG_GAP) {
    lastThrottleLog.set(env.DB, now);
    // 路徑開頭是已設定的粉專 ID 才記（影片、貼文 ID 不算）；原文放最後
    const head = /^\d{5,30}/.exec(String(extra.node || ''));
    const known = head ? await env.DB.prepare('SELECT id FROM fb_pages WHERE id = ?').bind(head[0]).first().catch(() => null) : null;
    const raw = String(extra.raw || '').slice(0, 120);
    try { await logEvent(env, 'fbpost', 'fb_throttle', known ? head[0] : '', 'code ' + (Number(code) || 0) + '．' + (kind === 'page' ? '粉專權杖' : kind === 'user' ? '使用者權杖' : '權杖不明') + '．' + (path || '路徑不明') + (raw ? '．原文：' + raw : '')); } catch { /* 記不了不影響 */ }
  }
}

// 管理頁讀取：存好的＋這個執行個體還沒寫進去的
export async function readUsage(env) {
  if (!env || !env.DB) return { app: null, pages: {}, throttle: null };
  const cur = await readRow(env);
  const s = state.get(env.DB);
  if (s && s.dirty) { if (s.app) cur.app = s.app; Object.assign(cur.pages, s.pages); if (s.throttle) cur.throttle = s.throttle; }
  return cur;
}

// 用量 ≥90% 或 10 分鐘內被限流＝先別打臉書（留言管理、數據報表共用）；page 可省略（只看 App 與限流）
export const BUSY_PCT = 90;
export const RECENT_MS = 10 * 60 * 1000;
// 純判斷：u＝readUsage 的結果（可再用 liveUsage 疊上這個執行個體剛收到的用量）
export function busyFrom(u, page, now = Date.now(), pct = BUSY_PCT) {
  const fresh = (x) => x && now - (Number(x.at) || 0) < RECENT_MS;
  const peak = (x) => Math.max(x.callCount || 0, x.totalTime || 0, x.totalCputime || 0);
  if (fresh(u.throttle)) return 'throttle';
  if (fresh(u.app) && peak(u.app) >= pct) return 'app';
  const p = page && u.pages && u.pages[page];
  return fresh(p) && peak(p) >= pct ? 'page' : '';
}
// 不讀 D1：把這個執行個體還沒寫進去的用量疊到 base 上（背景巡檢每個粉專打之前用，省 D1 讀取）
export function liveUsage(env, base) {
  const out = { app: base.app, pages: { ...(base.pages || {}) }, throttle: base.throttle };
  const s = env && env.DB ? state.get(env.DB) : null;
  if (s && s.dirty) { if (s.app) out.app = s.app; Object.assign(out.pages, s.pages); if (s.throttle) out.throttle = s.throttle; }
  return out;
}
export async function usageBusy(env, page, now = Date.now()) {
  return busyFrom(await readUsage(env), page, now);
}
// 背景巡檢結束時寫一次（不管距上次多久）
export async function flushUsage(env, now = Date.now()) { if (env && env.DB) await flush(env, now); }
