// 發文紀錄查詢（2026-12-17）：後端現查「發文紀錄」試算表（Apps Script search 動作），不建資料表、不同步、不碰 KV
// 結果只放執行個體記憶體 60 秒；發文者別名／粉專名稱對照存 D1 fb_settings k='postlog_cfg'（只有管理者改設定時才寫）
import { ok, fail } from '../core/http.js';
import { all } from '../core/db.js';
import { ensureSettings, cached, forget } from '../core/once.js';
import { postlogOn } from '../core/toolperm.js';
import { postlogState, forward } from './postlog.js';
import { pageSettings } from './pages.js';

const CFG_KEY = 'postlog_cfg';
const CFG_MS = 60000;
const MEM_MS = 60000, MEM_MAX = 100;
const MAX_DAYS = 92, ROW_CAP = 200;
const DEF_PAGES = { 主粉: '新聞' };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODE_RE = /^[A-Za-z0-9_.-]{1,40}$/;
const SID_RE = /^[A-Za-z0-9_-]{1,20}$/;   // 員工編號
const len = (s) => [...s].length;

// ---- 查詢驗證 ----
const dayMs = (s) => {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return NaN;
  const t = Date.parse(s + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s ? t : NaN;
};
// 原文網址比對用：去掉 ? 與 # 之後的部分與結尾斜線（和 Apps Script 的 postlogNormUrl_ 一致）
export const normalizeUrl = (u) => String(u || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
// LIKE 的萬用字元當字面字元：跳脫 \ % _
export const escapeLike = (s) => String(s).replace(/[\\%_]/g, '\\$&');

// 不合法回 null；Query = { dayFrom, dayTo, timeFrom, timeTo, poster, articleId, url, kw, fresh }
export function searchQuery(body) {
  if (!body || typeof body !== 'object') return null;
  const opt = (v, max) => (v === undefined || v === null ? '' : typeof v === 'string' && len(v.trim()) <= max ? v.trim() : null);
  const dayFrom = typeof body.dayFrom === 'string' ? body.dayFrom.trim() : '', dayTo = typeof body.dayTo === 'string' ? body.dayTo.trim() : '';
  const a = dayMs(dayFrom), b = dayMs(dayTo);
  if (Number.isNaN(a) || Number.isNaN(b) || a > b || (b - a) / 86400000 + 1 > MAX_DAYS) return null;
  const timeFrom = opt(body.timeFrom, 5), timeTo = opt(body.timeTo, 5);
  if (timeFrom === null || timeTo === null || (timeFrom && !HM_RE.test(timeFrom)) || (timeTo && !HM_RE.test(timeTo)) || (timeFrom && timeTo && timeFrom > timeTo)) return null;
  const poster = opt(body.poster, 40), kw = opt(body.kw, 50), articleId = opt(body.articleId, 20);
  if (poster === null || kw === null || articleId === null || (articleId && !/^\d+$/.test(articleId))) return null;
  const rawUrl = opt(body.url, 500);
  if (rawUrl === null || (rawUrl && !/^https:\/\/\S+$/.test(rawUrl))) return null;
  return { dayFrom, dayTo, timeFrom, timeTo, poster, articleId, url: normalizeUrl(rawUrl), kw, fresh: body.fresh === true };
}

// ---- 設定（別名、粉專名稱、同事的其他工具帳號）----
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
// 不合法回 null；posters＝{ 代碼:名稱 }（≤200）、pages＝{ 粉專名稱:顯示名稱 }（≤50）
// links＝{ 員工編號:[帳號…] }（≤500 人、每人 ≤5 個；鍵轉大寫、空陣列視為移除；帳號不分大小寫不可重複，也不可與 posters 代碼相同）
export function cleanCfg(raw) {
  if (!plain(raw)) return null;
  const posters = {}, pages = {};
  const P = raw.posters === undefined ? {} : raw.posters, G = raw.pages === undefined ? {} : raw.pages;
  if (!plain(P) || !plain(G)) return null;
  const pe = Object.entries(P), ge = Object.entries(G);
  if (pe.length > 200 || ge.length > 50) return null;
  for (const [k, v] of pe) {
    const name = typeof v === 'string' ? v.trim() : '';
    if (!CODE_RE.test(k) || !name || len(name) > 20) return null;
    posters[k] = name;
  }
  for (const [k, v] of ge) {
    const key = k.trim(), name = typeof v === 'string' ? v.trim() : '';
    if (!key || len(key) > 20 || !name || len(name) > 20) return null;
    pages[key] = name;
  }
  const links = cleanLinks(raw.links, posters);
  if (!links) return null;
  return { posters, pages, links };
}
function cleanLinks(L, posters) {
  if (L === undefined) return {};
  if (!plain(L)) return null;
  const le = Object.entries(L);
  if (le.length > 500) return null;
  const used = new Set(Object.keys(posters).map((k) => k.toLowerCase())), links = {};
  for (const [k, v] of le) {
    if (!SID_RE.test(k) || !Array.isArray(v) || v.length > 5) return null;
    const id = k.toUpperCase();
    if (id in links) return null;   // a1 與 A1 視為同一人，不合併
    const own = [];
    for (const a of v) {
      if (typeof a !== 'string' || !CODE_RE.test(a)) return null;
      const low = a.toLowerCase();
      if (own.some((x) => x.toLowerCase() === low)) continue;   // 同一人重複填同帳號：去重
      if (used.has(low)) return null;
      own.push(a);
    }
    for (const a of own) used.add(a.toLowerCase());
    if (own.length) links[id] = own;
  }
  return links;
}

const pageNameOf = (map, key, newsShort) => {
  const set = map[key];
  return key === '主粉' && newsShort && (!set || set === DEF_PAGES.主粉) ? newsShort : set;
};
const defaultCfg = () => ({ posters: {}, pages: { ...DEF_PAGES }, links: {} });
// 查詢用：讀不到設定時退回預設顯示（不快取、不影響設定頁）
async function readCfgOrDefault(env) {
  try { return await readPostlogCfg(env); } catch { return defaultCfg(); }
}
// 讀 D1 失敗會丟出例外
export async function readPostlogCfg(env) {
  if (!env.DB) return defaultCfg();
  return cached(env.DB, CFG_KEY, CFG_MS, async () => {
    // D1 讀失敗直接丟出（cached 不會快取）：不能把預設值當成「真的沒設定」，否則設定頁會拿空表覆蓋掉真正的別名表
    const v = ((await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(CFG_KEY).first()) || {}).v;
    if (v == null) return defaultCfg();   // 沒存過：粉專名稱用預設對照
    try { return cleanCfg(JSON.parse(v)) || defaultCfg(); } catch { return defaultCfg(); }
  });
}
export async function savePostlogCfg(env, cfg) {
  await ensureSettings(env);
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated')
    .bind(CFG_KEY, JSON.stringify(cfg), Date.now()).run();
  forget(env.DB, CFG_KEY);
  memOf(env).clear();   // 別名改了，舊結果的顯示名不能再用
}

// ---- 發文者代碼 ----
// 授權名單姓名含該字串的員工編號 ∪ 這些人的 links 帳號 ∪ 設定 posters 中名稱含該字串的代碼；空字串回 []
export async function posterCodes(env, text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const out = new Set();
  const rows = await all(env, "SELECT id FROM staff WHERE name LIKE ? ESCAPE '\\' LIMIT 500", '%' + escapeLike(s) + '%');
  const cfg = await readCfgOrDefault(env), low = s.toLowerCase();
  for (const r of rows) {
    if (!r || !r.id) continue;
    const id = String(r.id);
    out.add(id);
    for (const a of cfg.links[id.toUpperCase()] || []) out.add(a);
  }
  for (const [code, name] of Object.entries(cfg.posters)) if (String(name).toLowerCase().includes(low)) out.add(code);
  return [...out].filter((c) => c.trim());
}

// ---- 記憶體快取（比照 rundown.js 的 rdMemOf；不用 KV）----
const mem = new WeakMap();
const memOf = (env) => { const k = env.CACHE || env.DB || env; let m = mem.get(k); if (!m) mem.set(k, m = new Map()); return m; };

// ---- 顯示名與來源 ----
const sourceOf = (sn) => (/^工具箱-/.test(sn) ? '工具箱' : /^辛酸人-/.test(sn) ? '辛酸人' : '其他');
async function staffNames(env, ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const rows = await all(env, `SELECT id, name FROM staff WHERE id IN (${part.map(() => '?').join(',')})`, ...part);
    for (const r of rows) map.set(String(r.id).toUpperCase(), String(r.name));
  }
  return map;
}
const S = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
async function shapeRows(env, list, cfg) {
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && typeof r === 'object');
  const byAccount = new Map();   // 帳號小寫 → 員工編號（大寫）
  for (const [id, accs] of Object.entries(cfg.links)) for (const a of accs) byAccount.set(a.toLowerCase(), id);
  const ids = [...new Set(rows.map((r) => S(r.by).trim().toUpperCase()).filter((x) => SID_RE.test(x)))];
  const have = new Set(ids);
  for (const r of rows) {   // 只併入「帳號真的出現在這批結果」的擁有者，姓名併進同一批查詢
    const id = byAccount.get(S(r.by).trim().toLowerCase());
    if (id && !have.has(id)) { have.add(id); ids.push(id); }
  }
  const names = ids.length ? await staffNames(env, ids) : new Map();
  // RD 的「主粉」顯示名稱跟著管理後台的新聞粉專簡稱（設定頁另外填了別的名稱就照設定）
  const newsShort = await pageSettings(env).then((m) => [...m.values()].filter((x) => x.rd === 'news').sort((a, b) => a.ord - b.ord)[0]?.short || '').catch(() => '');
  const alias = new Map(Object.entries(cfg.posters).map(([k, v]) => [k.toLowerCase(), v]));
  return rows.map((r) => {
    const by = S(r.by), key = by.trim();
    const page = S(r.page), sn = S(r.sn);
    return {
      sn, source: sourceOf(sn), id: S(r.id), page, pageName: pageNameOf(cfg.pages, page.trim(), newsShort) || page,
      t: Number(r.t) || 0, title: S(r.title), msg: S(r.msg), link: S(r.link), post: S(r.post), rd: S(r.rd), by,
      byName: names.get(byAccount.get(key.toLowerCase())) || alias.get(key.toLowerCase()) || names.get(key.toUpperCase()) || by
    };
  });
}

// ---- 路由處理 ----
// 全站開關關閉：一般使用者 403，系統管理者仍可用
async function closed(request, env, me) {
  if (me && me.staff && me.staff.level === 'sys') return null;
  return (await postlogOn(env)) ? null : fail(request, env, 'postlog_closed');
}

// POST /fb/postlog/search → { rows, truncated }
export async function postlogSearch(request, env, body, me) {
  const deny = await closed(request, env, me);
  if (deny) return deny;
  const q = searchQuery(body);
  if (!q) return fail(request, env, 'bad_request');
  if (postlogState(env) !== 'ok') return fail(request, env, 'postlog_off');
  const { fresh, ...norm } = q;
  const key = JSON.stringify(norm), m = memOf(env);
  if (!fresh) {
    const hit = m.get(key);
    if (hit && Date.now() - hit.at < MEM_MS) return ok(request, env, hit.v);
  }
  // 發文者：把輸入轉成代碼，並一律附上原值（Apps Script 另以子字串比對）；空白視為沒填
  const codes = q.poster ? await posterCodes(env, q.poster) : [];
  const send = { action: 'search', dayFrom: q.dayFrom, dayTo: q.dayTo, timeFrom: q.timeFrom, timeTo: q.timeTo, codes, articleId: q.articleId, url: q.url, kw: q.kw, limit: ROW_CAP + 1 };
  if (q.poster) send.poster = q.poster;
  const r = await forward(env, send);
  if (!r.ok) return fail(request, env, r.code, r.error);
  const list = Array.isArray(r.data.rows) ? r.data.rows : [];
  const rows = await shapeRows(env, list.slice(0, ROW_CAP), await readCfgOrDefault(env));
  const v = { rows, truncated: r.data.truncated === true || list.length > ROW_CAP };
  m.set(key, { at: Date.now(), v });
  if (m.size > MEM_MAX) { const now = Date.now(); for (const [k, e] of m) if (now - e.at >= MEM_MS) m.delete(k); if (m.size > MEM_MAX) m.delete(m.keys().next().value); }
  return ok(request, env, v);
}

const canEdit = (me) => !!me && (me.staff && me.staff.level === 'sys' || (me.perms || []).includes('postlog_set'));
const staffList = async (env) => {
  const staff = {};
  for (const r of await all(env, 'SELECT id, name FROM staff ORDER BY id LIMIT 500')) staff[String(r.id)] = String(r.name);
  return staff;
};
// links 只留下仍在 staff 表的員工（孤兒不回傳）
const liveLinks = (links, staff) => {
  const ids = new Set(Object.keys(staff).map((k) => k.toUpperCase())), out = {};
  for (const [id, accs] of Object.entries(links || {})) if (ids.has(id)) out[id] = accs;
  return out;
};
// 授權名單與同事帳號只給有設定權限者
async function cfgOut(env, me, cfg) {
  cfg = cfg || await readPostlogCfg(env);
  const edit = canEdit(me), out = { posters: cfg.posters, pages: cfg.pages, canEdit: edit };
  if (edit) {
    out.staff = await staffList(env);
    out.links = liveLinks(cfg.links, out.staff);
  }
  return out;
}

// GET /fb/postlog/config
export async function postlogConfigGet(request, env, me) {
  const deny = await closed(request, env, me);
  if (deny) return deny;
  try { return ok(request, env, await cfgOut(env, me)); } catch { return fail(request, env, 'postlog_cfg_failed'); }
}
// POST /fb/postlog/config { posters, pages, links? }：沒帶 links 沿用既有（舊 client 不會把它清空）
export async function postlogConfigSet(request, env, body, me) {
  if (!canEdit(me)) return fail(request, env, 'fb_no_perm');   // 路由已擋，這裡再保險一次；先於內容驗證
  const cfg = cleanCfg(body);
  if (!cfg) return fail(request, env, 'bad_request');
  try {
    if (!plain(body) || body.links === undefined) {
      cfg.links = (await readPostlogCfg(env)).links || {};
      if (!cleanCfg(cfg)) return fail(request, env, 'bad_request');   // 舊 client 新增的 posters 代碼不可與既有 links 帳號重複
    } else {
      const staff = await staffList(env), ids = new Set(Object.keys(staff).map((k) => k.toUpperCase()));
      if (Object.keys(cfg.links).some((id) => !ids.has(id))) return fail(request, env, 'bad_request');
    }
  } catch { return fail(request, env, 'postlog_cfg_failed'); }
  await savePostlogCfg(env, cfg);
  try { return ok(request, env, await cfgOut(env, me, cfg)); } catch { return fail(request, env, 'postlog_cfg_failed'); }
}
