// 排入 Rundown：驗格式後補 RUNDOWN_TOKEN 轉給 FB RUNDOWN 的 Apps Script（gas/rundown.gs，在 -schedulenewnet，不改）
import { ok, fail } from '../core/http.js';
import { ensureSettings, cached, forget } from '../core/once.js';

// 個人帳號 …/macros/s/<ID>/exec；Google Workspace 帳號 …/a/macros/<網域>/s/<ID>/exec
const URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+\/|macros\/)s\/[\w-]+\/exec$/;
const PAGES = ['news', 'ent', 'shaokang', 'intl', 'threads'];   // threads＝RD「新聞脆」區段（Threads 帳號，2026-12-04）

const rdUrl = (env) => String(env.RUNDOWN_URL || '').trim();
const rdToken = (env) => String(env.RUNDOWN_TOKEN || '').trim();
// 設定狀態：'ok'｜'missing'（兩個都沒設）｜'url'（網址沒設或格式不對）｜'token'（金鑰空白）；不回傳值本身
export function rundownState(env) {
  const u = rdUrl(env), t = rdToken(env);
  if (!u && !t) return 'missing';
  if (!URL_RE.test(u)) return 'url';
  if (!t) return 'token';
  return 'ok';
}
export const rundownReady = (env) => rundownState(env) === 'ok';

// 只留格式正確的欄位；不合法回 null
export function rundownBody(body) {
  const list = body && body.entries;
  if (!Array.isArray(list) || list.length < 1 || list.length > 10) return null;
  const entries = [];
  for (const e of list) {
    if (!e || !PAGES.includes(e.page) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || !/^\d{2}:\d{2}$/.test(e.time)) return null;
    if (typeof e.text !== 'string' || !e.text.trim() || e.text.length > 100 || /[\r\n]/.test(e.text)) return null;
    // style 'hot'／'ad'：排程發布的發文類型（熱文黑 #000000、業配洋紅 #ff00ff，都粗體 Arial；見 docs/rundown-gs-video-style.md）
    if (e.style !== undefined && !['video', 'hot', 'ad'].includes(e.style)) return null;
    // aid：只有熱文可帶（6～9 碼文章 ID），Apps Script 寫進該格備註「熱文ID:…」，方便辨識這篇熱文發過沒
    if (e.aid !== undefined && (e.style !== 'hot' || !/^\d{6,9}$/.test(String(e.aid)))) return null;
    // style 'video'：影片發布（純影／Reels）→ Apps Script 套綠色 #38761d、粗體；所有 RD 寫入都置中（見 docs/rundown-gs-video-style.md）
    // slot：影片草稿（'draft'）／被多文的粉專（'cross'）→ 不照時間插入，改填今天欄右邊的預留格（見 docs/rundown-gs-draft-slot.md）
    //   'q2359'＝放待排 2359（直式；今天欄右邊第 3～10 欄藍色粗體 2359 下的 reels/）
    //   kind：'video'＝純影、'reel'＝Reels（多文只有 video、放待排 2359 只有 reel）
    if (e.slot !== undefined) {
      if (!['draft', 'cross', 'q2359'].includes(e.slot) || e.style !== 'video' || !['video', 'reel'].includes(e.kind) || (e.slot === 'cross' && e.kind !== 'video') || (e.slot === 'q2359' && e.kind !== 'reel')) return null;
    } else if (e.kind !== undefined) return null;
    entries.push({ page: e.page, date: e.date, time: e.time, text: e.text, ...(e.style ? { style: e.style } : {}), ...(e.aid !== undefined ? { aid: String(e.aid) } : {}), ...(e.slot ? { slot: e.slot, kind: e.kind } : {}) });
  }
  return { action: 'add', entries };
}

// 轉送；回 { ok:true, data } 或 { code, error }
async function forward(env, body) {
  let j = null;
  try {
    // Apps Script 會 302 到 googleusercontent 再回 JSON
    const r = await fetch(rdUrl(env), { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: rdToken(env), ...body }) });
    j = await r.json().catch(() => null);
  } catch { j = null; }
  if (!j || typeof j !== 'object') return { code: 'rundown_failed', error: 'Rundown 的 Apps Script 沒有回 JSON（確認部署的「誰可以存取」是「所有人」）。' };
  if (!j.ok && /不支援的動作/.test(String(j.error || ''))) return { code: 'rundown_noread', error: '' };
  if (!j.ok) return { code: 'rundown_failed', error: 'Rundown：' + String(j.error || '失敗').slice(0, 200) };
  return { ok: true, data: j };
}

export async function rundownAdd(request, env, body) {
  if (!rundownReady(env)) return fail(request, env, 'rundown_off');
  const clean = rundownBody(body);
  if (!clean) return fail(request, env, 'bad_request');
  const r = await forward(env, clean);
  if (!r.ok) return fail(request, env, r.code, r.error);
  return ok(request, env, { results: Array.isArray(r.data.results) ? r.data.results : [] });
}

// ---- 改時間後搬移 RD 的稿子（排程發布已排程列表「改時間」；Apps Script 補丁 docs/rundown-gs-move.md）----
const NOMOVE = 'RD 搬移尚未設定：請貼上 docs/rundown-gs-move.md 的補丁並重新部署';
const DT = (x) => !!x && typeof x === 'object' && typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && typeof x.time === 'string' && HHMM.test(x.time);
// body：{ page, aid:'4050001', from:{ date, time }, to:{ date, time } }
// 回 { result:{ ok, cell, from, time, status, addedRow } }；這篇不在 RD → { result:{ ok:false, notFound:true } }（不算錯誤）
export async function rundownMove(request, env, body) {
  const b = body || {};
  if (!PAGES.includes(b.page) || typeof b.aid !== 'string' || !/^\d{6,9}$/.test(b.aid) || !DT(b.from) || !DT(b.to)) return fail(request, env, 'bad_request');
  if (!rundownReady(env)) return fail(request, env, 'rundown_off');
  const from = { date: b.from.date, time: b.from.time }, to = { date: b.to.date, time: b.to.time };
  const r = await forward(env, { action: 'move', page: b.page, aid: b.aid, from, to });
  if (!r.ok) return fail(request, env, r.code === 'rundown_noread' ? 'rundown_nomove' : r.code, r.code === 'rundown_noread' ? NOMOVE : r.error);
  const x = r.data.result && typeof r.data.result === 'object' ? r.data.result : { ok: false, error: 'Apps Script 沒有回搬移結果（補丁版本不對？）' };
  // 寫過就讓左欄 RD 讀取快取失效（新舊兩天）。RD 讀取只用執行個體記憶體快取（2026-12-16 起不寫 KV，省 KV 額度），這裡不再刪 KV；
  // 其他執行個體的快取最多 60 秒自然過期，前端改完會用 fresh 重讀
  for (const d of new Set([from.date, to.date])) rdMemOf(env).delete(`rd:day:${d}:${b.page}`);
  const result = x.ok
    ? { ok: true, page: b.page, from: String(x.from || ''), cell: String(x.cell || ''), time: String(x.time || to.time), status: String(x.status || ''), addedRow: !!x.addedRow }
    : { ok: false, page: b.page, notFound: !!x.notFound, error: String(x.error || '失敗').slice(0, 200) };
  return ok(request, env, { result });
}

// ---- 值班粉專預留佔位（docs/rundown-gs/rdreserve.js）----
const NORESERVE = 'RD 預留尚未啟用：請貼上最新的 rundown.gs（docs/rundown-gs/rundown.gs）並重新部署';
const MM5 = /^([01]\d|2[0-3]):[0-5][05]$/;
// body：{ date, pages:[RD 區段…], from:'HH:MM', to:'HH:MM' }（5 分為單位、含頭尾）
export async function rundownReserve(request, env, body) {
  const b = body || {};
  const pages = Array.isArray(b.pages) ? [...new Set(b.pages)] : [];
  if (!pages.length || pages.length > 5 || !pages.every((p) => PAGES.includes(p)) || typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)
    || typeof b.from !== 'string' || typeof b.to !== 'string' || !MM5.test(b.from) || !MM5.test(b.to) || b.from > b.to) return fail(request, env, 'bad_request');
  if (!rundownReady(env)) return fail(request, env, 'rundown_off');
  const r = await forward(env, { action: 'reserve', date: b.date, pages, from: b.from, to: b.to });
  for (const p of pages) rdMemOf(env).delete(`rd:day:${b.date}:${p}`);   // 逾時也可能已寫入，一律讓讀取快取失效
  if (!r.ok) return fail(request, env, r.code, r.code === 'rundown_noread' ? NORESERVE : r.error);
  return ok(request, env, { results: Array.isArray(r.data.results) ? r.data.results : [] });
}

// ---- 讀取某天某粉專的 RD（排程發布左欄檢查時段；2026-12-04）----
// 檢查時段設定：fb_settings k='rd_grid' { from:'HH:MM', to:'HH:MM' }，預設 08:00～23:59；讀不到或壞掉用預設
const GRID_KEY = 'rd_grid';
const DEF_RANGE = { from: '08:00', to: '23:59' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const validRange = (b) => !!b && typeof b.from === 'string' && typeof b.to === 'string' && HHMM.test(b.from) && HHMM.test(b.to) && b.from < b.to;
async function readRange(env) {
  if (!env.DB) return { ...DEF_RANGE };
  try {
    await ensureSettings(env);
    const r = await cached(env.DB, GRID_KEY, 60000, async () => {
      const row = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(GRID_KEY).first();
      return row ? row.v : null;
    });
    const v = r ? JSON.parse(r) : null;
    return validRange(v) ? { from: v.from, to: v.to } : { ...DEF_RANGE };
  } catch { return { ...DEF_RANGE }; }
}
async function saveRange(env, b) {
  await ensureSettings(env);
  const v = JSON.stringify({ from: b.from, to: b.to });
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(GRID_KEY, v, Date.now()).run();
  forget(env.DB, GRID_KEY);
  return { from: b.from, to: b.to };
}
// 只留格式正確的列（最多 800、t＝HH:MM、text 截 100 字）
const cleanRows = (rows) => (Array.isArray(rows) ? rows : []).slice(0, 800)
  .filter((r) => r && typeof r.t === 'string' && HHMM.test(r.t) && typeof r.text === 'string')
  .map((r) => ({ t: r.t, text: r.text.slice(0, 100), ...(typeof r.aid === 'string' && /^\d{6,9}$/.test(r.aid) ? { aid: r.aid } : {}) }));
const NOREAD = 'RD 讀取尚未設定：請貼上 docs/rundown-gs-read.md 的補丁並重新部署';

const NOQ = '2359 清單尚未啟用：請貼上最新的 rundown.gs（docs/rundown-gs/rdslot.js）並重新部署';

// 讀某天某區段的 RD 稿子：快取 60 秒（fresh 略過讀取、仍寫入）；回 { rows } 或 { code, error }
//   快取分兩層：同一執行個體的記憶體（只存結果值，不存 Promise）＋ KV（跨執行個體）。
//   opts.kv=false：只用記憶體、完全不碰 KV。背景輪詢（趨勢頁每 2 分鐘、即時文章每 75 秒）走這條：
//   KV 免費版每天只能寫 1,000 次，而每次輪詢都會因為 60 秒 TTL 過期而重寫，是最大的寫入來源。
const RD_MEM_MS = 60000;
const rdMem = new WeakMap();   // env.CACHE（沒有 KV 時用 env.DB／env）→ Map<key, { at, rows }>
const rdMemOf = (env) => { const k = env.CACHE || env.DB || env; let m = rdMem.get(k); if (!m) rdMem.set(k, m = new Map()); return m; };
export async function readRdDay(env, date, page, fresh = false, opts = {}) {
  const key = `rd:day:${date}:${page}`;
  const useKv = opts.kv !== false && !!env.CACHE;
  const mem = rdMemOf(env);
  if (!fresh) {
    const m = mem.get(key);
    if (m && Date.now() - m.at < RD_MEM_MS) return { rows: m.rows };
    if (useKv) {
      try { const hit = await env.CACHE.get(key); if (hit) { const c = JSON.parse(hit); if (c && Array.isArray(c.rows)) { mem.set(key, { at: Date.now(), rows: c.rows }); return { rows: c.rows }; } } } catch { /* KV 讀不到或快取壞掉就重讀 */ }
    }
  }
  const r = await forward(env, { action: 'day', date, page });
  if (!r.ok) return r;
  const rows = cleanRows(r.data.rows);
  mem.set(key, { at: Date.now(), rows });
  if (mem.size > 200) for (const [k, e] of mem) if (Date.now() - e.at >= RD_MEM_MS) mem.delete(k);
  if (useKv) { try { await env.CACHE.put(key, JSON.stringify({ rows }), { expirationTtl: 60 }); } catch { /* 寫不進去不影響 */ } }
  return { rows };
}

// body：{ date:'YYYY-MM-DD', page, fresh? }
export async function rundownDay(request, env, body, ctx) {
  const b = body || {};
  if (!PAGES.includes(b.page) || typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || (b.fresh !== undefined && typeof b.fresh !== 'boolean')) return fail(request, env, 'bad_request');
  if (!rundownReady(env)) return fail(request, env, 'rundown_off');
  const r = await readRdDay(env, b.date, b.page, !!b.fresh, { kv: false });   // 看板每 5 分鐘自動重讀、TTL 只有 60 秒，寫 KV 幾乎每次 miss 都吃一次寫入額度，只用記憶體快取
  if (!r.rows) return fail(request, env, r.code, r.code === 'rundown_noread' ? NOREAD : r.error);
  return ok(request, env, { rows: r.rows, range: await readRange(env) }, { 'cache-control': 'no-store' });
}

// ---- 2359／網新 清單（左欄 RD 狀態下方；Apps Script 唯讀 action q2359，docs/rundown-gs/rdslot.js）----
// 回整天所有「藍色粗體 2359」標記區塊（不分現在時間，快取好共用）；前端再挑現在前後 2 小時。快取 60 秒（只用記憶體、不寫 KV），fresh 略過讀取
// 只留已填 SLUG 的格子（「/」後面有字）：標記（網新已上傳）與預留格（reels/、網新/）一律濾掉，舊版 Apps Script 回傳也一樣
const qFilled = (t) => { const i = t.indexOf('/'); return i > 0 && t.slice(i + 1).trim() !== ''; };
const cleanQ = (blocks) => (Array.isArray(blocks) ? blocks : []).slice(0, 48)
  .filter((b) => b && typeof b.t === 'string' && HHMM.test(b.t) && Array.isArray(b.items))
  .map((b) => ({ t: b.t, items: b.items.slice(0, 60).filter((i) => i && typeof i.text === 'string' && qFilled(i.text)).map((i) => ({ text: i.text.slice(0, 100) })) }))
  .filter((b) => b.items.length);
export async function readRdQ2359(env, date, page, fresh = false, opts = {}) {
  const key = `rd:q2359:${date}:${page}`, mem = rdMemOf(env);
  const useKv = opts.kv !== false && !!env.CACHE;
  if (!fresh) {
    const m = mem.get(key);
    if (m && Date.now() - m.at < RD_MEM_MS) return { blocks: m.rows };
    if (useKv) {
      try { const hit = await env.CACHE.get(key); if (hit) { const c = JSON.parse(hit); if (c && Array.isArray(c.blocks)) { mem.set(key, { at: Date.now(), rows: c.blocks }); return { blocks: c.blocks }; } } } catch { /* 快取壞掉就重讀 */ }
    }
  }
  const r = await forward(env, { action: 'q2359', date, page });
  if (!r.ok) return r;
  const blocks = cleanQ(r.data.blocks);
  mem.set(key, { at: Date.now(), rows: blocks });
  if (useKv) { try { await env.CACHE.put(key, JSON.stringify({ blocks }), { expirationTtl: 60 }); } catch { /* 寫不進去不影響 */ } }
  return { blocks };
}
// body：{ date, page, fresh? }
export async function rundownQ2359(request, env, body) {
  const b = body || {};
  if (!PAGES.includes(b.page) || typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || (b.fresh !== undefined && typeof b.fresh !== 'boolean')) return fail(request, env, 'bad_request');
  if (!rundownReady(env)) return fail(request, env, 'rundown_off');
  const r = await readRdQ2359(env, b.date, b.page, !!b.fresh, { kv: false });
  if (!r.blocks) return fail(request, env, r.code, r.code === 'rundown_noread' ? NOQ : r.error);
  return ok(request, env, { blocks: r.blocks }, { 'cache-control': 'no-store' });
}

// 管理頁（已通過管理憑證）
export async function adminRundown(request, env, path) {
  if (path === '/admin/rundown' && request.method === 'GET') { const state = rundownState(env); return ok(request, env, { configured: state === 'ok', state }); }
  if (path === '/admin/rundown/ping' && request.method === 'POST') {
    if (!rundownReady(env)) return fail(request, env, 'rundown_off');
    const r = await forward(env, { action: 'ping' });
    if (!r.ok) return fail(request, env, r.code, r.error);
    return ok(request, env, { title: String(r.data.title || ''), sheets: Array.isArray(r.data.sheets) ? r.data.sheets.slice(0, 6).map(String) : [] });
  }
  if (path === '/admin/fb/rd-grid') {
    if (request.method === 'GET') return ok(request, env, await readRange(env));
    if (request.method === 'POST') {
      const b = await request.json().catch(() => null);
      if (!validRange(b)) return fail(request, env, 'bad_request', '時間要是 HH:MM，而且開始要早於結束。');
      if (!env.DB) return fail(request, env, 'bad_request', '後端沒有綁定資料庫。');
      return ok(request, env, await saveRange(env, b));
    }
  }
  return null;
}
