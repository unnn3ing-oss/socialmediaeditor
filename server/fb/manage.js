// 已排程／已發佈列表，改時間、取消、刪除（一律以臉書為準，按刷新才查）
import { graph } from './graph.js';
import { pageTokens } from './pages.js';
import { timeOk } from './post.js';
import { retimeTimer, cancelTimer, timerStatus } from './timer.js';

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
const KIND_FIELD = 'attachments{media_type,type}';
async function readList(env, path, fields, after, token) {
  const q = { limit: 50, after: after || undefined };
  try { return await graph(env, 'GET', path, { ...q, fields: fields + ',' + KIND_FIELD }, token); }
  catch (e) { if (!e || e.code !== 100) throw e; return graph(env, 'GET', path, { ...q, fields }, token); }
}
export function kindOf(p) {
  const a = p && p.attachments && Array.isArray(p.attachments.data) ? p.attachments.data[0] : null;
  const t = a ? String(a.media_type || a.type || '').toLowerCase() : '';
  if (t.includes('video')) return 'video';
  if (t.includes('photo') || t.includes('album')) return 'photo';
  return p && p.full_picture ? 'photo' : 'text';
}

// after：翻頁游標；回 { items, next }（路由依 v=2 決定要不要包起來，舊前端收陣列）
export async function listScheduled(env, page, token, after) {
  const d = await readList(env, '/' + page + '/scheduled_posts', 'id,message,scheduled_publish_time,full_picture,created_time', after, token);
  const out = [];
  for (const p of d.data || []) {
    const at = toSec(p.scheduled_publish_time);
    const x = {};
    const comment = await commentState(env, String(p.id), at ? { at } : null, x);
    out.push({ id: String(p.id), message: p.message || '', at, picture: p.full_picture || null, kind: kindOf(p), comment, ...(x.aid ? { aid: x.aid } : {}) });
  }
  return { items: out, next: nextOf(d) };
}

export async function listPublished(env, page, token, after) {
  const d = await readList(env, '/' + page + '/published_posts', 'id,message,created_time,full_picture,permalink_url', after, token);
  const items = [];
  for (const p of d.data || []) {
    items.push({ id: String(p.id), message: p.message || '', time: p.created_time || null, picture: p.full_picture || null, kind: kindOf(p), url: p.permalink_url || null, comment: await commentState(env, String(p.id), { published: true }) });
  }
  return { items, next: nextOf(d) };
}

export async function reschedule(env, id, token, at) {
  await graph(env, 'POST', '/' + id, { scheduled_publish_time: at }, token);
  // 臉書已改成功；計時器出錯不影響結果（到點時會依臉書上的時間自行校正）
  if (env.FB_TIMER) { try { await retimeTimer(env, id, at); } catch { /* 忽略 */ } }
}

export async function removePost(env, id, token) {
  await graph(env, 'DELETE', '/' + id, {}, token);
  if (env.FB_TIMER) { try { await cancelTimer(env, id); } catch { /* 到點時查不到貼文會自行取消 */ } }
}

export { timeOk };
