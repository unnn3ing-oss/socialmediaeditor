// LINE 推播設定（2026-12-07）：Super8 群發列表網址與組織名稱（新聞、娛樂各一組）
//   設定存 D1 fb_settings k='linepush'，v＝{"super8":{"news":"…","ent":"…"},"orgName":{"news":"…","ent":"…"}}
//   組織名稱＝Super8 右上角切換選單顯示的名稱，外掛靠它把 Super8 切到正確組織；沒存過或壞掉＝都空白
//   GET /linepush/settings：要公司員工憑證，給 LINE 推播「帶入 S8 建立草稿」用
//   GET／POST /admin/linepush/settings：管理頁讀寫（gate 卡片 linepush）
import { ok, fail, readBody } from './http.js';
import { ensureSettings } from './once.js';
import { bearer } from './auth.js';
import { selfBlocked } from './selfreg.js';

const KEY = 'linepush';
const MODES = ['news', 'ent'];
const ORIGIN = 'https://console.no8.io';

// Super8 群發列表網址正規化：只收 https://console.no8.io/broadcast/<組織>；空白＝未設定；不合法回 null
export function normalizeSuper8List(value) {
  if (typeof value !== 'string' || value.length > 150) return null;
  const input = value.trim();
  if (!input) return '';
  if (/[\s\u0000-\u001f\u007f\\]/.test(input) || !URL.canParse(input)) return null;
  const url = new URL(input);
  const m = /^\/broadcast\/([A-Za-z0-9_-]{4,40})\/?$/.exec(url.pathname);
  if (url.origin !== ORIGIN || url.username || url.password || url.search || url.hash || !m) return null;
  return ORIGIN + '/broadcast/' + m[1];
}

// Super8 組織名稱：去頭尾空白、壓連續空白，最多 40 字；含控制字元或角括號回 null
export function normalizeOrgName(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const name = value.trim().replace(/\s+/g, ' ');
  if ([...name].length > 40 || /[\u0000-\u001f\u007f<>]/.test(name)) return null;
  return name;
}

const empty = () => ({ super8: { news: '', ent: '' }, orgName: { news: '', ent: '' } });

export function validLinepushSettings(body) {
  const s = body && typeof body === 'object' ? body.super8 : null;
  if (!s || typeof s !== 'object') return null;
  const names = body.orgName === undefined ? {} : body.orgName;
  if (!names || typeof names !== 'object') return null;
  const out = empty();
  for (const mode of MODES) {
    const v = normalizeSuper8List(s[mode] === undefined ? '' : s[mode]);
    const n = normalizeOrgName(names[mode] === undefined ? '' : names[mode]);
    if (v === null || n === null) return null;
    out.super8[mode] = v;
    out.orgName[mode] = n;
  }
  return out;
}

export async function readLinepushSettings(env) {
  try {
    await ensureSettings(env);
    const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(KEY).first();
    return (r && validLinepushSettings(JSON.parse(r.v))) || empty();
  } catch { return empty(); }
}

async function save(env, v) {
  await ensureSettings(env);
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
    .bind(KEY, JSON.stringify(v), Date.now()).run();
}

// 工具：GET /linepush/settings（公司員工憑證）
export async function handleLinepush(request, env, path) {
  if (path !== '/linepush/settings') return null;
  if (request.method !== 'GET') return fail(request, env, 'not_found');
  const t = await bearer(request, env, 'company');
  if (!t) return fail(request, env, 'unauthorized');
  return ok(request, env, (await selfBlocked(env, t.staff)) ? empty() : await readLinepushSettings(env), { 'cache-control': 'no-store' });
}

// 管理頁：GET／POST /admin/linepush/settings（已通過 gate）
export async function adminLinepush(request, env, path) {
  if (path !== '/admin/linepush/settings') return null;
  if (request.method === 'GET') return ok(request, env, await readLinepushSettings(env));
  if (request.method !== 'POST') return null;
  const buf = await readBody(request, 4096);
  let b = null;
  try { b = buf ? JSON.parse(new TextDecoder().decode(buf)) : null; } catch { b = null; }
  const v = validLinepushSettings(b);
  if (!v) return fail(request, env, 'bad_request', '請貼上 Super8 群發列表網址（例如 https://console.no8.io/broadcast/組織代號），組織名稱最多 40 字。');
  await save(env, v);
  return ok(request, env, v);
}
