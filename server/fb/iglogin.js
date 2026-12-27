// Instagram 登入（Instagram API with Instagram Login，2026-12-11）：IG 專業帳號不需要連結臉書粉專，用 Instagram 使用者權杖直接發 Reels。
//   官方文件（developers.facebook.com/documentation/instagram-platform，2026-12-11 核對）：
//   授權 https://www.instagram.com/oauth/authorize（client_id＝Instagram App ID，scope instagram_business_basic、instagram_business_content_publish）
//   → POST https://api.instagram.com/oauth/access_token 換短效權杖（1 小時，回 user_id）
//   → GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token 換長效（60 天）
//   → GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token 續期（權杖滿 24 小時、未過期）
//   GET /me?fields=user_id,username,account_type：user_id 才是發布用的 IG 專業帳號 ID（id 是 app-scoped）。
//   自己擁有或管理、且已加進 App 後台的帳號只需 Standard Access；分段續傳（rupload）只給 Facebook Login for Business，這條路要用 video_url。
// 這一支只做「連結帳號」：App 設定、OAuth 回呼、帳號表（權杖加密）、每日續期、管理頁端點。發布走另一階段。
// D1：fb_settings k='ig_login_app'（Instagram App ID＋AES-GCM 加密的密鑰）；igl_accounts（每個 IG 帳號一筆，權杖加密）。
import { zhMeta } from './errzh.js';
import { ok, fail, readBody, selfBase } from '../core/http.js';
import { ensureOnce, ensureSettings } from '../core/once.js';
import { encryptToken, decryptToken, appCred } from './tokenstore.js';
import { logEvent } from '../core/logs.js';

export const IGL_SCOPE = 'instagram_business_basic,instagram_business_content_publish';
export const IGL_AUTH = 'https://www.instagram.com/oauth/authorize';
export const IGL_TOKEN = 'https://api.instagram.com/oauth/access_token';
export const IGL_GRAPH = 'https://graph.instagram.com';
export const IGL_VERSION = 'v27.0';
// 統一登入（Instagram API with Unified Login，2026-12-12 以 Meta 文件核對：instagram-platform/instagram-api-with-unified-login/get-started）：
//   較新的 Meta App 後台只剩「API setup with Unified login」（沒有 Instagram App ID／商家登入設定）。
//   登入網址 https://www.facebook.com/dialog/oauth?client_id=<Meta App ID>&config_id=<設定編號>&redirect_uri&response_type=code&display=popup&prompt=login
//   → GET https://graph.facebook.com/v27.0/oauth/access_token?client_id&client_secret&code（用 Meta App ID／密鑰，不是 Instagram 的）＝ Business Integration System User 權杖
//   → GET /me/assigned_instagram_accounts?fields=id,username（一支權杖涵蓋客戶分享的所有 IG 帳號，id 就是 IG 專業帳號 ID）
//   這種權杖不用 ig_refresh_token 續期（到期方式依 Meta 後台設定頁預覽），所以每日續期要略過 via='unified' 的帳號。
export const UNI_DIALOG = 'https://www.facebook.com/dialog/oauth';
export const UNI_GRAPH = 'https://graph.facebook.com/' + IGL_VERSION;
export const CONFIG_ID_RE = /^\d{5,25}$/;
export const IGL_ACCOUNTS_MAX = 20;
const APP_KEY = 'ig_login_app';
const STATE_TTL = 10 * 60;
const REFRESH_BEFORE = 15 * 86400 * 1000;

export class IglError extends Error {
  constructor(message, o = {}) { super(message); Object.assign(this, { code: o.code, status: o.status, uncertain: !!o.uncertain }); }
}
// 兩種錯誤格式：graph.instagram.com { error: { message, code } }；api.instagram.com { error_type, code, error_message }
export async function igl(method, url, params = {}, token = '') {
  const p = { ...params };
  if (token) p.access_token = token;
  const u = new URL(url);
  let body;
  const headers = {};
  if (method === 'GET') for (const [k, v] of Object.entries(p)) u.searchParams.set(k, String(v));
  else { body = new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)])); headers['content-type'] = 'application/x-www-form-urlencoded'; }
  let res;
  try { res = await fetch(u.toString(), { method, headers, body }); }
  catch { throw new IglError('連不上 Instagram', { uncertain: true }); }
  let d = null;
  try { d = await res.json(); } catch { /* 空回應 */ }
  const er = d && (d.error || (d.error_type ? { message: d.error_message, code: d.code } : null));
  if (!res.ok || er) {
    const e = er || {};
    throw new IglError(zhMeta('Instagram', e.code, e.message || 'HTTP ' + res.status), { code: e.code, status: res.status, uncertain: res.status >= 500 });
  }
  return d || {};
}

// ---- App 設定（Instagram App ID＋密鑰；注意：是 App 後台「Instagram → 使用 Instagram 登入的 API 設定 → 商家登入設定」裡的，不是主 App 的）----
export const APP_ID_RE = /^\d{5,25}$/;
export const APP_SECRET_RE = /^[A-Za-z0-9]{16,64}$/;
export async function readApp(env) {
  if (!env.DB) return null;
  await ensureSettings(env);
  const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(APP_KEY).first();
  if (!r) return null;
  try {
    const o = JSON.parse(r.v);
    const cfg = CONFIG_ID_RE.test(String(o.configId || '')) ? { configId: String(o.configId) } : {};
    if (o.useFb) {   // 統一登入沿用「臉書金鑰與權杖」存的 Meta App ID／密鑰（使用中的權杖組別）
      const c = await appCred(env);
      return c ? { appId: c.appId, secret: c.secret, ...cfg, useFb: true } : null;
    }
    const secret = await decryptToken(env, o.secret);
    return secret ? { appId: String(o.appId), secret, ...cfg } : null;
  } catch { return null; }
}
async function saveApp(env, appId, secret, configId = '', useFb = false) {
  await ensureSettings(env);
  const v = JSON.stringify(useFb
    ? { configId, useFb: true, savedAt: Date.now() }
    : { appId, secret: await encryptToken(env, secret), ...(configId ? { configId } : {}), savedAt: Date.now() });
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(APP_KEY, v, Date.now()).run();
}
async function clearApp(env) { await ensureSettings(env); await env.DB.prepare('DELETE FROM fb_settings WHERE k = ?').bind(APP_KEY).run(); }

// ---- 帳號 ----
const ACC_SQL = "CREATE TABLE IF NOT EXISTS igl_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '', token TEXT NOT NULL, expires INTEGER NOT NULL DEFAULT 0, refreshed INTEGER NOT NULL DEFAULT 0, short TEXT NOT NULL DEFAULT '', show INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL DEFAULT 0, broken INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0)";
const viaCols = new WeakSet();
async function ensureAcc(env) {
  await ensureOnce(env.DB, ACC_SQL);
  if (!env.DB || viaCols.has(env.DB)) return;
  try { await env.DB.prepare("ALTER TABLE igl_accounts ADD COLUMN via TEXT NOT NULL DEFAULT ''").run(); }
  catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  viaCols.add(env.DB);
}
export async function listAccounts(env) {
  await ensureAcc(env);
  const { results } = await env.DB.prepare('SELECT id, username, expires, refreshed, short, show, ord, broken, via FROM igl_accounts ORDER BY ord, created').all();
  return (results || []).map((r) => ({ id: r.id, username: r.username, short: r.short || r.username, show: !!r.show, order: r.ord, expires: r.expires, refreshed: r.refreshed, broken: !!r.broken, via: r.via || '' }));
}
// 發布用：回 { id, username, token(明文) }；沒有、失效、解不開都回 null
export async function getAccount(env, id) {
  await ensureAcc(env);
  const r = await env.DB.prepare('SELECT id, username, token, expires, broken, via FROM igl_accounts WHERE id = ?').bind(String(id)).first();
  if (!r || r.broken) return null;
  const token = await decryptToken(env, r.token);
  return token ? { id: r.id, username: r.username, token, expires: r.expires, via: r.via || '' } : null;
}
export async function upsertAccount(env, { id, username, token, expires, via = '' }) {
  await ensureAcc(env);
  const enc = await encryptToken(env, token);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO igl_accounts (id, username, token, expires, refreshed, short, created, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(id) DO UPDATE SET username = excluded.username, token = excluded.token, expires = excluded.expires, refreshed = excluded.refreshed, broken = 0, via = excluded.via"
  ).bind(String(id), username, enc, expires, now, username, now, via).run();
}

// ---- OAuth ----
const enc8 = new TextEncoder();
async function hmac(env, s) {
  const k = await crypto.subtle.importKey('raw', enc8.encode('iglogin-state\u0000' + env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc8.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
export async function makeState(env, now = Date.now()) {
  const exp = Math.floor(now / 1000) + STATE_TTL;
  const nonce = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const body = exp + '.' + nonce;
  return body + '.' + (await hmac(env, body));
}
export async function checkState(env, state, now = Date.now()) {
  const m = /^(\d{9,12})\.([0-9a-f]{16})\.([0-9a-f]{32})$/.exec(String(state || ''));
  if (!m || Number(m[1]) * 1000 < now) return false;
  return (await hmac(env, m[1] + '.' + m[2])) === m[3];
}
// Cloudflare 單一 Worker 版的 API 在 /api 底下（selfBase 會帶前綴）：回呼要註冊成 …/api/ig-login/callback，舊的獨立後端則沒有前綴
export const callbackUrl = (request) => selfBase(request) + '/ig-login/callback';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const page = (title, msg, ok2) => new Response(
  '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow, noai, noimageai"><title>' + title + '</title></head>' +
  '<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#1f2328"><h1 style="font-size:20px;color:' + (ok2 ? '#067647' : '#b42318') + '">' + title + '</h1><p>' + msg + '</p></body></html>',
  { status: ok2 ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

// 短效換成功的回應：文件範例是 { data: [{ access_token, user_id, permissions }] }，也相容扁平格式
const pickShort = (d) => (Array.isArray(d && d.data) ? d.data[0] : d) || {};

// 統一登入的回呼：code 換 Business Integration System User 權杖 → 列出客戶分享的 IG 帳號（一支權杖共用）
async function unifiedCallback(request, env, app, code) {
  try {
    const base = { client_id: app.appId, client_secret: app.secret, code };
    let t;
    // 官方範例只帶 client_id／client_secret／code；若 Meta 要求 redirect_uri 就補帶再試一次
    try { t = await igl('GET', UNI_GRAPH + '/oauth/access_token', base); }
    catch (e) { if (!e || e.uncertain || e.status !== 400) throw e; t = await igl('GET', UNI_GRAPH + '/oauth/access_token', { ...base, redirect_uri: callbackUrl(request) }); }
    if (!t.access_token) throw new IglError('Meta 沒有回傳權杖');
    const list = await igl('GET', UNI_GRAPH + '/me/assigned_instagram_accounts', { fields: 'id,username', limit: 50 }, t.access_token);
    const accs = (Array.isArray(list.data) ? list.data : []).filter((a) => a && /^\d{1,30}$/.test(String(a.id)));
    if (!accs.length) throw new IglError('這次沒有分享任何 Instagram 帳號，請重新連結並在登入視窗勾選要分享的帳號。');
    const expires = Number(t.expires_in) > 0 ? Date.now() + Number(t.expires_in) * 1000 : 0;   // 0＝Meta 沒給到期時間
    for (const a of accs) await upsertAccount(env, { id: String(a.id), username: String(a.username || ''), token: t.access_token, expires, via: 'unified' });
    return page('已連結 ' + esc(accs.map((a) => '@' + (a.username || a.id)).join('、')), '可以關閉此頁，回到管理頁重新讀取帳號。', true);
  } catch (e) {
    return page('連結失敗', esc((e && e.message) || e), false);
  }
}

// 公開路由 GET /ig-login/callback（Instagram 授權完導回來；state 簽章驗過才換權杖）
export async function handleIgLoginCallback(request, env, path) {
  if (path !== '/ig-login/callback') return null;
  if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
  const q = new URL(request.url).searchParams;
  if (q.get('error')) return page('沒有完成連結', '你在 Instagram 取消了授權。', false);
  const code = String(q.get('code') || '').replace(/#_$/, '');
  if (!code || !(await checkState(env, q.get('state')))) return page('連結失敗', '連結已逾時或不正確，請回管理頁重新按「連結 Instagram」。', false);
  const app = await readApp(env);
  if (!app) return page('連結失敗', '管理頁還沒有設定 Instagram App ID 與密鑰。', false);
  if (app.configId) return unifiedCallback(request, env, app, code);
  try {
    const s = pickShort(await igl('POST', IGL_TOKEN, { client_id: app.appId, client_secret: app.secret, code, grant_type: 'authorization_code', redirect_uri: callbackUrl(request) }));
    if (!s.access_token) throw new IglError('Instagram 沒有回傳權杖');
    const l = await igl('GET', IGL_GRAPH + '/access_token', { grant_type: 'ig_exchange_token', client_secret: app.secret }, s.access_token);
    const me = await igl('GET', `${IGL_GRAPH}/${IGL_VERSION}/me`, { fields: 'user_id,username,account_type' }, l.access_token);
    const id = String(me.user_id || s.user_id || '');
    if (!/^\d{1,30}$/.test(id)) throw new IglError('讀不到 Instagram 專業帳號 ID');
    await upsertAccount(env, { id, username: String(me.username || ''), token: l.access_token, expires: Date.now() + (Number(l.expires_in) || 60 * 86400) * 1000 });
    return page('已連結 @' + esc(me.username || id), '可以關閉此頁，回到管理頁重新讀取帳號。', true);
  } catch (e) {
    return page('連結失敗', esc((e && e.message) || e), false);
  }
}

// ---- 每日續期（cron）：到期前 15 天內才換（權杖要滿 24 小時，60 天權杖到這時早已超過）----
export async function iglCron(env, now) {
  if (!env.DB) return;
  await ensureAcc(env);
  const { results } = await env.DB.prepare('SELECT id, username, token, expires, broken, via FROM igl_accounts').all();
  for (const a of results || []) {
    if (a.broken || a.via === 'unified' || (a.expires && a.expires - now > REFRESH_BEFORE)) continue;   // unified 權杖不用 ig_refresh_token
    try {
      const t = await decryptToken(env, a.token);
      if (!t) throw new IglError('權杖無法解密');
      const d = await igl('GET', IGL_GRAPH + '/refresh_access_token', { grant_type: 'ig_refresh_token' }, t);
      await env.DB.prepare('UPDATE igl_accounts SET token = ?, expires = ?, refreshed = ? WHERE id = ?')
        .bind(await encryptToken(env, d.access_token), now + (Number(d.expires_in) || 60 * 86400) * 1000, now, a.id).run();
    } catch (e) {
      const dead = (a.expires && a.expires < now) || (e && (e.code === 190 || e.code === 102));
      if (dead) await env.DB.prepare('UPDATE igl_accounts SET broken = 1 WHERE id = ?').bind(a.id).run().catch(() => {});
      await logEvent(env, 'fbpost', 'igl_refresh_failed', '', '@' + a.username + '：' + String((e && e.message) || e)).catch(() => {});
    }
  }
}

// ---- 管理頁 /admin/iglogin/* ----
async function readJson(request, max = 8192) {
  const buf = await readBody(request, max);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}
export async function adminIgLogin(request, env, path, who) {
  if (!path.startsWith('/admin/iglogin/')) return null;
  const m = request.method;
  if (path === '/admin/iglogin/conn' && m === 'GET') {
    const app = await readApp(env);
    return ok(request, env, { appId: app ? app.appId : '', hasSecret: !!app, configId: app && app.configId || '', mode: app && app.configId ? 'unified' : 'instagram', useFb: !!(app && app.useFb), callback: callbackUrl(request), scope: IGL_SCOPE, accounts: await listAccounts(env) });
  }
  if (path === '/admin/iglogin/app' && m === 'POST') {
    const b = await readJson(request);
    const configId = String((b && b.configId) || '').trim();
    const appId = String((b && b.appId) || '').trim(), secret = String((b && b.secret) || '').trim();
    if (!b) return fail(request, env, 'bad_request', '資料格式不正確。');
    if (configId) {   // 統一登入：設定編號必填；App ID／密鑰留空＝沿用「臉書金鑰與權杖」存的 Meta App
      if (!CONFIG_ID_RE.test(configId)) return fail(request, env, 'bad_request', '設定編號（config_id）格式不正確，應為純數字。');
      if (!appId && !secret) {
        if (!(await appCred(env))) return fail(request, env, 'bad_request', '「臉書金鑰與權杖」還沒有存 App ID 與密鑰；請先存，或在這裡填 Meta App ID 與密鑰。');
        await saveApp(env, '', '', configId, true);
        const c = await appCred(env);
        return ok(request, env, { appId: c.appId, hasSecret: true, configId, mode: 'unified', useFb: true });
      }
    }
    if (!APP_ID_RE.test(appId) || !APP_SECRET_RE.test(secret)) return fail(request, env, 'bad_request', (configId ? 'Meta' : 'Instagram') + ' App ID 或密鑰格式不正確。');
    await saveApp(env, appId, secret, configId);
    return ok(request, env, { appId, hasSecret: true, configId, mode: configId ? 'unified' : 'instagram', useFb: false });
  }
  if (path === '/admin/iglogin/app' && m === 'DELETE') { await clearApp(env); return ok(request, env, { appId: '', hasSecret: false, configId: '' }); }
  if (path === '/admin/iglogin/auth' && m === 'GET') {
    const app = await readApp(env);
    if (!app) return fail(request, env, 'bad_request', '請先輸入 Instagram App ID 與密鑰。');
    if ((await listAccounts(env)).length >= IGL_ACCOUNTS_MAX) return fail(request, env, 'bad_request', `最多連結 ${IGL_ACCOUNTS_MAX} 個 Instagram 帳號。`);
    const uni = !!app.configId;
    const u = new URL(uni ? UNI_DIALOG : IGL_AUTH);
    const q = uni
      ? { client_id: app.appId, config_id: app.configId, redirect_uri: callbackUrl(request), response_type: 'code', override_default_response_type: 'true', display: 'popup', prompt: 'login', state: await makeState(env) }
      : { client_id: app.appId, redirect_uri: callbackUrl(request), scope: IGL_SCOPE, response_type: 'code', state: await makeState(env), enable_fb_login: 'false', force_reauth: 'true' };
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return ok(request, env, { url: u.toString() });
  }
  const dm = /^\/admin\/iglogin\/accounts\/(\d{1,30})$/.exec(path);
  if (dm && m === 'DELETE') {
    await ensureAcc(env);
    await env.DB.prepare('DELETE FROM igl_accounts WHERE id = ?').bind(dm[1]).run();
    return ok(request, env, { accounts: await listAccounts(env) });
  }
  return null;
}
