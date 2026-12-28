// 影片發布（tools/fbvideo）：一支影片 × 一個粉專＝一筆工作（D1 fb_video_jobs）
//   橫式：graph-video /{page}/videos upload_phase=start → transfer（依臉書回的 offset）→ finish（帶 title、description、排程）
//   Reels：/{page}/video_reels upload_phase=start → 傳到 upload_url（rupload）→ finish（video_state PUBLISHED／SCHEDULED）
//   瀏覽器每段只送一次（/fb/video/chunk），這裡轉給「這段剛好是它下一段」的粉專；offset 不同的粉專之後自己追上。
//   「影片傳完」＋「使用者按送出」兩個都成立才 finish（誰後到誰觸發；用 D1 搶 finishing 狀態，不會 finish 兩次）。
//   發布方式：立即／排程／草稿（橫式 unpublished_content_type=DRAFT、Reels video_state=DRAFT；不排留言）／
//   橫式可加多文：確認原影片發布後，由計時器允許多文並發到各目標粉專；目標不排留言。
import { dropLists } from './listcache.js';
import { zhError } from './errzh.js';
import { graph, graphVideo, GraphError } from './graph.js';
import { pageTokens } from './pages.js';
import { armTimer, CROSS_WATCH_SEC, timerStatus } from './timer.js';
import { summaryOf, parseWarn } from './post.js';
import { audit } from '../core/staff.js';
import { logEvent } from '../core/logs.js';
import { fullVideo, videoUrl, keepChunk } from '../core/pubvideo.js';
import { DIRECT_PART, directAllowed, fallback, publishVideoByUrl, loadReelByUrl, releaseDirect, checkFetched } from './direct.js';

class StartError extends Error {}

export const MAX_CHUNK = 32 * 1024 * 1024;       // 一次轉送最多 32MB（Worker 請求上限 100MB、記憶體 128MB）
export const REEL_CHUNK = 8 * 1024 * 1024;       // Reels 分段下限（8MB：Worker 記憶體與執行時間較穩）
// Reels 分段依檔案大小（2026-12-08 使用者選定）：約切 8 段，每段 8～32MB、以 1MB 為單位。
//   推論：臉書退回都發生在分段交界（回成功但沒收下），分段少、交界少，退回機會就少；原因仍未查明
const MB = 1024 * 1024;
export const REEL_PARTS = 8;
export const reelChunk = (size) => Math.min(MAX_CHUNK, Math.max(REEL_CHUNK, Math.ceil((Number(size) || 0) / REEL_PARTS / MB) * MB));
export const MAX_SIZE = 10 * 1024 * 1024 * 1024; // 10GB（臉書粉專影片上限）
export const MIN_LEAD = 600;                      // 排程至少 10 分鐘後
export const MAX_LEAD = { video: 180 * 86400, reel: 29 * 86400 };   // 橫式 6 個月內（保守取 180 天）、Reels 29 天內
export const KEEP_DAYS = 7;
export const MAX_COMMENTS = 3;
const MAX_TITLE = 255;
const MAX_DESC = 63206;
export const KINDS = ['video', 'reel'];
// 終止狀態：不再上傳也不會 finish
const DONE = ['processing', 'scheduled', 'published', 'draft', 'failed', 'unknown', 'stopped', 'canceled'];
export const MAX_CROSS = 10;
const MAX_REWINDS_AT_OFFSET = 2;
// 每支上限＝分段數×2（每個交界最多退 2 次）＋4，至少 12（2026-12-08 錯誤紀錄：128MB 檔約一半分段被臉書退回前一段，傳到 104MB 時 12 次用完；
//   同一位置最多 2 次的限制已保證每次續傳都有前進，不會無限重試）
const MAX_REWINDS_PER_UPLOAD = 12;
export const maxRewinds = (size) => Math.max(MAX_REWINDS_PER_UPLOAD, Math.ceil((Number(size) || 0) / reelChunk(size)) * MAX_REWINDS_AT_OFFSET + 4);

const ready = new WeakSet();
async function ensure(env) {
  if (ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_video_jobs (upload_id TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, state TEXT NOT NULL, session_id TEXT NOT NULL DEFAULT '', video_id TEXT NOT NULL DEFAULT '', upload_url TEXT NOT NULL DEFAULT '', next_start INTEGER NOT NULL DEFAULT 0, next_end INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', at INTEGER, comments TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', cover_tries INTEGER NOT NULL DEFAULT 0, cover_error TEXT NOT NULL DEFAULT '', cover_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (upload_id, page))"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS fb_video_jobs_updated ON fb_video_jobs(updated)')
  ]);
  // 舊表（沒有封面欄位）補欄位；已有就略過
  // draft：1＝存草稿；xpost：多文目標 [{ page, status, error? }]（status 由計時器回報）
  for (const col of ["cover TEXT NOT NULL DEFAULT ''", 'cover_tries INTEGER NOT NULL DEFAULT 0', "cover_error TEXT NOT NULL DEFAULT ''", 'cover_at INTEGER NOT NULL DEFAULT 0', 'draft INTEGER NOT NULL DEFAULT 0', "xpost TEXT NOT NULL DEFAULT '[]'"]) {
    try { await env.DB.prepare('ALTER TABLE fb_video_jobs ADD COLUMN ' + col).run(); } catch { /* 已有 */ }
  }
  for (const col of ['taiwan_only', 'reel_rewinds', 'reel_rewind_at', 'reel_rewinds_at', 'failed_at']) {
    try { await env.DB.prepare(`ALTER TABLE fb_video_jobs ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`).run(); }
    catch (e) { if (!/duplicate column name/i.test(String(e?.message))) throw e; }
  }
  // 平行上傳實驗（direct.js）：direct＝後端網址（空字串＝原本的分段上傳）、fetched＝臉書抓完了
  for (const col of ["direct TEXT NOT NULL DEFAULT ''", 'fetched INTEGER NOT NULL DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE fb_video_jobs ADD COLUMN ' + col).run(); }
    catch (e) { if (!/duplicate column name/i.test(String(e?.message))) throw e; }
  }
  ready.add(env.DB);
}

const nowSec = () => Math.floor(Date.now() / 1000);
export const errText = (e) => String((e && e.message) || e || '失敗').slice(0, 200);
export const validUploadId = (u) => typeof u === 'string' && /^[0-9a-f]{32}$/.test(u);
const validPage = (p) => typeof p === 'string' && /^\d{1,30}$/.test(p);
const xpostOf = (r) => { try { const l = JSON.parse(r.xpost || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
const crossOpen = (x) => ['pending', 'posting'].includes(x.status);
const crossSource = (r) => r.draft ? 'draft' : r.at != null ? 'scheduled' : null;

export async function rows(env, uploadId) {
  await ensure(env);
  const { results } = await env.DB.prepare('SELECT * FROM fb_video_jobs WHERE upload_id = ? ORDER BY created, page').bind(uploadId).all();
  return results || [];
}
// 只有工作還在 from 狀態才寫入（避免慢回來的請求蓋掉剛按的「停止」等狀態）
export async function updateIf(env, r, fields, from, start) {
  const updated = Date.now();
  if (fields.state === 'failed') fields = { ...fields, failed_at: updated };
  const keys = Object.keys(fields);
  const match = start === undefined ? [] : [start, r.video_id, r.reel_rewinds];
  const c = await env.DB.prepare(`UPDATE fb_video_jobs SET ${keys.map((k) => k + ' = ?').join(', ')}, updated = ? WHERE upload_id = ? AND page = ? AND state = ?${match.length ? ' AND next_start = ? AND video_id = ? AND reel_rewinds = ?' : ''}`)
    .bind(...keys.map((k) => fields[k]), updated, r.upload_id, r.page, from, ...match).run();
  if (!c?.meta?.changes) return false;
  Object.assign(r, fields);
  return true;
}
export async function update(env, r, fields) {
  const updated = Date.now();
  if (fields.state === 'failed') fields = { ...fields, failed_at: updated };
  const keys = Object.keys(fields);
  Object.assign(r, fields, { updated });
  await env.DB.prepare(`UPDATE fb_video_jobs SET ${keys.map((k) => k + ' = ?').join(', ')}, updated = ? WHERE upload_id = ? AND page = ?`)
    .bind(...keys.map((k) => fields[k]), r.updated, r.upload_id, r.page).run();
}

// 給前端的樣子（不含 session、upload_url、token）
const STALE_MS = 2 * 60 * 1000;   // finishing 超過 2 分鐘＝Worker 中斷，結果不明
const UPLOAD_STALE_MS = 6 * 3600 * 1000;   // 已送出、上傳這麼久沒進度＝頁面已關或當掉（排在後面的影片不會等到這麼久）
const UPLOAD_STALE = '超過 6 小時沒有上傳進度（可能關閉了頁面），請重新上傳';
export const BAD_TIME = '排程時間已太近或超過範圍，請改時間後發布';   // 影片已傳完，改時間就能發（retime），不用重傳
export const view = (r) => ({
  uploadId: r.upload_id, page: r.page, kind: r.kind, name: r.name, size: r.size,
  state: r.state === 'finishing' && Date.now() - r.updated > STALE_MS ? 'unknown' : r.state,
  uploaded: r.state === 'uploading' ? r.next_start : r.size, videoId: r.video_id || '', sent: !!r.sent,
  at: r.at ?? null, title: r.title, error: r.error || '', failedAt: r.state === 'failed' ? r.failed_at || null : null, created: r.created,
  ...(r.state === 'failed' && r.error === BAD_TIME ? { needsTime: true } : {}),
  cover: r.cover || '', coverError: r.cover_error || '', draft: !!r.draft,
  // 原影片沒有發布（失敗／不明／停止／取消）：還在等的多文顯示失敗，前端不會一直等
  cross: xpostOf(r).map((x) => {
    const wait = !x.status || x.status === 'pending' || x.status === 'posting';
    return wait && ['failed', 'unknown', 'stopped', 'canceled'].includes(r.state)
      ? { page: String(x.page), status: 'failed', error: '原影片沒有發布' }
      : { page: String(x.page), status: String(x.status || 'pending'), error: String(x.error || ''),
        ...(wait && x.waitingForSource ? { waitingForSource: true } : {}),
        ...(x.status === 'done' && /^\d{1,30}$/.test(String(x.videoId || '')) ? { videoId: String(x.videoId) } : {}) };
  })
});

// 下一段要的範圍：上傳中的粉專裡最小的 start；end＝和它同 start 的粉專要的最大 end（上限 32MB、檔案大小）
export function nextRange(list, size) {
  const up = list.filter((r) => r.state === 'uploading');
  if (!up.length) return null;
  if (up.every((r) => r.direct)) return { direct: DIRECT_PART };   // 平行上傳：瀏覽器自己分段
  return chunkRange(up.filter((r) => !r.direct), size);
}
function chunkRange(up, size) {
  const start = Math.min(...up.map((r) => r.next_start));
  let end = start;
  for (const r of up) {
    if (r.next_start !== start) continue;
    end = Math.max(end, r.kind === 'reel' ? start + reelChunk(size) : r.next_end);
  }
  end = Math.min(end, start + MAX_CHUNK, size);
  if (end <= start) end = Math.min(start + reelChunk(size), size);
  return { start, end };
}

export function parseStart(b) {
  if (!b || !validUploadId(b.uploadId) || !KINDS.includes(b.kind)) return null;
  const name = typeof b.name === 'string' ? b.name.slice(0, 200) : '';
  if (!Number.isInteger(b.size) || b.size < 1 || b.size > MAX_SIZE) return null;
  if (!Array.isArray(b.pages) || b.pages.length < 1 || b.pages.length > 20 || !b.pages.every(validPage) || new Set(b.pages).size !== b.pages.length) return null;
  return { uploadId: b.uploadId, name, size: b.size, kind: b.kind, pages: b.pages, ...(b.direct === true ? { direct: true } : {}) };
}

// 向臉書開一個粉專的上傳工作階段；回要寫進紀錄的欄位
export async function openSession(env, kind, page, size, token) {
  if (kind === 'video') {
    const d = await graphVideo(env, 'POST', '/' + page + '/videos', { upload_phase: 'start', file_size: size }, token);
    const out = { session_id: String(d.upload_session_id || ''), video_id: String(d.video_id || ''), next_start: Number(d.start_offset) || 0, next_end: Number(d.end_offset) || 0 };
    if (!out.session_id) throw new StartError('臉書沒有回傳上傳工作階段');
    return out;
  }
  const d = await graph(env, 'POST', '/' + page + '/video_reels', { upload_phase: 'start' }, token);
  const out = { video_id: String(d.video_id || ''), upload_url: String(d.upload_url || ''), next_start: 0, next_end: 0 };
  if (!out.video_id || !/^https:\/\/rupload\.facebook\.com\//.test(out.upload_url)) throw new StartError('臉書沒有回傳上傳網址');
  return out;
}

// 已送出的粉專（含它們的多文目標）
const sentPages = (list) => new Set(list.filter((r) => r.sent).flatMap((r) => [r.page, ...xpostOf(r).map((x) => String(x.page))]));

// 開工作階段：還沒開過（或已停止／失敗）的粉專才開；同一個 uploadId 的 kind、size 不能變
export async function startUpload(env, form, who, { retry = false, origin = '' } = {}) {
  const list = await rows(env, form.uploadId);
  if (list.some((r) => r.kind !== form.kind || r.size !== form.size)) return { error: 'bad_request' };
  // 已送出的影片可以再加「還沒送過」的粉專（補送出）；送過的（含多文送到的）不能重開
  const taken = sentPages(list);
  if (retry ? (!list.length || form.pages.some((p) => !list.some((r) => r.page === p))) : form.pages.some((p) => taken.has(p))) return { error: 'bad_request' };
  const tokens = await pageTokens(env);
  const now = Date.now();
  // 平行上傳：前端支援、功能有開才用；重新上傳一律走原本的分段上傳；同一支影片不混用
  const direct = !retry && !!form.direct && list.every((r) => r.direct) && await directAllowed(env, String(who && who.uid || ''), form.size, origin);
  const created = list.length ? Math.min(...list.map((r) => r.created)) : now;   // 同一支影片共用建立時間（列表排序）
  for (const page of form.pages) {
    const old = list.find((r) => r.page === page);
    if (old && !(retry ? ['stopped', 'failed'] : ['stopped', 'failed', 'canceled']).includes(old.state)) continue;
    const t = tokens.get(page);
    const row = { upload_id: form.uploadId, page, kind: form.kind, name: form.name, size: form.size, state: 'uploading', session_id: '', video_id: '', upload_url: '', next_start: 0, next_end: 0, sent: 0, title: '', description: '', at: null, comments: '[]', error: '', who: String(who && who.uid || ''), draft: 0, xpost: '[]', created, updated: now };
    Object.assign(row, { reel_rewinds: 0, reel_rewind_at: 0, reel_rewinds_at: 0, failed_at: 0, direct: '', fetched: 0 });
    if (retry) Object.assign(row, { sent: old.sent, title: old.title, description: old.description, at: old.at, comments: old.comments,
      who: old.who, draft: old.draft, xpost: old.xpost, taiwan_only: old.taiwan_only, cover: '', cover_tries: 0, cover_error: '', cover_at: 0 });
    try {
      if (!t) throw new StartError('找不到這個粉專（token 沒有管理權限）');
      if (direct) {
        Object.assign(row, { direct: origin });
        // 後來才加勾的粉專：整支已在 R2 就不用等
        if (await fullVideo(env, 'direct:' + form.uploadId, form.size, form.size).catch(() => null)) Object.assign(row, { state: 'uploaded', next_start: form.size, next_end: form.size });
      } else Object.assign(row, await openSession(env, form.kind, page, form.size, t.token));
      // Reels 重試：整支影片還暫存在 R2（1 天內）→ 叫臉書直接來抓，瀏覽器不用重傳
      if (retry && reelStaged(env, row, origin) && await fullVideo(env, row.upload_id, row.size).catch(() => null)) {
        await withRetry(() => ruploadByUrl(env, row, t.token, origin));
        Object.assign(row, { state: 'uploaded', next_start: row.size, next_end: row.size });
      }
    } catch (e) {
      if (!(e instanceof GraphError) && !(e instanceof StartError)) throw e;
      row.state = 'failed'; row.error = errText(e); row.failed_at = Date.now();
    }
    const cols = Object.keys(row);
    const guard = retry ? " WHERE fb_video_jobs.state IN ('stopped', 'failed')" : '';
    await env.DB.prepare(`INSERT INTO fb_video_jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(upload_id, page) DO UPDATE SET ${cols.filter((c) => c !== 'upload_id' && c !== 'page').map((c) => c + ' = excluded.' + c).join(', ')}${guard}`)
      .bind(...cols.map((c) => row[c])).run();
  }
  if (retry) await finishReady(env, form.uploadId, who);
  return result(env, form.uploadId);
}

export async function result(env, uploadId) {
  const list = await rows(env, uploadId);
  const size = list.length ? list[0].size : 0;
  return { next: nextRange(list, size), jobs: list.map(view) };
}

// 傳到 rupload（Reels）：header 帶 offset、file_size；body 可以是位元組或串流（串流時 init 帶 duplex 等額外設定）
export async function ruploadPart(r, token, start, body, init = {}) {
  let res, data;
  try {
    res = await fetch(r.upload_url, { method: 'POST', headers: { Authorization: 'OAuth ' + token, offset: String(start), file_size: String(r.size), 'Content-Type': 'application/octet-stream' }, body, ...(body instanceof ReadableStream ? {} : { signal: AbortSignal.timeout(180000) }), ...init });
    data = await res.json().catch(() => null);
  } catch { throw new GraphError(-1, '連不上臉書', 0, undefined, true); }
  // 只有 HTTP 非 2xx 或明確失敗才算錯：分段上傳中間段臉書回 206＋debug_info（PartialRequestError＝已收到這段、還沒收完），是正常回應
  if (!res.ok || !data || data.error || data.success === false) {
    const error = ruploadError(res.status, data);
    const traceId = res.headers.get('x-fb-trace-id') || data?.error?.fbtrace_id;
    if (typeof traceId === 'string' && /^[a-z0-9_-]{4,64}$/i.test(traceId)) error.traceId = traceId;
    throw error;
  }
}
// rupload 的失敗格式（官方文件 Instagram resumable-uploads）：{ debug_info: { retriable, type, message } }，
//   message 常是再包一層的 JSON 字串（{"success":false,"error":{"message":"…"}}）；也可能是一般 Graph 的 { error }
export function ruploadError(status, data) {
  const dbg = data && data.debug_info && typeof data.debug_info === 'object' ? data.debug_info : null;
  if (dbg) {
    let msg = String(dbg.message || '');
    try { const j = JSON.parse(msg); const m = j && j.error && (j.error.message || j.error.description); if (m) msg = String(m); } catch { /* 不是 JSON：原樣 */ }
    const type = String(dbg.type || '').slice(0, 60);
    const raw = JSON.stringify(dbg).slice(0, 500);
    const e = new GraphError(-1, '上傳被拒：' + (msg ? msg.slice(0, 160) : '沒有說明') + (type ? `（${type}）` : '') + `（HTTP ${status}）`, status, undefined, false, raw);
    e.retriable = dbg.retriable === true;
    if (status === 412 && type === 'OffsetInvalidError') {
      e.offsetInvalid = true;
      const match = /Maximum accepted offset:\s*(\d+)\s*,\s*offset received:\s*(\d+)/i.exec(msg);
      if (match) [e.maxOffset, e.receivedOffset] = match.slice(1).map(Number);
    }
    return e;
  }
  const err = (data && data.error) || {};
  const raw = String(err.message || err.description || '');
  const c = Number(err.code) || -1;
  return new GraphError(c, raw || c > 0 ? zhError(c, err.error_subcode, raw) : '臉書上傳失敗（HTTP ' + status + '）', status, err.error_subcode, false, raw);
}

// 412 以影片狀態為準；舊回應沒有上傳進度時才用拒絕訊息裡的位元組位置。
export async function recoverReelOffset(env, r, token, start, e) {
  if (r.kind !== 'reel' || !e.offsetInvalid) return false;
  let status;
  try {
    const data = await graph(env, 'GET', '/' + r.video_id, { fields: 'status' }, token);
    status = data?.status;
  } catch (error) {
    if (!(error instanceof GraphError)) throw error;
  }
  const reported = status?.uploading_phase?.bytes_transfered ?? status?.uploading_phase?.bytes_transferred;
  const confirmed = typeof reported === 'number' || (typeof reported === 'string' && /^\d+$/.test(reported)) ? Number(reported) : NaN;
  const usable = Number.isSafeInteger(confirmed) && confirmed >= 0 && confirmed <= r.size;
  const fallback = e.receivedOffset === start && Number.isSafeInteger(e.maxOffset) && e.maxOffset >= 0 && e.maxOffset < start;
  const active = !['expired', 'error'].includes(status?.video_status);
  const offset = active && usable ? confirmed : active && fallback ? e.maxOffset : null;
  const complete = offset === r.size;
  const attempts = start > r.reel_rewind_at ? 0 : r.reel_rewinds_at;
  const exhausted = attempts >= MAX_REWINDS_AT_OFFSET || r.reel_rewinds >= maxRewinds(r.size);
  const resume = offset !== null && !exhausted;
  let fields;
  if (complete) fields = { state: 'uploaded', next_start: r.size, next_end: r.size };
  else if (resume) fields = { next_start: offset, next_end: offset, reel_rewinds: r.reel_rewinds + 1, reel_rewind_at: Math.max(start, r.reel_rewind_at), reel_rewinds_at: attempts + 1 };
  else fields = { state: 'failed', error: `${Math.floor(start / 1048576)}MB 處上傳失敗：${errText(e)}${offset !== null && exhausted ? '（已達自動續傳上限）' : ''}` };
  const changed = await updateIf(env, r, fields, 'uploading', start);
  const outcome = !changed ? 'stale' : complete ? 'confirmed_complete' : resume ? (offset < start ? 'rewound' : 'resumed') : offset !== null ? 'exhausted' : 'invalid_offset';
  const detail = { upload: r.upload_id.slice(0, 8), page: r.page, outcome, requestOffset: start, acceptedOffset: offset,
    offsetSource: offset === null ? null : usable ? 'video_status' : 'error_message', totalBytes: r.size, rewinds: r.reel_rewinds, traceId: e.traceId ?? null };
  console.warn('fb reel offset 412', detail);
  if (changed && fields.state === 'failed') {
    try { await logEvent(env, 'fbvideo', 'reel_offset_412', r.page, JSON.stringify(detail), { ptype: 'reels' }); }
    catch { /* 即時日誌已有紀錄，不影響其他粉專 */ }
  }
  return true;
}

// 結果不明（連不上、5xx、錯誤碼 1／2）時同一段再試一次；分段上傳靠 offset，重送同一段不會變成兩份
//   限制：橫式 transfer 若第一次其實已被臉書收下、只是回應斷了，重送可能回 offset 不符而標失敗（和不重試結果相同）
const retryable = (e) => e instanceof GraphError && !e.offsetInvalid && (e.uncertain || e.retriable || e.status >= 500 || e.code === 1 || e.code === 2);
async function withRetry(fn) {
  try { return await fn(); } catch (e) { if (!retryable(e)) throw e; return fn(); }
}

// 收到一段 [start, start+bytes.length)：轉給下一段剛好從 start 開始的粉專（多個粉專同時轉送）
//   同樣長度的分段共用一個 Blob，記憶體不會隨粉專數倍增
// Reels 超過一段：官方文件只寫「整檔單次 POST」或 header file_url，沒有寫同一支影片分多次 POST；
//   實測（2026-12-19）rupload 對分段回 412 OffsetInvalidError「Maximum accepted offset: 0」＝不累計。
//   所以和 Instagram 一樣：每段先存 R2，最後一段到了再用 file_url 讓臉書自己來抓（/pubv）。一段以內的照舊直接 POST。
export const reelStaged = (env, r, origin) => r.kind === 'reel' && r.size > reelChunk(r.size) && !!(env.FILES && env.SESSION_SECRET && origin);
async function ruploadByUrl(env, r, token, origin) {
  const got = await fullVideo(env, r.upload_id, r.size).catch(() => null);
  if (!got) throw new GraphError(-1, '影片暫存不完整，請按「重新上傳」', 0);
  let res, data;
  try {
    res = await fetch(r.upload_url, { method: 'POST', headers: { Authorization: 'OAuth ' + token, file_url: videoUrl(origin, got.tok) }, signal: AbortSignal.timeout(180000) });
    data = await res.json().catch(() => null);
  } catch { throw new GraphError(-1, '連不上臉書', 0, undefined, true); }
  if (!res.ok || !data || data.error || data.success === false) {
    console.warn('fb reel file_url rejected', { page: r.page, status: res.status, size: r.size, response: JSON.stringify(data).slice(0, 600) });
    throw ruploadError(res.status, data);
  }
}
export async function receiveChunk(env, uploadId, start, bytes, { origin = '', keep = false, jobs, metrics } = {}) {
  const list = jobs ?? await rows(env, uploadId);
  if (!list.length) return { error: 'not_found' };
  const end = start + bytes.length;
  const tokens = await pageTokens(env);
  const blobs = new Map();
  // 同一請求的粉專一起進入 one，必須在第一次 await 前共用寫入工作。
  let stageTask;
  const stage = () => stageTask ??= keepChunk(env, uploadId, start, bytes, metrics).catch(() => false);
  const blobOf = (want) => { if (!blobs.has(want)) blobs.set(want, new Blob([bytes.subarray(0, want - start)])); return blobs.get(want); };
  const one = async (r) => {
    const t = tokens.get(r.page);
    if (!t) { await updateIf(env, r, { state: 'failed', error: '找不到這個粉專（token 沒有管理權限）' }, 'uploading', start); return; }
    try {
      if (r.kind === 'video') {
        const want = r.next_end > start ? r.next_end : end;
        if (want > end) { await updateIf(env, r, { state: 'failed', error: '臉書要求的分段太大（超過 32MB），無法轉送' }, 'uploading', start); return; }   // 不失敗的話前端會一直收到同一段而無限重傳
        const d = await withRetry(() => {
          const fd = new FormData();
          fd.set('upload_phase', 'transfer');
          fd.set('upload_session_id', r.session_id);
          fd.set('start_offset', String(start));
          fd.set('video_file_chunk', blobOf(want), 'chunk');
          return graphVideo(env, 'POST', '/' + r.page + '/videos', fd, t.token);
        });
        const ns = Number(d.start_offset), ne = Number(d.end_offset);
        if (!Number.isFinite(ns) || !Number.isFinite(ne)) throw new GraphError(-1, '臉書沒有回傳下一段位置', 200);
        if (ns >= r.size || ns === ne) await updateIf(env, r, { state: 'uploaded', next_start: r.size, next_end: r.size }, 'uploading', start);
        else await updateIf(env, r, { next_start: ns, next_end: ne }, 'uploading', start);
      } else if (reelStaged(env, r, origin)) {
        if (!(await stage())) {
          if (bytes.body) return; // 串流失敗由外層通知瀏覽器重送，不前進
          await updateIf(env, r, { state: 'failed', error: '影片暫存失敗（檔案超過 300MB 或儲存空間不可用）' }, 'uploading', start);
          return;
        }
        if (end < r.size) { await updateIf(env, r, { next_start: end, next_end: end }, 'uploading', start); return; }
        await withRetry(() => ruploadByUrl(env, r, t.token, origin));
        await updateIf(env, r, { state: 'uploaded', next_start: r.size, next_end: r.size }, 'uploading', start);
      } else {
        await withRetry(() => ruploadPart(r, t.token, start, bytes));
        if (end >= r.size) await updateIf(env, r, { state: 'uploaded', next_start: r.size, next_end: r.size }, 'uploading', start);
        else await updateIf(env, r, { next_start: end, next_end: end }, 'uploading', start);
      }
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      if (reelStaged(env, r, origin)) { await updateIf(env, r, { state: 'failed', error: `臉書從伺服器取片失敗：${errText(e)}（影片已暫存；若是影片規格不符，重試無效，見影片下方提醒）`.slice(0, 300) }, 'uploading', start); return; }
      if (await recoverReelOffset(env, r, t.token, start, e)) return;
      await updateIf(env, r, { state: 'failed', error: `${Math.floor(start / 1048576)}MB 處上傳失敗：${errText(e)}` }, 'uploading', start);
    }
  };
  await Promise.all(list.filter((r) => r.state === 'uploading' && !r.direct && r.next_start === start).map(one));
  if (bytes.body && stageTask && !(await stageTask)) return { error: 'busy' };
  if (keep && !stageTask && !list.some((r) => r.state === 'failed')) await stage();   // 有勾 Instagram：其他情況照舊每段順便存一份
  await finishReady(env, uploadId);
  return result(env, uploadId);
}

// 送出表單：title、description、at（null＝立即）、comments [{ message, delay }]（第 1 則 delay 0～1440，第 2、3 則 5 的倍數 5～1440）
export function parsePublish(b) {
  if (!b || !validUploadId(b.uploadId)) return null;
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  const description = typeof b.description === 'string' ? b.description : '';
  if (!title || [...title].length > MAX_TITLE || /[\r\n]/.test(title) || description.length > MAX_DESC || !description.trim()) return null;
  // 每個粉專各自的時間；多文由原影片發布後觸發，草稿的 at 仍須為 null。
  if (!Array.isArray(b.pages) || b.pages.length < 1 || b.pages.length > 20) return null;
  const pages = [];
  for (const x of b.pages) {
    if (!x || !validPage(x.page) || pages.some((y) => y.page === x.page) || (x.at !== null && !Number.isInteger(x.at))) return null;
    if (x.draft !== undefined && x.draft !== true) return null;
    if (x.draft && x.at !== null) return null;
    let cross = [];
    if (x.cross !== undefined) {
      if (!Array.isArray(x.cross) || x.cross.length < 1 || x.cross.length > MAX_CROSS) return null;
      if (!x.cross.every(validPage) || new Set(x.cross).size !== x.cross.length || x.cross.includes(x.page)) return null;
      cross = x.cross;
    }
    pages.push({ page: x.page, at: x.at, draft: !!x.draft, cross });
  }
  // 多文目標不能是這支影片自己要上傳的粉專，也不能被兩個來源重複多文
  const own = new Set(pages.map((x) => x.page)), seen = new Set();
  for (const x of pages) for (const c of x.cross) { if (own.has(c) || seen.has(c)) return null; seen.add(c); }
  const list = b.comments === undefined ? [] : b.comments;
  if (!Array.isArray(list) || list.length > MAX_COMMENTS) return null;
  let offset = 0;
  const comments = [];
  for (const [i, c] of list.entries()) {
    const message = c && typeof c.message === 'string' ? c.message.trim() : '';
    const d = c && c.delay;
    if (!message || [...message].length > 8000 || !Number.isInteger(d) || d > 1440) return null;
    if (i === 0 ? d < 0 : (d < 5 || d % 5)) return null;
    offset += d;
    comments.push({ message, offset });
  }
  // 警語（2026-11-26）：獨立一則、與第 1 則同時（沒有第 1 則＝發布後就留），不佔 3 則名額
  const warn = parseWarn(b.warn);
  if (warn === null) return null;
  if (warn) comments.splice(comments.length ? 1 : 0, 0, { message: warn, offset: comments.length ? comments[0].offset : 0 });
  return { uploadId: b.uploadId, title, description, pages, comments };
}
export const timeOkFor = (kind, at, now = nowSec()) => at === null || (Number.isInteger(at) && at >= now + MIN_LEAD && at <= now + MAX_LEAD[kind]);

export async function publish(env, form, who) {
  const list = await rows(env, form.uploadId);
  if (!list.length) return { error: 'not_found' };
  const taiwanOnly = form.taiwanOnly === true;
  const by = new Map(form.pages.map((x) => [x.page, x]));
  // 補送出：新的粉專與它的多文目標不能是已經送過的
  const taken = sentPages(list);
  if (form.pages.some((x) => !list.some((r) => r.page === x.page && r.sent) && (taken.has(x.page) || x.cross.some((c) => taken.has(c))))) return { error: 'bad_request', message: '這個粉專已經送出過，不能重複發布。' };
  if (list.some((r) => by.has(r.page) && r.sent && Boolean(r.taiwan_only) !== taiwanOnly)) return { error: 'bad_request', message: '影片已送出，無法在同一次上傳變更觀看地區。' };
  if (form.pages.some((x) => !timeOkFor(list[0].kind, x.at))) return { error: 'fb_bad_time', message: list[0].kind === 'reel' ? 'Reels 排程時間必須在 10 分鐘到 29 天之間。' : '影片排程時間必須在 10 分鐘到 6 個月之間。' };
  if (list[0].kind === 'reel' && form.pages.some((x) => x.cross.length)) return { error: 'bad_request' };   // Reels 不能用 API 多文
  for (const r of list) {
    const x = by.get(r.page);
    if (r.sent || !x || !['uploading', 'uploaded'].includes(r.state)) continue;
    const save = await env.DB.prepare("UPDATE fb_video_jobs SET sent = 1, title = ?, description = ?, at = ?, draft = ?, taiwan_only = ?, comments = ?, xpost = ?, who = ?, updated = ? WHERE upload_id = ? AND page = ? AND sent = 0 AND state IN ('uploading', 'uploaded')")
      .bind(form.title, form.description, x.at, Number(x.draft), Number(taiwanOnly), JSON.stringify(x.draft ? [] : form.comments),
        JSON.stringify(x.cross.map((page) => ({ page, status: 'pending', ...(crossSource(x) ? { waitingForSource: true } : {}) }))), String(who && who.uid || r.who), Date.now(), r.upload_id, r.page).run();
    if (!save.meta?.changes) {
      const current = await env.DB.prepare('SELECT sent, taiwan_only FROM fb_video_jobs WHERE upload_id = ? AND page = ?').bind(r.upload_id, r.page).first();
      if (current?.sent && Boolean(current.taiwan_only) !== taiwanOnly) return { error: 'bad_request', message: '影片已送出，無法在同一次上傳變更觀看地區。' };
    }
  }
  await finishReady(env, form.uploadId, who);
  return result(env, form.uploadId);
}

// 傳完才發現排程時間太近的：改時間後直接 finish（影片已在臉書，不重傳）
export async function retime(env, { uploadId, page, at }, who) {
  const r = (await rows(env, uploadId)).find((x) => x.page === page);
  if (!r) return { error: 'not_found' };
  if (!timeOkFor(r.kind, at)) return { error: 'fb_bad_time', message: r.kind === 'reel' ? 'Reels 排程時間必須在 10 分鐘到 29 天之間。' : '影片排程時間必須在 10 分鐘到 6 個月之間。' };
  const c = await env.DB.prepare("UPDATE fb_video_jobs SET at = ?, state = 'uploaded', error = '', failed_at = 0, updated = ? WHERE upload_id = ? AND page = ? AND state = 'failed' AND error = ? AND sent = 1")
    .bind(at, Date.now(), uploadId, page, BAD_TIME).run();
  if (!c.meta?.changes) return { error: 'bad_request', message: '這支影片現在不能改時間。' };
  await finishReady(env, uploadId, who);
  return result(env, uploadId);
}

// 已傳完且已送出的粉專：搶 finishing 後 finish（同時到達的請求只有一個搶得到）
export async function finishReady(env, uploadId, who) {
  const list = await rows(env, uploadId);
  const todo = list.filter((r) => r.state === 'uploaded' && r.sent);
  if (!todo.length) return;
  const tokens = await pageTokens(env);
  for (const r of todo) {
    const c = await env.DB.prepare("UPDATE fb_video_jobs SET state = 'finishing', updated = ? WHERE upload_id = ? AND page = ? AND state = 'uploaded' AND sent = 1").bind(Date.now(), r.upload_id, r.page).run();
    if (!c || !c.meta || !c.meta.changes) continue;
    r.state = 'finishing';
    const t = tokens.get(r.page);
    if (!t) { await update(env, r, { state: 'failed', error: '找不到這個粉專（token 沒有管理權限）' }); continue; }
    const at = r.at ?? null, draft = !!r.draft;
    if (at !== null && !timeOkFor(r.kind, at)) { await update(env, r, { state: 'failed', error: BAD_TIME }); continue; }
    try {
      const audience = r.taiwan_only ? { targeting: { geo_locations: { countries: ['TW'] } } } : {};
      const timing = draft ? { published: 'false', unpublished_content_type: 'DRAFT' }
        : at !== null ? { published: 'false', scheduled_publish_time: at, unpublished_content_type: 'SCHEDULED' } : {};
      if (r.direct && r.kind === 'reel') {
        try { await loadReelByUrl(env, r, t.token); }
        catch (e) {
          if (!(e instanceof GraphError || e instanceof StartError) || e.uncertain) throw e;
          await fallback(env, r, t.token, errText(e)); continue;
        }
      }
      if (r.direct && r.kind === 'video') {
        try { await publishVideoByUrl(env, r, t.token, { title: r.title, description: r.description, ...audience, ...timing }); }
        catch (e) {
          if (!(e instanceof GraphError) || e.uncertain) throw e;
          await fallback(env, r, t.token, errText(e)); continue;
        }
      } else if (r.kind === 'video') {
        await graphVideo(env, 'POST', '/' + r.page + '/videos', {
          upload_phase: 'finish', upload_session_id: r.session_id, title: r.title, description: r.description, ...audience, ...timing
        }, t.token);
      } else {
        await graph(env, 'POST', '/' + r.page + '/video_reels', {
          upload_phase: 'finish', video_id: r.video_id, title: r.title, description: r.description, ...audience,
          video_state: draft ? 'DRAFT' : at !== null ? 'SCHEDULED' : 'PUBLISHED', ...(at !== null ? { scheduled_publish_time: at } : {})
        }, t.token);
      }
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      // 結果不明：當待確認，不自動重送（避免重複發布）
      await update(env, r, { state: e.uncertain ? 'unknown' : 'failed', error: errText(e) });
      continue;
    }
    await update(env, r, { state: draft ? 'draft' : at !== null ? 'scheduled' : 'processing', error: '' });
    await dropLists(env, r.page);   // 排程發布列表的共享快照（listcache.js）：清掉，大家下次讀到最新
    await applyCover(env, r, t.token);
    let comments = [];
    try { comments = draft ? [] : JSON.parse(r.comments || '[]'); } catch { comments = []; }
    const cross = xpostOf(r).map((x) => String(x.page));
    const source = cross.length ? crossSource(r) : null;
    if ((comments.length || cross.length) && r.video_id) {
      const task = { pageId: r.page, postId: r.video_id, at: at ?? nowSec(), items: comments, cross, kind: 'video',
        by: String(r.who || '').slice(0, 20), title: summaryOf(r.title), ptype: r.kind === 'video' ? 'video' : 'reels', pageName: t && t.name,
        ...(r.taiwan_only && cross.length ? { taiwanOnly: true } : {}),
        ...(source ? { crossSource: source } : {}) };
      try {
        await armTimer(env, task).catch((e) => {
          if (!source || e.refused) throw e;
          return armTimer(env, task); // 新計時器接受同一來源與目標重送，保留已有的結果。
        });
      }
      catch (e) {
        const msg = errText(e);
        const uncertain = source && !e.refused;
        await update(env, r, {
          error: (comments.length ? '留言' : '') + (comments.length && cross.length ? '、' : '') + (cross.length ? '多文' : '') + (uncertain ? '排程結果待確認：' : '沒有排上：') + msg,
          ...(cross.length && !uncertain ? { xpost: JSON.stringify(cross.map((page) => ({ page, status: 'failed', error: msg }))) } : {})
        });
      }
    }
    await audit(env, who || { uid: r.who, name: '' }, draft ? 'video_draft' : at !== null ? 'video_schedule' : 'video_publish', r.page, r.video_id,
      [at !== null ? 'at=' + at : '', cross.length ? 'cross=' + cross.join(',') : ''].filter(Boolean).join(' '));
  }
}

// 查處理進度：processing 的問臉書 status，好了＝published，錯誤＝failed
export function stateFromStatus(s) {
  if (!s || typeof s !== 'object') return null;
  const vs = s.video_status;
  const pp = s.processing_phase || {};
  const pub = s.publishing_phase || {};
  if (['error', 'expired', 'upload_failed'].includes(vs) || pp.status === 'error' || pub.status === 'error' || pub.publish_status === 'error') {
    const e = pp.error || pub.error || null;   // 處理失敗原文轉中文（errzh.js）；沒有錯誤碼＝「臉書處理影片失敗：原文」
    const raw = String((e && e.message) || '');
    const error = e && Number(e.code) > 0 ? zhError(e.code, e.error_subcode, raw) : raw ? '臉書處理影片失敗：' + raw : '臉書處理影片失敗';
    return { state: 'failed', error: error.slice(0, 200) };
  }
  if (pub.publish_status === 'published' || (vs === 'ready' && pub.status === 'complete' && pub.publish_status !== 'scheduled')) return { state: 'published' };
  if (pub.publish_status === 'scheduled') return { state: 'scheduled' };
  return null;
}

const CROSS_SOURCE_STATES = ['processing', 'scheduled', 'published', 'draft'];
async function refreshCross(env, r) {
  const xs = xpostOf(r);
  if (!r.video_id || !CROSS_SOURCE_STATES.includes(r.state) || !xs.some(crossOpen)) return;
  try {
    const d = await timerStatus(env, r.video_id);
    let targets = d?.cross;
    const source = crossSource(r);
    const at = r.at ?? Math.floor(r.updated / 1000);
    if (d?.status === 'none' && source && nowSec() >= at + CROSS_WATCH_SEC[source]) {
      targets = xs.filter(crossOpen).map((x) => ({ ...x, status: 'failed', error: '未找到原影片的多文監看工作' }));
    }
    if (!Array.isArray(targets)) return;
    const next = xs.map((x) => {
      const y = targets.find((c) => String(c.page) === String(x.page));
      return !y ? x : { page: x.page, status: y.status,
        ...(crossOpen(y) && y.waitingForSource ? { waitingForSource: true } : {}),
        ...(y.videoId ? { videoId: String(y.videoId).slice(0, 40) } : {}), ...(y.error ? { error: String(y.error).slice(0, 200) } : {}) };
    });
    const published = d?.crossSourcePublished === true && (r.state === 'draft' || r.state === 'scheduled');
    const currentAt = source === 'scheduled' && Number.isSafeInteger(d?.crossSourceAt) ? d.crossSourceAt : r.at;
    if (!published && currentAt === r.at && JSON.stringify(next) === JSON.stringify(xs)) return;
    // 慢回來的狀態讀取不能覆寫另一請求已更新的多文結果或重傳後的新影片。
    const state = published ? 'published' : r.state, xpost = JSON.stringify(next), updated = Date.now();
    const saved = await env.DB.prepare('UPDATE fb_video_jobs SET state = ?, at = ?, xpost = ?, updated = ? WHERE upload_id = ? AND page = ? AND state = ? AND video_id = ? AND xpost = ? AND at IS ?')
      .bind(state, currentAt, xpost, updated, r.upload_id, r.page, r.state, r.video_id, r.xpost, r.at).run();
    if (saved.meta?.changes) Object.assign(r, { state, at: currentAt, xpost, updated });
  } catch { /* 下次再問 */ }
}

export async function refreshStatus(env, uploadId) {
  let list = await rows(env, uploadId);
  if (!list.length) return { error: 'not_found' };
  const now = nowSec();
  if (list.some((r) => r.direct && !r.fetched)) { await checkFetched(env, uploadId); list = await rows(env, uploadId); }
  // 多文：還有等待中的目標就問計時器（Durable Object，不呼叫臉書）
  for (const r of list) await refreshCross(env, r);
  const busy = list.filter((r) => r.video_id && (r.state === 'processing' || (r.state === 'scheduled' && r.at && r.at <= now
    && !xpostOf(r).some((x) => x.waitingForSource && crossOpen(x)))));
  const covers = list.filter((r) => r.cover === 'pending' && COVER_OK.includes(r.state) && Date.now() - (r.cover_at || 0) >= COVER_GAP);
  if (covers.length) {
    const tokens = await pageTokens(env);
    for (const r of covers) { const t = tokens.get(r.page); if (t) await applyCover(env, r, t.token); }
  }
  if (busy.length) {
    const tokens = await pageTokens(env);
    for (const r of busy) {
      const t = tokens.get(r.page);
      if (!t) continue;
      try {
        const d = await graph(env, 'GET', '/' + r.video_id, { fields: 'status' }, t.token);
        const s = stateFromStatus(d && d.status);
        if (s && s.state !== r.state) await update(env, r, { state: s.state, error: s.error || '' });
      } catch (e) { if (!(e instanceof GraphError)) throw e; /* 查不到下次再查 */ }
    }
  }
  return result(env, uploadId);
}

// ===== 封面：瀏覽器送 JPG／PNG → KV 暫存 2 天 → 各粉專發布成功後 POST /{video_id}/thumbnails（is_preferred）=====
export const MAX_COVER = 10 * 1024 * 1024;   // Meta：封面最大 10MB
const COVER_TTL = 2 * 86400;
const COVER_TRIES = 5;
const COVER_OK = ['processing', 'scheduled', 'published', 'draft'];
export const COVER_GAP = 60 * 1000;   // 重試間隔至少 60 秒（臉書處理影片中可能還不能換）
const coverKey = (u) => 'fbv:cover:' + u;
export const coverType = (b) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : '');

export async function saveCover(env, uploadId, bytes) {
  const type = coverType(bytes);
  if (!type) return { error: 'bad_request' };
  if (!env.CACHE) return { error: 'misconfigured' };
  const list = await rows(env, uploadId);
  if (!list.length) return { error: 'not_found' };
  try { await env.CACHE.put(coverKey(uploadId), bytes, { expirationTtl: COVER_TTL, metadata: { type } }); } catch { return { error: 'cache_unavailable' }; }
  for (const r of list) {
    if (['failed', 'unknown', 'stopped', 'canceled'].includes(r.state)) continue;
    await update(env, r, { cover: 'pending', cover_tries: 0, cover_error: '' });
  }
  // 已發布的（例：封面晚到）馬上換
  const tokens = await pageTokens(env);
  for (const r of list) { if (r.cover === 'pending' && COVER_OK.includes(r.state)) { const t = tokens.get(r.page); if (t) await applyCover(env, r, t.token); } }
  return result(env, uploadId);
}

// IG 預傳（draft）用：預傳容器建立時就要有封面，但這時還沒有臉書上傳紀錄，所以只存進同一個 KV 鍵（startIg 的 prepareCover 讀它）。
// 只收 JPEG（Instagram 只收 JPEG），大小上限同 IG（8MB），不動任何臉書工作。
export async function saveIgCover(env, ref, bytes) {
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return { error: 'bad_request' };
  if (!env.CACHE) return { error: 'misconfigured' };
  try { await env.CACHE.put(coverKey(ref), bytes, { expirationTtl: COVER_TTL, metadata: { type: 'image/jpeg' } }); } catch { return { error: 'cache_unavailable' }; }
  return { ok: true };
}

// 換封面：失敗不影響發布；最多試 5 次（發布後馬上一次，之後查狀態時再試）
async function applyCover(env, r, token) {
  if (r.cover !== 'pending' || !r.video_id) return;
  let got = null;
  try { got = env.CACHE ? await env.CACHE.getWithMetadata(coverKey(r.upload_id), 'arrayBuffer') : null; } catch { got = null; }
  if (!got || !got.value) { await update(env, r, { cover: 'failed', cover_error: '封面暫存已過期' }); return; }
  try {
    const fd = new FormData();
    const type = (got.metadata && got.metadata.type) || 'image/jpeg';
    fd.set('source', new Blob([got.value], { type }), type === 'image/png' ? 'cover.png' : 'cover.jpg');
    fd.set('is_preferred', 'true');
    await graph(env, 'POST', '/' + r.video_id + '/thumbnails', fd, token);
    await update(env, r, { cover: 'done', cover_error: '' });
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    const tries = (r.cover_tries || 0) + 1;
    await update(env, r, { cover: tries >= COVER_TRIES ? 'failed' : 'pending', cover_tries: tries, cover_error: errText(e), cover_at: Date.now() });
  }
}

// 停止上傳：還沒 finish 的全部停（橫式送 cancel，Reels 不 finish 就好）
export async function stopUpload(env, uploadId, page = null) {
  const list = await rows(env, uploadId);
  const tokens = await pageTokens(env).catch(() => new Map());
  for (const r of list) {
    if (page && r.page !== page) continue;
    if (!['uploading', 'uploaded'].includes(r.state)) continue;
    if (page) {
      const saved = await env.DB.prepare("UPDATE fb_video_jobs SET state = 'canceled', updated = ? WHERE upload_id = ? AND page = ? AND video_id = ? AND sent = 0 AND state IN ('uploading', 'uploaded')")
        .bind(Date.now(), uploadId, page, r.video_id).run();
      if (!saved.meta?.changes) continue;
    }
    const t = tokens.get(r.page);
    if (r.kind === 'video' && r.session_id && t) {
      try { await graphVideo(env, 'POST', '/' + r.page + '/videos', { upload_phase: 'cancel', upload_session_id: r.session_id }, t.token); } catch { /* 取消失敗不影響：沒 finish 就不會發布 */ }
    }
    if (!page) await update(env, r, { state: 'stopped' });
  }
  if (list.some((r) => r.direct)) await releaseDirect(env, uploadId);
  return result(env, uploadId);
}

// 列表：最近 7 天的工作與仍等待來源的多文。Meta 允許把影片改排至 180 天內，保留舊排程以便下次讀取校正。
export async function listJobs(env) {
  await ensure(env);
  const cut = Date.now() - KEEP_DAYS * 86400000;
  try {
    await env.DB.prepare(`DELETE FROM fb_video_jobs WHERE updated < ? AND NOT (
      ((state = 'scheduled' AND at >= ?) OR (state = 'draft' AND draft = 1 AND updated >= ?))
    AND (xpost LIKE '%"status":"pending"%' OR xpost LIKE '%"status":"posting"%'))`)
      .bind(cut, Math.floor(cut / 1000) - MAX_LEAD.video - CROSS_WATCH_SEC.scheduled, cut - CROSS_WATCH_SEC.draft * 1000).run();
  } catch { /* 靜默 */ }
  try {
    const now = Date.now();
    await env.DB.prepare("UPDATE fb_video_jobs SET state = 'failed', error = ?, failed_at = ?, updated = ? WHERE sent = 1 AND state = 'uploading' AND updated < ?")
      .bind(UPLOAD_STALE, now, now, now - UPLOAD_STALE_MS).run();
  } catch { /* 下次再結 */ }
  const { results } = await env.DB.prepare('SELECT * FROM fb_video_jobs WHERE sent = 1 ORDER BY created DESC, page LIMIT 300').all();
  const list = results || [];
  const due = list.filter((r) => crossSource(r) && r.video_id && CROSS_SOURCE_STATES.includes(r.state)
    && (r.at == null || r.at <= nowSec()) && xpostOf(r).some(crossOpen));
  await Promise.all(due.slice(0, 20).map((r) => refreshCross(env, r)));
  return list.map(view);
}

export { DONE };
