// Threads 發文（2026-12-04）：另一套 OAuth（不能用粉專權杖）。
//   官方文件（developers.facebook.com/docs/threads）：授權 threads.com/oauth/authorize、權杖 graph.threads.com、
//   短效（1 小時）→ 長效 th_exchange_token（60 天）→ 續期 th_refresh_token（權杖要滿 24 小時、未過期）、
//   建 container POST /{user}/threads → threads_publish、回覆＝reply_to_id、文字 500 字（emoji 以 UTF-8 位元組計）、
//   圖片 JPEG／PNG ≤8MB 且要公開網址、輪播 2～20、建立後約等 30 秒再發布。
// D1：fb_settings k='threads_app'（App ID＋AES-GCM 加密的密鑰）；threads_accounts（每個 Threads 帳號一筆，權杖加密）。
// 發文＝共用排程工作 jobs.js（kind 'threads'）：立即與排程都交給 DO，一步一步做、進度存在 job.state，重跑不重複發。
import { ok, fail, readBody, selfBase } from '../core/http.js';
import { ensureOnce, ensureSettings } from '../core/once.js';
import { encryptToken, decryptToken } from './tokenstore.js';
import { registerJob, armJob, jobStatus, jobDetail, editJob } from './jobs.js';
import { putPublic, dropPublic } from '../core/pubimg.js';
import { claimSend, finishSend } from './sends.js';
import { commentText, MAX_LEAD as MAX_COMMENT_LEAD } from './comment.js';
import { aidOf } from './manage.js';
import { markNewsDeleted } from './newsbatch.js';
import { parseExtras, parseWarn, timeOk, MAX_IMAGE, MAX_IMAGES, MAX_IMAGES_TOTAL } from './post.js';
import { audit } from '../core/staff.js';
import { saveThreadsUrl } from '../core/auditsocial.js';
import { zhMeta, zhContainer } from './errzh.js';
import { releaseVideo } from '../core/pubvideo.js';
import { logEvent } from '../core/logs.js';
import { postlogLinkJob } from './postlog.js';
import { ADMIN_URL } from '../core/admin.js';

export const TH_BASE = 'https://graph.threads.com';
export const TH_SCOPE = 'threads_basic,threads_content_publish,threads_manage_replies';
export const TH_MAX_TEXT = 500;
export const TH_MAX_CAROUSEL = 20;
export const TH_ACCOUNTS_MAX = 20;
const APP_KEY = 'threads_app';
const LIMIT_CODES = [4, 17, 32, 613, 80001, 80002];   // 限流類錯誤碼：長等待再試
const REFRESH_BEFORE = 15 * 86400 * 1000;
const STATE_TTL = 10 * 60;

// ---- 文字長度：emoji 以 UTF-8 位元組計（官方文件），其他字元算 1 ----
const EMOJI = /\p{Extended_Pictographic}/u;
export function threadsLen(text) {
  let n = 0;
  for (const ch of String(text || '')) n += EMOJI.test(ch) ? new TextEncoder().encode(ch).length : 1;
  return n;
}

// ---- Threads API ----
export class ThreadsError extends Error {
  constructor(message, o = {}) { super(message); Object.assign(this, { code: o.code, status: o.status, uncertain: !!o.uncertain, limited: !!o.limited }); }
}
export async function th(method, path, params = {}, token = '') {
  const p = { ...params };
  if (token) p.access_token = token;
  const url = new URL(TH_BASE + path);
  let body;
  const headers = {};
  if (method === 'GET') for (const [k, v] of Object.entries(p)) url.searchParams.set(k, String(v));
  else { body = new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)])); headers['content-type'] = 'application/x-www-form-urlencoded'; }
  let res;
  let text;
  try {
    res = await fetch(url.toString(), { method, headers, body, signal: AbortSignal.timeout(method === 'GET' ? 60000 : 120000) });
    text = await res.text();   // 讀到一半逾時／斷線也算結果不明，不能當成功
  } catch { throw new ThreadsError('連不上 Threads', { uncertain: true }); }
  let d = null;
  try { d = JSON.parse(text); } catch { /* 空回應 */ }
  if (!res.ok || (d && d.error)) {
    const er = (d && d.error) || {};
    throw new ThreadsError(zhMeta('Threads', er.code, er.message || 'HTTP ' + res.status), { code: er.code, status: res.status, uncertain: res.status >= 500, limited: LIMIT_CODES.includes(er.code) });
  }
  return d || {};
}

// ---- 設定與帳號 ----
const ACC_SQL = "CREATE TABLE IF NOT EXISTS threads_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '', token TEXT NOT NULL, expires INTEGER NOT NULL DEFAULT 0, refreshed INTEGER NOT NULL DEFAULT 0, short TEXT NOT NULL DEFAULT '', utm TEXT NOT NULL DEFAULT '', show INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL DEFAULT 999, broken INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0)";
// 舊表沒有 rd（RD 區段：''＝不寫入、'threads'＝新聞脆，2026-12-04）→ 補欄位；每個執行個體只檢查一次
export const TH_RD_CODES = ['', 'threads'];
const accCols = new WeakSet();
async function ensureAcc(env) {
  await ensureOnce(env.DB, ACC_SQL);
  if (!env.DB || accCols.has(env.DB)) return;
  try { await env.DB.prepare("ALTER TABLE threads_accounts ADD COLUMN rd TEXT NOT NULL DEFAULT ''").run(); }
  catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  accCols.add(env.DB);
}

export const APP_ID_RE = /^\d{5,25}$/;
export const APP_SECRET_RE = /^[A-Za-z0-9]{16,64}$/;
export async function readApp(env) {
  if (!env.DB) return null;
  await ensureSettings(env);
  const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(APP_KEY).first();
  if (!r) return null;
  try { const o = JSON.parse(r.v); const secret = await decryptToken(env, o.secret); return secret ? { appId: String(o.appId), secret } : null; } catch { return null; }
}
async function saveApp(env, appId, secret) {
  await ensureSettings(env);
  const v = JSON.stringify({ appId, secret: await encryptToken(env, secret), savedAt: Date.now() });
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(APP_KEY, v, Date.now()).run();
}
async function clearApp(env) { await ensureSettings(env); await env.DB.prepare('DELETE FROM fb_settings WHERE k = ?').bind(APP_KEY).run(); }

export async function listAccounts(env) {
  await ensureAcc(env);
  const { results } = await env.DB.prepare('SELECT id, username, expires, refreshed, short, utm, rd, show, ord, broken FROM threads_accounts ORDER BY ord, created').all();
  return (results || []).map((r) => ({ id: r.id, username: r.username, short: r.short || r.username, utm: r.utm, rd: TH_RD_CODES.includes(r.rd) ? r.rd : '', show: !!r.show, order: r.ord, expires: r.expires, broken: !!r.broken || (r.expires > 0 && r.expires < Date.now()) }));
}
// 帳號頭貼網址（新聞批次排程的社群卡用）：網址會過期 → KV 快取 6 小時，做法同 pages.js 的 pagePictures
const PIC_KEY = 'th:accountpic', PIC_TTL = 6 * 3600;
export async function accountPictures(env) {
  let pics = null;
  try { pics = env.CACHE ? await env.CACHE.get(PIC_KEY, 'json') : null; } catch { /* 讀不到快取就重查 */ }
  pics = pics && typeof pics === 'object' ? { ...pics } : {};
  await ensureAcc(env);
  const { results } = await env.DB.prepare('SELECT id, token FROM threads_accounts WHERE show = 1').all();
  const miss = (results || []).filter((a) => !Object.hasOwn(pics, a.id));
  if (!miss.length) return pics;
  await Promise.all(miss.map(async (a) => {
    try {
      const d = await th('GET', '/v1.0/me', { fields: 'threads_profile_picture_url' }, await decryptToken(env, a.token));
      const url = String(d?.threads_profile_picture_url || '');
      pics[a.id] = /^https:\/\//.test(url) ? url.slice(0, 1000) : '';
    } catch { pics[a.id] = ''; }   // 讀不到也記下來，6 小時內不重試
  }));
  if (env.CACHE) { try { await env.CACHE.put(PIC_KEY, JSON.stringify(pics), { expirationTtl: PIC_TTL }); } catch { /* 寫不進去下次再讀 */ } }
  return pics;
}
async function getAccount(env, id) {
  await ensureAcc(env);
  return env.DB.prepare('SELECT id, username, token, expires, short, utm, broken FROM threads_accounts WHERE id = ?').bind(id).first();
}
export async function upsertAccount(env, { id, username, token, expires }) {
  await ensureAcc(env);
  const enc = await encryptToken(env, token);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO threads_accounts (id, username, token, expires, refreshed, short, created) VALUES (?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(id) DO UPDATE SET username = excluded.username, token = excluded.token, expires = excluded.expires, refreshed = excluded.refreshed, broken = 0"
  ).bind(id, username, enc, expires, now, username, now).run();
}
const UTM_RE = /^[A-Za-z0-9?&=_.~%+\-]*$/;
export function validSettings(body) {
  const list = body && body.accounts;
  if (!Array.isArray(list) || list.length > TH_ACCOUNTS_MAX) return null;
  const seen = new Set(), out = [];
  for (const a of list) {
    if (!a || typeof a.id !== 'string' || !/^\d{1,30}$/.test(a.id) || seen.has(a.id)) return null;
    const short = String(a.short || '').replace(/\s+/g, ' ').trim(), utm = String(a.utm || '').trim();
    const rd = a.rd === undefined ? '' : a.rd;
    if (!short || [...short].length > 20 || utm.length > 300 || !UTM_RE.test(utm) || typeof a.show !== 'boolean' || !TH_RD_CODES.includes(rd)) return null;
    seen.add(a.id);
    out.push({ id: a.id, short, utm, rd, show: a.show });
  }
  return out;
}
async function saveSettings(env, list) {
  await ensureAcc(env);
  await env.DB.batch(list.map((a, i) => env.DB.prepare('UPDATE threads_accounts SET short = ?, utm = ?, rd = ?, show = ?, ord = ? WHERE id = ?').bind(a.short, a.utm, a.rd, a.show ? 1 : 0, i, a.id)));
}

// ---- OAuth ----
const enc8 = new TextEncoder();
async function hmac(env, s) {
  const k = await crypto.subtle.importKey('raw', enc8.encode('threads-state\u0000' + env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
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
const callbackUrl = (request) => selfBase(request) + '/threads/callback';

const page = (title, msg, ok2) => new Response(
  '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow, noai, noimageai"><title>' + title + '</title></head>' +
  '<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#1f2328"><h1 style="font-size:20px;color:' + (ok2 ? '#067647' : '#b42318') + '">' + title + '</h1><p>' + msg + '</p><p><a href="' + ADMIN_URL + '">回到管理頁</a></p></body></html>',
  { status: ok2 ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 公開路由 GET /threads/callback（Threads 授權完導回來；state 簽章驗過才換權杖）
// Meta 的 signed_request：「<簽章>.<內容>」皆 base64url；簽章＝HMAC-SHA256（Threads App 密鑰）對「內容」字串。驗過回 payload，否則 null
const b64u = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };
export async function parseSignedRequest(env, sr) {
  const m = /^([A-Za-z0-9_-]{20,100})\.([A-Za-z0-9_-]{2,4000})$/.exec(String(sr || ''));
  if (!m) return null;
  const app = await readApp(env);
  if (!app) return null;
  try {
    const key = await crypto.subtle.importKey('raw', enc8.encode(app.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify('HMAC', key, b64u(m[1]), enc8.encode(m[2])))) return null;
    const o = JSON.parse(new TextDecoder().decode(b64u(m[2])));
    return o && /^\d{1,30}$/.test(String(o.user_id || '')) ? { userId: String(o.user_id) } : null;
  } catch { return null; }
}
// 解除安裝／刪除回呼（Meta 後台填這兩個網址）：驗簽通過才刪除該 user_id 的權杖與帳號設定
export const THREADS_DELETE_PAGE = 'https://unnn3ing-oss.github.io/socialmediaeditor/data-deletion/';
// 資料刪除說明頁：單一 Worker 版（請求帶 /api 前綴）就用自己網站的 /data-deletion/；舊部署維持 GitHub Pages 的網址
const deletePage = (request) => (selfBase(request) !== new URL(request.url).origin ? new URL(request.url).origin + '/data-deletion/' : THREADS_DELETE_PAGE);
async function threadsRemoval(request, env, path) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  let sr = '';
  try { sr = String((await request.formData()).get('signed_request') || ''); } catch { /* 空 */ }
  const p = await parseSignedRequest(env, sr);
  if (!p) return Response.json({ error: 'bad_signature' }, { status: 400, headers: { 'cache-control': 'no-store' } });
  await ensureAcc(env);
  await env.DB.prepare('DELETE FROM threads_accounts WHERE id = ?').bind(p.userId).run();
  if (path === '/threads/uninstall') return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return Response.json({ url: deletePage(request) + '?code=' + code, confirmation_code: code }, { headers: { 'cache-control': 'no-store' } });
}

export async function handleThreadsCallback(request, env, path) {
  if (path === '/threads/uninstall' || path === '/threads/delete') return threadsRemoval(request, env, path);
  if (path !== '/threads/callback') return null;
  if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
  const q = new URL(request.url).searchParams;
  if (q.get('error')) return page('沒有完成連結', '你在 Threads 取消了授權。', false);
  const code = String(q.get('code') || '').replace(/#_$/, '');
  if (!code || !(await checkState(env, q.get('state')))) return page('連結失敗', '連結已逾時或不正確，請回管理頁重新按「連結 Threads」。', false);
  const app = await readApp(env);
  if (!app) return page('連結失敗', '管理頁還沒有設定 Threads App ID 與密鑰。', false);
  try {
    const s = await th('POST', '/oauth/access_token', { client_id: app.appId, client_secret: app.secret, code, grant_type: 'authorization_code', redirect_uri: callbackUrl(request) });
    const l = await th('GET', '/access_token', { grant_type: 'th_exchange_token', client_secret: app.secret }, s.access_token);
    const me = await th('GET', '/v1.0/me', { fields: 'id,username' }, l.access_token);
    if (!me.id) throw new ThreadsError('讀不到帳號');
    await upsertAccount(env, { id: String(me.id), username: String(me.username || ''), token: l.access_token, expires: Date.now() + (Number(l.expires_in) || 60 * 86400) * 1000 });
    return page('已連結 @' + esc(me.username || me.id), '可以關閉此頁，回到管理頁設定簡稱與 UTM。', true);
  } catch (e) {
    return page('連結失敗', esc((e && e.message) || e), false);
  }
}

// 操作紀錄用：detail 開頭是「@帳號：」，用那個帳號的權杖查貼文網址；任何一步不成回 ''
export async function threadsPermalink(env, detail, postId) {
  const m = /^@([^：]+)：/.exec(String(detail || ''));
  if (!m || !/^\d{1,30}$/.test(String(postId))) return '';
  await ensureAcc(env);
  const acc = await env.DB.prepare('SELECT token FROM threads_accounts WHERE username = ? OR id = ?').bind(m[1], m[1]).first();
  const token = acc ? await decryptToken(env, acc.token) : '';
  if (!token) return '';
  try {
    const url = String((await th('GET', '/v1.0/' + postId, { fields: 'permalink' }, token)).permalink || '');
    return /^https:\/\/(www\.)?threads\.(com|net)\//.test(url) ? url : '';
  } catch { return ''; }
}

// ---- 每日續期（cron）----
export async function threadsCron(env, now) {
  if (!env.DB) return;
  const app = await readApp(env).catch(() => null);
  if (!app) return;
  await ensureAcc(env);
  const { results } = await env.DB.prepare('SELECT id, username, token, expires, broken FROM threads_accounts').all();
  for (const a of results || []) {
    if (a.broken || (a.expires && a.expires - now > REFRESH_BEFORE)) continue;
    try {
      const t = await decryptToken(env, a.token);
      if (!t) throw new ThreadsError('權杖無法解密');
      const d = await th('GET', '/refresh_access_token', { grant_type: 'th_refresh_token' }, t);
      await env.DB.prepare('UPDATE threads_accounts SET token = ?, expires = ?, refreshed = ? WHERE id = ?')
        .bind(await encryptToken(env, d.access_token), now + (Number(d.expires_in) || 60 * 86400) * 1000, now, a.id).run();
    } catch (e) {
      const dead = a.expires && a.expires < now || (e && (e.code === 190 || e.code === 102));
      if (dead) await env.DB.prepare('UPDATE threads_accounts SET broken = 1 WHERE id = ?').bind(a.id).run().catch(() => {});
      await logEvent(env, 'fbpost', 'threads_refresh_failed', '', '@' + a.username + '：' + String((e && e.message) || e)).catch(() => {});
    }
  }
}

// ---- 管理頁 /admin/threads/* ----
async function readJson(request, max = 8192) {
  const buf = await readBody(request, max);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}
export async function adminThreads(request, env, path, who) {
  if (!path.startsWith('/admin/threads/')) return null;
  const m = request.method;
  if (path === '/admin/threads/conn' && m === 'GET') {
    const app = await readApp(env);
    return ok(request, env, { appId: app ? app.appId : '', hasSecret: !!app, callback: callbackUrl(request), uninstall: selfBase(request) + '/threads/uninstall', delete: selfBase(request) + '/threads/delete', scope: TH_SCOPE, accounts: await listAccounts(env) });
  }
  if (path === '/admin/threads/app' && m === 'POST') {
    const b = await readJson(request);
    if (!b || !APP_ID_RE.test(String(b.appId || '')) || !APP_SECRET_RE.test(String(b.secret || ''))) return fail(request, env, 'bad_request', 'App ID 或密鑰格式不正確。');
    await saveApp(env, String(b.appId), String(b.secret));
    return ok(request, env, { appId: String(b.appId), hasSecret: true });
  }
  if (path === '/admin/threads/app' && m === 'DELETE') { await clearApp(env); return ok(request, env, { appId: '', hasSecret: false }); }
  if (path === '/admin/threads/auth' && m === 'GET') {
    const app = await readApp(env);
    if (!app) return fail(request, env, 'bad_request', '請先輸入 Threads App ID 與密鑰。');
    const u = new URL('https://threads.com/oauth/authorize');
    for (const [k, v] of Object.entries({ client_id: app.appId, redirect_uri: callbackUrl(request), scope: TH_SCOPE, response_type: 'code', state: await makeState(env) })) u.searchParams.set(k, v);
    return ok(request, env, { url: u.toString() });
  }
  const dm = /^\/admin\/threads\/accounts\/(\d{1,30})$/.exec(path);
  if (dm && m === 'DELETE') {
    await ensureAcc(env);
    await env.DB.prepare('DELETE FROM threads_accounts WHERE id = ?').bind(dm[1]).run();
    return ok(request, env, { accounts: await listAccounts(env) });
  }
  if (path === '/admin/threads/settings' && m === 'GET') return ok(request, env, { accounts: await listAccounts(env) });
  if (path === '/admin/threads/settings' && m === 'POST') {
    const list = validSettings(await readJson(request, 65536));
    if (!list) return fail(request, env, 'bad_request');
    await saveSettings(env, list);
    return ok(request, env, { accounts: await listAccounts(env) });
  }
  return null;
}

// ---- 發文工作（jobs.js kind 'threads'）----
// first＝主貼文發布後、掛第 1 則回覆前先等；reply＝回覆容器建好後等多久發布（官方建議約 30 秒）
const sleepSec = { text: 5, media: 30, child: 20, first: 10, reply: 30 };
// 回覆失敗重試的間隔（秒）：最多再試 3 次（2026-12-25：Threads 偶發回「Fatal」，不重試就漏掉連結）
const REPLY_BACKOFF = [30, 60, 120];
const errInfo = (stage, e) => {
  const extra = [e.code !== undefined ? 'code ' + e.code : '', e.status ? 'HTTP ' + e.status : ''].filter(Boolean).join(', ');
  return stage + '｜' + e.message + (extra ? '（' + extra + '）' : '');
};
export const PREP_SEC = 180;   // 排程提早 3 分鐘準備（建 container＋等處理），發布仍在設定時間
async function ready(token, id, S, key) {
  // 回 null＝可以發布；否則回 { wait } 或 { fail }
  if (S[key] && Date.now() < S[key]) return { wait: Math.ceil((S[key] - Date.now()) / 1000) };
  const d = await th('GET', '/v1.0/' + id, { fields: 'status,error_message' }, token);
  if (!d.status || d.status === 'FINISHED') return null;
  if (d.status === 'IN_PROGRESS') return { wait: 10 };
  return { status: d.status, fail: 'Threads 處理失敗（' + d.status + (d.error_message ? '：' + zhContainer(d.error_message) : '') + '）' };
}
async function findRecent(token, P, S) {
  const d = await th('GET', '/v1.0/me/threads', { fields: 'id,text,timestamp', limit: 10 }, token);
  const want = String(P.text || '').trim();
  return (d.data || []).find((x) => Date.parse(x.timestamp) >= S.pubAt - 60000 && String(x.text || '').trim() === want) || null;
}

async function step(job, token, canceled) {
  const P = job.payload, S = job.state, imgs = P.images || [];
  if (!S.postId) {
    if (!S.container) {
      if (P.video) {   // 影片發布（threadsvideo.js）
        S.container = (await th('POST', '/v1.0/me/threads', { media_type: 'VIDEO', video_url: P.video.url, ...(P.text ? { text: P.text } : {}) }, token)).id;
        S.readyAt = Date.now() + sleepSec.media * 1000;
        return { wait: sleepSec.media };
      }
      if (imgs.length >= 2) {
        S.children = S.children || [];
        while (S.children.length < imgs.length) {
          S.children.push((await th('POST', '/v1.0/me/threads', { media_type: 'IMAGE', image_url: imgs[S.children.length].url, is_carousel_item: 'true' }, token)).id);
        }
        if (!S.childWaited) { S.childWaited = true; S.childAt = Date.now() + sleepSec.child * 1000; return { wait: sleepSec.child }; }
        for (const c of S.children) { const r = await ready(token, c, S, 'childAt'); if (r) return r; }
        S.container = (await th('POST', '/v1.0/me/threads', { media_type: 'CAROUSEL', children: S.children.join(','), ...(P.text ? { text: P.text } : {}) }, token)).id;
      } else if (imgs.length === 1) {
        S.container = (await th('POST', '/v1.0/me/threads', { media_type: 'IMAGE', image_url: imgs[0].url, ...(P.text ? { text: P.text } : {}) }, token)).id;
      } else {
        S.container = (await th('POST', '/v1.0/me/threads', { media_type: 'TEXT', text: P.text }, token)).id;
      }
      S.readyAt = Date.now() + (imgs.length ? sleepSec.media : sleepSec.text) * 1000;
      return { wait: imgs.length ? sleepSec.media : sleepSec.text };
    }
    const r = await ready(token, S.container, S, 'readyAt');
    if (r) return r;
    // 排程：提早 PREP_SEC 秒開始準備，處理完先等到使用者設定的時間才發布（準時，2026-12-04）
    if (P.pubAt && !S.postId && !S.unsure) {
      const left = P.pubAt * 1000 - Date.now();
      if (left > 500) return { wait: Math.max(1, Math.ceil(left / 1000)) };
    }
    if (!S.pubAt) S.pubAt = Date.now();
    if (S.unsure) {
      const f = await findRecent(token, P, S);
      S.unsure = false;
      if (f) S.postId = String(f.id);
    }
    if (!S.postId) {
      if (await canceled()) return { wait: 1 };
      try { S.postId = String((await th('POST', '/v1.0/me/threads_publish', { creation_id: S.container }, token)).id); }
      catch (e) { if (e instanceof ThreadsError && e.uncertain) { S.unsure = true; return { wait: 30, error: e.message }; } throw e; }
    }
    S.last = S.postId;
  }
  // 回覆鏈：第 1 則連結、警語、第 2、3 則；一則發完才下一則。失敗隔一段時間重試，用完次數才記下來，不影響貼文本身
  const R = P.replies || [];
  S.ri = S.ri || 0; S.errs = S.errs || [];
  if (R.length && !S.settled) { S.settled = true; return { wait: sleepSec.first }; }
  const next = () => { S.rc = null; S.rtry = 0; S.ri++; };
  // 回 { wait }＝稍後重試；null＝放棄這一則。限流、權杖失效、建立時結果不明交給外層（原本的規則）
  const failed = (stage, e) => {
    const n = R[S.ri].n;
    if (!(e instanceof ThreadsError) || e.limited || e.code === 190 || e.code === 102) throw e;
    S.rtry = (S.rtry || 0) + 1;
    const info = errInfo(stage, e);
    if (S.rtry <= REPLY_BACKOFF.length) {
      (S.retried = S.retried || []).push({ n, error: info });
      return { wait: REPLY_BACKOFF[S.rtry - 1], error: info };
    }
    S.errs.push({ n, error: info + '，試 ' + S.rtry + ' 次' + (e.uncertain ? '（結果不明）' : '') });
    next();
    return null;
  };
  while (S.ri < R.length) {
    if (!S.rc) {
      try { S.rc = (await th('POST', '/v1.0/me/threads', { media_type: 'TEXT', text: R[S.ri].text, reply_to_id: S.last }, token)).id; }
      catch (e) {
        if (e.uncertain) throw e;
        const w = failed('建立回覆', e); if (w) return w; continue;
      }
      S.rcAt = Date.now() + sleepSec.reply * 1000;
      return { wait: sleepSec.reply };
    }
    let r;
    try { r = await ready(token, S.rc, S, 'rcAt'); }
    catch (e) { const w = failed('查回覆狀態', e); if (w) return w; continue; }
    if (r && r.wait) return r;
    if (r && r.status !== 'PUBLISHED') {   // 容器壞掉（ERROR／EXPIRED）：丟掉重建
      S.rc = null;
      const w = failed('處理回覆', new ThreadsError(r.fail)); if (w) return w; continue;
    }
    if (await canceled()) return { wait: 1 };
    // 官方文件（troubleshooting）：同一個 creation_id 重送 threads_publish 不會重複發，只回原貼文 ID → 發布可安全重試
    try { S.last = String((await th('POST', '/v1.0/me/threads_publish', { creation_id: S.rc }, token)).id); S.okReplies = (S.okReplies || 0) + 1; }
    catch (e) { const w = failed('發布回覆', e); if (w) return w; continue; }
    next();
  }
  // 貼文網址（發文紀錄試算表用）：查不到不影響發文
  if (S.permalink === undefined) {
    try { S.permalink = String((await th('GET', '/v1.0/' + S.postId, { fields: 'permalink' }, token)).permalink || ''); } catch { S.permalink = ''; }
  }
  return { done: true, result: { postId: S.postId, replies: S.okReplies || 0, ...(S.permalink ? { permalink: S.permalink } : {}), ...(S.errs.length ? { replyErrors: S.errs } : {}) } };
}

registerJob('threads', {
  async run(env, job, ctx) {
    const acc = await getAccount(env, job.payload.account);
    if (!acc) return { fail: '找不到這個 Threads 帳號（可能已被移除）' };
    const token = await decryptToken(env, acc.token);
    if (!token) return { fail: 'Threads 權杖無法使用，請回管理頁重新連結' };
    try { return await step(job, token, ctx?.canceled || (async () => false)); }
    catch (e) {
      if (!(e instanceof ThreadsError)) throw e;
      if (e.code === 190 || e.code === 102) {
        await env.DB.prepare('UPDATE threads_accounts SET broken = 1 WHERE id = ?').bind(acc.id).run().catch(() => {});
        return { fail: 'Threads 權杖失效，請回管理頁重新連結（' + e.message + '）' };
      }
      if (e.limited) return { wait: 900, error: e.message };
      if (e.uncertain) return { wait: 60, error: e.message };
      return { fail: e.message };
    }
  },
  async ended(env, job) {
    if (job.payload?.video) await releaseVideo(env, job.payload.video.ref, job.id).catch(() => {});
    for (const im of (job.payload && job.payload.images) || []) await dropPublic(env, im.name);
    // 發文紀錄：送出時已寫的那一列補上貼文連結（沒有紀錄就略過）
    if (job.status === 'done' && job.result && job.result.permalink) await postlogLinkJob(env, job.id, job.result.permalink).catch(() => {});
    const P = job.payload || {};
    if (job.status === 'done' && job.result) await saveThreadsUrl(env, job.id, job.result.permalink);   // 操作紀錄的「開啟貼文」
    // 重試過的回覆（含最後成功的）：留下步驟與錯誤碼，方便查 Threads 為什麼失敗
    const retried = job.state && job.state.retried;
    if (retried && retried.length) await logEvent(env, 'fbpost', 'threads_reply_retried', '', '@' + (P.username || P.account) + '：' + retried.map((x) => '第' + x.n + '則 ' + x.error).join('；'), { post: job.state.postId, title: P.title, ptype: P.kind }).catch(() => {});
    if (job.status === 'failed') await logEvent(env, 'fbpost', 'threads_failed', '', '@' + (P.username || P.account) + '：' + (job.error || ''), { title: P.title, ptype: P.kind }).catch(() => {});
    else if (job.state && job.state.errs && job.state.errs.length) await logEvent(env, 'fbpost', 'threads_reply_failed', '', '@' + (P.username || P.account) + '：' + job.state.errs.map((x) => '第' + x.n + '則 ' + x.error).join('；'), { post: job.state.postId, title: P.title, ptype: P.kind }).catch(() => {});
  }
});

// ---- 排程清單 ----
// 沒有另外建索引：從操作紀錄找「發布時間還沒到」的工作，再向工作本身確認（時間、是否已刪以工作為準）
const JOB_ID_RE = /^thv?-\d{1,30}-[0-9a-f]{12}$/;   // th-＝文字／圖片，thv-＝影片發布（threadsvideo.js）
const LIST_MAX = 200;   // 一次最多問這麼多個工作（Workers 免費方案內部子請求上限 1,000）
const AUDIT_BACK = 31 * 86400 * 1000;   // 排程最長 30 天
async function listScheduledThreads(env, account) {
  const now = Math.floor(Date.now() / 1000);
  const { results } = await env.DB.prepare("SELECT post, detail FROM fb_audit WHERE page = ? AND action IN ('threads_schedule', 'threads_reschedule') AND at > ? ORDER BY at DESC, id DESC")
    .bind(account, Date.now() - AUDIT_BACK).all().catch(() => ({ results: [] }));   // 還沒有任何操作紀錄（表不存在）
  const ids = [...new Set((results || []).filter((r) => Number((/^at=(\d+)/.exec(r.detail) || [])[1]) > now && JOB_ID_RE.test(r.post)).map((r) => r.post))].slice(0, LIST_MAX);
  const jobs = await Promise.all(ids.map((id) => jobDetail(env, id).then((j) => ({ id, ...j }))));
  return jobs.filter((j) => ['pending', 'running'].includes(j.status) && j.payload && j.payload.account === account && j.payload.pubAt > now).map((j) => {
    const P = j.payload, img = (P.images || [])[0];
    // 連結在第 1 則回覆裡（引言＋網址＋UTM）：取出網址算文章 ID（RD 搬移用）
    const aid = aidOf({ items: ((P.replies || [])[0] ? [{ message: P.replies[0].text }] : []) });
    return { id: j.id, message: P.text || '', at: P.pubAt, picture: img ? img.url : null, kind: P.video ? 'video' : img ? 'photo' : 'text', ...(aid ? { aid } : {}) };
  });
}

// ---- 路由 ----
export function parseThreadsForm(fd) {
  const account = String(fd.get('account') || '');
  const text = String(fd.get('text') || '').replace(/\r\n/g, '\n');
  const link = String(fd.get('link') || '').trim();
  const images = fd.getAll('image').filter((x) => x && typeof x === 'object' && x.size > 0);
  if (!/^\d{1,30}$/.test(account)) return null;
  if (!text.trim() && !images.length) return null;
  if (link && !/^https?:\/\/[^\s]+$/i.test(link)) return null;
  if (images.length > Math.min(MAX_IMAGES, TH_MAX_CAROUSEL)) return null;
  let total = 0;
  for (const im of images) { if (!['image/jpeg', 'image/png'].includes(im.type) || im.size > MAX_IMAGE) return null; total += im.size; }
  if (total > MAX_IMAGES_TOTAL) return null;
  let at = null;
  if (fd.has('at') && String(fd.get('at')) !== '') { at = Number(fd.get('at')); if (!Number.isInteger(at)) return null; }
  const lead = fd.has('commentLead') ? String(fd.get('commentLead')) : undefined;
  if (lead !== undefined && ([...lead.trim()].length > MAX_COMMENT_LEAD || /[\r\n]/.test(lead.trim()))) return null;
  const extras = parseExtras(fd.get('comments'));
  if (!extras) return null;
  const warn = parseWarn(fd.get('warn'));
  if (warn === null) return null;
  const sendId = fd.has('sendId') ? String(fd.get('sendId')) : '';
  if (sendId && !/^[A-Za-z0-9-]{8,64}$/.test(sendId)) return null;
  const kind = ['template', 'textimg', 'text', 'photo'].includes(String(fd.get('kind') || '')) ? String(fd.get('kind')) : '';
  return { account, text, link, images, at, lead, extras, warn, sendId, kind, retry: String(fd.get('retry') || '') === '1' };
}

export function registerThreads(route) {
  route('GET', /^\/fb\/threads\/accounts$/, async (request, env) => {
    const l = (await listAccounts(env)).filter((a) => a.show);
    return ok(request, env, l.map((a) => ({ id: a.id, short: a.short, username: a.username, order: a.order, broken: a.broken, rd: a.rd })));
  }, ['post', 'view']);

  route('POST', /^\/fb\/threads\/post$/, async (request, env, ctx, m, me) => {
    const ct = request.headers.get('content-type') || '';
    if (!ct.includes('multipart/form-data')) return fail(request, env, 'bad_request');
    const buf = await readBody(request, MAX_IMAGES_TOTAL + 512 * 1024);
    if (!buf) return fail(request, env, 'too_large');
    let fd;
    try { fd = await new Response(buf, { headers: { 'content-type': ct } }).formData(); } catch { return fail(request, env, 'bad_request'); }
    const f = parseThreadsForm(fd);
    if (!f) return fail(request, env, 'bad_request');
    if (threadsLen(f.text) > TH_MAX_TEXT) return fail(request, env, 'bad_request', 'Threads 文字超過 ' + TH_MAX_TEXT + ' 字（emoji 以位元組計），請縮短後再送。');
    const now = Math.floor(Date.now() / 1000);
    if (f.at !== null && !timeOk(f.at, now)) return fail(request, env, 'fb_bad_time');
    const acc = await getAccount(env, f.account);
    if (!acc) return fail(request, env, 'bad_request', '找不到這個 Threads 帳號。');
    if (acc.broken) return fail(request, env, 'bad_request', 'Threads 權杖失效，請管理者回管理頁重新連結。');
    const scheduled = f.at !== null;
    const key = 'th:' + f.account;
    if (f.sendId) {
      const c = await claimSend(env, f.sendId, key, { retry: f.retry, scheduled, at: scheduled ? f.at : null }).catch(() => null);
      if (!c) return ok(request, env, { ok: false, error: '無法記錄送出狀態，未送出' });
      if (!c.claimed) {
        if (c.status === 'ok') return ok(request, env, { ok: true, dup: true, jobId: c.postId, scheduled: c.scheduled, ...(c.at ? { at: c.at } : {}) });
        return ok(request, env, { ok: false, unknown: true, error: c.status === 'pending' ? '上一次送出還沒有結果' : '上一次送出結果不明' });
      }
    }
    // 工作 ID 由 sendId 推出：回應遺失後重送會對到同一個工作，不會排出第二個
    const seed = f.sendId ? new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.account + '|' + f.sendId))).slice(0, 6) : crypto.getRandomValues(new Uint8Array(6));
    const jobId = 'th-' + f.account + '-' + [...seed].map((b) => b.toString(16).padStart(2, '0')).join('');
    const armed = (st) => ['pending', 'running', 'done'].includes(st?.status);
    const unsure = async () => {
      await finishSend(env, f.sendId, key, 'unknown');
      return ok(request, env, { ok: false, unknown: true, error: '無法確認排程工作有沒有建立，請稍後再試' });
    };
    if (f.sendId && f.retry) {   // 重送「結果不明」的：先問上次那個工作在不在
      const st = await jobStatus(env, jobId).catch(() => null);
      if (!st?.status) return unsure();
      if (armed(st)) {
        await finishSend(env, f.sendId, key, 'ok', jobId);
        // 排程清單靠操作紀錄找工作：上次沒記到，這裡補記
        await audit(env, me.who, st.publishAt ? 'threads_schedule' : 'threads_publish', f.account, jobId, st.publishAt ? 'at=' + st.publishAt : '');
        return ok(request, env, { ok: true, dup: true, jobId, scheduled: !!st.publishAt, ...(st.publishAt ? { at: st.publishAt } : {}) });
      }
    }
    const origin = selfBase(request);
    const names = [];
    try {
      const images = [];
      for (const im of f.images) {
        const p = await putPublic(env, await im.arrayBuffer(), im.type, origin);
        names.push(p.name);
        images.push({ name: p.name, url: p.url });
      }
      const utm = acc.utm || '';
      const replies = [];
      if (f.link) replies.push({ text: commentText(f.link, utm, f.lead), n: 1 });
      if (f.warn) replies.push({ text: f.warn, n: replies.length + 1 });
      for (const x of f.extras) replies.push({ text: x.message, n: replies.length + 1 });
      if (replies.some((x) => threadsLen(x.text) > TH_MAX_TEXT)) throw new ThreadsError('回覆內容超過 ' + TH_MAX_TEXT + ' 字，請縮短（連結回覆、警語、第 2、3 則都一樣）。');
      const title = f.text.split('\n').map((l) => l.trim()).find(Boolean) || '';
      // 排程：提早 PREP_SEC 秒建內容、等 Threads 處理，時間到才發布（payload.pubAt）；立即發布照舊
      try {
        await armJob(env, jobId, { kind: 'threads', at: scheduled ? Math.max(now, f.at - PREP_SEC) : now, payload: { ...(scheduled ? { pubAt: f.at } : {}), account: f.account, username: acc.username, text: f.text.trim(), images, replies, by: me.who && me.who.uid, kind: f.kind, title: title.slice(0, 40) } });
      } catch (e) {
        // 沒收到回應不代表沒排上：查得到工作＝成功；查不到狀態＝待確認（保留圖片）；確定沒有才算失敗
        const st = await jobStatus(env, jobId).catch(() => null);
        if (!armed(st)) {
          if (st?.status || !f.sendId) throw e;
          return unsure();
        }
      }
      if (f.sendId) await finishSend(env, f.sendId, key, 'ok', jobId);
      await audit(env, me.who, scheduled ? 'threads_schedule' : 'threads_publish', f.account, jobId, [scheduled ? 'at=' + f.at : '', f.kind ? 'kind=' + f.kind : ''].filter(Boolean).join(' '));
      return ok(request, env, { ok: true, jobId, scheduled, ...(scheduled ? { at: f.at } : {}) });
    } catch (e) {
      for (const n of names) await dropPublic(env, n);
      if (f.sendId) await finishSend(env, f.sendId, key, 'failed');
      if (e instanceof ThreadsError || (e && e.message)) return ok(request, env, { ok: false, error: String(e.message).slice(0, 200) });
      throw e;
    }
  }, 'post');

  route('GET', /^\/fb\/threads\/scheduled$/, async (request, env) => {
    const account = String(new URL(request.url).searchParams.get('account') || '');
    if (!/^\d{1,30}$/.test(account)) return fail(request, env, 'bad_request');
    return ok(request, env, { items: await listScheduledThreads(env, account) });
  }, 'view');

  // 改時間、刪除：工作自己判斷還能不能改（已發布、快到時間都不行）
  async function changeJob(request, env, me, at) {
    const b = await readJson(request, 2048);
    if (!b || !JOB_ID_RE.test(String(b.jobId || ''))) return fail(request, env, 'bad_request');
    if (at && !timeOk(b.at)) return fail(request, env, 'fb_bad_time');
    const job = await jobDetail(env, b.jobId);
    const video = job.payload && job.payload.video;
    // 影片暫存只保留一天：改時間不能超過上傳後 23 小時
    if (at && video && b.at > (video.maxAt || job.payload.pubAt)) return fail(request, env, 'bad_request', 'Threads 影片只能改到上傳後 23 小時內。');
    const r = await editJob(env, b.jobId, at ? { pubAt: b.at, at: Math.max(Math.floor(Date.now() / 1000), b.at - PREP_SEC) } : { cancel: true });
    if (!r.ok) return fail(request, env, 'bad_request', r.error);
    if (!at) for (const im of (job.payload && job.payload.images) || []) await dropPublic(env, im.name);
    if (!at && video) await releaseVideo(env, video.ref, b.jobId);
    if (!at) await markNewsDeleted(env, String(b.jobId)).catch(() => {});   // 新聞批次排程的紀錄
    await audit(env, me.who, at ? 'threads_reschedule' : 'delete', (job.payload && job.payload.account) || '', b.jobId, at ? 'at=' + b.at : 'threads');
    return ok(request, env, { ok: true });
  }
  route('POST', /^\/fb\/threads\/reschedule$/, (request, env, ctx, m, me) => changeJob(request, env, me, true), 'edit');
  route('POST', /^\/fb\/threads\/cancel$/, (request, env, ctx, m, me) => changeJob(request, env, me, false), 'delete');

  route('GET', /^\/fb\/threads\/status$/, async (request, env) => {
    const ids = String(new URL(request.url).searchParams.get('ids') || '').split(',').filter(Boolean).slice(0, 20);
    if (!ids.every((x) => /^th-\d{1,30}-[0-9a-f]{12}$/.test(x))) return fail(request, env, 'bad_request');
    const out = {};
    for (const id of ids) out[id] = await jobStatus(env, id).catch(() => ({ status: 'unknown' }));
    return ok(request, env, out);
  }, 'view');
}
