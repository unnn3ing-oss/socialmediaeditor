// GA4 連線（數據報表「趨勢 → 總站流量」）：使用者自己的 Google 帳號 OAuth 授權一次，後端存 refresh token 以他的身分讀
//   設計：docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §2、§7
//   D1 fb_settings k='ga4'：{ clientId, secret(加密), property, refresh(加密), email, linkedAt, lastOk, error }
//   管理路由（敏感卡片 ga4conn，只有已解鎖系統管理者）：GET /admin/ga4/conn、POST /admin/ga4/app、GET /admin/ga4/auth、POST /admin/ga4/disconnect
//   公開路由：GET /ga4/callback（state 簽章 10 分鐘）
import { ok, fail } from './http.js';
import { ensureSettings } from './once.js';
import { encryptToken, decryptToken } from '../fb/tokenstore.js';

const KEY = 'ga4';
// spreadsheets：值班流量自動寫入試算表（2026-12-08 加；之前連結的要重新連結才有）
export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/spreadsheets openid email';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA_URL = 'https://analyticsdata.googleapis.com/v1beta/properties/';
const STATE_TTL = 600;
const OK_GAP = 10 * 60 * 1000;   // lastOk 最多每 10 分鐘寫一次
export const CLIENT_RE = /^[0-9a-z-]{5,120}\.apps\.googleusercontent\.com$/;
export const SECRET_RE = /^[A-Za-z0-9_-]{8,100}$/;
export const PROP_RE = /^\d{5,15}$/;

export class Ga4Error extends Error { constructor(code, message) { super(message || code); this.code = code; } }

async function readRow(env) {
  try { const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(KEY).first(); return r ? JSON.parse(r.v) : null; } catch { return null; }
}
async function writeRow(env, v) {
  await ensureSettings(env);
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(KEY, JSON.stringify(v), Date.now()).run();
}
// 給管理頁看的（不含密鑰、權杖）
export async function readGa4(env) {
  const r = await readRow(env);
  if (!r) return null;
  return { clientId: r.clientId || '', hasSecret: !!r.secret, property: r.property || '', linked: !!r.refresh, email: r.email || '', linkedAt: r.linkedAt || 0, lastOk: r.lastOk || 0, error: r.error || '' };
}

// ---- state ----
const enc = new TextEncoder();
async function hmac(env, s) {
  const k = await crypto.subtle.importKey('raw', enc.encode('ga4-state\u0000' + env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
// state 只能用一次：nonce 存 KV 10 分鐘，驗過就刪（沒有 KV 時只驗簽章與時間）
export async function makeState(env, now = Date.now()) {
  const nonce = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const body = (Math.floor(now / 1000) + STATE_TTL) + '.' + nonce;
  if (env.CACHE) await env.CACHE.put('ga4st:' + nonce, '1', { expirationTtl: STATE_TTL });
  return body + '.' + (await hmac(env, body));
}
export async function checkState(env, state, now = Date.now()) {
  const m = /^(\d{9,12})\.([0-9a-f]{16})\.([0-9a-f]{32})$/.exec(String(state || ''));
  if (!m || Number(m[1]) * 1000 < now) return false;
  if ((await hmac(env, m[1] + '.' + m[2])) !== m[3]) return false;
  if (env.CACHE) {
    if (!(await env.CACHE.get('ga4st:' + m[2]))) return false;
    await env.CACHE.delete('ga4st:' + m[2]);
  }
  return true;
}
const callbackUrl = (request) => new URL(request.url).origin + '/ga4/callback';

// ---- access token（記憶體快取，到期前 5 分鐘換）----
const tok = new WeakMap();
export function forgetToken(env) { if (env && env.DB) tok.delete(env.DB); }
async function tokenPost(params) {
  let r;
  try { r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() }); } catch { throw new Ga4Error('ga4_error', '連不上 Google'); }
  let d = null; try { d = await r.json(); } catch { d = null; }
  if (!r.ok || !d || d.error) {
    if (d && d.error === 'invalid_grant') throw new Ga4Error('ga4_relink');
    throw new Ga4Error('ga4_error', String((d && (d.error_description || d.error)) || 'HTTP ' + r.status).slice(0, 200));
  }
  return d;
}
export async function accessToken(env, now = Date.now()) {
  const c = tok.get(env.DB);
  if (c && c.exp - 5 * 60 * 1000 > now) return c.token;
  const r = await readRow(env);
  const refresh = r && r.refresh ? await decryptToken(env, r.refresh) : null;
  const secret = r && r.secret ? await decryptToken(env, r.secret) : null;
  if (!r || !refresh || !secret || !r.property) throw new Ga4Error('ga4_off');
  let d;
  try { d = await tokenPost({ grant_type: 'refresh_token', refresh_token: refresh, client_id: r.clientId, client_secret: secret }); } catch (e) {
    if (e.code === 'ga4_relink') await writeRow(env, { ...r, error: 'relink' });
    throw e;
  }
  tok.set(env.DB, { token: d.access_token, exp: now + (Number(d.expires_in) || 3600) * 1000 });
  return d.access_token;
}

// kind：'realtime'（runRealtimeReport）｜'report'（runReport）
// 429（2026-12-09 偶發「GA4 回應錯誤：HTTP 429」）：GA4 Data API 對同一個資源有「同時請求數」與每小時額度上限；
//   一次重新整理會同時打好幾支報表（trends.js 的 Promise.all），兩個人同時開就可能超過。做法：①同一個執行個體同時最多 GA4_PARALLEL 支，其餘排隊；
//   ②遇 429／503 等一下重試（最多 2 次，退避 1.2 秒、2.4 秒加隨機）；③錯誤訊息附上 Google 回的原文，才看得出是同時請求還是額度用完。
//   排隊用計數器＋輪詢，不存 Promise（跨請求 await 會被 Workers 拒絕，見 once.js）。
export const GA4_PARALLEL = 3;
const GA4_WAIT_MAX = 15000;
let busy = 0;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
async function takeSlot() {
  const t0 = Date.now();
  while (busy >= GA4_PARALLEL && Date.now() - t0 < GA4_WAIT_MAX) await nap(60);
  busy++;
}
const errText = (status, text) => {
  let msg = '';
  try { const j = JSON.parse(text); msg = String(j && j.error && (j.error.message || j.error.status) || ''); } catch { /* 不是 JSON（例：HTML 的 Too Many Requests） */ }
  if (!msg) msg = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return ('HTTP ' + status + (msg ? '：' + msg : '')).slice(0, 220);
};
// Google 回 429 的內文是 RESOURCE_EXHAUSTED；訊息提到 hourly／daily／per hour／per day／tokens per（額度桶）就是額度用完，
// 只提到 concurrent／too many concurrent 才是同時請求太多（官方 quotas 頁：Core 並發 10；Realtime 每屬性每小時 40,000 token、每專案每屬性每小時 14,000、每日 200,000）
export const quotaExhausted = (text) => { const t = String(text || '').toLowerCase(); return /exhausted/.test(t) && /(hourly|daily|per hour|per day|per project|tokens? per|quota)/.test(t) && !/concurrent/.test(t); };
const retryAfterMs = (res) => { const n = Number(res.headers && res.headers.get && res.headers.get('retry-after')); return Number.isFinite(n) && n > 0 ? Math.min(n * 1000, 5000) : null; };
export async function ga4Run(env, kind, body, now = Date.now()) {
  const r = await readRow(env);
  if (!r || !r.refresh || !r.property) throw new Ga4Error('ga4_off');
  const url = DATA_URL + r.property + ':' + (kind === 'realtime' ? 'runRealtimeReport' : 'runReport');
  let reauth = false, backoff = 0;
  await takeSlot();
  try {
    for (;;) {
      const t = await accessToken(env, now);
      let res;
      try { res = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: JSON.stringify({ ...(body || {}), returnPropertyQuota: true }) }); } catch { throw new Ga4Error('ga4_error', '連不上 Google'); }
      if (res.status === 401 && !reauth) { reauth = true; forgetToken(env); continue; }
      if ((res.status === 429 || res.status === 503) && backoff < 2) {
        // 429 有兩種：同時請求太多（等一下就好，重試有用）／這一小時或今天的額度用完（重試沒用，只會多等，直接回錯誤走「資料略舊」）
        const raw = await res.text().catch(() => '');
        if (res.status === 429 && quotaExhausted(raw)) throw new Ga4Error('ga4_error', errText(res.status, raw));
        backoff++;
        const wait = retryAfterMs(res) ?? 1000 * 2 ** (backoff - 1);   // 指數退避：1 秒、2 秒；Google／代理有給 Retry-After 就照它（最多 5 秒）
        console.warn('ga4 retry', JSON.stringify({ status: res.status, kind, attempt: backoff, busy, wait }));
        await nap(wait + Math.floor(Math.random() * 400));
        continue;
      }
      const text = await res.text().catch(() => '');
      let d = null; try { d = JSON.parse(text); } catch { d = null; }
      if (res.status === 401) throw new Ga4Error('ga4_error', '授權被拒');
      if (!res.ok) throw new Ga4Error('ga4_error', errText(res.status, text));
      // 寫前重讀：期間若剛重新連結（新的 refresh）就不要用舊的整列蓋回去
      if (r.error || !r.lastOk || now - r.lastOk > OK_GAP) { try { const cur = await readRow(env); if (cur && cur.refresh === r.refresh) await writeRow(env, { ...cur, lastOk: now, error: '' }); } catch { /* 記不了就算了 */ } }
      const q = d && d.propertyQuota;
      if (q) {   // 額度剩不到 20% 才記一行（Workers 日誌看得到，用來判斷 429 是哪個桶）；不放進回傳資料，免得快取變大
        for (const k of ['tokensPerHour', 'tokensPerDay', 'tokensPerProjectPerHour']) {
          const b = q[k]; const used = Number(b && b.consumed) || 0, left = Number(b && b.remaining);
          if (Number.isFinite(left) && used + left > 0 && left / (used + left) < 0.2) console.warn('ga4 quota low', JSON.stringify({ bucket: k, consumed: used, remaining: left, kind }));
        }
        delete d.propertyQuota;
      }
      return d || {};
    }
  } finally { busy--; }
}

// ---- 回呼頁 ----
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const page = (title, msg, good) => new Response(
  '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow, noai, noimageai"><title>' + esc(title) + '</title></head>'
  + '<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#1f2328"><h1 style="font-size:20px;color:' + (good ? '#067647' : '#b42318') + '">' + esc(title) + '</h1><p>' + esc(msg) + '</p></body></html>',
  { status: good ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
function emailOf(idToken) {
  try { const p = String(idToken || '').split('.')[1]; const t = p.replace(/-/g, '+').replace(/_/g, '/'); const o = JSON.parse(atob(t + '='.repeat((4 - (t.length % 4)) % 4))); return String(o.email || '').slice(0, 120); } catch { return ''; }
}
export async function handleGa4Callback(request, env, path) {
  if (path !== '/ga4/callback') return null;
  if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
  const q = new URL(request.url).searchParams;
  if (q.get('error')) return page('沒有完成連結', q.get('error') === 'access_denied' ? '你在 Google 取消了授權，或公司帳號不允許這個應用程式。' : 'Google 回應：' + q.get('error'), false);
  if (!q.get('code') || !(await checkState(env, q.get('state')))) return page('連結失敗', '連結已逾時或不正確，請回管理頁重新按「連結 Google 帳號」。', false);
  const r = await readRow(env);
  const secret = r && r.secret ? await decryptToken(env, r.secret) : null;
  if (!r || !secret) return page('連結失敗', '管理頁還沒有設定 OAuth 用戶端。', false);
  let d;
  try { d = await tokenPost({ grant_type: 'authorization_code', code: q.get('code'), client_id: r.clientId, client_secret: secret, redirect_uri: callbackUrl(request) }); } catch (e) {
    return page('連結失敗', 'Google 換權杖失敗：' + (e.message || e.code), false);
  }
  if (!d.refresh_token) return page('連結失敗', 'Google 沒有給長期授權（refresh token）。請到 Google 帳號的「第三方存取權」移除這個應用程式後再連結一次。', false);
  const now = Date.now();
  await writeRow(env, { ...r, refresh: await encryptToken(env, d.refresh_token), email: emailOf(d.id_token), linkedAt: now, error: '' });
  tok.set(env.DB, { token: d.access_token, exp: now + (Number(d.expires_in) || 3600) * 1000 });
  try {
    const rt = await ga4Run(env, 'realtime', { metrics: [{ name: 'activeUsers' }] }, now);
    const n = Number(rt && rt.rows && rt.rows[0] && rt.rows[0].metricValues && rt.rows[0].metricValues[0].value) || 0;
    return page('GA4 已連結', '試讀成功：現在活躍使用者 ' + n.toLocaleString('en-US') + ' 人。可以關閉此頁回管理頁。', true);
  } catch (e) {
    return page('已連結，但讀不到資料', '授權成功，但讀 GA4 失敗：' + (e.message || e.code) + '。請確認資源 ID 正確、這個 Google 帳號在 GA4 有檢視權限。', false);
  }
}

// ---- 管理路由 ----
async function readJson(request) { try { return await request.json(); } catch { return null; } }
export async function adminGa4(request, env, path) {
  if (!path.startsWith('/admin/ga4/')) return null;
  const m = request.method;
  if (path === '/admin/ga4/conn' && m === 'GET') return ok(request, env, { ...((await readGa4(env)) || { clientId: '', hasSecret: false, property: '', linked: false, email: '', linkedAt: 0, lastOk: 0, error: '' }), callback: callbackUrl(request) });
  if (path === '/admin/ga4/app' && m === 'POST') {
    const b = await readJson(request);
    const clientId = String((b && b.clientId) || '').trim(), secret = String((b && b.secret) || '').trim(), property = String((b && b.property) || '').trim();
    const r = (await readRow(env)) || {};
    if (!CLIENT_RE.test(clientId) || !PROP_RE.test(property) || (secret ? !SECRET_RE.test(secret) : !r.secret)) return fail(request, env, 'bad_request', '用戶端 ID、密鑰或資源 ID（純數字）格式不正確。');
    const same = r.clientId === clientId;
    const next = { ...r, clientId, property, secret: secret ? await encryptToken(env, secret) : r.secret };
    if (!same) { delete next.refresh; next.email = ''; next.linkedAt = 0; forgetToken(env); }
    await writeRow(env, next);
    return ok(request, env, { ...(await readGa4(env)), callback: callbackUrl(request) });
  }
  if (path === '/admin/ga4/auth' && m === 'GET') {
    const r = await readRow(env);
    if (!r || !r.clientId || !r.secret) return fail(request, env, 'bad_request', '先儲存 OAuth 用戶端 ID 與密鑰。');
    const u = new URL(AUTH_URL);
    for (const [k, v] of Object.entries({ client_id: r.clientId, redirect_uri: callbackUrl(request), response_type: 'code', scope: GA4_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: await makeState(env) })) u.searchParams.set(k, v);
    return ok(request, env, { url: u.toString() });
  }
  if (path === '/admin/ga4/disconnect' && m === 'POST') {
    const r = (await readRow(env)) || {};
    delete r.refresh; r.email = ''; r.linkedAt = 0; r.error = '';
    await writeRow(env, r); forgetToken(env);
    return ok(request, env, { ...(await readGa4(env)), callback: callbackUrl(request) });
  }
  return null;
}
