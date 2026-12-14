// 排程發布列表共享快取（2026-12-09 使用者選定方案 B）
//   ① 列表快照 fb_list_cache：同一粉專同一分頁（已排程／已發佈）同一游標，5 分鐘內所有人共用一份臉書回應（2026-12-14 由 60 秒放寬）；
//      過期時只有搶到鎖的那個人重讀臉書，其他人先拿舊快照。按「刷新」（fresh）一律重讀；本工具發文、改時間、刪除後清掉該粉專快照。
//      快照只存臉書原始回應（輕量欄位，不含 attachments），留言狀態、Reels 補判每次照舊從 D1／計時器算，不會跟著舊。
//   ② 類型 fb_post_kind：貼文 ID → attachments 的 media_type／type／影片 ID。查到就永久用（類型發出後不會變）；
//      新貼文每 5 則用 ?ids= 補查一次，臉書碼 1 就拆成單則；單則仍失敗改讀 status_type（added_video 等），
//      並把貼文 ID 記到錯誤紀錄（fb_code_1），方便回 Business Suite 看是哪一則。
//      沒附件（可能是處理中的影片）或改用 status_type 的結果只算暫時，10 分鐘後再查。
import { graph, GraphError } from './graph.js';
import { logEvent } from '../core/logs.js';

// 2026-12-14 降低臉書 App 呼叫量：快照共用 60 秒 → 5 分鐘；按「刷新」也先看快照有多新，20 秒內有人讀過就直接給（避免多人連按各打一次）。
//   本工具發文、改時間、取消、刪除仍會清掉該粉專快照（dropLists），所以自己的操作馬上看得到；Business Suite 等外部變動最慢 5 分鐘進來，要立刻看請按刷新（超過 20 秒就會重讀）
export const LIST_TTL_MS = 5 * 60 * 1000;
export const FRESH_MIN_MS = 20 * 1000;
export const LIST_LOCK_MS = 15 * 1000;
export const KIND_RETRY_MS = 10 * 60 * 1000;
export const KIND_GROUP = 5;
const KIND_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const SNAP_KEEP_MS = 60 * 60 * 1000;
export const KIND_FIELD = 'attachments{media_type,type,target{id}}';
export const TABS = ['scheduled', 'published'];

const ready = new WeakSet();
async function ensure(env) {
  if (ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_list_cache (page TEXT NOT NULL, tab TEXT NOT NULL, cursor TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, lock_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (page, tab, cursor))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_post_kind (id TEXT PRIMARY KEY, media TEXT NOT NULL DEFAULT '', atype TEXT NOT NULL DEFAULT '', video_id TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL)")
  ]);
  ready.add(env.DB);
}

// ---- ① 列表快照 ----
// fetcher：真的去讀臉書（回臉書原始回應 { data, paging }）
export async function cachedList(env, page, tab, cursor, fresh, fetcher) {
  if (!env.DB) return fetcher();
  try { await ensure(env); } catch { return fetcher(); }
  const key = [page, tab, cursor || ''];
  const now = Date.now();
  let row = null;
  try { row = await env.DB.prepare('SELECT body, at, lock_until FROM fb_list_cache WHERE page = ? AND tab = ? AND cursor = ?').bind(...key).first(); } catch { row = null; }
  const old = row && row.body ? parse(row.body) : null;
  if (old && now - row.at < (fresh ? FRESH_MIN_MS : LIST_TTL_MS)) return old;
  if (!fresh && old) {
    // 過期：搶鎖，搶不到＝別人正在重讀 → 先給舊快照
    let got = true;
    try {
      const r = await env.DB.prepare('UPDATE fb_list_cache SET lock_until = ? WHERE page = ? AND tab = ? AND cursor = ? AND lock_until < ?').bind(now + LIST_LOCK_MS, ...key, now).run();
      got = !(r && r.meta && r.meta.changes === 0);
    } catch { got = true; }
    if (!got) return old;
  }
  let d;
  try { d = await fetcher(); } catch (e) {
    if (old) { try { await env.DB.prepare('UPDATE fb_list_cache SET lock_until = 0 WHERE page = ? AND tab = ? AND cursor = ?').bind(...key).run(); } catch { /* 鎖 15 秒後自己失效 */ } }
    if (!fresh && old) return old;   // 臉書暫時讀不到：先給舊的（刷新則照實報錯）
    throw e;
  }
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO fb_list_cache (page, tab, cursor, body, at, lock_until) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(page, tab, cursor) DO UPDATE SET body = excluded.body, at = excluded.at, lock_until = 0').bind(...key, JSON.stringify(d), Date.now()),
      env.DB.prepare('DELETE FROM fb_list_cache WHERE page = ? AND at < ?').bind(page, Date.now() - SNAP_KEEP_MS)
    ]);
  } catch { /* 記不了就下次再讀 */ }
  return d;
}
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// 本工具改了這個粉專的貼文（發文、排程、改時間、取消、刪除、影片發布）：清掉它的快照，下次讀一定是臉書最新
export async function dropLists(env, page) {
  if (!env.DB || !page) return;
  try { await ensure(env); await env.DB.prepare('DELETE FROM fb_list_cache WHERE page = ?').bind(String(page)).run(); } catch { /* 最慢 60 秒後自然更新 */ }
}

// ---- ② 類型 ----
// posts：臉書原始貼文（會就地補上 attachments，讓 kindOf／videoIdOf 照舊判斷）
export async function fillKinds(env, page, token, posts) {
  const list = (posts || []).filter((p) => p && /^[\d_]{1,64}$/.test(String(p.id || '')));
  if (!list.length || !env.DB) return posts;
  try { await ensure(env); } catch { return posts; }
  const ids = list.map((p) => String(p.id));
  const known = new Map();
  try {
    const r = await env.DB.prepare(`SELECT id, media, atype, video_id, ok, at FROM fb_post_kind WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
    for (const x of (r && r.results) || []) if (x.ok || Date.now() - x.at < KIND_RETRY_MS) known.set(String(x.id), x);
  } catch { /* 讀不到就全部重查 */ }
  const missing = ids.filter((id) => !known.has(id));
  const groups = [];
  for (let i = 0; i < missing.length; i += KIND_GROUP) groups.push(missing.slice(i, i + KIND_GROUP));
  const found = (await Promise.all(groups.map((g) => lookupGroup(env, page, token, g)))).flat();
  for (const x of found) known.set(x.id, x);
  if (found.length) {
    const now = Date.now();
    try {
      await env.DB.batch([
        ...found.map((x) => env.DB.prepare('INSERT INTO fb_post_kind (id, media, atype, video_id, ok, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET media = excluded.media, atype = excluded.atype, video_id = excluded.video_id, ok = excluded.ok, at = excluded.at').bind(x.id, x.media, x.atype, x.video_id, x.ok, now)),
        ...(Math.random() < 0.02 ? [env.DB.prepare('DELETE FROM fb_post_kind WHERE at < ?').bind(now - KIND_KEEP_MS)] : [])
      ]);
    } catch { /* 記不了下次再查 */ }
  }
  for (const p of list) {
    const x = known.get(String(p.id));
    if (!x || (!x.media && !x.atype)) continue;   // 沒資料：照舊看縮圖
    p.attachments = { data: [{ media_type: x.media, type: x.atype, ...(x.video_id ? { target: { id: x.video_id } } : {}) }] };
  }
  return posts;
}

const rowOf = (id, p, ok = 1) => {
  const a = p && p.attachments && Array.isArray(p.attachments.data) ? p.attachments.data[0] : null;
  const vid = a && a.target && a.target.id != null ? String(a.target.id) : '';
  // 沒附件可能是純文字，也可能是還在處理的影片 → 只算暫時
  return { id, media: a ? String(a.media_type || '') : '', atype: a ? String(a.type || '') : '', video_id: /^\d{1,30}$/.test(vid) ? vid : '', ok: a ? ok : 0 };
};

async function lookupGroup(env, page, token, ids) {
  try {
    const d = await graph(env, 'GET', '/', { ids: ids.join(','), fields: KIND_FIELD }, token);
    return await fillEmptyByStatus(env, page, token, ids.map((id) => rowOf(id, d && d[id])));
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    if (ids.length > 1 && e.code === 1) return (await Promise.all(ids.map((id) => lookupGroup(env, page, token, [id])))).flat();
    if (ids.length > 1) return ids.map((id) => ({ id, media: '', atype: '', video_id: '', ok: 0 }));   // 其他錯誤：這批暫時不判，10 分鐘後再查
    const id = ids[0];
    if (e.code === 1) { try { await logEvent(env, 'fbpost', 'fb_code_1', page, (String(e.raw || '').slice(0, 200) + ' @ 類型 ' + id)); } catch { /* 記不了不影響 */ } }
    return [await byStatusType(env, token, id)];
  }
}

// 查得到但附件是空的（2026-12-09 使用者回報：排程列表的影片全被標成相片；碼 1 已不再出現，原本只在碼 1 才讀 status_type 的備援根本沒機會跑）：
// 推論（未證實）：排程中的貼文讀不到 attachments，kindOf 就退回「有縮圖＝相片」。這裡對附件空的貼文逐則再讀 status_type；
// 仍判不出來的把當時看到的值記進錯誤紀錄（fb_kind_empty，每批最多 3 則），下一步才有證據判斷根因
const EMPTY_LOG_MAX = 3;
async function fillEmptyByStatus(env, page, token, rows) {
  const empty = rows.filter((r) => !r.media && !r.atype);
  if (!empty.length) return rows;
  const byId = new Map((await Promise.all(empty.map((r) => byStatusType(env, token, r.id)))).map((r) => [r.id, r]));
  let logged = 0;
  const out = [];
  for (const r of rows) {
    const s = byId.get(r.id);
    if (!s) { out.push(r); continue; }
    if (s.media) { out.push({ id: r.id, media: s.media, atype: '', video_id: '', ok: 0 }); continue; }
    if (logged < EMPTY_LOG_MAX) {
      logged++;
      try { await logEvent(env, 'fbpost', 'fb_kind_empty', page, 'attachments 空、status_type=' + (s.status || '（讀不到）') + ' @ 類型 ' + r.id); } catch { /* 記不了不影響 */ }
    }
    out.push(r);
  }
  return out;
}

// 單則 attachments 讀不到：改讀 status_type（Page Feed 參考頁：added_photos、added_video、mobile_status_update…）
const STATUS_MEDIA = { added_video: 'video', added_photos: 'photo', mobile_status_update: '' };
async function byStatusType(env, token, id) {
  try {
    const p = await graph(env, 'GET', '/' + id, { fields: 'status_type' }, token);
    const media = Object.prototype.hasOwnProperty.call(STATUS_MEDIA, p && p.status_type) ? STATUS_MEDIA[p.status_type] : '';
    return { id, media, atype: '', video_id: '', ok: 0, status: p && p.status_type ? String(p.status_type).slice(0, 40) : '' };
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    return { id, media: '', atype: '', video_id: '', ok: 0, status: '' };
  }
}
