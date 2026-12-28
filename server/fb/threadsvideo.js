// 影片發布 → Threads。官方文件（developers.facebook.com/docs/threads/posts，2026-12-28 核對）：
//   影片只能給公開網址 video_url；MOV／MP4、moov 在前、無 edit list、H.264／HEVC、AAC、最長 5 分鐘、最大 1GB；文字 500 字；每 24 小時 250 則。
//   我們的暫存（pubvideo.js）上限 300MB，所以這裡也是 300MB。
// 做法：暫存沒有整支影片就請瀏覽器分段上傳（chunk）；有了就排 'threads' 工作（threads.js step 的 video 分支）。
//   排程最多 23 小時：容器立即建立、讓 Threads 先抓完影片，時間到才發布。工作 ID 用 thv- 開頭，不進貼文排程清單。
import { ok, fail, readBody, selfBase } from '../core/http.js';
import { audit } from '../core/staff.js';
import { armJob, cancelJob, jobStatus, jobDetail } from './jobs.js';
import { listAccounts, threadsLen, TH_MAX_TEXT } from './threads.js';
import { keepChunk, fullVideo, videoUrl, holdVideo, releaseVideo, IGV_MAX } from '../core/pubvideo.js';
import { validUploadId } from './video.js';

export const TH_VIDEO_SEC = 300;
const CHUNK = 16 * 1024 * 1024;
const MAX_LEAD = 23 * 3600, MIN_LEAD = 300;
const ID_RE = /^thv-\d{1,30}-[0-9a-f]{12}$/;

async function jobIdOf(ref, account) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ref + '|' + account)));
  return 'thv-' + account + '-' + [...h.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function problem(b) {
  if (!b || !validUploadId(b.ref) || !/^\d{1,30}$/.test(String(b.account || '')) || !Number.isInteger(b.size) || b.size < 1) return '資料不完整。';
  if (b.size > IGV_MAX) return 'Threads 影片目前最大 300MB。';
  if (Number.isFinite(b.duration) && b.duration > TH_VIDEO_SEC) return 'Threads 影片最長 5 分鐘。';
  if (typeof b.caption !== 'string' || !b.caption.trim()) return '沒有影片內文。';
  if (threadsLen(b.caption.trim()) > TH_MAX_TEXT) return 'Threads 內文最多 ' + TH_MAX_TEXT + ' 字（emoji 以位元組計）。';
  const now = Math.floor(Date.now() / 1000);
  if (b.at !== null && b.at !== undefined && !(Number.isInteger(b.at) && b.at >= now + MIN_LEAD && b.at <= now + MAX_LEAD)) return 'Threads 影片排程要在 5 分鐘後、23 小時內。';
  return '';
}

const LOG_DAYS = 7;
async function listThreadsVideoJobs(env) {
  const { results } = await env.DB.prepare("SELECT post, at FROM fb_audit WHERE action IN ('threads_schedule', 'threads_publish') AND detail LIKE '%kind=video%' AND at > ? ORDER BY at DESC LIMIT 100")
    .bind(Date.now() - LOG_DAYS * 86400000).all().catch(() => ({ results: [] }));   // 還沒有任何操作紀錄（表不存在）
  const sent = new Map((results || []).filter((r) => ID_RE.test(r.post)).map((r) => [r.post, r.at]));
  const accounts = new Map((await listAccounts(env)).map((a) => [a.id, a]));
  const now = Math.floor(Date.now() / 1000);
  const list = await Promise.all([...sent].map(async ([id, at]) => {
    const j = await jobDetail(env, id).catch(() => null);
    const P = j && j.payload;
    if (!P || !P.video) return null;
    const state = j.status === 'done' ? 'published' : j.status === 'failed' ? 'failed' : j.status === 'canceled' ? 'canceled' : P.pubAt > now ? 'scheduled' : 'processing';
    const short = accounts.get(P.account)?.short || P.username || P.account;
    return { uploadId: P.video.ref, page: 'th:' + P.account, pageName: short + ' Threads', kind: 'threads', state, at: P.pubAt ?? null,
      name: P.video.name || '', size: P.video.size || 0, title: P.title || '', created: P.video.created || at,
      error: j.status === 'failed' ? String(j.error || '').slice(0, 200) : '', permalink: j.result?.permalink || '' };
  }));
  return list.filter(Boolean);
}

export function registerThreadsVideo(route) {
  const json = async (request) => { const buf = await readBody(request, 16384); if (!buf) return null; try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; } };

  route('GET', /^\/fb\/threads\/video\/accounts$/, async (request, env) => {
    const l = (await listAccounts(env)).filter((a) => a.show && !a.broken);
    return ok(request, env, l.map((a) => ({ id: a.id, short: a.short, username: a.username, rd: a.rd })), { 'cache-control': 'no-store' });
  }, 'vview');

  route('POST', /^\/fb\/threads\/video\/start$/, async (request, env, ctx, m, me) => {
    const b = await json(request);
    const why = problem(b);
    if (why) return fail(request, env, 'bad_request', why);
    const account = String(b.account);
    const acc = (await listAccounts(env)).find((a) => a.id === account);
    if (!acc || acc.broken) return fail(request, env, 'bad_request', 'Threads 帳號無法使用，請管理者回管理頁重新連結。');
    const jobId = await jobIdOf(b.ref, account);
    const old = await jobStatus(env, jobId);
    if (['pending', 'running', 'done'].includes(old.status)) return ok(request, env, { jobId });
    const got = await fullVideo(env, b.ref, b.size);
    if (!got) return ok(request, env, { need: true, chunk: CHUNK });
    await holdVideo(env, b.ref, jobId);
    const at = b.at ?? null, text = b.caption.trim();
    await armJob(env, jobId, { kind: 'threads', at: Math.floor(Date.now() / 1000), payload: {
      ...(at ? { pubAt: at } : {}), account, username: acc.username, text, images: [], replies: [], by: me.who && me.who.uid, kind: 'video',
      title: (text.split('\n').map((l) => l.trim()).find(Boolean) || '').slice(0, 40), video: { url: videoUrl(selfBase(request), got.tok), ref: b.ref, maxAt: Math.floor(Date.now() / 1000) + MAX_LEAD, name: String(b.name || '').slice(0, 200), size: b.size, created: Date.now() }
    } });
    await audit(env, me.who, at ? 'threads_schedule' : 'threads_publish', account, jobId, at ? 'at=' + at + ' kind=video' : 'kind=video');
    return ok(request, env, { jobId });
  }, 'vpost');

  route('POST', /^\/fb\/threads\/video\/chunk$/, async (request, env) => {
    const q = new URL(request.url).searchParams;
    const ref = q.get('u') || '', start = Number(q.get('start'));
    if (!validUploadId(ref) || !Number.isSafeInteger(start) || start < 0) return fail(request, env, 'bad_request');
    const buf = await readBody(request, CHUNK);
    if (!buf || !buf.length) return fail(request, env, 'bad_request');
    if (!(await keepChunk(env, ref, start, buf))) return fail(request, env, 'bad_request', '影片暫存失敗（超過 300MB 或儲存空間不可用）。');
    return ok(request, env, { next: start + buf.length });
  }, 'vpost');

  // 送出紀錄（影片發布）：最近 7 天這個工具送的 Threads 影片；uploadId 和臉書、IG 同一支影片共用
  route('GET', /^\/fb\/threads\/video\/jobs$/, async (request, env) => ok(request, env, await listThreadsVideoJobs(env), { 'cache-control': 'no-store' }), 'vview');

  route('GET', /^\/fb\/threads\/video\/status$/, async (request, env) => {
    const ids = String(new URL(request.url).searchParams.get('ids') || '').split(',').filter((x) => ID_RE.test(x)).slice(0, 20);
    const out = {};
    for (const id of ids) out[id] = await jobStatus(env, id).catch(() => ({ status: 'unknown' }));
    return ok(request, env, out);
  }, 'vview');

  route('POST', /^\/fb\/threads\/video\/cancel$/, async (request, env, ctx, m, me) => {
    const b = await json(request);
    if (!b || !ID_RE.test(String(b.jobId || ''))) return fail(request, env, 'bad_request');
    const job = await jobDetail(env, b.jobId);
    if (!['pending', 'running'].includes(job.status)) return fail(request, env, 'bad_request', '這則已經發布或取消。');
    await cancelJob(env, b.jobId);
    if (job.payload?.video) await releaseVideo(env, job.payload.video.ref, b.jobId);
    await audit(env, me.who, 'delete', job.payload?.account || '', b.jobId, 'threads');
    return ok(request, env, { canceled: true });
  }, 'vpost');
}
