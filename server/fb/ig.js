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
// 沒有臉書粉專的 IG（2026-12-25）：管理頁「統一登入」連結的帳號（iglogin.js，via='unified'）走同一套流程，「page」＝IG 帳號 ID。
//   官方文件（instagram-platform/content-publishing 主機表，2026-12-25 核對）：統一登入用 Business Integration System User 權杖打 graph.facebook.com／rupload.facebook.com，支援分段續傳。
//   Instagram 登入（非統一登入，graph.instagram.com）的帳號不支援發布，不列出。
// 不做：草稿、多文發佈、放待排 2359、留言、封面、RD。
import { ok, fail, readBody, selfBase } from '../core/http.js';
import { audit } from '../core/staff.js';
import { graph, GraphError, isRateLimit, isTokenError } from './graph.js';
import { listPages, pageTokens, FbSetupError } from './pages.js';
import { forProfile, profileId, tokenProfile, DEFAULT_PROFILE } from './tokenstore.js';
import { rows as fbRows, ruploadPart, ruploadError, validUploadId, errText } from './video.js';
import { registerJob, armJob, cancelJob, editJob, jobStatus } from './jobs.js';
import { putPublic, dropPublic } from '../core/pubimg.js';
import { streamCandidate } from './videostream.js';
import { fullVideo, videoUrl, dropVideo, keepChunk } from '../core/pubvideo.js';
import { listAccounts as listDirect, getAccount as getDirect } from './iglogin.js';
import { readIgNames, validIgNames, saveIgNames } from './ignames.js';

export const IG_CHUNK = 16 * 1024 * 1024;          // 一段最多 16MB（使用者指定；每次請求短、記憶體少、失敗重傳量小）
export const IG_MAX_SIZE = 300 * 1024 * 1024;      // 文件：Reels 檔案上限 300MB
export const IG_MIN_SEC = 3, IG_MAX_SEC = 15 * 60; // 文件：Reels 長度 3 秒～15 分鐘
export const IG_COVER_MAX = 8 * 1024 * 1024;        // 文件：Reels 封面 JPEG、8MB
export const IG_MAX_LEAD = 23 * 3600;              // 排程最多 23 小時（container 24 小時過期，留 1 小時緩衝）
export const IG_MIN_LEAD = 300;
export const IG_CAPTION_MAX = 2200, IG_TAGS_MAX = 30;
export const KEEP_DAYS = 7;
const IG_TIME_MESSAGE = 'Instagram 排程最多 23 小時內（Instagram 沒有原生排程，影片 24 小時沒發布就會過期），至少 5 分鐘後。';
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
// 發布目標的權杖：粉專 → 粉專權杖；否則找統一登入連結的 IG 帳號（direct＝IG 帳號本身，不用再查粉專）
async function targetToken(env, page) {
  const t = (await pageTokens(env)).get(page);
  if (t) return t;
  const a = await getDirect(env, page);
  return a && a.via === 'unified' ? { token: a.token, direct: { id: a.id, username: a.username } } : null;
}
const NO_TOKEN = '找不到這個粉專或 Instagram 帳號（權杖沒有管理權限或已移除）';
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
  const list = out.filter(Boolean);
  // 同一個 IG 已由粉專帶出就不重複列
  const linked = new Set(list.map((x) => x.igId));
  for (const a of await listDirect(env)) {
    if (a.via !== 'unified' || !a.show || a.broken || linked.has(a.id)) continue;
    list.push({ page: a.id, igId: a.id, username: a.username, name: a.short || a.id, direct: true });
  }
  const names = await readIgNames(env);   // label＝管理頁設定的簡稱（沒設定就不帶）
  return list.map((x) => (names[x.igId] ? { ...x, label: names[x.igId] } : x));
}

// 管理頁 /admin/ig/settings：看得到、可發布的 IG 帳號各自的簡稱
export async function adminIgNames(request, env, path) {
  if (path !== '/admin/ig/settings') return null;
  if (request.method !== 'GET' && request.method !== 'POST') return null;
  if (request.method === 'POST') {
    const buf = await readBody(request, 65536);
    let body = null;
    try { body = buf && JSON.parse(new TextDecoder().decode(buf)); } catch { /* 格式不對 */ }
    const list = validIgNames(body);
    if (!list) return fail(request, env, 'bad_request', '簡稱最多 20 個字。');
    await saveIgNames(env, list);
  }
  const pid = await profileId(env);
  const pages = new Map((await listPages(forProfile(env, pid))).map((p) => [p.id, p.short]));
  const seen = new Set(), accounts = [];
  for (const a of await listAccounts(env)) {
    if (!a.igId || seen.has(a.igId)) continue;
    seen.add(a.igId);
    accounts.push({ id: a.igId, username: a.username, page: a.direct ? '' : pages.get(a.page) || '', short: a.label || '' });
  }
  return ok(request, env, { accounts });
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
  for (const col of ["collab TEXT NOT NULL DEFAULT '[]'", "via TEXT NOT NULL DEFAULT ''", "url_error TEXT NOT NULL DEFAULT ''", 'failed_at INTEGER NOT NULL DEFAULT 0', 'draft INTEGER NOT NULL DEFAULT 0']) {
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
// draft = 0：原有流程，1：預先上傳，2：已明確送出。
const mayUseDraft = (r, me) => !r.draft || me?.admin || (me?.who?.uid && String(me.who.uid) === whoOf(r).uid);
async function updateDraft(env, r, fields) {
  const keys = Object.keys(fields);
  const updated = Date.now();
  const result = await env.DB.prepare(`UPDATE fb_ig_jobs SET ${keys.map((k) => k + ' = ?').join(', ')}, updated = ?
    WHERE ref = ? AND page = ? AND container = ? AND state = ? AND next_start = ? AND draft = ? AND updated = ?`)
    .bind(...keys.map((k) => fields[k]), updated, r.ref, r.page, r.container, r.state, r.next_start, r.draft, r.updated).run();
  if (!result.meta?.changes) return false;
  Object.assign(r, fields, { updated });
  return true;
}
// 給前端的樣子：和影片工作（video.js view）同欄位，page 加 'ig:' 前綴
export const view = (r) => ({
  uploadId: r.ref, page: 'ig:' + r.page, igPage: r.page, kind: 'ig', username: r.username, name: r.name, size: r.size,
  state: r.state, uploaded: r.state === 'uploading' || r.draft === 1 ? r.next_start : r.size, at: r.at ?? null, error: r.error || '', failedAt: r.state === 'failed' ? r.failed_at || null : null,
  cover: r.cover || '', coverError: r.cover_error || '', permalink: /^https:\/\/(www\.)?instagram\.com\//.test(r.permalink || '') ? r.permalink : '', created: r.created, sent: r.draft !== 1, via: r.via || '', urlError: r.url_error || ''
});
const jobId = (r) => 'ig:' + r.ref + ':' + r.page;
const partReply = (r) => ({ jobs: [view(r)], next: r.state === 'uploading' ? { start: r.next_start, end: Math.min(r.size, r.next_start + IG_CHUNK) } : null });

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
  if (!igTimeOk(at)) return { error: 'fb_bad_time', message: IG_TIME_MESSAGE };
  const raw = b.collaborators === undefined ? [] : b.collaborators;
  if (!Array.isArray(raw) || raw.length > 3 || raw.some((s) => typeof s !== 'string' || !/^[A-Za-z0-9_.]{1,30}$/.test(s))) {
    return { error: 'bad_request', message: 'Instagram 協作者最多 3 個，帳號限 1～30 個英數字、底線或句點。' };
  }
  const collaborators = [...new Set(raw.map((s) => s.toLowerCase()))];
  const draft = b.draft === true;
  if (draft && (at !== null || collaborators.length)) return { error: 'bad_request', message: '預先上傳只接受影片內文，請在發布時確認排程。' };
  return { ref: b.ref, page: String(b.page), size: b.size, caption, at, collaborators, name: typeof b.name === 'string' ? b.name.slice(0, 200) : '', noUrl: b.noUrl === true, ...(draft ? { draft } : {}) };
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

export async function startIg(env, form, who, origin = '', admin = false) {
  const old = (await rows(env, form.ref, form.page))[0];
  if (old && !mayUseDraft(old, { who, admin })) return { error: 'forbidden' };
  if (old && Boolean(old.draft) !== Boolean(form.draft)) return { error: 'bad_request', message: '請為這筆上傳使用新的影片識別碼。' };
  const t = await targetToken(env, form.page);
  if (!t) return { error: 'bad_request', message: NO_TOKEN };
  if (old && (old.draft === 2 || !['failed', 'canceled'].includes(old.state))) return partReply(old);
  // 以 Meta 的容器狀態和已收位元組判斷是否可續傳；沒有確認的進度就重建容器。
  if (old?.state === 'failed' && old.container && old.size === form.size) {
    if (old.next_start === old.size && !old.draft) {
      // 整支已收完但排程回應可能遺失：先確認原工作，避免重開容器造成重複發布。
      let job;
      try { job = await jobStatus(env, jobId(old)); } catch { /* 排程狀態無法確認 */ }
      if (!job?.ok) return { error: 'busy', message: '無法確認原本的 Instagram 排程，請稍後再試。' };
      if (job.container === old.container && ['pending', 'running', 'done'].includes(job.status)) {
        return applyArmedIg(env, old, job.publishAt, { ...job, alreadyArmed: true });
      }
    }
    const status = await igUploadStatus(env, old.container, t.token);
    // 舊版已誤判的預傳，先沿用原容器，不能因 uploading_phase.error 就重開。
    if (old.draft === 1 && old.error?.includes('Instagram 從伺服器取片失敗') && status.status === 'IN_PROGRESS') {
      return verifyDraftResult(env, old, status);
    }
    if (status.status === 'PUBLISHED') {
      return updateUpload(env, old, { state: 'published', error: '', next_start: old.size });
    }
    const deadline = Math.floor(old.created / 1000) + IG_MAX_LEAD;
    if (nowSec() < deadline && (form.at === null || form.at <= deadline)) {
      if (status.status === 'FINISHED' || (igCanResume(status) && (status.bytes === old.size || (old.next_start === old.size && status.status === 'IN_PROGRESS')))) {
        return completeUpload(env, old, form.at);
      }
      if (old.upload_url && igCanResume(status) && status.bytes !== null && status.bytes < old.size) {
        return updateUpload(env, old, { state: 'uploading', error: '', url_error: '', at: form.at, next_start: status.bytes });
      }
    }
    if (old.next_start === old.size && !status.status) return { error: 'busy', message: '無法確認 Instagram 容器狀態，請稍後再試。' };
  }
  let acct;
  try { acct = t.direct || await igAccount(env, form.page, t.token); }
  catch (e) { if (!(e instanceof GraphError)) throw e; return { error: 'fb_error', message: 'Instagram：' + permReason(e) }; }
  if (!acct) return { error: 'bad_request', message: '這個粉專沒有連結 Instagram 專業帳號。' };
  const collaborators = old?.state === 'failed' ? JSON.parse(old.collab) : (form.collaborators || []);
  if (collaborators.length && !acct.username) return { error: 'bad_request', message: '未取得 Instagram 發布主帳號名稱，請到進階設定重新讀取粉專與 IG。' };
  if (collaborators.includes(acct.username.toLowerCase())) return { error: 'bad_request', message: 'Instagram 發布主帳號不能邀請自己協作。' };
  const now = Date.now();
  const row = { ref: form.ref, page: form.page, ig_id: acct.id, username: acct.username, container: '', upload_url: '', name: form.name, size: form.size, next_start: 0, state: 'uploading', at: form.at, error: '', failed_at: 0, permalink: '', media_id: '', cover: '', cover_name: '', cover_error: '', via: '', url_error: '', collab: JSON.stringify(collaborators), who: old?.draft ? old.who : JSON.stringify({ uid: String(who && who.uid || ''), name: String(who && who.name || '') }), created: now, updated: now, draft: form.draft ? 1 : 0 };
  const cv = form.draft ? {} : await prepareCover(env, form.ref, origin);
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
  const replace = row.draft
    ? "fb_ig_jobs.draft = 1 AND fb_ig_jobs.state = ? AND fb_ig_jobs.updated = ? AND fb_ig_jobs.container = ?"
    : 'fb_ig_jobs.draft = 0';
  const expected = row.draft ? [old?.state ?? '', old?.updated ?? 0, old?.container ?? ''] : [];
  const stored = await env.DB.prepare(`INSERT INTO fb_ig_jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(ref, page) DO UPDATE SET ${cols.filter((c) => c !== 'ref' && c !== 'page').map((c) => c + ' = excluded.' + c).join(', ')} WHERE ${replace}`)
    .bind(...cols.map((c) => row[c]), ...expected).run();
  if (!stored.meta?.changes) {
    await dropCover(env, row);
    const current = (await rows(env, form.ref, form.page))[0];
    if (!current || Boolean(current.draft) !== Boolean(form.draft) || !mayUseDraft(current, { who, admin })) return { error: 'busy' };
    return partReply(current);
  }
  if (old?.cover_name && old.cover_name !== row.cover_name) await dropCover(env, old);
  // 影片只傳一次：臉書上傳時已把整支存在 R2 → 叫 Instagram 用 file_url 自己來抓；失敗或沒有完整暫存才改回瀏覽器分段（noUrl＝前端「重新上傳 IG」指定不用網址）
  const staged = row.size > IG_CHUNK;   // 超過一段：只能走網址（見 chunkIg），不再有「改回瀏覽器分段」
  if (row.state === 'uploading' && !form.draft && staged && origin) await saveAlt(env, row, { caption: form.caption, cover: row.cover === 'done' ? cv.url : '' });
  if (row.state === 'uploading' && !form.draft && (!form.noUrl || staged) && origin) {
    // file_url 被拒時改走標準 video_url（不走 rupload）：同一份暫存、不用重傳；容器改建、之後一樣由工作輪詢處理進度
    const viaVideoUrl = async ({ tok, why, detail }) => {
      let d;
      try {
        d = await graph(env, 'POST', '/' + acct.id + '/media', { media_type: 'REELS', video_url: videoUrl(origin, tok), caption: form.caption, share_to_feed: 'true', ...(row.cover === 'done' && cv.url ? { cover_url: cv.url } : {}), ...(collaborators.length ? { collaborators } : {}) }, t.token);
      } catch (e) {
        if (!(e instanceof GraphError)) throw e;
        console.warn('ig video_url rejected', { code: e.code, subcode: e.subcode ?? null, message: errText(e) });
        return { note: errText(e).slice(0, 160) };
      }
      const id = String(d?.id || '');
      if (!/^\d{1,30}$/.test(id)) return { note: 'Instagram 沒有回傳容器編號' };
      await upd(env, row, { container: id, upload_url: '', via: 'video_url', error: '', url_error: ('file_url 被拒（' + why + (detail ? '，' + detail : '') + '），已改用標準網址上傳').slice(0, 300) });
      return { reply: await finishUploaded(env, row) };
    };
    const done = await uploadByUrl(env, row, t.token, origin, { staged, onReject: staged ? viaVideoUrl : null });
    if (done) return done;
  }
  return partReply(row);
}

// Instagram 上傳階段與已收位元組；欄位缺失或無效時保持未知。
async function igUploadStatus(env, container, token) {
  try { return await readContainer(env, container, token); }
  catch (e) { return { bytes: null, statusError: e instanceof GraphError ? e.code : null }; }
}

// 同一次判斷只用一份容器狀態。排程工作保留原始錯誤以處理限流及權杖失效。
async function readContainer(env, container, token, withPhase = true) {
  let d;
  try {
    const fields = withPhase ? 'id,status,status_code,video_status' : 'status_code,status';
    d = await graph(env, 'GET', '/' + container, { fields }, token);
  } catch (e) {
    if (!withPhase || !(e instanceof GraphError) || e.code !== 100) throw e;
    // video_status 未列在 IG Container 公開欄位，仍可查正式欄位判斷能否發布。
    d = await graph(env, 'GET', '/' + container, { fields: 'id,status,status_code' }, token);
  }
  const phase = d?.video_status?.uploading_phase;
  const value = phase?.bytes_transferred ?? phase?.bytes_transfered;
  const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
  return { bytes: Number.isSafeInteger(n) && n >= 0 ? n : null, status: statusLabel(d?.status_code), detail: typeof d?.status === 'string' ? d.status.slice(0, 200) : '', phase: statusLabel(phase?.status), processing: statusLabel(d?.video_status?.processing_phase?.status) };
}
const statusLabel = (s) => typeof s === 'string' && /^[a-z_-]{1,40}$/i.test(s) ? s : null;
const igCanResume = (s) => !['ERROR', 'EXPIRED'].includes(s.status) && s.phase !== 'error';
export async function igTransferred(env, container, token) { return (await igUploadStatus(env, container, token)).bytes; }
// file_url：rupload 不帶本文、header file_url＝Worker 公開網址（/pubv/<tok>.mp4），Instagram 自己下載
// staged＝超過一段的影片（瀏覽器分段存 R2）：Instagram 不累計多次 POST，所以網址上傳失敗不能再改回瀏覽器分段 → 直接標失敗並說明原因，
//   暫存還在，按「重新上傳 IG」會直接重試網址上傳，不用重傳影片。final＝最後一段到了，暫存卻不完整也算失敗。
//   done＝上傳成功後接什麼（預設排工作；預傳草稿只標已上傳）。
// 失敗原因：rupload 只回通用的 ProcessingFailedError，真正的原因（逾時 2207003、格式不支援 2207026、抓不到網址 2207052…）要到容器的 status 才看得到
// 預傳只確認容器，不建立排程。沿用 updateDraft 的容器、狀態及版本比對，避免覆蓋取消。
async function verifyDraftResult(env, r, st) {
  if (st.status === 'FINISHED') return completeUpload(env, r, null);
  if (['ERROR', 'EXPIRED'].includes(st.status)) {
    const reason = st.status === 'EXPIRED' ? '預傳容器已過期' : '影片處理失敗';
    return updateUpload(env, r, { state: 'failed', error: 'Instagram ' + reason + (st.detail ? '：' + st.detail : '') });
  }
  if (st.status === 'PUBLISHED') return updateUpload(env, r, { state: 'published', next_start: r.size, error: '' });
  if (r.state === 'verifying') return partReply(r);
  return updateUpload(env, r, { state: 'verifying', next_start: r.size, error: '', url_error: '' });
}

async function checkDraft(env, ref, page, me) {
  const r = (await rows(env, ref, page))[0];
  if (r?.draft !== 1) return { error: 'not_found' };
  if (!mayUseDraft(r, me)) return { error: 'forbidden' };
  if (r.state !== 'verifying') return partReply(r);
  const t = await targetToken(env, r.page);
  if (!t) return { error: 'fb_error', message: NO_TOKEN };
  const st = await igUploadStatus(env, r.container, t.token);
  if (!st.status) return { error: 'busy', message: '暫時無法確認 Instagram 處理結果。' };
  return verifyDraftResult(env, r, st);
}

function phaseText(st) {
  return [st.phase && '上傳階段 ' + st.phase, st.bytes != null && '已收 ' + st.bytes + ' 位元組', st.processing && '處理階段 ' + st.processing].filter(Boolean).join('、');
}
function igFailureDetail(st) {
  const text = [st.status, st.detail].filter(Boolean).join('：');
  return [text, phaseText(st)].filter(Boolean).join('；').slice(0, 220);
}
// 備用流程要重建容器，但分段上傳的最後一段拿不到內文：start 時先存 KV（1 天＝影片暫存期限）
const altKey = (r) => 'ig:alt:' + r.ref + ':' + r.page;
async function saveAlt(env, r, alt) {
  if (env.CACHE) { try { await env.CACHE.put(altKey(r), JSON.stringify(alt), { expirationTtl: 86400 }); } catch { /* 存不到就只是沒有備用流程 */ } }
}
async function readAlt(env, r) {
  try { return env.CACHE ? await env.CACHE.get(altKey(r), 'json') : null; } catch { return null; }
}
// onReject（只在超過一段、file_url 被拒時呼叫）：回 reply＝改走別條路並接手；回 null＝照原本標失敗
async function uploadByUrl(env, r, token, origin, { staged = false, final = false, done = finishUploaded, onReject = null } = {}) {
  let got;
  try { got = await fullVideo(env, r.ref, r.size); } catch { got = null; }
  if (!got) return final ? updateUpload(env, r, { state: 'failed', error: 'Instagram 影片暫存不完整，請按「重新上傳 IG」。' }) : null;
  let res, data;
  try {
    res = await fetch(r.upload_url, { method: 'POST', headers: { Authorization: 'OAuth ' + token, file_url: videoUrl(origin, got.tok) }, signal: AbortSignal.timeout(180000) });
    data = await res.json().catch(() => null);
  } catch { data = null; res = null; }
  if (!res || !res.ok || !data || data.error || data.success === false) {
    const why = res ? ruploadError(res.status, data).message : '連不上臉書';
    // Worker 紀錄留完整回應：Meta 只回通用的 ProcessingFailedError 時，這是唯一的線索（檔案規格或取片失敗要靠它分辨）
    const st = staged ? await igUploadStatus(env, r.container, token) : null;
    const detail = st ? igFailureDetail(st) : '';
    console.warn('ig file_url rejected', { status: res ? res.status : null, size: r.size, staged, response: JSON.stringify(data).slice(0, 600), containerStatus: detail });
    if (staged) {
      // 實測（2026-12-23）：rupload 回 ProcessingFailedError、容器當下顯示「上傳階段 error、0 位元組」，影片卻在稍後處理成功並出現在帳號上
      //   → 回失敗不等於失敗。容器還沒被判 ERROR／EXPIRED 就不判死：交給工作輪詢處理狀態，FINISHED 才發布，最久等 VERIFY_SEC；
      //   容器真的 ERROR 才走下面的失敗／改道。預傳草稿由前端查原容器，絕不掛發布工作。
      if (r.draft === 1) return verifyDraftResult(env, r, st);
      if (st.status === 'PUBLISHED') return updateUpload(env, r, { state: 'published', next_start: r.size, error: '' });
      if (st.status === 'FINISHED') {
        await upd(env, r, { via: 'url', url_error: '' });
        return done(env, r); // 沿用送出前的防重複檢查，不啟動額外驗證
      }
      if (!r.draft && !['ERROR', 'EXPIRED'].includes(st.status)) {
        await upd(env, r, { via: 'verify', error: '', url_error: ('Instagram 取片回報失敗（' + why + '），先確認處理狀態，最久等 ' + Math.round(VERIFY_SEC / 60) + ' 分鐘；處理完成才發布').slice(0, 300) });
        const alt = await readAlt(env, r);
        return done(env, r, r.at ?? null, { verifyUntil: nowSec() + VERIFY_SEC, urlRejected: why.slice(0, 120), ...(alt ? { altAt: nowSec() + ALT_GRACE, alt: { ...alt, videoUrl: videoUrl(origin, got.tok) } } : {}) });
      }
      let altNote = '';
      if (onReject) { const alt = await onReject({ tok: got.tok, why, detail }); if (alt && alt.reply) return alt.reply; altNote = (alt && alt.note) || ''; }
      return updateUpload(env, r, { state: 'failed', url_error: '', error: ('Instagram 從伺服器取片失敗：' + why + (detail ? '【Instagram 回報：' + detail + '】' : '') + (altNote ? '【改用 video_url 也失敗：' + altNote + '】' : '') + '（影片已暫存，可按「重新上傳 IG」重試；若是影片規格不符，重試無效，見影片下方提醒）').slice(0, 520) });
    }
    await upd(env, r, { error: '', url_error: ('改由瀏覽器上傳（網址上傳失敗：' + why + '）').slice(0, 300) });
    return null;
  }
  await upd(env, r, { via: 'url' });
  return done(env, r);
}
// 整支傳完：排工作（at＝現在起先輪詢處理進度，到點才發布）
async function finishUploaded(env, r, at = r.at ?? null, extra = {}) {
  const wrap = () => ({ jobs: [view(r)], next: null });
  let armed;
  try {
    armed = await armJob(env, jobId(r), { kind: 'ig', at: nowSec() + 10, payload: { ref: r.ref, page: r.page, igId: r.ig_id, container: r.container, at, who: whoOf(r), ...extra } });
  } catch (e) {
    // 請求失敗時排程仍可能已建立，先保留封面供原工作使用。
    if (r.draft === 2) return { error: 'busy', message: '暫時無法確認 Instagram 發布工作，請用原設定重試。' };
    await upd(env, r, { next_start: r.size, at, state: 'failed', error: 'Instagram 排程工作建立失敗：' + errText(e) });
    return wrap();
  }
  return applyArmedIg(env, r, armed.alreadyArmed ? armed.publishAt : at, armed);
}
async function applyArmedIg(env, r, at, armed) {
  if (armed.status === 'done') {
    await syncRow(env, r, armed);
  } else {
    const reply = await updateUpload(env, r, { next_start: r.size, at, state: at !== null ? 'scheduled' : 'processing', error: '' });
    if (!armed.alreadyArmed) await audit(env, whoOf(r), at !== null ? 'ig_schedule' : 'ig_publish', r.page, r.container, at !== null ? 'at=' + at : '');
    return reply;
  }
  return { jobs: [view(r)], next: null };
}

async function updateUpload(env, r, fields) {
  if (!r.draft) {
    await upd(env, r, fields);
    return partReply(r);
  }
  const change = fields.state === 'failed' ? { ...fields, failed_at: Date.now() } : fields;
  if (await updateDraft(env, r, change)) return partReply(r);
  const current = (await rows(env, r.ref, r.page))[0];
  if (!current || current.container !== r.container) return { error: 'busy' };
  return partReply(current);
}
const completeUpload = (env, r, at, extra) => r.draft === 1
  ? updateUpload(env, r, { next_start: r.size, state: 'uploaded', error: '' })
  : finishUploaded(env, r, at, extra);

const RELEASE_LEASE_MS = 15000;
async function releaseIg(env, ref, page, at, me) {
  const r = (await rows(env, ref, page))[0];
  if (!r?.draft || r.state === 'canceled') return { error: 'not_found' };
  if (!mayUseDraft(r, me)) return { error: 'forbidden' };
  if (r.draft === 2) {
    if (at !== r.at) return { error: 'bad_request', message: '這支影片已選定發布時間。' };
    if (r.state !== 'releasing') return partReply(r);
    let job;
    try { job = await jobStatus(env, jobId(r)); } catch { /* 排程狀態還無法確認 */ }
    if (job?.container === r.container && ['pending', 'running', 'done'].includes(job.status)) {
      return applyArmedIg(env, r, job.publishAt, { ...job, alreadyArmed: true });
    }
    // 原請求逾時後可用同一容器與時間重試，排程工作也會依容器識別碼去重。
    if (Date.now() - r.updated < RELEASE_LEASE_MS) return { error: 'busy' };
  } else {
    if (r.state !== 'uploaded') return { error: 'bad_request', message: 'Instagram 影片還沒上傳完成。' };
    const now = nowSec(), created = Math.floor(r.created / 1000);
    if (now >= created + 24 * 3600) return { error: 'fb_bad_time', message: '這支 Instagram 預先上傳的影片已過期，請重新上傳。' };
    if (!igTimeOk(at, now)) return { error: 'fb_bad_time', message: IG_TIME_MESSAGE };
    if (at !== null && at > created + IG_MAX_LEAD) return { error: 'fb_bad_time', message: '發布時間超過這支 Instagram 影片可保留期限，請改時間或重新上傳。' };
  }
  if (!await updateDraft(env, r, { draft: 2, state: 'releasing', at })) return { error: 'busy' };
  return finishUploaded(env, r, at);
}

// ===== chunk：offset 相符才轉給 rupload；最後一段傳完自動排工作 =====
const retryable = (e) => e instanceof GraphError && (e.uncertain || e.retriable || e.status >= 500 || e.code === 1 || e.code === 2);
export async function chunkIg(env, ref, page, start, bytes, me, origin = '', metrics, job) {
  const r = job ?? (await rows(env, ref, page))[0];
  if (!r) return { error: 'not_found' };
  if (!mayUseDraft(r, me)) return { error: 'forbidden' };
  const wrap = () => partReply(r);
  if (r.state !== 'uploading') return wrap();
  if (start < r.next_start) return wrap();                      // 重送已收下的段：不再轉，讓前端依 next 接著傳
  if (start > r.next_start || start + bytes.length > r.size) return { error: 'bad_request', message: '上傳位置不符。' };
  const t = await targetToken(env, r.page).catch(() => null);
  if (!t) return updateUpload(env, r, { state: 'failed', error: NO_TOKEN });
  const end = start + bytes.length;
  // 超過一段的影片：官方文件只寫「整檔單次 POST」或「file_url」，沒有寫同一容器分多次 POST；
  //   實測（2026-12-19）前面各段都被接受，但 Instagram 在最後一段回 400／412 並說已收到 0 位元組＝不累計。
  //   所以每段先存 R2，最後一段到了再用 file_url 叫 Instagram 自己來抓（/pubv）。只有一段（≤16MB）照舊單次 POST。
  if (r.size > IG_CHUNK && env.FILES && env.SESSION_SECRET && origin) {
    let kept = false;
    try { kept = await keepChunk(env, r.ref, start, bytes, metrics); } catch { kept = false; }
    if (bytes.body) {
      // 僅中間段。中途取消或換容器時，不得用較舊的進度覆蓋新狀態。
      if (!kept || !await updateDraft(env, r, { next_start: end })) return { error: 'busy' };
      return wrap();
    }
    if (!kept) return updateUpload(env, r, { state: 'failed', error: 'Instagram 影片暫存失敗（檔案超過 300MB 或儲存空間不可用）' });
    if (end < r.size) return updateUpload(env, r, { next_start: end });
    return uploadByUrl(env, r, t.token, origin, { staged: true, final: true, done: completeUpload });
  }
  try {
    try { await ruploadPart(r, t.token, start, bytes); } catch (e) { if (!retryable(e)) throw e; await ruploadPart(r, t.token, start, bytes); }
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    // 被拒後以容器狀態和已收位元組復原；已進入錯誤狀態的容器交給「重新上傳 IG」重建。
    const { bytes: reported, ...status } = await igUploadStatus(env, r.container, t.token);
    const bt = reported !== null && reported <= r.size ? reported : null;
    if (status.status === 'PUBLISHED') {
      return updateUpload(env, r, { state: 'published', error: '', next_start: r.size });
    }
    if (status.status === 'FINISHED') return completeUpload(env, r);
    if (igCanResume(status) && bt !== null && bt > start) {
      if (bt === r.size) return completeUpload(env, r);
      return updateUpload(env, r, { next_start: bt });
    }
    console.warn('ig upload rejected', { offset: start, chunkBytes: bytes.length, totalBytes: r.size, finalChunk: end === r.size,
      http: e.status, code: e.code, subcode: e.subcode ?? null, retriable: e.retriable === true, traceId: e.traceId ?? null, receivedBytes: bt, ...status });
    // 保留封面供有效容器續傳；若重開容器，由 startIg 清掉舊封面。
    const received = bt === null ? 'Instagram 未回報收到的位元組數' : bt < 1048576 ? `Instagram 已收到 ${bt} 位元組` : `Instagram 已收到 ${(bt / 1048576).toFixed(1)}MB`;
    return updateUpload(env, r, { state: 'failed', error: `Instagram ${Math.floor(start / 1048576)}MB 處上傳失敗：${errText(e)}（${received}）` });
  }
  if (end < r.size) return updateUpload(env, r, { next_start: end });
  return completeUpload(env, r);
}

// ===== 工作（jobs.js）：輪詢 status_code → 到點 media_publish → 讀 permalink =====
const VERIFY_SEC = 900;   // 取片回報失敗後，最久等這麼久看 Instagram 有沒有處理完成
const ALT_GRACE = 60;     // 取片回報失敗且一直收到 0 位元組，等這麼久就改走標準 video_url
// 改建 video_url 容器讓同一個工作接手。只有本系統會 media_publish，舊容器不再發布，所以不會重複貼文。
async function switchToVideoUrl(env, p, token, ctx) {
  const r = (await rows(env, p.ref, p.page))[0];
  if (!r || r.container !== p.container || await ctx?.canceled()) return { wait: 1 };
  const { videoUrl: url, caption, cover } = p.alt;
  const collaborators = JSON.parse(r.collab || '[]');
  let d;
  try {
    d = await graph(env, 'POST', '/' + p.igId + '/media', { media_type: 'REELS', video_url: url, caption, share_to_feed: 'true', ...(cover ? { cover_url: cover } : {}), ...(collaborators.length ? { collaborators } : {}) }, token);
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    if (isRateLimit(e)) return { wait: 900, error: errText(e) };
    if (retryable(e)) return { wait: 30, error: errText(e) };
    delete p.alt;   // 明確被拒：只試一次，繼續等原容器
    p.altNote = errText(e).slice(0, 80);
    console.warn('ig video_url rejected', { code: e.code, subcode: e.subcode ?? null, message: errText(e) });
    return { wait: 15 };
  }
  const id = String(d?.id || '');
  if (!/^\d{1,30}$/.test(id)) { delete p.alt; p.altNote = 'Instagram 沒有回傳容器編號'; return { wait: 15 }; }
  if (await ctx?.canceled()) return { wait: 1 };
  delete p.alt;
  p.container = id;
  p.switched = true;
  p.verifyUntil = nowSec() + VERIFY_SEC;
  await upd(env, r, { container: id, upload_url: '', via: 'video_url', url_error: ('file_url 取片失敗（' + p.urlRejected + '），已改用標準網址上傳').slice(0, 300) });
  return { wait: 15 };
}
const MSG = { EXPIRED: 'Instagram 影片超過 24 小時沒有發布，已過期。', ERROR: 'Instagram 處理影片失敗（影片格式、長度或大小不符 Reels 規格）。' };
registerJob('ig', {
  async run(env, job, ctx) {
    const p = job.payload || {}, st = job.state;
    const t = await targetToken(env, p.page);
    if (!t) return { fail: NO_TOKEN };
    const guard = (e) => {
      if (!(e instanceof GraphError)) throw e;
      if (isRateLimit(e)) return { wait: 900, error: errText(e) };   // 限流長等待
      if (isTokenError(e)) return { fail: errText(e) };
      return { wait: 60, error: errText(e) };
    };
    const expired = !!p.verifyUntil && nowSec() > p.verifyUntil;
    let snapshot;
    try { snapshot = await readContainer(env, p.container, t.token, expired || !!p.alt); }
    catch (e) { return guard(e); }
    const { status: sc, detail } = snapshot;
    if (p.alt && !['FINISHED', 'PUBLISHED', 'EXPIRED'].includes(sc) && snapshot.phase === 'error' && !(snapshot.bytes > 0)
        && (sc === 'ERROR' || nowSec() >= p.altAt)) return switchToVideoUrl(env, p, t.token, ctx);
    const altText = p.altNote ? '【改用 video_url 也失敗：' + p.altNote + '】' : p.switched ? '【已改用 video_url】' : '';
    if (sc === 'ERROR') return { fail: MSG.ERROR + altText + (detail ? '（' + detail.slice(0, 120) + '）' : '') };
    if (sc === 'EXPIRED') return { fail: MSG.EXPIRED };
    if (sc === 'PUBLISHED') return { done: true, result: { mediaId: st.mediaId || '', permalink: st.permalink || '' } };   // 結果不明後查到已發布：不重發
    const now = nowSec();
    if (sc !== 'FINISHED') {                                           // IN_PROGRESS 或其他：等處理完
      if (expired) {
        const ph = phaseText(snapshot);
        return { fail: ('Instagram 取片回報失敗（' + (p.urlRejected || '') + '）' + altText + '，等了 ' + Math.round(VERIFY_SEC / 60) + ' 分鐘影片仍沒處理完成（' + [sc, ph, detail].filter(Boolean).join('；') + '）。影片還暫存著，可按「重新上傳 IG」重試。').slice(0, 520) };
      }
      return { wait: p.verifyUntil ? 15 : 30 };
    }
    if (p.at && now < p.at) return { wait: Math.min(p.at - now, 3 * 3600) };   // 還沒到排程時間（每 3 小時最多醒來確認一次有沒有過期）
    if (await ctx?.canceled()) return { wait: 1 };   // 使用者剛取消：不發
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
    if (r?.container === p.container) await syncRow(env, r, job);
  }
});
async function syncRow(env, r, j) {
  if (FINAL.includes(r.state) && !(['failed', 'canceled'].includes(r.state) && j.status === 'done')) return;   // 取消來不及擋、實際發出的照實改回
  if (['done', 'failed', 'canceled'].includes(j.status)) await dropCover(env, r);   // 發布完成（或不會發布了）：刪公開暫存封面
  if (j.status === 'done' || j.status === 'canceled') await dropVideoIfDone(env, r.ref, r.page);
  if (j.status === 'done') await upd(env, r, { state: 'published', error: '', next_start: r.size, media_id: String((j.result && j.result.mediaId) || ''), permalink: String((j.result && j.result.permalink) || '') });
  else if (j.status === 'failed') await upd(env, r, { state: 'failed', error: String(j.error || '失敗').slice(0, 300) });
  else if (j.status === 'canceled') await upd(env, r, { state: 'canceled' });
  else if (j.error && j.error !== r.error) await upd(env, r, { error: String(j.error).slice(0, 300) });   // 暫時性錯誤顯示，但還在重試
}

// 這支影片的 IG 都發布或取消了 → 刪 R2 暫存影片（失敗的留著給「重新上傳 IG」用，cron 1 天後清）
async function dropVideoIfDone(env, ref, justPage = '') {
  try {
    const list = await rows(env, ref);
    if (!list.every((x) => x.page === justPage || ['published', 'canceled'].includes(x.state))) return;
    // 延長保留會增加 R2 峰值。只有核對帳號額度後才開啟，仍受一天清理限制。
    if (env.VIDEO_KEEP_FB_RETRY === '1') {
      const fb = await fbRows(env, ref);
      if (fb.some((x) => x.kind === 'reel' && !['published', 'scheduled', 'draft', 'canceled'].includes(x.state))) return;
    }
    await dropVideo(env, ref);
  } catch { /* cron 會清 */ }
}

// ===== 狀態、取消、列表 =====
export async function statusIg(env, ref, me) {
  const list = (await rows(env, ref)).filter((r) => r.draft !== 1 || mayUseDraft(r, me));
  if (!list.length) return { error: 'not_found' };
  for (const r of list) {
    if (!['processing', 'scheduled'].includes(r.state)) continue;
    try { const j = await jobStatus(env, jobId(r)); if (j && j.status && j.status !== 'none') await syncRow(env, r, j); } catch { /* 下次再問 */ }
  }
  return { jobs: list.map(view), next: null };
}
export async function cancelIg(env, ref, page = null, me) {
  const list = await rows(env, ref, page);
  if (!list.length) return { error: 'not_found' };
  if (list.some((r) => !mayUseDraft(r, me))) return { error: 'forbidden' };
  for (const r of list) {
    if (r.state === 'releasing') return { error: 'busy', message: '正在確認 Instagram 發布工作，請稍後再試。' };
    if (r.draft === 1 && ['uploading', 'verifying', 'uploaded', 'failed'].includes(r.state)) {
      if (!await updateDraft(env, r, { state: 'canceled', error: '' })) return { error: 'busy' };
      continue;
    }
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
// 送出紀錄：已排程、還沒發出的 IG 改時間（at＝秒）或取消（at＝null）。
//   一律經 jobs.js 的 edit：發布前 10 秒起不接受，不會「畫面說取消、其實已發出」，改時間也換掉舊世代、不會發兩次
export async function editScheduledIg(env, ref, page, at, me) {
  const r = (await rows(env, ref, page))[0];
  if (!r) return { error: 'not_found' };
  if (!mayUseDraft(r, me)) return { error: 'forbidden' };
  if (r.state !== 'scheduled') return { error: 'bad_request', message: '這支 Instagram 影片已經發布、取消或不是排程中，請按「刷新」確認。' };
  if (at !== null) {
    if (!igTimeOk(at)) return { error: 'fb_bad_time', message: IG_TIME_MESSAGE };
    if (at > Math.floor(r.created / 1000) + IG_MAX_LEAD) return { error: 'fb_bad_time', message: '超過這支影片在 Instagram 可保留的期限（上傳後 23 小時內），請取消後重新上傳。' };
  }
  const done = await editJob(env, jobId(r), at === null ? { cancel: true } : { at: nowSec() + 10, pubAt: at });
  if (!done?.ok) return { error: 'bad_request', message: done?.error || 'Instagram 排程修改失敗。' };
  if (at === null) {
    await dropCover(env, r);
    await upd(env, r, { state: 'canceled', error: '' });
    await dropVideoIfDone(env, ref);
  } else await upd(env, r, { at, error: '' });
  await audit(env, me.who, at === null ? 'ig_cancel' : 'ig_reschedule', r.page, r.container, at === null ? '' : 'at=' + at);
  return { jobs: [view(r)], next: null };
}
export async function listIgJobs(env) {
  await ensure(env);
  try { await env.DB.prepare('DELETE FROM fb_ig_jobs WHERE updated < ?').bind(Date.now() - KEEP_DAYS * 86400000).run(); } catch { /* 靜默 */ }
  const { results } = await env.DB.prepare('SELECT * FROM fb_ig_jobs WHERE draft <> 1 ORDER BY created DESC, page LIMIT 300').all();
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
    return out(request, env, await startIg(env, form, me.who, selfBase(request), me.admin));
  }), 'vpost');
  route('POST', /^\/fb\/ig\/chunk$/, guarded(async (request, env, ctx, m, me) => {
    const q = new URL(request.url).searchParams;
    const ref = q.get('u') || '', page = q.get('p') || '', start = Number(q.get('start'));
    if (!validUploadId(ref) || !/^\d{1,30}$/.test(page) || !Number.isInteger(start) || start < 0) return fail(request, env, 'bad_request');
    const t0 = Date.now();
    const origin = selfBase(request);
    const candidate = origin && env.FILES && env.SESSION_SECRET && await streamCandidate(env, request, me, IG_CHUNK, 'ig');
    const job = candidate && (await rows(env, ref, page))[0];
    const stream = job && whoOf(job).uid === candidate.uid && job.state === 'uploading' &&
      start === job.next_start && candidate.length === IG_CHUNK && start + IG_CHUNK < job.size;
    const buf = stream ? candidate : await readBody(request, IG_CHUNK);
    if (!buf) return fail(request, env, 'too_large');
    if (!buf.length) return fail(request, env, 'bad_request');
    const t1 = Date.now();
    const metrics = stream ? { r2Stream: true } : {};
    const r = await chunkIg(env, ref, page, start, buf, me, origin, metrics, stream ? job : null);
    if (stream && !request.bodyUsed) await request.body.cancel().catch(() => {});
    return out(request, env, r && !r.error ? { ...r, ms: stream ? metrics : { ...metrics, read: t1 - t0, fwd: Date.now() - t1 } } : r);
  }), 'vpost');
  route('POST', /^\/fb\/ig\/draft-status$/, guarded(async (request, env, ctx, m, me) => {
    const b = await body(request, 4096);
    if (!b || !validUploadId(b.ref) || !/^\d{1,30}$/.test(String(b.page || ''))) return fail(request, env, 'bad_request');
    return out(request, env, await checkDraft(env, b.ref, String(b.page), me));
  }), 'vpost');
  route('POST', /^\/fb\/ig\/release$/, guarded(async (request, env, ctx, m, me) => {
    const b = await body(request, 4096);
    if (!b || !validUploadId(b.ref) || !/^\d{1,30}$/.test(String(b.page || '')) || (b.at != null && !Number.isInteger(b.at))) {
      return fail(request, env, 'bad_request');
    }
    return out(request, env, await releaseIg(env, b.ref, String(b.page), b.at ?? null, me));
  }), 'vpost');
  route('GET', /^\/fb\/ig\/status$/, guarded(async (request, env, ctx, m, me) => {
    const u = new URL(request.url).searchParams.get('ids') || '';
    if (!validUploadId(u)) return fail(request, env, 'bad_request');
    return out(request, env, await statusIg(env, u, me));
  }), 'vview');
  route('POST', /^\/fb\/ig\/cancel$/, guarded(async (request, env, ctx, m, me) => {
    const b = await body(request, 4096);
    if (!b || !validUploadId(b.ref) || (b.page !== undefined && !/^\d{1,30}$/.test(String(b.page)))) return fail(request, env, 'bad_request');
    return out(request, env, await cancelIg(env, b.ref, b.page === undefined ? null : String(b.page), me));
  }), 'vpost');
  route('POST', /^\/fb\/ig\/(reschedule|unschedule)$/, guarded(async (request, env, ctx, m, me) => {
    const b = await body(request, 4096);
    const cancel = m[1] === 'unschedule';
    if (!b || !validUploadId(b.ref) || !/^\d{1,30}$/.test(String(b.page || '')) || (!cancel && !Number.isInteger(b.at))) {
      return fail(request, env, 'bad_request');
    }
    return out(request, env, await editScheduledIg(env, b.ref, String(b.page), cancel ? null : b.at, me));
  }), 'vpost');
  route('GET', /^\/fb\/ig\/jobs$/, guarded(async (request, env) => ok(request, env, await listIgJobs(env))), 'vview');
}
