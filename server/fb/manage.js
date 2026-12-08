// 已排程／已發佈列表，改時間、取消、刪除（一律以臉書為準，按刷新才查）
import { graph } from './graph.js';
import { pageTokens } from './pages.js';
import { timeOk } from './post.js';
import { retimeTimer, cancelTimer, timerStatus } from './timer.js';
import { setNotice } from './notices.js';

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

// 類型（2026-12-01）：影片也有縮圖，只看 full_picture 會把影片標成相片 → 多讀 attachments 的 media_type。
// 臉書不接受這個欄位（錯誤碼 100）就用原本的欄位再讀一次，類型退回看縮圖。
const KIND_FIELD = 'attachments{media_type,type,target{id}}';
// 每批 25 則（2026-12-08 使用者指定：新聞粉專一次 50 則出現臉書碼 1，推論是 attachments 資料量太大）；
//   仍遇碼 1 再改 10 則重讀（翻頁游標照常），還失敗就照原錯誤回。前端一次讀一批、其餘背景慢慢讀
export const LIST_LIMITS = [25, 10];
// 2026-12-08 實測（錯誤紀錄 fb_code_1）：新聞粉專 /scheduled_posts 帶 attachments 連 10 則都回「Please reduce the amount of data」
//   → 再不帶 attachments 讀（類型退回看縮圖）。這個路徑 1 小時內直接不帶，免得每次先失敗兩次（記在這個 Worker 執行個體）
export const NO_KIND_MS = 60 * 60 * 1000;
const noKind = new Map();   // path → 到期時間
export const _resetNoKind = () => noKind.clear();
async function readList(env, path, fields, after, token) {
  const skipKind = (noKind.get(path) || 0) > Date.now();
  const steps = [...(skipKind ? [] : LIST_LIMITS.map((limit) => ({ limit, kind: true }))), ...LIST_LIMITS.map((limit) => ({ limit, kind: false }))];
  for (let i = 0; ; i++) {
    const { limit, kind } = steps[i];
    const q = { limit, after: after || undefined };
    try {
      if (!kind) return await graph(env, 'GET', path, { ...q, fields }, token);
      try { return await graph(env, 'GET', path, { ...q, fields: fields + ',' + KIND_FIELD }, token); }
      catch (e) { if (!e || e.code !== 100) throw e; return await graph(env, 'GET', path, { ...q, fields }, token); }
    } catch (e) {
      if (!e || e.code !== 1 || i === steps.length - 1) throw e;
      if (kind && !steps[i + 1].kind) noKind.set(path, Date.now() + NO_KIND_MS);
    }
  }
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
export async function listScheduled(env, page, token, after) {
  const d = await readList(env, '/' + page + '/scheduled_posts', 'id,message,scheduled_publish_time,full_picture,created_time', after, token);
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

export async function listPublished(env, page, token, after) {
  const d = await readList(env, '/' + page + '/published_posts', 'id,message,created_time,full_picture,permalink_url', after, token);
  const items = [];
  for (const p of d.data || []) {
    const kind = kindOf(p);
    items.push({ id: String(p.id), message: p.message || '', time: p.created_time || null, picture: p.full_picture || null, kind, ...vidOf(p, kind), url: p.permalink_url || null, comment: await commentState(env, String(p.id), { published: true }) });
  }
  return { items: await refineReels(env, items), next: nextOf(d) };
}

// 草稿＝粉專的未發布貼文（2026-12-08 使用者確認）：/feed 會回已發布與未發布，用 is_published 分（Graph API Page Feed 參考頁摘要；
//   完整頁面讀不到，Meta Business Suite 存的草稿是否算在內未確認，要用真的粉專驗證）；有排程時間的屬於已排程，不列
export async function listDrafts(env, page, token, after) {
  const d = await readList(env, '/' + page + '/feed', 'id,message,created_time,full_picture,is_published,scheduled_publish_time', after, token);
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
