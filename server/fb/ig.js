// Instagram 影片（Reels，2026-12-04）：影片發布工具同時發到粉專連結的 IG 專業帳號。
// 官方文件（Instagram API with Facebook Login → Content Publishing）重點：
//   POST /{ig-user-id}/media  media_type=REELS、upload_type=resumable（只有實作 Facebook Login for Business 的 App 可用）→ 回 container id
//   POST https://rupload.facebook.com/ig-api-upload/<版本>/<container id>  header：Authorization: OAuth、offset、file_size，本文＝檔案
//   GET /{container}?fields=status_code（EXPIRED／ERROR／FINISHED／IN_PROGRESS／PUBLISHED），文件建議每分鐘查一次、最多 5 分鐘
//   POST /{ig-user-id}/media_publish creation_id；24 小時內最多 100 則（GET /{ig-user-id}/content_publishing_limit）；container 24 小時沒發布就 EXPIRED
// 規格（IG User Media 文件）：Reels 3 秒～15 分鐘、檔案 ≤300MB；封面 cover_url＝公開網址、JPEG、≤8MB、sRGB，只能在「建立 container」時帶（thumb_offset 同；兩個都帶以 cover_url 為準）；caption ≤2200 字、30 個 hashtag、20 個 @。
// 文件沒寫、這裡是推論：①rupload 可分段（只寫了 offset header「通常是 0」，沒說明分段）②resumable 的參數表沒列 share_to_feed（標準上傳才有），仍照常帶 true。
//
// 做法：影片發布工具「按送出之後」才開始傳 IG（caption 建立 container 時就要帶，送出前還不知道內文）：
//   start（建 container）→ chunk（瀏覽器分段，後端轉給 rupload，offset 相符才轉）→ 傳完自動排工作（jobs.js，kind 'ig'）
//   工作：輪詢 status_code → 到點 media_publish → 讀 permalink。IG 沒有原生排程，所以排程最多 23 小時（container 24 小時過期）。
// 不做：草稿、多文發佈、放待排 2359、留言、封面、RD。
import { ok, fail, readBody } from '../core/http.js';
import { audit } from '../core/staff.js';
import { graph, GraphError, isRateLimit, isTokenError } from './graph.js';
import { listPages, pageTokens, FbSetupError } from './pages.js';
import { forProfile, profileId, tokenProfile, DEFAULT_PROFILE } from './tokenstore.js';
import { ruploadPart, ruploadError, validUploadId, errText } from './video.js';
import { registerJob, armJob, cancelJob, jobStatus } from './jobs.js';
import { putPublic, dropPublic } from '../core/pubimg.js';
import { fullVideo, videoUrl, dropVideo } from '../core/pubvideo.js';

export const IG_CHUNK = 16 * 1024 * 1024;          // 一段最多 16MB（使用者指定；每次請求短、記憶體少、失敗重傳量小）
export const IG_MAX_SIZE = 300 * 1024 * 1024;      // 文件：Reels 檔案上限 300MB
export const IG_MIN_SEC = 3, IG_MAX_SEC = 15 * 60; // 文件：Reels 長度 3 秒～15 分鐘
export const IG_COVER_MAX = 8 * 1024 * 1024;        // 文件：Reels 封面 JPEG、8MB
export const IG_MAX_LEAD = 23 * 3600;              // 排程最多 23 小時（container 24 小時過期，留 1 小時緩衝）
export const IG_MIN_LEAD = 300;
export const IG_CAPTION_MAX = 2200, IG_TAGS_MAX = 30;
export const KEEP_DAYS = 7;
const ACCT_TTL = 3600;
const nowSec = () => Math.floor(Date.now() / 1000);
const PERM_HINT = '（Instagram 權限：權杖要有 instagram_basic、instagram_content_publish）';

// ===== IG 帳號：從粉專讀 instagram_business_account，快取 1 小時 =====
const mem = new Map();   // 依權杖組別和粉專區分快取（acct＝{ id, username } 或 null）
const acctKey = (page, pid) => 'ig:acct:' + page + (pid === DEFAULT_PROFILE ? '' : '@' + pid);
export const clearIgCache = () => mem.clear();
// 權限類錯誤轉成清楚的中文原因（缺 instagram_basic／instagram_content_publish）
function permReason(e, token) {
  const detail = token ? e.message.replaceAll(token, '〔權杖〕').slice(0, 200) : errText(e);
  if (e instanceof GraphError && (e.code === 10 || e.code === 3 || (e.code >= 200 && e.code < 300))) return '缺少 Instagram 權限，請主管在權杖加上 instagram_basic、instagram_content_publish：' + detail;
  return detail;
}
async function igAccount(env, page, token, { fresh = false, pid } = {}) {
  const key = acctKey(page, pid || tokenProfile(env, token) || await profileId(env));
  if (!fresh) {
    const hit = mem.get(key);
    if (hit && Date.now() - hit.at < ACCT_TTL * 1000) return hit.acct;
    let cached;
    try { cached = env.CACHE ? await env.CACHE.get(key, 'json') : null; } catch { cached = null; }
    if (cached && typeof cached === 'object' && 'acct' in cached) { mem.set(key, { at: Date.now(), acct: cached.acct }); return cached.acct; }
  }
  const d = await graph(env, 'GET', '/' + page, { fields: 'instagram_business_account{id,username}' }, token);
  const a = d && d.instagram_business_account;
  const acct = a && /^\d{1,30}$/.test(String(a.id)) ? { id: String(a.id), username: String(a.username || '').slice(0, 60) } : null;
  mem.set(key, { at: Date.now(), acct });
  if (env.CACHE) { try { await env.CACHE.put(key, JSON.stringify({ acct }), { expirationTtl: ACCT_TTL }); } catch { /* 快取失敗不影響 */ } }
  return acct;
}
// 只讀快取（記憶體＋KV）的 IG 帳號對照：igId → { username, page }；不打臉書（速率限制卡片補名稱用）
export async function cachedIgNames(env, pageIds, tokens = new Map()) {
  const out = new Map();
  const pid = await profileId(env);
  await Promise.all([...pageIds].map(async (page) => {
    let acct = null;
    const key = acctKey(page, tokenProfile(env, tokens.get(page)?.token) || pid);
    const hit = mem.get(key);
    if (hit) acct = hit.acct;
    else { try { const c = env.CACHE ? await env.CACHE.get(key, 'json') : null; acct = c && c.acct; } catch { acct = null; } }
    if (acct && acct.id) out.set(String(acct.id), { username: acct.username || '', page });
  }));
  return out;
}
// 顯示中的粉專各查一次；沒有 IG 的略過，查失敗附原因（igId 空）
export async function listAccounts(env) {
  const pid = await profileId(env);
  const pages = await listPages(forProfile(env, pid), { withToken: true });
  const out = await Promise.all(pages.map(async (p) => {
    try {
      const a = await igAccount(env, p.id, p.token, { pid });
      return a ? { page: p.id, igId: a.id, username: a.username } : null;
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      return { page: p.id, igId: '', username: '', error: permReason(e) };
    }
  }));
  return out.filter(Boolean);
}

export async function adminPageList(env) {
  const pid = await profileId(env);
  const pages = await listPages(forProfile(env, pid), { all: true, withToken: true });
  const out = [];
  for (let i = 0; i < pages.length; i += 5) {
    out.push(...await Promise.all(pages.slice(i, i + 5).map(async ({ id, name, show, token }) => {
      try {
        return { id, name, shown: show, ig: await igAccount(env, id, token, { fresh: true, pid }) };
      } catch (e) {
        if (!(e instanceof GraphError)) throw e;
        return { id, name, shown: show, ig: null, error: permReason(e, token) };
      }
    })));
  }
  return out;
}

// ===== D1：每支影片 × 每個 IG 帳號一筆 =====
const ready = new WeakSet();
async function ensure(env) {
  if (ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_ig_jobs (ref TEXT NOT NULL, page TEXT NOT NULL, ig_id TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', container TEXT NOT NULL DEFAULT '', upload_url TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, next_start INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, at INTEGER, error TEXT NOT NULL DEFAULT '', permalink TEXT NOT NULL DEFAULT '', media_id TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', cover_name TEXT NOT NULL DEFAULT '', cover_error TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (ref, page))"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS fb_ig_jobs_updated ON fb_ig_jobs(updated)')
  ]);
  // 舊表補欄位：collab（協作者）、via（url＝Instagram 從網址抓）、url_error（網址上傳失敗、改瀏覽器分段的原因）
  for (const col of ["collab TEXT NOT NULL DEFAULT '[]'", "via TEXT NOT NULL DEFAULT ''", "url_error TEXT NOT NULL DEFAULT ''", 'failed_at INTEGER NOT NULL DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE fb_ig_jobs ADD COLUMN ' + col).run(); }
    catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  }
  ready.add(env.DB);
}
const FINAL = ['published', 'failed', 'unknown', 'canceled'];
async function rows(env, ref, page = null) {
  await ensure(env);
  const q = page ? env.DB.prepare('SELECT * FROM fb_ig_jobs WHERE ref = ? AND page = ?').bind(ref, page) : env.DB.prepare('SELECT * FROM fb_ig_jobs WHERE ref = ? ORDER BY created, page').bind(ref);
  return (await q.all()).results || [];
}
async function upd(env, r, fields) {
  const updated = Date.now();
  if (fields.state === 'failed') fields = { ...fields, failed_at: updated };
  const keys = Object.keys(fields);
  Object.assign(r, fields, { updated });
  await env.DB.prepare(`UPDATE fb_ig_jobs SET ${keys.map((k) => k + ' = ?').join(', ')}, updated = ? WHERE ref = ? AND page = ?`)
    .bind(...keys.map((k) => fields[k]), r.updated, r.ref, r.page).run();
}
const whoOf = (r) => { try { const w = JSON.parse(r.who); return { uid: String(w.uid || ''), name: String(w.name || '') }; } catch { return { uid: '', name: '' }; } };
// 給前端的樣子：和影片工作（video.js view）同欄位，page 加 'ig:' 前綴
export const view = (r) => ({
  uploadId: r.ref, page: 'ig:' + r.page, igPage: r.page, kind: 'ig', username: r.username, name: r.name, size: r.size,
  state: r.state, uploaded: r.state === 'uploading' ? r.next_start : r.size, at: r.at ?? null, error: r.error || '', failedAt: r.state === 'failed' ? r.failed_at || null : null,
  cover: r.cover || '', coverError: r.cover_error || '', permalink: /^https:\/\/(www\.)?instagram\.com\//.test(r.permalink || '') ? r.permalink : '', created: r.created, sent: true, via: r.via || '', urlError: r.url_error || ''
});
const jobId = (r) => 'ig:' + r.ref + ':' + r.page;

// ===== 輸入檢查 =====
export function parseStart(b) {
  if (!b || !validUploadId(b.ref) || !/^\d{1,30}$/.test(String(b.page || ''))) return { error: 'bad_request' };
  if (!Number.isInteger(b.size) || b.size < 1 || b.size > IG_MAX_SIZE) return { error: 'bad_request', message: 'Instagram 影片最大 300MB。' };
  const caption = typeof b.caption === 'string' ? b.caption : '';
  if (!caption.trim()) return { error: 'bad_request', message: '沒有影片內文。' };
  if ([...caption].length > IG_CAPTION_MAX) return { error: 'bad_request', message: `Instagram 說明最多 ${IG_CAPTION_MAX} 字（目前 ${[...caption].length} 字）。` };
  if ((caption.match(/#[^\s#]+/g) || []).length > IG_TAGS_MAX) return { error: 'bad_request', message: `Instagram 說明最多 ${IG_TAGS_MAX} 個 hashtag。` };
  if ((caption.match(/@[A-Za-z0-9_.]+/g) || []).length > 20) return { error: 'bad_request', message: 'Instagram 說明最多 20 個 @ 標註。' };
  if (b.duration !== undefined && b.duration !== null && (!Number.isFinite(b.duration) || b.duration < IG_MIN_SEC || b.duration > IG_MAX_SEC)) return { error: 'bad_request', message: 'Instagram Reels 長度要 3 秒到 15 分鐘。' };
  const at = b.at === undefined ? null : b.at;
  if (at !== null && !Number.isInteger(at)) return { error: 'bad_request' };
  if (!igTimeOk(at)) return { error: 'fb_bad_time', message: 'Instagram 排程最多 23 小時內（Instagram 沒有原生排程，影片 24 小時沒發布就會過期），至少 5 分鐘後。' };
  const raw = b.collaborators === undefined ? [] : b.collaborators;
  if (!Array.isArray(raw) || raw.length > 3 || raw.some((s) => typeof s !== 'string' || !/^[A-Za-z0-9_.]{1,30}$/.test(s))) {
    return { error: 'bad_request', message: 'Instagram 協作者最多 3 個，帳號限 1～30 個英數字、底線或句點。' };
  }
  const collaborators = [...new Set(raw.map((s) => s.toLowerCase()))];
  return { ref: b.ref, page: String(b.page), size: b.size, caption, at, collaborators, name: typeof b.name === 'string' ? b.name.slice(0, 200) : '', noUrl: b.noUrl === true };
}
export const igTimeOk = (at, now = nowSec()) => at === null || (Number.isInteger(at) && at >= now + IG_MIN_LEAD && at <= now + IG_MAX_LEAD);

// ===== start：建 REELS container（resumable） =====
// 封面：影片發布已存在 KV（fbv:cover:<ref>，POST /fb/video/cover）。IG 只收 JPEG、≤8MB；存 R2 拿公開網址給 cover_url
async function prepareCover(env, ref, origin) {
  let got = null;
  try { got = env.CACHE ? await env.CACHE.getWithMetadata('fbv:cover:' + ref, 'arrayBuffer') : null; } catch { got = null; }
  if (!got || !got.value) return { url: '', name: '', note: '' };   // 沒選封面：不帶，IG 自動取
  const bytes = new Uint8Array(got.value);
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return { url: '', name: '', note: 'Instagram 封面只收 JPG，這張 PNG 沒有套用' };
  if (bytes.length > IG_COVER_MAX) return { url: '', name: '', note: 'Instagram 封面超過 8MB，沒有套用' };
  try { const p = await putPublic(env, bytes, 'image/jpeg', origin); return { url: p.url, name: p.name, note: '' }; }
  catch (e) { return { url: '', name: '', note: '封面暫存失敗：' + errText(e) }; }
}
const dropCover = async (env, r) => { if (r.cover_name) { try { await dropPublic(env, r.cover_name); } catch { /* cron 會清 */ } } };

export async function startIg(env, form, who, origin = '') {
  const tokens = await pageTokens(env);
  const t = tokens.get(form.page);
  if (!t) return { error: 'bad_request', message: '找不到這個粉專（token 沒有管理權限）' };
  const old = (await rows(env, form.ref, form.page))[0];
  if (old && !['failed', 'canceled'].includes(old.state)) return { jobs: [view(old)], next: old.state === 'uploading' ? { start: old.next_start, end: Math.min(old.size, old.next_start + IG_CHUNK) } : null };
  // 重新上傳 IG：上傳到一半失敗（影片容器已建好、還沒傳完、未滿 23 小時）→ 從斷掉的位置接著傳，說明沿用建立容器時的（容器建好就不能改）
  //   推論：rupload 可用 offset 接續（文件只寫 offset header），接不上會再失敗，下次重試仍從同位置；排程時間改用這次送來的
  if (old && old.state === 'failed' && old.container && old.upload_url && old.next_start > 0 && old.next_start < old.size && Date.now() - old.created < IG_MAX_LEAD * 1000
      && (form.at === null || form.at <= Math.floor(old.created / 1000) + IG_MAX_LEAD)) {   // 排程不能超過容器 24 小時期限（留 1 小時），超過就重建
    // 先問 Instagram 實際收到多少（video_status.uploading_phase.bytes_transferred），讀不到才用自己記的位置
    const bt = await igTransferred(env, old.container, t.token);
    const from = bt !== null && bt <= old.size ? bt : old.next_start;   // bt＝0 也照用（Instagram 沒收到就從頭）
    await upd(env, old, { state: 'uploading', error: '', url_error: '', at: form.at, next_start: from });
    if (from >= old.size) return finishUploaded(env, old);
    return { jobs: [view(old)], next: { start: from, end: Math.min(old.size, from + IG_CHUNK) } };
  }
  let acct;
  try { acct = await igAccount(env, form.page, t.token); }
  catch (e) { if (!(e instanceof GraphError)) throw e; return { error: 'fb_error', message: 'Instagram：' + permReason(e) }; }
  if (!acct) return { error: 'bad_request', message: '這個粉專沒有連結 Instagram 專業帳號。' };
  const collaborators = old?.state === 'failed' ? JSON.parse(old.collab) : (form.collaborators || []);
  if (collaborators.length && !acct.username) return { error: 'bad_request', message: '未取得 Instagram 發布主帳號名稱，請到進階設定重新讀取粉專與 IG。' };
  if (collaborators.includes(acct.username.toLowerCase())) return { error: 'bad_request', message: 'Instagram 發布主帳號不能邀請自己協作。' };
  const now = Date.now();
  const row = { ref: form.ref, page: form.page, ig_id: acct.id, username: acct.username, container: '', upload_url: '', name: form.name, size: form.size, next_start: 0, state: 'uploading', at: form.at, error: '', failed_at: 0, permalink: '', media_id: '', via: '', url_error: '', collab: JSON.stringify(collaborators), who: JSON.stringify({ uid: String(who && who.uid || ''), name: String(who && who.name || '') }), created: now, updated: now };
  const cv = await prepareCover(env, form.ref, origin);
  if (cv.note) { row.cover = 'failed'; row.cover_error = cv.note; }
  const create = (cover) => graph(env, 'POST', '/' + acct.id + '/media', { media_type: 'REELS', upload_type: 'resumable', caption: form.caption, share_to_feed: 'true', ...(cover ? { cover_url: cover } : {}), ...(collaborators.length ? { collaborators } : {}) }, t.token);
  try {
    let d;
    if (cv.url) {
      row.cover_name = cv.name;
      try { d = await create(cv.url); row.cover = 'done'; }
      catch (e) {   // 封面失敗不影響發布：不帶封面再建一次
        if (!(e instanceof GraphError) || isTokenError(e) || isRateLimit(e)) throw e;
        row.cover = 'failed'; row.cover_error = '封面沒有套用：' + errText(e);
        await dropCover(env, row); row.cover_name = '';
        d = await create('');
      }
    } else d = await create('');
    row.container = String(d.id || '');
    if (!/^\d{1,30}$/.test(row.container)) throw new GraphError(-1, 'Instagram 沒有回傳影片容器', 200);
    row.upload_url = /^https:\/\/rupload\.facebook\.com\//.test(String(d.uri || '')) ? String(d.uri) : `https://rupload.facebook.com/ig-api-upload/v27.0/${row.container}`;
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    row.state = 'failed'; row.error = permReason(e); row.failed_at = Date.now();
    await dropCover(env, row); row.cover_name = '';
  }
  const cols = Object.keys(row);
  await env.DB.prepare(`INSERT INTO fb_ig_jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(ref, page) DO UPDATE SET ${cols.filter((c) => c !== 'ref' && c !== 'page').map((c) => c + ' = excluded.' + c).join(', ')}`)
    .bind(...cols.map((c) => row[c])).run();
  // 影片只傳一次：臉書上傳時已把整支存在 R2 → 叫 Instagram 用 file_url 自己來抓；失敗或沒有完整暫存才改回瀏覽器分段（noUrl＝前端「重新上傳 IG」指定不用網址）
  if (row.state === 'uploading' && !form.noUrl && origin) {
    const done = await uploadByUrl(env, row, t.token, origin);
    if (done) return done;
  }
  return { jobs: [view(row)], next: row.state === 'uploading' ? { start: 0, end: Math.min(row.size, IG_CHUNK) } : null };
}

// Instagram 上傳階段與已收位元組；欄位缺失或無效時保持未知。
async function igUploadStatus(env, container, token) {
  try {
    const d = await graph(env, 'GET', '/' + container, { fields: 'id,status,status_code,video_status' }, token);
    const phase = d?.video_status?.uploading_phase;
    const value = phase?.bytes_transferred;
    const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
    return { bytes: Number.isSafeInteger(n) && n >= 0 ? n : null, status: statusLabel(d?.status_code), phase: statusLabel(phase?.status) };
  } catch (e) { return { bytes: null, statusError: e instanceof GraphError ? e.code : null }; }
}
const statusLabel = (s) => typeof s === 'string' && /^[a-z_-]{1,40}$/i.test(s) ? s : null;
export async function igTransferred(env, container, token) { return (await igUploadStatus(env, container, token)).bytes; }
// file_url：rupload 不帶本文、header file_url＝Worker 公開網址（/pubv/<tok>.mp4），Instagram 自己下載
async function uploadByUrl(env, r, token, origin) {
  let got;
  try { got = await fullVideo(env, r.ref, r.size); } catch { got = null; }
  if (!got) return null;
  let res, data;
  try {
    res = await fetch(r.upload_url, { method: 'POST', headers: { Authorization: 'OAuth ' + token, file_url: videoUrl(origin, got.tok) } });
    data = await res.json().catch(() => null);
  } catch { data = null; res = null; }
  if (!res || !res.ok || !data || data.error || data.success === false) {
    const why = res ? ruploadError(res.status, data).message : '連不上臉書';
    await upd(env, r, { error: '', url_error: ('改由瀏覽器上傳（網址上傳失敗：' + why + '）').slice(0, 300) });
    return null;
  }
  await upd(env, r, { via: 'url' });
  return finishUploaded(env, r);
}
// 整支傳完：排工作（at＝現在起先輪詢處理進度，到點才發布）
async function finishUploaded(env, r) {
  const wrap = () => ({ jobs: [view(r)], next: null });
  const at = r.at ?? null;
  try {
    await armJob(env, jobId(r), { kind: 'ig', at: nowSec() + 10, payload: { ref: r.ref, page: r.page, igId: r.ig_id, container: r.container, at, who: whoOf(r) } });
  } catch (e) {
    await dropCover(env, r);
    await upd(env, r, { next_start: r.size, state: 'failed', error: 'Instagram 排程工作建立失敗：' + errText(e) });
    return wrap();
  }
  await upd(env, r, { next_start: r.size, state: at !== null ? 'scheduled' : 'processing', error: '' });
  await audit(env, whoOf(r), at !== null ? 'ig_schedule' : 'ig_publish', r.page, r.container, at !== null ? 'at=' + at : '');
  return wrap();
}

// ===== chunk：offset 相符才轉給 rupload；最後一段傳完自動排工作 =====
const retryable = (e) => e instanceof GraphError && (e.uncertain || e.retriable || e.status >= 500 || e.code === 1 || e.code === 2);
export async function chunkIg(env, ref, page, start, bytes) {
  const r = (await rows(env, ref, page))[0];
  if (!r) return { error: 'not_found' };
  const wrap = () => ({ jobs: [view(r)], next: r.state === 'uploading' ? { start: r.next_start, end: Math.min(r.size, r.next_start + IG_CHUNK) } : null });
  if (r.state !== 'uploading') return wrap();
  if (start < r.next_start) return wrap();                      // 重送已收下的段：不再轉，讓前端依 next 接著傳
  if (start > r.next_start || start + bytes.length > r.size) return { error: 'bad_request', message: '上傳位置不符。' };
  const t = (await pageTokens(env).catch(() => new Map())).get(r.page);
  if (!t) { await upd(env, r, { state: 'failed', error: '找不到這個粉專（token 沒有管理權限）' }); return wrap(); }
  const end = start + bytes.length;
  try {
    try { await ruploadPart(r, t.token, start, bytes); } catch (e) { if (!retryable(e)) throw e; await ruploadPart(r, t.token, start, bytes); }
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    // 被拒時先問 Instagram 實際收到多少：已收完這段＝當成功；收到一部分（比這段起點多）＝從那裡接著傳；其他才算失敗
    //   （常見原因推論：前一次回應斷了其實已收下，重送時位置對不上就 400）
    const { bytes: reported, ...status } = await igUploadStatus(env, r.container, t.token);
    const bt = reported !== null && reported <= r.size ? reported : null;
    if (bt !== null && bt >= end && bt <= r.size) { /* 已收下：照成功處理 */ }
    else if (bt !== null && bt > start && bt < end) { await upd(env, r, { next_start: bt }); return wrap(); }
    else {
      console.warn('ig upload rejected', { offset: start, chunkBytes: bytes.length, totalBytes: r.size, finalChunk: end === r.size,
        http: e.status, code: e.code, subcode: e.subcode ?? null, retriable: e.retriable === true, traceId: e.traceId ?? null, receivedBytes: bt, ...status });
      // 不刪封面暫存：重新上傳 IG 會接著用同一個容器（cover_url 指向它），沒用到的由 cron 2 天後清
      const received = bt === null ? 'Instagram 未回報收到的位元組數' : bt < 1048576 ? `Instagram 已收到 ${bt} 位元組` : `Instagram 已收到 ${(bt / 1048576).toFixed(1)}MB`;
      await upd(env, r, { state: 'failed', error: `Instagram ${Math.floor(start / 1048576)}MB 處上傳失敗：${errText(e)}（${received}）` });
      return wrap();
    }
  }
  if (end < r.size) { await upd(env, r, { next_start: end }); return wrap(); }
  return finishUploaded(env, r);
}

// ===== 工作（jobs.js）：輪詢 status_code → 到點 media_publish → 讀 permalink =====
const MSG = { EXPIRED: 'Instagram 影片超過 24 小時沒有發布，已過期。', ERROR: 'Instagram 處理影片失敗（影片格式、長度或大小不符 Reels 規格）。' };
registerJob('ig', {
  async run(env, job) {
    const p = job.payload || {}, st = job.state;
    const t = (await pageTokens(env)).get(p.page);
    if (!t) return { fail: '找不到這個粉專（token 沒有管理權限）' };
    const guard = (e) => {
      if (!(e instanceof GraphError)) throw e;
      if (isRateLimit(e)) return { wait: 900, error: errText(e) };   // 限流長等待
      if (isTokenError(e)) return { fail: errText(e) };
      return { wait: 60, error: errText(e) };
    };
    let sc, detail = '';
    try { const d = await graph(env, 'GET', '/' + p.container, { fields: 'status_code,status' }, t.token); sc = d && d.status_code; detail = String((d && d.status) || ''); }
    catch (e) { return guard(e); }
    if (sc === 'ERROR') return { fail: MSG.ERROR + (detail ? '（' + detail.slice(0, 120) + '）' : '') };
    if (sc === 'EXPIRED') return { fail: MSG.EXPIRED };
    if (sc === 'PUBLISHED') return { done: true, result: { mediaId: st.mediaId || '', permalink: st.permalink || '' } };   // 結果不明後查到已發布：不重發
    const now = nowSec();
    if (sc !== 'FINISHED') return { wait: 30 };                       // IN_PROGRESS 或其他：等處理完
    if (p.at && now < p.at) return { wait: Math.min(p.at - now, 3 * 3600) };   // 還沒到排程時間（每 3 小時最多醒來確認一次有沒有過期）
    let id;
    try { const d = await graph(env, 'POST', '/' + p.igId + '/media_publish', { creation_id: p.container }, t.token); id = d && d.id; }
    catch (e) {
      if (e instanceof GraphError && e.code === 9007) return { wait: 30 };   // 容器還沒處理好
      if (e instanceof GraphError && e.uncertain) return { wait: 20, error: errText(e) };   // 結果不明：下一輪先查 container 狀態，已發布就不重發
      return guard(e);
    }
    st.mediaId = String(id || '');
    let permalink = '';
    try { const d = await graph(env, 'GET', '/' + id, { fields: 'permalink' }, t.token); permalink = String((d && d.permalink) || ''); } catch { /* 沒讀到連結不影響發布 */ }
    return { done: true, result: { mediaId: st.mediaId, permalink } };
  },
  // 結束（成功／失敗／取消）：寫回 D1
  async ended(env, job) {
    const p = job.payload || {};
    const r = (await rows(env, p.ref, p.page))[0];
    if (r) await syncRow(env, r, job);
  }
});
async function syncRow(env, r, j) {
  if (FINAL.includes(r.state)) return;
  if (['done', 'failed', 'canceled'].includes(j.status)) await dropCover(env, r);   // 發布完成（或不會發布了）：刪公開暫存封面
  if (j.status === 'done' || j.status === 'canceled') await dropVideoIfDone(env, r.ref, r.page);
  if (j.status === 'done') await upd(env, r, { state: 'published', error: '', media_id: String((j.result && j.result.mediaId) || ''), permalink: String((j.result && j.result.permalink) || '') });
  else if (j.status === 'failed') await upd(env, r, { state: 'failed', error: String(j.error || '失敗').slice(0, 300) });
  else if (j.status === 'canceled') await upd(env, r, { state: 'canceled' });
  else if (j.error && j.error !== r.error) await upd(env, r, { error: String(j.error).slice(0, 300) });   // 暫時性錯誤顯示，但還在重試
}

// 這支影片的 IG 都發布或取消了 → 刪 R2 暫存影片（失敗的留著給「重新上傳 IG」用，cron 1 天後清）
async function dropVideoIfDone(env, ref, justPage = '') {
  try {
    const list = await rows(env, ref);
    if (list.every((x) => x.page === justPage || ['published', 'canceled'].includes(x.state))) await dropVideo(env, ref);
  } catch { /* cron 會清 */ }
}

// ===== 狀態、取消、列表 =====
export async function statusIg(env, ref) {
  const list = await rows(env, ref);
  if (!list.length) return { error: 'not_found' };
  for (const r of list) {
    if (!['processing', 'scheduled'].includes(r.state)) continue;
    try { const j = await jobStatus(env, jobId(r)); if (j && j.status && j.status !== 'none') await syncRow(env, r, j); } catch { /* 下次再問 */ }
  }
  return { jobs: list.map(view), next: null };
}
export async function cancelIg(env, ref, page = null) {
  const list = (await rows(env, ref)).filter((r) => !page || r.page === page);
  if (!list.length) return { error: 'not_found' };
  for (const r of list) {
    if (!['uploading', 'processing', 'scheduled'].includes(r.state)) continue;
    if (r.state !== 'uploading') {
      try { await cancelJob(env, jobId(r)); } catch { /* 取消失敗：不改狀態 */ continue; }
    }
    await dropCover(env, r);
    await upd(env, r, { state: 'canceled', error: '' });
  }
  await dropVideoIfDone(env, ref);
  return { jobs: (await rows(env, ref)).map(view), next: null };
}
export async function listIgJobs(env) {
  await ensure(env);
  try { await env.DB.prepare('DELETE FROM fb_ig_jobs WHERE updated < ?').bind(Date.now() - KEEP_DAYS * 86400000).run(); } catch { /* 靜默 */ }
  const { results } = await env.DB.prepare('SELECT * FROM fb_ig_jobs ORDER BY created DESC, page LIMIT 300').all();
  return (results || []).map(view);
}

// ===== 路由 =====
export function registerIg(route) {
  const out = (request, env, r) => (r.error ? fail(request, env, r.error, r.message) : ok(request, env, r));
  const body = async (request, max) => { const buf = await readBody(request, max); if (!buf) return null; try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; } };
  const guarded = (fn) => async (request, env, ctx, m, me) => {
    try { return await fn(request, env, ctx, m, me); }
    catch (e) {
      if (e instanceof FbSetupError) return fail(request, env, e.code);
      if (e instanceof GraphError) return fail(request, env, 'fb_error', '臉書：' + String(e.message).slice(0, 200));
      throw e;
    }
  };
  route('GET', /^\/fb\/ig\/accounts$/, guarded(async (request, env) => ok(request, env, await listAccounts(env), { 'cache-control': 'no-store' })), 'vview');
  route('POST', /^\/fb\/ig\/start$/, guarded(async (request, env, ctx, m, me) => {
    const form = parseStart(await body(request, 20000));
    if (form.error) return fail(request, env, form.error, form.message);
    return out(request, env, await startIg(env, form, me.who, new URL(request.url).origin));
  }), 'vpost');
  route('POST', /^\/fb\/ig\/chunk$/, guarded(async (request, env) => {
    const q = new URL(request.url).searchParams;
    const ref = q.get('u') || '', page = q.get('p') || '', start = Number(q.get('start'));
    if (!validUploadId(ref) || !/^\d{1,30}$/.test(page) || !Number.isInteger(start) || start < 0) return fail(request, env, 'bad_request');
    const t0 = Date.now();
    const buf = await readBody(request, IG_CHUNK);
    if (!buf) return fail(request, env, 'too_large');
    if (!buf.length) return fail(request, env, 'bad_request');
    const t1 = Date.now();
    const r = await chunkIg(env, ref, page, start, buf);
    return out(request, env, r && !r.error ? { ...r, ms: { read: t1 - t0, fwd: Date.now() - t1 } } : r);
  }), 'vpost');
  route('GET', /^\/fb\/ig\/status$/, guarded(async (request, env) => {
    const u = new URL(request.url).searchParams.get('ids') || '';
    if (!validUploadId(u)) return fail(request, env, 'bad_request');
    return out(request, env, await statusIg(env, u));
  }), 'vview');
  route('POST', /^\/fb\/ig\/cancel$/, guarded(async (request, env) => {
    const b = await body(request, 4096);
    if (!b || !validUploadId(b.ref) || (b.page !== undefined && !/^\d{1,30}$/.test(String(b.page)))) return fail(request, env, 'bad_request');
    return out(request, env, await cancelIg(env, b.ref, b.page === undefined ? null : String(b.page)));
  }), 'vpost');
  route('GET', /^\/fb\/ig\/jobs$/, guarded(async (request, env) => ok(request, env, await listIgJobs(env))), 'vview');
}
