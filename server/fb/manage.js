// 已排程／已發佈列表，改時間、取消、刪除（一律以臉書為準，按刷新才查）
import { graph, GraphError } from './graph.js';
import { pageTokens } from './pages.js';
import { timeOk } from './post.js';
import { retimeTimer, cancelTimer, timerStatus } from './timer.js';
import { setNotice } from './notices.js';
import { cachedList, fillKinds } from './listcache.js';
import { logEvent } from '../core/logs.js';

const toSec = (v) => (typeof v === 'number' ? v : Number.isFinite(Date.parse(v)) ? Math.floor(Date.parse(v) / 1000) : null);

// 粉專必須是 token 管得到的；不是回 null
export async function pageToken(env, pageId) {
  if (typeof pageId !== 'string' || !/^\d{1,30}$/.test(pageId)) return null;
  const p = (await pageTokens(env)).get(pageId);
  return p ? p.token : null;
}

// sync：順便校正計時器（已排程帶 { at }、已發佈帶 { published: true }），不另打臉書
// 文章 ID（給排程發布左欄 RD 對帳）：第 1 則留言的文章網址最後一段數字
const AID_RE = /https?:\/\/[^\s]*?\/(\d{5,})(?:[?#/\s]|$)/;
export const aidOf = (d) => { const m = d && Array.isArray(d.items) && d.items[0] && AID_RE.exec(String(d.items[0].message || '')); return m ? m[1] : null; };
async function commentState(env, id, sync = null, out = null) {
  if (!env.FB_TIMER) return 'none';
  try {
    const d = await timerStatus(env, id, sync);
    if (out) out.aid = aidOf(d);
    // 失敗累計 ≥2 次或已失敗：回物件（前端紅字＋「重新留言」）；其他照舊回狀態字串
    if (d && d.alert) return { status: d.status || 'pending', alert: true, seq: d.alert.seq, error: d.alert.error, failed: d.alert.failed };
    // 第 1 則留言移除預覽（實驗功能）結果：tried｜failed
    const h = d && Array.isArray(d.items) ? d.items.find((x) => x && x.np && x.preview) : null;
    if (h) return { status: (d && d.status) || 'none', preview: h.preview };
    return (d && d.status) || 'none';
  } catch { return 'none'; }
}

const nextOf = (d) => (d.paging && d.paging.next && d.paging.cursors ? d.paging.cursors.after || null : null);

// 類型（2026-12-01）：影片也有縮圖，只看 full_picture 會把影片標成相片 → 看 attachments 的 media_type。
// 2026-12-09 改：列表本身不帶 attachments（新聞粉專 /scheduled_posts 帶了連 10 則都碼 1），類型改由 listcache.js 的 fillKinds 補
//   （D1 永久記住，新貼文每 5 則用 ?ids= 補查）；列表快照 60 秒共用（cachedList）
// 每批 25 則（2026-12-08 使用者指定）；仍遇碼 1 再改 10 則重讀（翻頁游標照常），還失敗就照原錯誤回
export const LIST_LIMITS = [25, 10];
// 2026-12-13 新站首次遇到：25、10 都碼 1（新站 D1 沒有舊快照可以先給，錯誤直接露出來）。
//   最後一招：只讀 id 與排程時間（lean），message／縮圖／建立時間改用 ?ids= 小批補，補不到的只留空，列表照常出來
async function readList(env, path, fields, after, token, lean = '') {
  for (let i = 0; ; i++) {
    try { return await graph(env, 'GET', path, { limit: LIST_LIMITS[i], after: after || undefined, fields }, token); }
    catch (e) {
      if (!e || e.code !== 1) throw e;
      if (i < LIST_LIMITS.length - 1) continue;
      if (!lean) throw e;
      // 2026-12-14：新聞粉專 lean 10 則仍碼 1（D1 沒有 fb_list_lean 紀錄＝lean 也失敗）→ lean 再逐級縮小 10 → 5 → 2 → 1
      for (let j = 0; ; j++) {
        try {
          const d = await graph(env, 'GET', path, { limit: LEAN_LIMITS[j], after: after || undefined, fields: lean }, token);
          return { ...d, lean: true };
        } catch (e2) {
          if (!e2 || e2.code !== 1 || j >= LEAN_LIMITS.length - 1) throw e2;
        }
      }
    }
  }
}
export const LEAN_LIMITS = [10, 5, 2, 1];
const LEAN_GROUP = 10;
// 補 lean 列表缺的欄位：10 則一批，碼 1 拆成單則，單則仍失敗就留空
async function enrichPosts(env, token, posts) {
  const ids = posts.map((p) => String(p && p.id)).filter((id) => /^[\d_]{1,64}$/.test(id));
  const got = new Map();
  const look = async (group) => {
    try {
      const d = await graph(env, 'GET', '/', { ids: group.join(','), fields: 'message,full_picture,created_time' }, token);
      for (const id of group) if (d && d[id]) got.set(id, d[id]);
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      if (group.length > 1 && e.code === 1) await Promise.all(group.map((id) => look([id])));
    }
  };
  const groups = [];
  for (let i = 0; i < ids.length; i += LEAN_GROUP) groups.push(ids.slice(i, i + LEAN_GROUP));
  await Promise.all(groups.map(look));
  for (const p of posts) { const x = got.get(String(p.id)); if (x) { p.message = x.message; p.full_picture = x.full_picture; p.created_time = x.created_time; } }
  return posts;
}
// 讀一批：先看共享快照，再補類型（tab＝scheduled／published／drafts）
async function readTab(env, page, tab, path, fields, after, token, fresh, lean = '') {
  const d = await cachedList(env, page, tab, after, fresh, async () => {
    const r = await readList(env, path, fields, after, token, lean);
    if (r && r.lean) {
      try { await logEvent(env, 'fbpost', 'fb_list_lean', page, '完整欄位碼 1，改用精簡欄位（' + tab + '）'); } catch { /* 記不了不影響 */ }
      await enrichPosts(env, token, Array.isArray(r.data) ? r.data : []);
    }
    return r;
  });
  const data = (d && Array.isArray(d.data) ? d.data : []).map((p) => ({ ...p }));
  await fillKinds(env, page, token, data);
  return { ...d, data };
}
// Reels（2026-12-05，推論：文件沒寫 Reels 的 attachments 樣子）：type 含 reel，或 permalink 含 /reel/ → reel；
// 其他影片再用本工具上傳紀錄（fb_video_jobs.kind）補判（refineReels）
export function kindOf(p) {
  const a = p && p.attachments && Array.isArray(p.attachments.data) ? p.attachments.data[0] : null;
  const t = a ? String(a.media_type || '').toLowerCase() + ' ' + String(a.type || '').toLowerCase() : '';
  const reelUrl = p && typeof p.permalink_url === 'string' && /\/reels?\//.test(p.permalink_url);
  if (t.includes('reel') || (reelUrl && (t.includes('video') || !a))) return 'reel';
  if (t.includes('video')) return 'video';
  if (t.includes('photo') || t.includes('album')) return 'photo';
  return p && p.full_picture ? 'photo' : 'text';
}
// 影片 ID（attachments.target.id）；不是影片或讀不到回 null
export function videoIdOf(p) {
  const a = p && p.attachments && Array.isArray(p.attachments.data) ? p.attachments.data[0] : null;
  const id = a && a.target && a.target.id != null ? String(a.target.id) : '';
  return /^\d{1,30}$/.test(id) ? id : null;
}
// 本工具上傳過的直式影片：fb_video_jobs.kind='reel' → 標 Reels（一次查一批；表不存在或出錯就照原判斷）
export async function refineReels(env, items) {
  const ids = [...new Set(items.filter((x) => x.kind === 'video' && x.videoId).map((x) => x.videoId))];
  if (!ids.length || !env.DB) return items;
  try {
    const r = await env.DB.prepare(`SELECT video_id FROM fb_video_jobs WHERE kind = 'reel' AND video_id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
    const reels = new Set(((r && r.results) || []).map((x) => String(x.video_id)));
    for (const x of items) if (x.kind === 'video' && reels.has(x.videoId)) x.kind = 'reel';
  } catch { /* 沒有影片表＝沒用過影片發布 */ }
  return items;
}
const vidOf = (p, kind) => { const v = kind === 'video' || kind === 'reel' ? videoIdOf(p) : null; return v ? { videoId: v } : {}; };

// after：翻頁游標；回 { items, next }（路由依 v=2 決定要不要包起來，舊前端收陣列）
export async function listScheduled(env, page, token, after, fresh = false) {
  const d = await readTab(env, page, 'scheduled', '/' + page + '/scheduled_posts', 'id,message,scheduled_publish_time,full_picture,created_time', after, token, fresh, 'id,scheduled_publish_time');
  const out = [];
  for (const p of d.data || []) {
    const at = toSec(p.scheduled_publish_time);
    const x = {};
    const comment = await commentState(env, String(p.id), at ? { at } : null, x);
    const kind = kindOf(p);
    out.push({ id: String(p.id), message: p.message || '', at, picture: p.full_picture || null, kind, ...vidOf(p, kind), comment, ...(x.aid ? { aid: x.aid } : {}) });
  }
  return { items: await refineReels(env, out), next: nextOf(d) };
}

export async function listPublished(env, page, token, after, fresh = false) {
  const d = await readTab(env, page, 'published', '/' + page + '/published_posts', 'id,message,created_time,full_picture,permalink_url', after, token, fresh);
  const items = [];
  for (const p of d.data || []) {
    const kind = kindOf(p);
    items.push({ id: String(p.id), message: p.message || '', time: p.created_time || null, picture: p.full_picture || null, kind, ...vidOf(p, kind), url: p.permalink_url || null, comment: await commentState(env, String(p.id), { published: true }) });
  }
  return { items: await refineReels(env, items), next: nextOf(d) };
}

// 草稿＝粉專的未發布貼文（2026-12-08 使用者確認）：/feed 會回已發布與未發布，用 is_published 分（Graph API Page Feed 參考頁摘要；
//   完整頁面讀不到，Meta Business Suite 存的草稿是否算在內未確認，要用真的粉專驗證）；有排程時間的屬於已排程，不列
export async function listDrafts(env, page, token, after, fresh = false) {
  const d = await readTab(env, page, 'drafts', '/' + page + '/feed', 'id,message,created_time,full_picture,is_published,scheduled_publish_time', after, token, fresh);
  const items = [];
  for (const p of d.data || []) {
    if (p.is_published !== false || p.scheduled_publish_time) continue;
    const kind = kindOf(p);
    items.push({ id: String(p.id), message: p.message || '', time: p.created_time || null, picture: p.full_picture || null, kind, ...vidOf(p, kind) });
  }
  return { items: await refineReels(env, items), next: nextOf(d) };
}

export async function reschedule(env, id, token, at) {
  await graph(env, 'POST', '/' + id, { scheduled_publish_time: at }, token);
  // 臉書已改成功；計時器出錯不影響結果（到點時會依臉書上的時間自行校正）
  if (env.FB_TIMER) { try { await retimeTimer(env, id, at); } catch { /* 忽略 */ } }
}

export async function removePost(env, id, token) {
  await graph(env, 'DELETE', '/' + id, {}, token);
  try {
    if (env.FB_TIMER && (await cancelTimer(env, id))?.ok) return;
  } catch { /* 計時器無法取消時，先直接清掉通知 */ }
  try { await setNotice(env, { postId: id }, null, { canceled: true }); } catch { /* 臉書已完成刪除 */ }
}

export { timeOk };
