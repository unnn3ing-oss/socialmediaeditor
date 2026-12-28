// 實驗功能「平行上傳（臉書自己抓檔）」（2026-12-28）：瀏覽器把影片分成 16MB 多段同時傳到 R2，
//   傳完且送出後，後端給臉書 file_url（/pubv）讓臉書自己抓，不經 Worker 一段段轉送。
//   橫式：POST /{page}/videos file_url（Graph API Page Videos reference）；Reels：video_reels start → rupload header file_url。
//   臉書「明確拒絕」→ 該粉專自動改回原本的分段上傳；結果不明（連不上、5xx）→ 待確認，不自動重送（避免重複發布）。
//   開關存 D1 fb_settings k='direct_opts'（格式同影片串流實驗），預設關。R2 暫存代號 'direct:'+uploadId（和 IG 的暫存分開，互不刪）。
import { keepChunk, fullVideo, videoUrl, dropVideo } from '../core/pubvideo.js';
import { GraphError, graph, graphVideo } from './graph.js';
import { pageTokens } from './pages.js';
import { videoOpts, streamApplies } from './videostream.js';
import { rows, update, result, finishReady, openSession, errText, ruploadError } from './video.js';
import { logEvent } from '../core/logs.js';

export const DIRECT_KEY = 'direct_opts';
export const DIRECT_PART = 16 * 1024 * 1024;
export const DIRECT_MAX = 60 * DIRECT_PART;             // /pubv 最多串 60 段（960MB）；更大走原本流程
export const DIRECT_BUDGET = 5 * 1024 * 1024 * 1024;    // R2 暫存總量超過就走原本流程（免費 10GB-month）
const ref = (uploadId) => 'direct:' + uploadId;

async function stagedBytes(env) {
  let total = 0, cursor;
  do {
    const l = await env.FILES.list({ prefix: 'tmp/igv/', cursor, limit: 1000 });
    for (const o of l.objects) total += o.size;
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  return total;
}
export async function directAllowed(env, uid, size, origin) {
  if (!env.FILES || !env.SESSION_SECRET || !origin || size > DIRECT_MAX) return false;
  try {
    if (!streamApplies(await videoOpts(env, DIRECT_KEY), uid)) return false;
    return (await stagedBytes(env)) + size <= DIRECT_BUDGET;
  } catch { return false; }
}

const waiting = async (env, uploadId) => (await rows(env, uploadId)).filter((r) => r.direct && r.state === 'uploading');

export async function putPart(env, uploadId, start, request) {
  const list = await waiting(env, uploadId);
  if (!list.length) return { error: 'not_found' };
  const size = list[0].size;
  const length = Number(request.headers.get('content-length'));
  if (!request.body || start % DIRECT_PART || start >= size || length !== Math.min(DIRECT_PART, size - start)) return { error: 'bad_request' };
  // 串流直接寫進 R2：不讀進 Worker 記憶體
  if (!(await keepChunk(env, ref(uploadId), start, { body: request.body, length }, null, DIRECT_MAX))) return { error: 'busy' };
  // 有進度就更新時間（超過 6 小時沒進度的已送出工作會被結掉）
  await env.DB.prepare("UPDATE fb_video_jobs SET updated = ? WHERE upload_id = ? AND state = 'uploading'").bind(Date.now(), uploadId).run();
  return { ok: true };
}

export async function partsDone(env, uploadId, who) {
  const list = await waiting(env, uploadId);
  if (list.length) {
    if (!(await fullVideo(env, ref(uploadId), list[0].size, DIRECT_MAX))) return { error: 'bad_request', message: '影片暫存不完整' };
    for (const r of list) await update(env, r, { state: 'uploaded', next_start: r.size, next_end: r.size });
  }
  await finishReady(env, uploadId, who);
  return result(env, uploadId);
}

// 改回原本的分段上傳（臉書拒絕抓檔，或瀏覽器傳分段失敗）
export async function fallback(env, r, token, reason) {
  console.warn('fb video direct fallback', { upload: r.upload_id.slice(0, 8), page: r.page, size: r.size, reason });
  try { await logEvent(env, 'fbvideo', 'direct_fallback', r.page, reason.slice(0, 300), { ptype: r.kind === 'reel' ? 'reels' : 'video' }); }
  catch { /* 紀錄失敗不影響改走原本流程 */ }
  try {
    const fields = await openSession(env, r.kind, r.page, r.size, token);
    await update(env, r, { ...fields, direct: '', state: 'uploading', sent: r.sent, error: '' });
  } catch (e) {
    await update(env, r, { direct: '', state: 'failed', error: errText(e) });
  }
}
export async function abortDirect(env, uploadId) {
  const list = await waiting(env, uploadId);
  if (!list.length) return { error: 'not_found' };
  const tokens = await pageTokens(env);
  for (const r of list) {
    const t = tokens.get(r.page);
    if (t) await fallback(env, r, t.token, '瀏覽器上傳分段失敗');
    else await update(env, r, { direct: '', state: 'failed', error: '找不到這個粉專（token 沒有管理權限）' });
  }
  await releaseDirect(env, uploadId);
  return result(env, uploadId);
}

async function fileUrl(env, r) {
  const got = await fullVideo(env, ref(r.upload_id), r.size, DIRECT_MAX);
  if (!got) throw new GraphError(-1, '影片暫存不完整', 0);
  return videoUrl(r.direct, got.tok);   // r.direct＝開工時的後端網址
}
// 橫式：一次呼叫就建立影片（排程／草稿欄位同分段上傳的 finish）
export async function publishVideoByUrl(env, r, token, fields) {
  const fd = new FormData();
  fd.set('file_url', await fileUrl(env, r));
  for (const [k, v] of Object.entries(fields)) fd.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  const d = await graphVideo(env, 'POST', '/' + r.page + '/videos', fd, token);
  if (!d || !d.id) throw new GraphError(-1, '臉書沒有回傳影片編號', 200, undefined, true);
  await update(env, r, { video_id: String(d.id) });
}
// Reels：開工作階段並叫臉書來抓；之後照原本的 finish
export async function loadReelByUrl(env, r, token) {
  const url = await fileUrl(env, r);
  const s = await openSession(env, 'reel', r.page, r.size, token);
  let res, data;
  try {
    res = await fetch(s.upload_url, { method: 'POST', headers: { Authorization: 'OAuth ' + token, file_url: url }, signal: AbortSignal.timeout(180000) });
    data = await res.json().catch(() => null);
  } catch { throw new GraphError(-1, '連不上臉書', 0, undefined, true); }
  if (!res.ok || !data || data.error || data.success === false) throw ruploadError(res.status, data);
  await update(env, r, { video_id: s.video_id, upload_url: s.upload_url });
}

// 臉書抓完（或那個粉專不會再用到）就刪暫存；漏掉的由每天的 cron 清
const GIVEN_UP = ['failed', 'stopped', 'canceled'];
export async function releaseDirect(env, uploadId) {
  const list = await rows(env, uploadId);
  if (list.some((r) => r.direct && !r.fetched && !GIVEN_UP.includes(r.state))) return;
  await dropVideo(env, ref(uploadId));
}
export async function checkFetched(env, uploadId) {
  const list = (await rows(env, uploadId)).filter((r) => r.direct && !r.fetched && r.video_id && ['processing', 'scheduled', 'published', 'draft'].includes(r.state));
  if (!list.length) return;
  const tokens = await pageTokens(env);
  for (const r of list) {
    const t = tokens.get(r.page);
    if (!t) continue;
    try {
      const s = (await graph(env, 'GET', '/' + r.video_id, { fields: 'status' }, t.token))?.status;
      if (s?.uploading_phase?.status === 'complete' || s?.video_status === 'ready') await update(env, r, { fetched: 1 });
    } catch (e) { if (!(e instanceof GraphError)) throw e; /* 下次再查 */ }
  }
  await releaseDirect(env, uploadId);
}
