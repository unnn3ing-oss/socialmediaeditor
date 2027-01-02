import { readWarnings, saveWarnings, validWarnings } from './warnings.js';
// 排程發布後端：/fb/*（權限見 access.js：管理頁切換只開放管理員／開放公司帳號）與管理路由 /admin/fb/*、/admin/rundown*
import { ok, fail, readBody, corsHeaders, selfBase } from '../core/http.js';
import { fbAccess, accessMode, accessState, setAccessState, ACCESS_MODES, MAX_REASON } from './access.js';
import { audit } from '../core/staff.js';
import { listPages, validPages, savePages, clearPageCache, tokenStatus, connectToken, refreshPages, quickWarn, FbSetupError, activePageTokens, pageTokens } from './pages.js';
import { saveToken, clearToken, savePageTokens, appCred, saveAppCred, clearAppCred, APP_ID_RE, APP_SECRET_RE, readProfiles, createProfile, renameProfile, activateProfile, deleteProfile, forProfile, storedPageTokens, userToken, brokenAt, PROFILE_ID_RE, MAX_PROFILES } from './tokenstore.js';
import { GraphError, checkAppCred, graph } from './graph.js';
import { logEvent } from '../core/logs.js';
import { parsePostForm, createPosts, MAX_IMAGES_TOTAL } from './post.js';
import { rundownAdd, rundownDay, rundownQ2359, rundownMove, rundownReserve, adminRundown } from './rundown.js';
import { postlogAdd } from './postlog.js';
import { postlogSearch, postlogConfigGet, postlogConfigSet } from './postlog-search.js';
import { listPresets, validPresets, savePresets } from './presets.js';
import { commentOpts, saveCommentOpts, validOpts, npOpts, saveNpOpts, validNpOpts, npApplies } from './comment.js';
import { IGV_MAX } from '../core/pubvideo.js';
import { R2_KEY, streamCandidate, videoOpts, saveVideoOpts, validVideoOpts, streamApplies, receiveChunkStream } from './videostream.js';
import { ensureStaff } from '../core/staff.js';
import { listBackgrounds, findBackground } from './bgpresets.js';
import { adminState as bgAdminState, parseImport as bgParseImport, importDiff as bgImportDiff, importApply as bgImportApply, updateOne as bgUpdate, setRandom as bgSetRandom, deleteOne as bgDelete, fetchBatch as bgFetchBatch, readImage as bgReadImage, ID_RE as BG_ID_RE, MAX_NAME as BG_MAX_NAME } from './bgstore.js';
import { pageToken, listScheduled, listPublished, reschedule, removePost, timeOk, commentState } from './manage.js';
import { dropLists } from './listcache.js';
import { retryTimer, timerStatus } from './timer.js';
import { postSource } from './source.js';
import { parseStart, startUpload, retime, receiveChunk, parsePublish, publish, refreshStatus, stopUpload, listJobs, validUploadId, MAX_CHUNK, rows, reelStaged, reelChunk, saveCover, saveIgCover, MAX_COVER } from './video.js';
import { putPart, partsDone, abortDirect, DIRECT_KEY } from './direct.js';
import { getVideoSettings, normalizeYouTubeSource, normalizeYouTubeSources, validVideoSettings, saveVideoSettings } from './videoset.js';
import { webhookState } from './webhook.js';
import { readUsage } from './usage.js';
import { registerReports } from './reports.js';
import { registerGeoProbe } from './geoprobe.js';
import { registerTrends } from './trends.js';
import { registerDuty } from './duty.js';
import { trendAdminState, saveTrendCfg, cleanTrendCfg } from './sweep.js';
import { registerThreads } from './threads.js';
import { registerThreadsVideo } from './threadsvideo.js';
import { registerNewsBatch, markNewsDeleted, newsAdminState, saveNewsConfig, validConfig } from './newsbatch.js';
import { registerIg, cachedIgNames, adminPageList } from './ig.js';

// 把例外轉成回應：設定錯誤（fb_off／fb_token）、臉書錯誤（fb_error 附原因）
export async function fbFail(request, env, e) {
  if (e instanceof FbSetupError) return fail(request, env, e.code);
  if (e instanceof GraphError) {
    // 臉書碼 1（未知錯誤）中文看不出原因：英文原文記到管理頁「錯誤紀錄」，游標移到錯誤碼可看
    if (e.code === 1 && env.DB) { try { await logEvent(env, 'fbpost', 'fb_code_1', String(new URL(request.url).searchParams.get('page') || '').replace(/\D/g, '').slice(0, 30), String(e.raw || '').slice(0, 300) + ' @ ' + new URL(request.url).pathname + ' page=' + String(new URL(request.url).searchParams.get('page') || '').replace(/\D/g, '').slice(0, 30)); } catch { /* 記不了不影響 */ } }
    return fail(request, env, 'fb_error', '臉書：' + String(e.message).slice(0, 200));
  }
  throw e;
}

export async function readJsonBody(request, max = 65536) {
  const buf = await readBody(request, max);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}

// [method, RegExp, handler(request, env, ctx, match, me), need]；need＝需要的權限（null＝名單內即可；陣列＝任一個即可），me＝fbAccess 的結果
const routes = [];
export function route(method, re, handler, need = null, opts = {}) { routes.push([method, re, handler, need, opts]); }

// 自己是誰、能做什麼（前端依此隱藏按鈕）
// tokenWarn＝臉書權杖快到期／失效的提醒（只給管理員；不呼叫臉書）
route('GET', /^\/fb\/me$/, async (request, env, ctx, m, me) => ok(request, env, {
  admin: me.admin, id: me.staff ? me.staff.id : '', name: me.who.name, group: me.staff ? me.staff.groupName : '', perms: me.perms, mode: me.mode,
  tokenWarn: me.admin ? await quickWarn(env).catch(() => null) : null,
  // 實驗功能「第一則留言移除連結預覽」：這個人適用時，新增發文「留言內容」旁顯示勾選
  noPreview: npApplies(await npOpts(env), me.staff ? me.staff.id : '')
}));

route('GET', /^\/fb\/pages$/, async (request, env) => {
  const pages = await listPages(env);
  return ok(request, env, pages.map((p) => ({ id: p.id, short: p.short, order: p.order, rd: p.rd, noTextUtm: !p.utmText })));
});
route('GET', /^\/fb\/access$/, async (request, env) => ok(request, env, { mode: await accessMode(env) }));

route('GET', /^\/fb\/warnings$/, async (request, env) => ok(request, env, (await readWarnings(env)).groups, { 'cache-control': 'no-store' }), ['post', 'vpost']);

route('GET', /^\/fb\/presets$/, async (request, env) => ok(request, env, await listPresets(env)));

route('GET', /^\/fb\/backgrounds$/, async (request, env) => ok(request, env, (await listBackgrounds(env)).map(({ id, name, type, css, text, img, rnd }) => (img ? { id, name, type, css, text, img, rnd: !!rnd } : { id, name, type, css, text, rnd: !!rnd }))));
// 圖樣背景的圖片（R2 fbbg/<代號>）：要登入；回應依憑證而異，不讓共用快取混用
function bgImageResponse(request, env, obj) {
  if (!obj) return fail(request, env, 'not_found');
  return new Response(obj.body, { headers: {
    'content-type': (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg',
    'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', Vary: 'Origin, Authorization',
    ...corsHeaders(request, env)
  } });
}
route('GET', /^\/fb\/bg\/(\d{6,20})$/, async (request, env, ctx, m) => bgImageResponse(request, env, await bgReadImage(env, m[1])));

route('POST', /^\/fb\/post$/, async (request, env, ctx, m, me) => {
  const ct = request.headers.get('content-type') || '';
  if (!ct.includes('multipart/form-data')) return fail(request, env, 'bad_request');
  const buf = await readBody(request, MAX_IMAGES_TOTAL + 512 * 1024);   // 多圖合計上限（每張上限在 parsePostForm）
  if (!buf) return fail(request, env, 'too_large');
  let fd;
  try { fd = await new Response(buf, { headers: { 'content-type': ct } }).formData(); } catch { return fail(request, env, 'bad_request'); }
  const form = parsePostForm(fd);
  if (!form) return fail(request, env, 'bad_request');
  if (form.bg && !(await findBackground(env, form.bg))) return fail(request, env, 'bad_request');
  const results = await createPosts(env, form, me.who);
  for (const page of new Set(results.filter((r) => r.ok).map((r) => r.page))) await dropLists(env, page);
  for (const r of results) {
    if (r.ok && !r.dup) await audit(env, me.who, r.scheduled ? 'schedule' : 'publish', r.page, r.postId || '', [r.scheduled && r.at ? 'at=' + r.at : '', form.kind ? 'kind=' + form.kind : ''].filter(Boolean).join(' '));
  }
  return ok(request, env, { results });
}, 'post');

route('GET', /^\/fb\/scheduled$/, async (request, env) => {
  const q = new URL(request.url).searchParams;
  const page = q.get('page') || '';
  const after = q.get('after') || '';
  const token = await pageToken(env, page);
  if (!token || after.length > 4000 || !/^[A-Za-z0-9_\-=%]*$/.test(after)) return fail(request, env, 'bad_request');
  const r = await listScheduled(env, page, token, after, q.get('fresh') === '1');
  return ok(request, env, q.get('v') === '2' ? r : r.items);   // 沒帶 v=2＝舊前端，照舊回陣列
}, 'view');
route('GET', /^\/fb\/published$/, async (request, env) => {
  const q = new URL(request.url).searchParams;
  const page = q.get('page') || '';
  const after = q.get('after') || '';
  const token = await pageToken(env, page);
  // 臉書翻頁游標長度不固定（可能超過 500 字）：放寬到 4000，只收游標會用到的字元
  if (!token || after.length > 4000 || !/^[A-Za-z0-9_\-=%]*$/.test(after)) return fail(request, env, 'bad_request');
  return ok(request, env, await listPublished(env, page, token, after, q.get('fresh') === '1'));
}, 'view');
// 列表開著時追留言狀態（只問計時器，不打臉書）
route('GET', /^\/fb\/comment\/states$/, async (request, env) => {
  const ids = (new URL(request.url).searchParams.get('ids') || '').split(',');
  if (ids.length > 25 || !ids.every((id) => /^\d{1,30}(?:_\d{1,30})?$/.test(id))) return fail(request, env, 'bad_request');
  // 暫時問不到的不回（前端保留原狀、下次再問），不能當成「沒有留言」
  const states = await Promise.all(ids.map(async (id) => { const out = {}; const c = await commentState(env, id, null, out); return out.failed ? null : [id, c]; }));
  return ok(request, env, { states: Object.fromEntries(states.filter(Boolean)) });
}, 'view');
route('POST', /^\/fb\/posts\/(\d{1,30}(?:_\d{1,30})?)\/(reschedule|cancel|delete)$/, async (request, env, ctx, m, me) => {
  const body = await readJsonBody(request, 4096);
  const need = m[2] === 'reschedule' ? 'edit' : 'delete';
  if (!me.perms.includes(need)) return fail(request, env, 'fb_no_perm');
  if (!body) return fail(request, env, 'bad_request');
  if (m[2] === 'reschedule' && !timeOk(body.at)) return fail(request, env, 'fb_bad_time');   // 先檢查時間，不碰臉書
  const token = await pageToken(env, body.page);
  if (!token) return fail(request, env, 'bad_request');
  if (m[2] === 'reschedule') {
    await reschedule(env, m[1], token, body.at);
    await audit(env, me.who, 'reschedule', body.page, m[1], 'at=' + body.at);
  } else {
    await removePost(env, m[1], token);
    await audit(env, me.who, 'delete', body.page, m[1]);
  }
  if (m[2] !== 'reschedule') await markNewsDeleted(env, m[1]).catch(() => {});   // 新聞批次排程的紀錄
  await dropLists(env, body.page);
  return ok(request, env, { ok: true });
}, 'view');

// 幫直出：讀已發佈貼文的文字、圖片、文章連結（帶進新增發文；只讀不寫）
route('GET', /^\/fb\/posts\/(\d{1,30}(?:_\d{1,30})?)\/source$/, async (request, env, ctx, m) => {
  const token = await pageToken(env, new URL(request.url).searchParams.get('page') || '');
  if (!token) return fail(request, env, 'bad_request');
  return ok(request, env, await postSource(env, new URL(request.url).searchParams.get('page'), token, m[1]));
}, 'post');

// 重新留言（排程發布列表、首頁通知）：交給計時器馬上重試失敗的那則；貼文或影片都可以
route('POST', /^\/fb\/comment\/retry$/, async (request, env, ctx, m, me) => {
  const b = await readJsonBody(request, 4096);
  const postId = b && String(b.postId || ''), page = b && String(b.page || '');
  if (!/^\d{1,30}(?:_\d{1,30})?$/.test(postId) || !/^\d{1,30}$/.test(page)) return fail(request, env, 'bad_request');
  if (!env.FB_TIMER) return fail(request, env, 'misconfigured');
  // 影片的留言要 vpost、貼文的要 post
  const st = await timerStatus(env, postId);
  if (!me.perms.includes(st && st.kind === 'video' ? 'vpost' : 'post')) return fail(request, env, 'fb_no_perm');
  const d = await retryTimer(env, postId, page, me.who);
  if (!d || !d.ok) return fail(request, env, 'bad_request', (d && d.error) || '沒有失敗的留言');
  await audit(env, me.who, 'comment_retry', page, postId);
  return ok(request, env, { ok: true });
}, ['post', 'vpost']);

// 影片發布（tools/fbvideo，見 video.js）
const vout = (request, env, r) => (r.error ? fail(request, env, r.error, r.message) : ok(request, env, r));
route('GET', /^\/fb\/video\/settings$/, async (request, env) => {
  const settings = await getVideoSettings(env);
  if (settings.youtubeSources) settings.youtubeSources = settings.youtubeSources.filter((source) => source.enabled);
  return ok(request, env, { ...settings, taiwanOnly: true });
}, 'vview');
route('POST', /^\/fb\/video\/(start|retry)$/, async (request, env, ctx, m, me) => {
  const form = parseStart(await readJsonBody(request, 8192));
  if (!form) return fail(request, env, 'bad_request');
  return vout(request, env, await startUpload(env, form, me.who, { retry: m[1] === 'retry', origin: selfBase(request) }));
}, 'vpost');
route('POST', /^\/fb\/video\/chunk$/, async (request, env, ctx, m, me) => {
  const q = new URL(request.url).searchParams;
  const u = q.get('u') || '', start = Number(q.get('start'));
  if (!validUploadId(u) || !Number.isInteger(start) || start < 0) return fail(request, env, 'bad_request');
  // keep=1：這支影片有勾 Instagram → 每段順便存一份到 R2（pubvideo.js），IG 之後用 file_url 自己抓，瀏覽器不用再傳一次（不走串流，串流讀完就沒了）
  const keep = q.get('keep') === '1';
  // 診斷（2026-12-09 查 Worker exceeded CPU time limit）：CPU 超限時 Worker 被直接中止、不會有結尾紀錄，所以收到請求就先記一行（段位置、大小、走哪條路），
  //   Cloudflare 紀錄裡「有開頭、沒結尾」的那一筆就是超限的那段。只記上傳代號前 8 碼，不含權杖
  const diag = { u: u.slice(0, 8), start, len: Number(request.headers.get('content-length')) || 0, keep };
  console.log('fb video chunk in', JSON.stringify(diag));
  // 實驗功能「影片串流上傳」：有開、上傳的人適用、Content-Length 合理才串流；不能串流（回 null）照現行做法
  const len = Number(request.headers.get('content-length'));
  const origin = selfBase(request);
  const candidate = !keep && await streamCandidate(env, request, me, MAX_CHUNK, 'fb', q.get('sharedIg') !== '0');
  const direct = !keep && request.body && Number.isInteger(len) && len > 0 && len <= MAX_CHUNK && streamApplies(await videoOpts(env), me.who && me.who.uid);
  const jobs = direct || candidate ? await rows(env, u) : null;
  const staged = jobs?.some((r) => reelStaged(env, r, origin));
  if (direct && !staged) {
    const t0 = Date.now();
    const r = await receiveChunkStream(env, request, u, start, len, jobs);
    if (r) { console.log('fb video chunk out', JSON.stringify({ ...diag, path: 'stream', ms: Date.now() - t0 })); return vout(request, env, r.error ? r : { ...r, ms: { fwd: Date.now() - t0, stream: true } }); }
  }
  // 計時（前端顯示「傳到伺服器／轉給臉書」）：read＝讀完這段本文、fwd＝轉給臉書與更新狀態
  const t0 = Date.now();
  const stream = candidate && staged && jobs.every((r) => reelStaged(env, r, origin) &&
    r.who === candidate.uid && len === reelChunk(r.size) && start + len < r.size && r.size <= IGV_MAX);
  const buf = stream ? candidate : await readBody(request, MAX_CHUNK);
  if (!buf) return fail(request, env, 'too_large');
  if (!buf.length) return fail(request, env, 'bad_request');
  const t1 = Date.now();
  const metrics = stream ? { r2Stream: true, ...(candidate.fbOnly ? { fbOnly: true } : {}) } : {};
  const r = await receiveChunk(env, u, start, buf, { origin, keep, jobs: stream ? jobs : null, metrics });   // keep：順便存一份給 IG；Reels 超過一段也靠這份 R2 暫存（file_url）
  if (stream && !request.bodyUsed) await request.body.cancel().catch(() => {});
  console.log('fb video chunk out', JSON.stringify({ ...diag, path: stream ? 'r2-stream' : 'buffer', ...metrics, read: t1 - t0, fwd: Date.now() - t1 }));
  return vout(request, env, r.error ? r : { ...r, ms: stream ? metrics : { ...metrics, read: t1 - t0, fwd: Date.now() - t1 } });
}, 'vpost');
// 平行上傳實驗（direct.js）：分段寫進 R2、全部到齊、改回原本分段上傳
route('POST', /^\/fb\/video\/direct\/(part|done|abort)$/, async (request, env, ctx, m, me) => {
  const q = new URL(request.url).searchParams;
  const u = q.get('u') || '', start = Number(q.get('start') || 0);
  if (!validUploadId(u) || !Number.isInteger(start) || start < 0) return fail(request, env, 'bad_request');
  if (m[1] === 'part') return vout(request, env, await putPart(env, u, start, request));
  return vout(request, env, m[1] === 'done' ? await partsDone(env, u, me.who) : await abortDirect(env, u));
}, 'vpost');
route('POST', /^\/fb\/video\/cover$/, async (request, env) => {
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!validUploadId(u)) return fail(request, env, 'bad_request');
  const buf = await readBody(request, MAX_COVER);
  if (!buf) return fail(request, env, 'too_large');
  if (buf.length < 4) return fail(request, env, 'bad_request');
  return vout(request, env, await saveCover(env, u, buf));
}, 'vpost');
route('POST', /^\/fb\/ig\/cover$/, async (request, env) => {
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!validUploadId(u)) return fail(request, env, 'bad_request');
  const buf = await readBody(request, 8 * 1024 * 1024);
  if (!buf) return fail(request, env, 'too_large');
  if (buf.length < 4) return fail(request, env, 'bad_request');
  return vout(request, env, await saveIgCover(env, u, buf));
}, 'vpost');
// 獨立路徑讓尚未更新的 Worker 拒絕請求，避免把地區限制當成沒看過的欄位忽略。
route('POST', /^\/fb\/video\/publish(?:\/(tw))?$/, async (request, env, ctx, m, me) => {
  const form = parsePublish(await readJsonBody(request, 300000));
  if (!form) return fail(request, env, 'bad_request');
  return vout(request, env, await publish(env, { ...form, taiwanOnly: m[1] === 'tw' }, me.who));
}, 'vpost');
route('POST', /^\/fb\/video\/retime$/, async (request, env, ctx, m, me) => {
  const b = await readJsonBody(request, 4096);
  if (!b || !validUploadId(b.uploadId) || !/^\d{1,30}$/.test(String(b.page || '')) || !Number.isInteger(b.at)) return fail(request, env, 'bad_request');
  return vout(request, env, await retime(env, { uploadId: b.uploadId, page: String(b.page), at: b.at }, me.who));
}, 'vpost');
route('POST', /^\/fb\/video\/(stop|drop)$/, async (request, env, ctx, m) => {
  const b = await readJsonBody(request, 4096);
  if (!b || !validUploadId(b.uploadId) || (m[1] === 'drop' && !/^\d{1,30}$/.test(String(b.page || '')))) return fail(request, env, 'bad_request');
  return vout(request, env, await stopUpload(env, b.uploadId, m[1] === 'drop' ? String(b.page) : null));
}, 'vpost');
route('GET', /^\/fb\/video\/status$/, async (request, env) => {
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!validUploadId(u)) return fail(request, env, 'bad_request');
  return vout(request, env, await refreshStatus(env, u));
}, 'vview');
route('GET', /^\/fb\/video\/jobs$/, async (request, env) => ok(request, env, await listJobs(env)), 'vview');

// 數據報表（tools/fbreports，見 reports.js）：唯讀
registerReports(route);
registerGeoProbe(route, readJsonBody);
registerTrends(route);
registerDuty(route);

// Threads 發文（threads.js）、Instagram 影片（ig.js），2026-12-04
registerThreads(route);
registerThreadsVideo(route);
registerNewsBatch(route);
registerIg(route);

route('POST', /^\/rundown$/, async (request, env) => rundownAdd(request, env, await readJsonBody(request, 16384)), ['post', 'vpost']);
// 發文紀錄試算表（postlog.js）：排程發布送出成功後寫入
route('POST', /^\/fb\/postlog$/, async (request, env, ctx, m, me) => postlogAdd(request, env, await readJsonBody(request, 131072), me.who), 'post');
// 發文紀錄查詢（postlog-search.js）：現查試算表，不碰 KV
route('POST', /^\/fb\/postlog\/search$/, async (request, env, ctx, m, me) => postlogSearch(request, env, await readJsonBody(request, 4096), me), 'postlog', { ignoreMode: true });
route('GET', /^\/fb\/postlog\/config$/, async (request, env, ctx, m, me) => postlogConfigGet(request, env, me), 'postlog', { ignoreMode: true });
route('POST', /^\/fb\/postlog\/config$/, async (request, env, ctx, m, me) => postlogConfigSet(request, env, await readJsonBody(request, 131072), me), 'postlog_set', { ignoreMode: true });
// 改時間後搬移 RD（rundown.js rundownMove）：跟改時間同權限
route('POST', /^\/rundown\/move$/, async (request, env) => rundownMove(request, env, await readJsonBody(request, 1024)), 'edit');
route('POST', /^\/rundown\/q2359$/, async (request, env) => rundownQ2359(request, env, await readJsonBody(request, 1024)), ['post', 'vpost']);
route('POST', /^\/rundown\/reserve$/, async (request, env) => rundownReserve(request, env, await readJsonBody(request, 1024)), 'post');
route('POST', /^\/rundown\/day$/, async (request, env, ctx) => rundownDay(request, env, await readJsonBody(request, 1024), ctx), ['post', 'vpost']);

export async function handleFb(request, env, ctx, path) {
  if (!path.startsWith('/fb/') && path !== '/rundown' && path !== '/rundown/day' && path !== '/rundown/q2359' && path !== '/rundown/move' && path !== '/rundown/reserve') return null;
  // 首頁用（不需登入）：只回有沒有開放，不含關閉原因
  if (path === '/fb/open' && request.method === 'GET') return ok(request, env, { open: (await accessMode(env)) === 'company' }, { 'cache-control': 'no-store' });
  for (const [method, re, handler, need, opts] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    if (request.method !== method) continue;
    const me = await fbAccess(request, env, need, opts);
    if (me.denied) return me.denied;
    try { return await handler(request, env, ctx, m, me); } catch (e) { return fbFail(request, env, e); }
  }
  return fail(request, env, 'not_found');
}

const adminRoutes = [];
export function adminRoute(method, re, handler) { adminRoutes.push([method, re, handler]); }

// 趨勢設定（卡片 trend）：背景採樣開關與門檻；摘要含上次巡檢、瀏覽入帳延遲中位數
adminRoute('GET', /^\/admin\/fb\/trend$/, async (request, env) => ok(request, env, await trendAdminState(env)));
adminRoute('POST', /^\/admin\/fb\/trend$/, async (request, env) => {
  const c = cleanTrendCfg(await readJsonBody(request));
  if (!c) return fail(request, env, 'bad_request');
  await saveTrendCfg(env, c);
  return ok(request, env, await trendAdminState(env));
});
adminRoute('GET', /^\/admin\/fb\/status$/, async (request, env) => ok(request, env, await tokenStatus(env)));
adminRoute('GET', /^\/admin\/fb\/pagelist$/, async (request, env) => ok(request, env, await adminPageList(env), { 'cache-control': 'no-store' }));
adminRoute('GET', /^\/admin\/fb\/pages$/, async (request, env) => ok(request, env, await listPages(env, { all: true })));
adminRoute('POST', /^\/admin\/fb\/pages$/, async (request, env) => {
  const pages = validPages(await readJsonBody(request));
  if (!pages) return fail(request, env, 'bad_request');
  await savePages(env, pages);
  return ok(request, env, await listPages(env, { all: true }));
});
// 實驗功能（進階設定，敏感卡片 labs）：第一則留言發出後再編輯一次；回傳附員工名單（id、名稱、停用）給管理頁勾選
async function labState(env) {
  await ensureStaff(env);
  const { results } = await env.DB.prepare('SELECT id, name, enabled FROM staff ORDER BY id').all();
  return { ...(await commentOpts(env)), people: (results || []).map((r) => ({ id: r.id, name: r.name, enabled: !!r.enabled })) };
}
adminRoute('GET', /^\/admin\/fb\/comment-opts$/, async (request, env) => ok(request, env, await labState(env)));
adminRoute('POST', /^\/admin\/fb\/comment-opts$/, async (request, env) => {
  const opts = validOpts(await readJsonBody(request, 40000));
  if (!opts) return fail(request, env, 'bad_request');
  await saveCommentOpts(env, opts);
  return ok(request, env, await labState(env));
});
// 實驗功能：影片串流上傳（看上傳的人）；回傳附同一份員工名單
async function labPeople(env) {
  await ensureStaff(env);
  const { results } = await env.DB.prepare('SELECT id, name, enabled FROM staff ORDER BY id').all();
  return (results || []).map((r) => ({ id: r.id, name: r.name, enabled: !!r.enabled }));
}
adminRoute('GET', /^\/admin\/fb\/video-opts$/, async (request, env) => ok(request, env, { ...(await videoOpts(env)), people: await labPeople(env) }));
adminRoute('POST', /^\/admin\/fb\/video-opts$/, async (request, env) => {
  const opts = validVideoOpts(await readJsonBody(request, 40000));
  if (!opts) return fail(request, env, 'bad_request');
  return ok(request, env, { ...(await saveVideoOpts(env, opts)), people: await labPeople(env) });
});
adminRoute('GET', /^\/admin\/fb\/r2-stream-opts$/, async (request, env) => ok(request, env, { ...(await videoOpts(env, R2_KEY)), people: await labPeople(env) }));
adminRoute('POST', /^\/admin\/fb\/r2-stream-opts$/, async (request, env) => {
  const opts = validVideoOpts(await readJsonBody(request, 40000), R2_KEY);
  if (!opts || (opts.stream && opts.who === 'some' && !opts.staff.length)) return fail(request, env, 'bad_request');
  return ok(request, env, { ...(await saveVideoOpts(env, opts, R2_KEY)), people: await labPeople(env) });
});
adminRoute('GET', /^\/admin\/fb\/direct-opts$/, async (request, env) => ok(request, env, { ...(await videoOpts(env, DIRECT_KEY)), people: await labPeople(env) }));
adminRoute('POST', /^\/admin\/fb\/direct-opts$/, async (request, env) => {
  const opts = validVideoOpts(await readJsonBody(request, 40000), DIRECT_KEY);
  if (!opts || (opts.stream && opts.who === 'some' && !opts.staff.length)) return fail(request, env, 'bad_request');
  return ok(request, env, { ...(await saveVideoOpts(env, opts, DIRECT_KEY)), people: await labPeople(env) });
});
// 實驗功能：第一則留言移除連結預覽（看發文的人；method a｜b）；回傳附同一份員工名單
adminRoute('GET', /^\/admin\/fb\/preview-opts$/, async (request, env) => ok(request, env, { ...(await npOpts(env)), people: await labPeople(env) }));
adminRoute('POST', /^\/admin\/fb\/preview-opts$/, async (request, env) => {
  const opts = validNpOpts(await readJsonBody(request, 40000));
  if (!opts) return fail(request, env, 'bad_request');
  return ok(request, env, { ...(await saveNpOpts(env, opts)), people: await labPeople(env) });
});
adminRoute('GET', /^\/admin\/fb\/warnings$/, async (request, env) => ok(request, env, await readWarnings(env)));
adminRoute('POST', /^\/admin\/fb\/warnings$/, async (request, env) => {
  const body = await readJsonBody(request, 256000);
  const groups = validWarnings(body?.groups);
  if (!groups || !Number.isSafeInteger(body.revision) || body.revision < 0) return fail(request, env, 'bad_request', '請輸入完整且不重複的警語。');
  const saved = await saveWarnings(env, groups, body.revision);
  return saved ? ok(request, env, saved) : fail(request, env, 'warning_conflict', '警語清單已被更新，請重新載入後再修改。');
});
adminRoute('GET', /^\/admin\/fb\/newsbatch$/, async (request, env) => ok(request, env, await newsAdminState(env)));
adminRoute('POST', /^\/admin\/fb\/newsbatch$/, async (request, env) => {
  const accounts = validConfig(await readJsonBody(request, 65536));
  if (!accounts) return fail(request, env, 'bad_request', '設定格式不正確：啟用的帳號要選分類，時段的開始要早於結束。');
  await saveNewsConfig(env, accounts);
  return ok(request, env, await newsAdminState(env));
});
adminRoute('GET', /^\/admin\/fb\/presets$/, async (request, env) => ok(request, env, await listPresets(env)));
adminRoute('POST', /^\/admin\/fb\/presets$/, async (request, env) => {
  const list = validPresets(await readJsonBody(request, 400000));
  if (!list) return fail(request, env, 'bad_request');
  await savePresets(env, list);
  return ok(request, env, await listPresets(env));
});
// 文字背景：清單、匯入（dry＝只預覽）、改名稱／顯示、刪除、分批下載圖樣
adminRoute('GET', /^\/admin\/fb\/backgrounds$/, async (request, env) => ok(request, env, await bgAdminState(env)));
adminRoute('POST', /^\/admin\/fb\/backgrounds$/, async (request, env) => {
  const body = await readJsonBody(request, 400000);
  const parsed = bgParseImport(body);
  if (!parsed) return fail(request, env, 'bad_request', '內容不是擷取腳本的結果（要有 presets 清單）。');
  if (body.dry) return ok(request, env, { ...(await bgImportDiff(env, parsed.rows)), bad: parsed.bad });
  const remove = Array.isArray(body.remove) ? body.remove.filter((x) => typeof x === 'string' && BG_ID_RE.test(x)).slice(0, 200) : [];
  await bgImportApply(env, parsed.rows, remove);
  return ok(request, env, await bgAdminState(env));
});
// 列入隨機：一次設定多個（快捷鈕）
adminRoute('POST', /^\/admin\/fb\/backgrounds\/random$/, async (request, env) => {
  const body = (await readJsonBody(request)) || {};
  if (!Array.isArray(body.ids) || typeof body.rnd !== 'boolean') return fail(request, env, 'bad_request');
  const ids = [...new Set(body.ids.filter((x) => typeof x === 'string' && BG_ID_RE.test(x)))].slice(0, 200);
  await bgSetRandom(env, ids, body.rnd);
  return ok(request, env, await bgAdminState(env));
});
adminRoute('POST', /^\/admin\/fb\/backgrounds\/fetch$/, async (request, env) => {
  const body = (await readJsonBody(request)) || {};
  const since = Math.min(Date.now(), Math.max(0, Number(body.since) || 0));
  const r = await bgFetchBatch(env, since);
  if (r.error) return fail(request, env, 'misconfigured', r.error);
  return ok(request, env, r);
});
adminRoute('POST', /^\/admin\/fb\/backgrounds\/(\d{6,20})$/, async (request, env, m) => {
  const body = (await readJsonBody(request)) || {};
  const patch = {};
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || [...name].length > BG_MAX_NAME) return fail(request, env, 'bad_request', '名稱 1～' + BG_MAX_NAME + ' 字。');
    patch.name = name;
  }
  if (body.show !== undefined) patch.show = !!body.show;
  if (body.rnd !== undefined) patch.rnd = !!body.rnd;
  if (!(await bgUpdate(env, m[1], patch))) return fail(request, env, 'not_found');
  return ok(request, env, await bgAdminState(env));
});
adminRoute('GET', /^\/admin\/fb\/backgrounds\/(\d{6,20})\/img$/, async (request, env, m) => bgImageResponse(request, env, await bgReadImage(env, m[1], true)));
adminRoute('DELETE', /^\/admin\/fb\/backgrounds\/(\d{6,20})$/, async (request, env, m) => { await bgDelete(env, m[1]); return ok(request, env, await bgAdminState(env)); });
// 管理頁換權杖：驗證 → 自動延長（有 App 密鑰時）→ 換粉專權杖並確認不過期 → 才存；回傳狀態，不回傳權杖
adminRoute('POST', /^\/admin\/fb\/token$/, async (request, env) => {
  const body = await readJsonBody(request, 8192);
  const token = body && typeof body.token === 'string' ? body.token.trim() : '';
  if (!token || token.length > 1000 || /\s/.test(token)) return fail(request, env, 'bad_request', '請貼上完整的權杖。');
  const c = await connectToken(env, token, async (ut, rec) => { await saveToken(env, ut); await savePageTokens(env, rec); });
  if (!c.ok) return fail(request, env, 'fb_token', c.error);
  await clearPageCache(env);
  return ok(request, env, { ...(await tokenStatus(env)), extended: c.extended });
});
adminRoute('DELETE', /^\/admin\/fb\/token$/, async (request, env) => {
  await clearToken(env);
  await clearPageCache(env);
  return ok(request, env, await tokenStatus(env));
});
// App 密鑰（自動延長權杖用）：只回有沒有設定、App ID、來源、設定時間；App Secret 永不回傳
async function appState(env) {
  const c = await appCred(env);
  return c ? { configured: true, appId: c.appId, source: c.source, savedAt: c.savedAt } : { configured: false, appId: '', source: null, savedAt: null };
}
adminRoute('GET', /^\/admin\/fb\/app$/, async (request, env) => ok(request, env, await appState(env)));
adminRoute('POST', /^\/admin\/fb\/app$/, async (request, env) => {
  const body = await readJsonBody(request, 2048);
  const appId = body && typeof body.appId === 'string' ? body.appId.trim() : '';
  const secret = body && typeof body.secret === 'string' ? body.secret.trim() : '';
  if (!APP_ID_RE.test(appId)) return fail(request, env, 'bad_request', 'App ID 是 1～20 位數字。');
  if (!APP_SECRET_RE.test(secret)) return fail(request, env, 'bad_request', 'App Secret 是 32 位英數字。');
  try { await checkAppCred(env, appId, secret); } catch (e) {
    if (e instanceof GraphError) return fail(request, env, 'fb_error', 'App ID 和 App Secret 對不上（臉書：' + String(e.message).slice(0, 120) + '）。');
    throw e;
  }
  await saveAppCred(env, appId, secret);
  return ok(request, env, await appState(env));
});
adminRoute('DELETE', /^\/admin\/fb\/app$/, async (request, env) => { await clearAppCred(env); return ok(request, env, await appState(env)); });
// 臉書粉專連線狀態（連接狀態分類；不打臉書：用存好的粉專權杖或 KV 快取）
adminRoute('GET', /^\/admin\/fb\/conn$/, async (request, env) => {
  const st = await readProfiles(env);
  const profile = (st.list.find((p) => p.id === st.active) || {}).name || st.active;
  let pages = [], error = '';
  try { pages = [...(await activePageTokens(env)).values()].map((p) => ({ id: p.id, name: p.name })); }
  catch (e) { if (!(e instanceof FbSetupError)) throw e; error = e.code === 'fb_off' ? '使用中組別還沒有設定權杖。' : e.code === 'fb_no_pages' ? '使用中組別讀不到任何粉專。' : '使用中組別的權杖已失效。'; }
  return ok(request, env, { profile, pages, broken: !!(await brokenAt(env)), warn: await quickWarn(env).catch(() => null), error });
});
adminRoute('GET', /^\/admin\/fb\/webhook$/, async (request, env) => ok(request, env, await webhookState(request, env)));
adminRoute('GET', /^\/admin\/fb\/video-settings$/, async (request, env) => ok(request, env, await getVideoSettings(env)));
adminRoute('POST', /^\/admin\/fb\/video-settings$/, async (request, env) => {
  const body = await readJsonBody(request, 32768);
  if (body?.youtubeSources !== undefined && normalizeYouTubeSources(body.youtubeSources) === null) {
    return fail(request, env, 'bad_request', '最多設定 8 個 YouTube 來源。請填顯示名稱及有效的頻道或播放清單網址，每個網址只設定一次。');
  }
  if (body?.youtubeSource !== undefined && normalizeYouTubeSource(body.youtubeSource) === null) {
    return fail(request, env, 'bad_request', '請輸入有效的 YouTube 頻道或播放清單網址。');
  }
  const v = validVideoSettings(body);
  if (!v) return fail(request, env, 'bad_request', '前後綴每項最多 30 字、hashtag 按鈕每個最多 50 字，各最多 20 個，不能換行。');
  await saveVideoSettings(env, v);
  return ok(request, env, await getVideoSettings(env));
});
adminRoute('GET', /^\/admin\/fb\/access$/, async (request, env) => ok(request, env, await accessState(env)));
// 開放／關閉＋關閉原因；沒帶 reason＝保留原本的原因
adminRoute('POST', /^\/admin\/fb\/access$/, async (request, env) => {
  const body = await readJsonBody(request, 2048);
  if (!body || !ACCESS_MODES.includes(body.mode)) return fail(request, env, 'bad_request');
  if (body.reason !== undefined && (typeof body.reason !== 'string' || [...body.reason.trim()].length > MAX_REASON)) return fail(request, env, 'bad_request', '關閉原因最多 ' + MAX_REASON + ' 字。');
  const reason = body.reason !== undefined ? body.reason : (await accessState(env)).reason;
  await setAccessState(env, { mode: body.mode, reason });
  return ok(request, env, await accessState(env));
});
adminRoute('POST', /^\/admin\/fb\/refresh$/, async (request, env) => ok(request, env, await refreshPages(env)));

// 速率限制：只讀存好的用量（臉書沒有查用量的 API）；粉專名稱用各組存好的粉專對應
async function usageState(env) {
  const u = await readUsage(env);
  const tokens = await pageTokens(env).catch(() => new Map());
  // 粉專清單對不到的，再用 IG 帳號快取對（只讀快取、不打臉書；2026-12-04）
  let ig = new Map();
  try { ig = await cachedIgNames(env, tokens.keys(), tokens); } catch { /* 對不到就算了 */ }
  const pages = Object.entries(u.pages).map(([id, p]) => {
    const g = !tokens.has(id) && ig.get(id);
    return { id, ...p, name: tokens.get(id)?.name || (g ? '@' + (g.username || id) + '（' + (tokens.get(g.page)?.name || g.page) + ' 的 IG）' : ''), ...(g ? { ig: true } : {}) };
  }).sort((a, b) => (b.at || 0) - (a.at || 0));
  return { app: u.app, pages, throttle: u.throttle };
}
adminRoute('GET', /^\/admin\/fb\/usage$/, async (request, env) => ok(request, env, await usageState(env)));
// 立即查詢：使用中組別每個粉專打一次最輕的查詢（粉專權杖），再用使用者權杖打一次 /me，強制記下用量
adminRoute('POST', /^\/admin\/fb\/usage\/refresh$/, async (request, env) => {
  let pages = [];
  try { pages = [...(await activePageTokens(env)).values()].slice(0, 30); } catch { pages = []; }
  let failed = 0;
  await Promise.all(pages.map((p) => graph(env, 'GET', '/' + p.id, { fields: 'id' }, p.token, undefined, { forceUsage: true }).catch(() => { failed++; })));
  const { token: ut } = await userToken(env);
  if (ut) await graph(env, 'GET', '/me', { fields: 'id' }, ut, undefined, { forceUsage: true }).catch(() => { failed++; });
  return ok(request, env, { ...(await usageState(env)), asked: pages.length + (ut ? 1 : 0), failed });
});

// 權杖組別：不呼叫臉書，只讀存好的資料；權杖與 Secret 一律不回傳
async function profilesState(env) {
  const st = await readProfiles(env);
  const list = [];
  for (const p of st.list) {
    const pe = forProfile(env, p.id);
    const [stored, ut, app, broken] = await Promise.all([storedPageTokens(pe), userToken(pe), appCred(pe), brokenAt(pe)]);
    list.push({
      id: p.id, name: p.name, created: p.created, active: p.id === st.active,
      hasToken: !!(stored || ut.token), source: stored ? 'admin' : ut.source,
      pages: stored ? stored.pages.map((x) => x.name) : [], dataExpires: stored ? stored.dataExpires : null,
      appName: stored ? stored.app : '', appId: app ? app.appId : '', broken: !!broken
    });
  }
  return { active: st.active, max: MAX_PROFILES, list };
}
const profileBody = async (request) => { const b = await readJsonBody(request, 2048); return b && typeof b.name === 'string' ? b.name : null; };
adminRoute('GET', /^\/admin\/fb\/profiles$/, async (request, env) => ok(request, env, await profilesState(env)));
adminRoute('POST', /^\/admin\/fb\/profiles$/, async (request, env) => {
  const name = await profileBody(request);
  if (name === null) return fail(request, env, 'bad_request');
  const r = await createProfile(env, name);
  if (r.error) return fail(request, env, 'bad_request', r.error);
  return ok(request, env, { ...(await profilesState(env)), created: r.id });
});
adminRoute('POST', /^\/admin\/fb\/profiles\/(p[0-9a-f]{1,8})$/, async (request, env, m) => {
  const name = await profileBody(request);
  if (name === null) return fail(request, env, 'bad_request');
  const r = await renameProfile(env, m[1], name);
  if (r.error) return fail(request, env, 'bad_request', r.error);
  return ok(request, env, await profilesState(env));
});
adminRoute('POST', /^\/admin\/fb\/profiles\/(p[0-9a-f]{1,8})\/activate$/, async (request, env, m) => {
  const r = await activateProfile(env, m[1]);
  if (r.error) return fail(request, env, 'bad_request', r.error);
  await clearPageCache(env);
  return ok(request, env, await profilesState(env));
});
adminRoute('DELETE', /^\/admin\/fb\/profiles\/(p[0-9a-f]{1,8})$/, async (request, env, m) => {
  const r = await deleteProfile(env, m[1]);
  if (!r.error) await clearPageCache(forProfile(env, m[1]));
  if (r.error) return fail(request, env, 'bad_request', r.error);
  return ok(request, env, await profilesState(env));
});

// 掛在 core/admin.js 的 adminExtras（已通過管理憑證）
export async function adminFb(request, env, path, who) {
  const rd = await adminRundown(request, env, path);
  if (rd) return rd;
  for (const [method, re, handler] of adminRoutes) {
    const m = re.exec(path);
    if (!m || request.method !== method) continue;
    try {
      // ?p=<組別>：臉書連線／App 密鑰／重新讀取粉專改作用在指定的權杖組別（預設＝使用中）；只有系統管理者能指定，其他人一律使用中組別
      let e = env;
      const pid = who && who.role === 'sys' && /^\/admin\/fb\/(status|pagelist|token|app|refresh)$/.test(path) ? new URL(request.url).searchParams.get('p') : null;
      if (pid) {
        if (!PROFILE_ID_RE.test(pid) || !(await readProfiles(env)).list.some((x) => x.id === pid)) return fail(request, env, 'bad_request', '找不到這個組別。');
        e = forProfile(env, pid);
      }
      return await handler(request, e, m);
    } catch (err) { return fbFail(request, env, err); }
  }
  return null;
}
