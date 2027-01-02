// Instagram 影片（server/fb/ig.js）：IG 帳號查詢、resumable 建立與分段轉送、工作輪詢／發布、排程上限、結果不明先查
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, gErr, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
const UID = 'b'.repeat(32);
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }, { id: '222', name: '少康', access_token: 'PT222' }] };
const RU = 'https://rupload.facebook.com/ig-api-upload/v27.0/5551';
let worker, tokenMod, jobsMod, igMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const jobs = async () => (jobsMod = jobsMod || (await import('../../server/fb/jobs.js')));

async function setup(t, handlers) {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS, ...handlers }); t.after(f.restore);
  igMod = igMod || (await import('../../server/fb/ig.js')); igMod.clearIgCache();
  const { FbCommentTimer } = await import('../../server/index.js');
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(FbCommentTimer, () => env) });
  tokenMod = tokenMod || (await import('../../server/core/token.js'));
  env.SYS_STAFF_ID = 'SYS1';
  const headers = { authorization: 'Bearer ' + (await tokenMod.signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  return { f, env, headers };
}
async function call(env, headers, path, body, raw) {
  const w = await load();
  const init = { method: body === undefined && !raw ? 'GET' : 'POST', headers: { origin: ORIGIN, ...headers } };
  if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await w.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}
const bytes = (n, v = 7) => new Uint8Array(n).fill(v);
const IGACCT = { 'GET /111': () => ({ id: '111', instagram_business_account: { id: '9001', username: 'tvbs_news' } }), 'GET /222': () => ({ id: '222' }) };
const START = { ref: UID, page: '111', name: 'a.mp4', size: 8, caption: '內文 #tag', at: null, duration: 30 };
// 跑一輪 DO alarm（模擬到點）
async function tick(env, id) {
  const { jobAlarm } = await jobs();
  const inst = env.FB_TIMER.instances.get('job:' + id);
  await jobAlarm(inst.state, env, await inst.state.storage.get('job'));
  return inst.state.storage.get('job');
}
const JID = 'ig:' + UID + ':111';

test('GET /fb/ig/accounts：只列有 IG 的粉專、不回權杖；沒權限時附中文原因', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT });
  let r = await call(env, headers, '/fb/ig/accounts');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data, [{ page: '111', igId: '9001', username: 'tvbs_news' }]);
  assert.ok(!JSON.stringify(r.body).includes('PT111'));
  const n = f.calls.length;
  await call(env, headers, '/fb/ig/accounts');
  assert.equal(f.calls.length, n, '1 小時內用快取，不再打臉書');
  const g = await setup(t, { 'GET /111': () => gErr(10, 400, '(#10) requires instagram_basic'), 'GET /222': () => ({ id: '222' }) });
  r = await call(g.env, g.headers, '/fb/ig/accounts');
  assert.equal(r.body.data.length, 1);
  assert.equal(r.body.data[0].igId, '');
  assert.match(r.body.data[0].error, /instagram_basic/);
});

test('管理頁粉專列表：手動略過 IG 快取，含隱藏粉專與個別錯誤，依指定組別查詢', async (t) => {
  let linked = false;
  const { env, headers, f } = await setup(t, {
    'GET /111': () => linked ? IGACCT['GET /111']() : { id: '111' },
    'GET /222': () => gErr(10, 400, '(#10) requires instagram_basic PT222')
  });
  const { savePages } = await import('../../server/fb/pages.js');
  await savePages(env, [{ id: '222', short: '少康', utm: '', utmText: '', rd: '', order: 0, show: 0 }]);
  await call(env, headers, '/fb/ig/accounts');
  linked = true;
  const path = '/admin/fb/pagelist';
  assert.equal((await call(env, headers, path)).status, 403, '系統管理者尚未解鎖');
  const admin = { authorization: 'Bearer ' + await tokenMod.signToken(env.SESSION_SECRET, 'admin', nowSec() + 600) };
  const r = await call(env, admin, path);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [hidden, news] = r.body.data;
  assert.deepEqual(hidden, { id: '222', name: '少康', shown: false, ig: null, error: hidden.error });
  assert.match(hidden.error, /instagram_basic/);
  assert.deepEqual(news, { id: '111', name: '新聞', shown: true, ig: { id: '9001', username: 'tvbs_news' } });
  assert.doesNotMatch(JSON.stringify(r.body), /PT111|PT222/);
  assert.equal(f.calls.filter((c) => c.path === '/111').length, 2);
  const { createProfile, forProfile, savePageTokens } = await import('../../server/fb/tokenstore.js');
  const { id } = await createProfile(env, '另一組');
  await savePageTokens(forProfile(env, id), { pages: [{ id: '111', name: '另一組的新聞', token: 'OTHER' }] });
  linked = false;
  assert.deepEqual((await call(env, admin, path + '?p=' + id)).body.data, [{ id: '111', name: '另一組的新聞', shown: true, ig: null }]);
  assert.deepEqual((await call(env, headers, '/fb/ig/accounts')).body.data, [{ page: '111', igId: '9001', username: 'tvbs_news' }], '手動查詢會更新原組別的快取，另一組查不到也不會覆寫');
});

test('IG 協作者：驗證格式、禁止主帳號自己、建立容器及重建皆沿用同一份名單', async (t) => {
  const { env, headers, f } = await setup(t, {
    ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => gErr(100, 400, 'bad chunk')
  });
  for (const collaborators of [null, 'abc', ['a', 'b', 'c', 'd'], ['@abc'], ['a-b'], ['TVBS_NEWS']]) {
    const r = await call(env, headers, '/fb/ig/start', { ...START, collaborators });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  }
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 0);
  assert.equal((await call(env, headers, '/fb/ig/start', { ...START, collaborators: ['TVBS_Ent', 'tvbs_ent', 'news.extra'] })).status, 200);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal((await call(env, headers, '/fb/ig/start', START)).status, 200);
  assert.deepEqual(f.calls.filter((c) => c.path === '/9001/media').map((c) => JSON.parse(c.body.collaborators)),
    [['tvbs_ent', 'news.extra'], ['tvbs_ent', 'news.extra']]);
});

test('start → chunk（offset、file_size、OAuth）→ 傳完自動排工作 → 輪詢 FINISHED → media_publish → permalink', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }),
    'GET /5551': () => ({ status_code: 'FINISHED' }),
    'POST /9001/media_publish': () => ({ id: 'M1' }),
    'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }) });
  let r = await call(env, headers, '/fb/ig/start', START);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const mk = f.calls.find((c) => c.path === '/9001/media');
  assert.equal(mk.body.media_type, 'REELS'); assert.equal(mk.body.upload_type, 'resumable'); assert.equal(mk.body.caption, '內文 #tag'); assert.equal(mk.body.access_token, 'PT111');
  assert.equal(mk.body.cover_url, undefined, '沒選封面不帶');
  assert.equal(mk.body.collaborators, undefined, '一般發布不帶協作者');
  assert.deepEqual(r.body.data.next, { start: 0, end: 8 }, JSON.stringify(r.body));
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(Number.isInteger(r.body.data.ms.read) && Number.isInteger(r.body.data.ms.fwd), '計時：回 ms');
  const up = f.calls.find((c) => c.path === RU);
  assert.equal(up.headers.offset, '0'); assert.equal(up.headers.file_size, '8'); assert.equal(up.headers.authorization, 'OAuth PT111');
  assert.equal(r.body.data.jobs[0].state, 'processing');
  const aud = await env.DB.prepare("SELECT action FROM fb_audit WHERE action LIKE 'ig_%'").all();
  assert.equal(aud.results[0].action, 'ig_publish');
  const j = await tick(env, JID);
  assert.equal(j.status, 'done'); assert.equal(j.result.mediaId, 'M1');
  r = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(r.body.data.jobs[0].state, 'published');
  assert.equal(r.body.data.jobs[0].permalink, 'https://www.instagram.com/reel/abc/');
  assert.equal(r.body.data.jobs[0].page, 'ig:111');
});

test('分段：offset 相符才轉、重送已收下的段不重轉、位置跳過回 400', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  let r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  assert.deepEqual(r.body.data.next, { start: 4, end: 10 });
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  assert.equal(f.calls.filter((c) => c.path === RU).length, 1, '重送不再轉');
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=8`, undefined, bytes(2));
  assert.equal(r.status, 400);
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.equal(f.calls.filter((c) => c.path === RU)[1].headers.offset, '4');
  assert.equal(r.body.data.jobs[0].state, 'processing');
});

test('job：IN_PROGRESS 等、ERROR／EXPIRED 失敗（中文）', async (t) => {
  let sc = 'IN_PROGRESS';
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }), 'GET /5551': () => ({ status_code: sc }) });
  await call(env, headers, '/fb/ig/start', START);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  let j = await tick(env, JID);
  assert.equal(j.status, 'running');
  sc = 'ERROR';
  j = await tick(env, JID);
  assert.equal(j.status, 'failed'); assert.match(j.error, /處理影片失敗/);
  const r = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(r.body.data.jobs[0].state, 'failed');
});

test('排程：>23 小時擋、<5 分鐘擋；23 小時內到點才發布（先等）', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }), 'GET /5551': () => ({ status_code: 'FINISHED' }), 'POST /9001/media_publish': () => ({ id: 'M1' }), 'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/x/' }) });
  let r = await call(env, headers, '/fb/ig/start', { ...START, at: nowSec() + 24 * 3600 });
  assert.equal(r.status, 400); assert.match(r.body.error, /23 小時/);
  r = await call(env, headers, '/fb/ig/start', { ...START, at: nowSec() + 60 });
  assert.equal(r.status, 400);
  const at = nowSec() + 2 * 3600;
  r = await call(env, headers, '/fb/ig/start', { ...START, at });
  assert.equal(r.status, 200);
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal(r.body.data.jobs[0].state, 'scheduled');
  let j = await tick(env, JID);
  assert.equal(j.status, 'running');
  assert.equal(f.calls.filter((c) => c.path === '/9001/media_publish').length, 0, '還沒到點不發布');
  j.payload.at = nowSec() - 1;   // 模擬到點
  const inst = env.FB_TIMER.instances.get('job:' + JID);
  await inst.state.storage.put('job', j);
  j = await tick(env, JID);
  assert.equal(j.status, 'done');
  assert.equal((await env.DB.prepare("SELECT action FROM fb_audit WHERE action = 'ig_schedule'").all()).results.length, 1);
});

test('結果不明（media_publish 連不上）：下一輪先查 container，已 PUBLISHED 就不重發', async (t) => {
  let pubCalls = 0, sc = 'FINISHED';
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }),
    'GET /5551': () => ({ status_code: sc }),
    'POST /9001/media_publish': () => { pubCalls++; return gErr(2, 500, 'temporarily unavailable'); } });
  await call(env, headers, '/fb/ig/start', START);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  let j = await tick(env, JID);
  assert.equal(j.status, 'running'); assert.equal(pubCalls, 1);
  sc = 'PUBLISHED';
  j = await tick(env, JID);
  assert.equal(j.status, 'done'); assert.equal(pubCalls, 1, '不重複發布');
});

test('限流：長等待不算失敗', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }), 'GET /5551': () => gErr(4, 400, 'limit') });
  await call(env, headers, '/fb/ig/start', START);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  const j = await tick(env, JID);
  assert.equal(j.status, 'running');
  const inst = env.FB_TIMER.instances.get('job:' + JID);
  assert.ok((await inst.state.storage.getAlarm()) >= Date.now() + 800 * 1000);
});

test('封面：JPEG 存 R2 公開網址帶 cover_url、發布完成刪除；PNG 不套用並說明；帶封面失敗退回不帶', async (t) => {
  let coverFail = false;
  const { env, headers, f } = await setup(t, { ...IGACCT,
    'POST /9001/media': (c) => (c.body.cover_url && coverFail ? gErr(100, 400, 'bad cover') : { id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }), 'GET /5551': () => ({ status_code: 'FINISHED' }), 'POST /9001/media_publish': () => ({ id: 'M1' }), 'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/c/' }) });
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
  await env.CACHE.put('fbv:cover:' + UID, jpg, { metadata: { type: 'image/jpeg' } });
  let r = await call(env, headers, '/fb/ig/start', START);
  const cu = f.calls.find((c) => c.path === '/9001/media').body.cover_url;
  assert.match(cu, /^https:\/\/api\.test\/pub\/[0-9a-f]{32}\.jpg$/);
  assert.equal(r.body.data.jobs[0].cover, 'done');
  const key = 'tmp/pub/' + cu.split('/pub/')[1];
  assert.ok(await env.FILES.get(key), '公開暫存存在');
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  await tick(env, JID);
  r = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(await env.FILES.get(key), null, '發布完成後刪除公開封面');
  // PNG
  const U2 = 'c'.repeat(32);
  await env.CACHE.put('fbv:cover:' + U2, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]), { metadata: { type: 'image/png' } });
  r = await call(env, headers, '/fb/ig/start', { ...START, ref: U2 });
  assert.equal(r.body.data.jobs[0].cover, 'failed'); assert.match(r.body.data.jobs[0].coverError, /JPG/);
  // 帶封面建立失敗 → 不帶再建
  const U3 = 'd'.repeat(32); coverFail = true;
  await env.CACHE.put('fbv:cover:' + U3, jpg, { metadata: { type: 'image/jpeg' } });
  r = await call(env, headers, '/fb/ig/start', { ...START, ref: U3 });
  assert.equal(r.body.data.jobs[0].state, 'uploading');
  assert.equal(r.body.data.jobs[0].cover, 'failed'); assert.match(r.body.data.jobs[0].coverError, /封面沒有套用/);
});

test('取消：處理中的工作取消；傳錯誤格式的請求 400', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }), 'GET /5551': () => ({ status_code: 'IN_PROGRESS' }) });
  await call(env, headers, '/fb/ig/start', START);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  let r = await call(env, headers, '/fb/ig/cancel', { ref: UID });
  assert.equal(r.body.data.jobs[0].state, 'canceled');
  const j = await env.FB_TIMER.instances.get('job:' + JID).state.storage.get('job');
  assert.equal(j.status, 'canceled');
  r = await call(env, headers, '/fb/ig/start', { ...START, caption: '' });
  assert.equal(r.status, 400);
  r = await call(env, headers, '/fb/ig/start', { ...START, duration: 1 });
  assert.equal(r.status, 400);
  r = await call(env, headers, '/fb/ig/jobs');
  assert.equal(r.status, 200);
});

test('cachedIgNames：只讀 KV 快取對 IG 帳號名稱，不打臉書', async () => {
  const { cachedIgNames } = await import('../../server/fb/ig.js');
  const kv = new Map([['ig:acct:90111', JSON.stringify({ acct: { id: '17841400000000001', username: 'tbxnews' } })], ['ig:acct:90222', JSON.stringify({ acct: null })]]);
  const env = { CACHE: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null) } };
  const saved = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; throw new Error('不該打臉書'); };
  try {
    const m = await cachedIgNames(env, ['90111', '90222', '90333']);
    assert.deepEqual(m.get('17841400000000001'), { username: 'tbxnews', page: '90111' });
    assert.equal(m.size, 1); assert.equal(calls, 0);
  } finally { globalThis.fetch = saved; }
});

test('重新上傳 IG：上傳到一半失敗 → start 沿用同一個容器、從斷掉的位置接著傳；IG_CHUNK 16MB', async (t) => {
  assert.equal((await import('../../server/fb/ig.js')).IG_CHUNK, 16 * 1024 * 1024);
  let fail = false;
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => (fail ? gErr(100, 400, 'bad chunk') : { success: true }),
    'GET /5551': () => ({ status_code: 'IN_PROGRESS', video_status: { uploading_phase: { bytes_transferred: 4 } } }) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  let r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  fail = true;
  const beforeFailure = Date.now();
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.equal(r.body.data.jobs[0].state, 'failed');
  const failedAt = r.body.data.jobs[0].failedAt;
  assert.ok(failedAt >= beforeFailure && failedAt <= Date.now());
  const status = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(status.body.data.jobs[0].failedAt, failedAt);
  assert.equal(r.body.data.next, null);
  fail = false;
  r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.next, { start: 4, end: 10 });
  assert.equal(r.body.data.jobs[0].state, 'uploading');
  assert.equal(r.body.data.jobs[0].failedAt, null);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 1, '不重建容器');
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.equal(r.body.data.jobs[0].state, 'processing');
});

test('第一段就失敗：重新上傳 IG 重建容器從頭傳', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => gErr(100, 400, 'bad chunk') });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  const r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(r.body.data.next, { start: 0, end: 10 });
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 2);
});

test('登入檢查讀名單時資料庫出錯：回 busy（503），不是需要登入；記錯誤紀錄', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT });
  const prep = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => { if (/FROM staff s LEFT JOIN/.test(sql)) throw new Error('D1_ERROR: Network connection lost'); return prep(sql); };
  const r = await call(env, headers, '/fb/ig/accounts');
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'busy');
  env.DB.prepare = prep;
  await new Promise((res) => setTimeout(res, 10));
  const row = await env.DB.prepare("SELECT code, detail FROM logs WHERE code = 'staff_db'").first();
  assert.ok(row, '有記錯誤紀錄');
  assert.match(row.detail, /Network connection lost/);
});

// ===== 2026-12-05：IG 400 原因、bytes_transferred 接續、影片只傳一次（file_url） =====
const DBG = (retriable, msg = '{"success":false,"error":{"message":"Partial request (did not match length of file)"}}') =>
  Response.json({ debug_info: { retriable, type: 'ProcessingFailedError', message: msg } }, { status: 400 });

test('rupload 被拒：解析 debug_info 顯示原因與類型；retriable＝true 自動再試一次', async (t) => {
  let n = 0;
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => DBG(false) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  let r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  const e = r.body.data.jobs[0].error;
  assert.match(e, /Partial request/); assert.match(e, /ProcessingFailedError/); assert.match(e, /HTTP 400/);
  assert.equal(f.calls.filter((c) => c.path === RU).length, 1, 'retriable false 不重試');
  const g = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => (++n === 1 ? DBG(true) : { success: true }) });
  await call(g.env, g.headers, '/fb/ig/start', { ...START, size: 10 });
  r = await call(g.env, g.headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  assert.deepEqual(r.body.data.next, { start: 4, end: 10 }, 'retriable true 再試成功');
});

test('分段被拒時問 Instagram 收到多少：已收完＝成功、收到一部分＝從那裡接、重新上傳也從那裡接', async (t) => {
  let bt = 10, fail = true;
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => (fail ? DBG(false) : { success: true }),
    'GET /5551': () => ({ id: '5551', status_code: 'IN_PROGRESS', video_status: { uploading_phase: { status: 'in_progress', bytes_transferred: bt } } }) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  let r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(10));
  assert.equal(r.body.data.jobs[0].state, 'processing', '已收完當成功');
  const g = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => (fail ? DBG(false) : { success: true }),
    'GET /5551': () => ({ id: '5551', video_status: { uploading_phase: { bytes_transferred: bt } } }) });
  await call(g.env, g.headers, '/fb/ig/start', { ...START, size: 10 });
  bt = 6;
  r = await call(g.env, g.headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(10));
  assert.deepEqual(r.body.data.next, { start: 6, end: 10 }, '收到一部分從那裡接');
  bt = 6;
  r = await call(g.env, g.headers, `/fb/ig/chunk?u=${UID}&p=111&start=6`, undefined, bytes(4));
  assert.equal(r.body.data.jobs[0].state, 'failed');
  assert.match(r.body.data.jobs[0].error, /已收到 6 位元組/);
  bt = 8; fail = false;
  r = await call(g.env, g.headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(r.body.data.next, { start: 8, end: 10 }, '重新上傳用 bytes_transferred');
  fail = true; bt = 0;
  await call(g.env, g.headers, `/fb/ig/chunk?u=${UID}&p=111&start=8`, undefined, bytes(2));
  r = await call(g.env, g.headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(r.body.data.next, { start: 0, end: 10 }, 'Instagram 收到 0：從 0 接，不用自己記的 8');
});

test('IG 最後一段被拒，舊容器上傳階段報錯：重新上傳用新容器並保留協作者', async (t) => {
  let creations = 0;
  const newUrl = RU.replace(/5551$/, '5552');
  const { env, headers, f } = await setup(t, {
    ...IGACCT,
    'POST /9001/media': () => (++creations === 1 ? { id: '5551', uri: RU } : { id: '5552', uri: newUrl }),
    ['POST ' + RU]: (c) => c.headers.offset === '0' ? { success: true } : DBG(false, 'Request processing failed'),
    'GET /5551': () => ({ status_code: 'IN_PROGRESS', video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 } } }),
    ['POST ' + newUrl]: () => ({ success: true })
  });
  const form = { ...START, size: 10, collaborators: ['editor123'] };
  await call(env, headers, '/fb/ig/start', form);
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  const failed = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.equal(failed.body.data.jobs[0].state, 'failed');
  const restart = await call(env, headers, '/fb/ig/start', { ...form, collaborators: [], noUrl: true });
  assert.deepEqual(restart.body.data.next, { start: 0, end: 10 });
  assert.deepEqual(f.calls.filter((c) => c.path === '/9001/media').map((c) => JSON.parse(c.body.collaborators)), [['editor123'], ['editor123']]);
  const finished = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(10));
  assert.equal(finished.body.data.jobs[0].state, 'processing');
  assert.equal(f.calls.filter((c) => c.path === newUrl).length, 1);
});

test('IG 收到排程失敗後重試同一容器：沿用已建立的工作與原排程時間', async (t) => {
  const { env, headers, f } = await setup(t, {
    ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false),
    'GET /5551': () => ({ status_code: 'IN_PROGRESS' })
  });
  await call(env, headers, '/fb/ig/start', START);
  const failed = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal(failed.body.data.jobs[0].state, 'failed');
  const { armJob } = await jobs();
  const at = nowSec() + 600;
  await armJob(env, JID, { kind: 'ig', at: nowSec() + 10, payload: { ref: UID, page: '111', igId: '9001', container: '5551', at } });
  await env.DB.prepare('UPDATE fb_ig_jobs SET next_start = size WHERE ref = ? AND page = ?').bind(UID, '111').run();
  const r = await call(env, headers, '/fb/ig/start', START);
  assert.equal(r.body.data.jobs[0].state, 'scheduled');
  assert.equal(r.body.data.jobs[0].at, at);
  assert.equal(r.body.data.next, null);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 1);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media_publish').length, 0);
});

test('IG 重試：進度欄位不支援時改讀官方狀態，已發布的影片不重送', async (t) => {
  let state = 'IN_PROGRESS';
  const { env, headers, f } = await setup(t, {
    ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false),
    'GET /5551': (c) => c.query.fields.includes('video_status') ? gErr(100, 400, 'Unsupported field') : { status_code: state }
  });
  await call(env, headers, '/fb/ig/start', START);
  const failed = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal(failed.body.data.jobs[0].state, 'failed');
  state = 'PUBLISHED';
  const r = await call(env, headers, '/fb/ig/start', START);
  assert.equal(r.body.data.jobs[0].state, 'published');
  assert.equal(r.body.data.next, null);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 1);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media_publish').length, 0);
});

test('IG 狀態沒有位元組數時重建容器，診斷把未知和真正的 0 分開', async (t) => {
  let creations = 0;
  let meta = { video_status: { uploading_phase: { bytes_transferred: null } } };
  const { env, headers, f } = await setup(t, {
    ...IGACCT,
    'POST /9001/media': () => ({ id: String(5551 + creations++), uri: RU }),
    ['POST ' + RU]: (c) => c.headers.offset === '0' ? { success: true } : DBG(false),
    'GET /5551': () => meta
  });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  const failed = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.match(failed.body.data.jobs[0].error, /未回報收到的位元組數/);
  const restart = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(restart.body.data.next, { start: 0, end: 10 });
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 2);
  for (const value of ['', null, false, '0', 0, '17', 17]) {
    meta = { video_status: { uploading_phase: { bytes_transferred: value } } };
    assert.equal(await igMod.igTransferred(env, '5551', 'PT111'), typeof value === 'number' || value === '0' || value === '17' ? Number(value) : null);
  }
  meta = { video_status: null };
  assert.equal(await igMod.igTransferred(env, '5551', 'PT111'), null);
});

test('影片只傳一次：/fb/video/chunk keep=1 存 R2 → IG start 用 file_url 讓 Instagram 抓，不回 next；/pubv 可讀、支援 Range', async (t) => {
  let fetched = null;
  const FBRU = 'https://rupload.facebook.com/video-upload/v27.0/R1';
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }),
    'POST /111/video_reels': (c) => (c.body.upload_phase === 'start' ? { video_id: 'R1', upload_url: FBRU } : { success: true }),
    ['POST ' + FBRU]: () => ({ success: true }),
    ['POST ' + RU]: async (c) => {
      const w = await load();
      const res = await w.fetch(new Request(c.headers.file_url, { headers: { range: 'bytes=2-' } }), env, { waitUntil() {} });
      fetched = { status: res.status, range: res.headers.get('content-range'), body: [...new Uint8Array(await res.arrayBuffer())] };
      return { success: true };
    } });
  const src = Uint8Array.from({ length: 10 }, (_, i) => i);
  const igv = () => [...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/igv/')).length;
  await call(env, headers, `/fb/video/chunk?u=${'c'.repeat(32)}&start=0&keep=1`, undefined, src);
  assert.equal(igv(), 0, '沒有影片工作的段不存（防亂塞 R2）');
  let r = await call(env, headers, '/fb/video/start', { uploadId: UID, name: 'Reels_a.mp4', size: 10, kind: 'reel', pages: ['111'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call(env, headers, `/fb/video/chunk?u=${UID}&start=0&keep=1`, undefined, src);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(igv(), 1, '臉書分段順便存一份');
  const { keepChunk } = await import('../../server/core/pubvideo.js');
  await keepChunk(env, UID, 4, src.slice(4, 10));   // 重疊段：讀的時候跳過已涵蓋的部分
  r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.next, null, '不用瀏覽器再傳');
  assert.equal(r.body.data.jobs[0].state, 'processing'); assert.equal(r.body.data.jobs[0].via, 'url');
  const up = f.calls.find((c) => c.path === RU);
  assert.match(up.headers.file_url, /^https:\/\/api\.test\/pubv\/[0-9a-f]{32}\.mp4$/);
  assert.equal(up.headers.authorization, 'OAuth PT111');
  assert.deepEqual(fetched, { status: 206, range: 'bytes 2-9/10', body: [2, 3, 4, 5, 6, 7, 8, 9] });
  // 發布完成刪暫存
  await tick(env, JID).catch(() => {});
});

test('影片只傳一次：暫存不完整、網址上傳失敗、noUrl → 改回瀏覽器分段', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => DBG(false, 'cannot fetch') });
  const { keepChunk } = await import('../../server/core/pubvideo.js');
  await keepChunk(env, UID, 0, bytes(6));
  let r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(r.body.data.next, { start: 0, end: 10 }, '缺段：瀏覽器傳');
  await call(env, headers, '/fb/ig/cancel', { ref: UID });
  assert.equal([...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/igv/')).length, 0, '全部取消：刪暫存');
  await keepChunk(env, UID, 0, bytes(6));
  await keepChunk(env, UID, 6, bytes(4));
  r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.deepEqual(r.body.data.next, { start: 0, end: 10 }, '網址失敗：瀏覽器傳');
  assert.match(r.body.data.jobs[0].urlError, /cannot fetch/);
  await call(env, headers, '/fb/ig/cancel', { ref: UID });
  await keepChunk(env, UID, 0, bytes(10));
  r = await call(env, headers, '/fb/ig/start', { ...START, size: 10, noUrl: true });
  assert.deepEqual(r.body.data.next, { start: 0, end: 10 }, 'noUrl：瀏覽器傳');
  assert.equal(r.body.data.jobs[0].urlError, '');
});

test('IG 超過一段：各段先存 R2、不逐段轉給 rupload；最後一段到了才用 file_url 叫 Instagram 抓；網址失敗標失敗，重新上傳 IG 直接重試不重傳', async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const size = IG_CHUNK + 4;
  let ok = false, fetched = null;
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }),
    'GET /5551': () => (ok ? { status_code: 'IN_PROGRESS' } : { status_code: 'ERROR', status: 'Error: 2207052 media could not be fetched' }),
    ['POST ' + RU]: async (c) => {
      if (!ok) return DBG(false, 'cannot fetch');
      const w = await load();
      const res = await w.fetch(new Request(c.headers.file_url, { method: 'HEAD' }), env, { waitUntil() {} });
      fetched = { status: res.status, length: res.headers.get('content-length') };
      return { success: true };
    } });
  const igv = () => [...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/igv/')).length;
  let r = await call(env, headers, '/fb/ig/start', { ...START, size });
  assert.deepEqual(r.body.data.next, { start: 0, end: IG_CHUNK });
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(IG_CHUNK));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.jobs[0].state, 'uploading');
  assert.deepEqual(r.body.data.next, { start: IG_CHUNK, end: size });
  assert.equal(f.calls.filter((c) => c.path === RU).length, 0, '中間段不轉給 Instagram（它不累計分段）');
  assert.equal(igv(), 1);

  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=${IG_CHUNK}`, undefined, bytes(4));
  assert.equal(r.body.data.jobs[0].state, 'failed');
  assert.match(r.body.data.jobs[0].error, /從伺服器取片失敗.*cannot fetch.*重新上傳 IG/);
  const up = f.calls.filter((c) => c.path === RU);
  assert.equal(up.length, 1);
  assert.match(up[0].headers.file_url, /^https:\/\/api\.test\/pubv\/[0-9a-f]{32}\.mp4$/);
  assert.equal(up[0].headers.offset, undefined, '用 file_url 不帶 offset／檔案本文');
  assert.equal(igv(), 2, '失敗後暫存仍在');

  ok = true;
  r = await call(env, headers, '/fb/ig/start', { ...START, size, noUrl: true });   // 重新上傳 IG：超過一段只能走網址，暫存還在就直接重試
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.next, null, '不用重傳影片');
  assert.equal(r.body.data.jobs[0].state, 'processing');
  assert.equal(r.body.data.jobs[0].via, 'url');
  assert.deepEqual(fetched, { status: 200, length: String(size) });
});

test('IG 超過一段、暫存完整：file_url 被拒 → 自動改用標準 video_url 重建容器（同一份暫存、不重傳），之後照常輪詢', async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const { keepChunk } = await import('../../server/core/pubvideo.js');
  const size = IG_CHUNK + 4;
  let made = 0;
  const { env, headers, f } = await setup(t, { ...IGACCT,
    'POST /9001/media': (c) => (c.body.video_url ? { id: '5552' } : (made++, { id: '5551', uri: RU })),
    ['POST ' + RU]: () => DBG(false, 'cannot fetch'),
    'GET /5551': () => ({ status_code: 'ERROR', status: 'Error: 2207003 It takes too long to download the media' }) });
  await keepChunk(env, UID, 0, bytes(IG_CHUNK));
  await keepChunk(env, UID, IG_CHUNK, bytes(4));
  const r = await call(env, headers, '/fb/ig/start', { ...START, size, collaborators: [] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.next, null, '不用重傳影片');
  assert.equal(r.body.data.jobs[0].state, 'processing');
  assert.equal(r.body.data.jobs[0].via, 'video_url');
  assert.match(r.body.data.jobs[0].urlError, /file_url 被拒.*cannot fetch.*2207003.*標準網址上傳/);
  const media = f.calls.filter((c) => c.path === '/9001/media');
  assert.equal(media.length, 2);
  assert.match(media[1].body.video_url, /^https:\/\/api\.test\/pubv\/[0-9a-f]{32}\.mp4$/);
  assert.equal(media[1].body.media_type, 'REELS');
  assert.equal(media[1].body.caption, START.caption);
  assert.equal(media[1].body.upload_type, undefined, '標準路線不是 resumable');
  assert.equal(f.calls.filter((c) => c.path === RU).length, 1, 'rupload 只試一次');
  const job = await (async () => { const inst = env.FB_TIMER.instances.get('job:' + JID); return inst.state.storage.get('job'); })();
  assert.equal(job.payload.container, '5552', '工作輪詢新容器');
});

test('IG 超過一段：file_url 與 video_url 都被拒 → 標失敗，錯誤帶 Instagram 回報的容器狀態', async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const { keepChunk } = await import('../../server/core/pubvideo.js');
  const size = IG_CHUNK + 4;
  const { env, headers } = await setup(t, { ...IGACCT,
    'POST /9001/media': (c) => (c.body.video_url ? gErr(352, 400, 'The video format is not supported') : { id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false, 'cannot fetch'),
    'GET /5551': () => ({ status_code: 'ERROR', status: 'Error: 2207026 unsupported format' }) });
  await keepChunk(env, UID, 0, bytes(IG_CHUNK));
  await keepChunk(env, UID, IG_CHUNK, bytes(4));
  const r = await call(env, headers, '/fb/ig/start', { ...START, size });
  assert.equal(r.body.data.jobs[0].state, 'failed');
  assert.match(r.body.data.jobs[0].error, /從伺服器取片失敗.*cannot fetch.*Instagram 回報：ERROR：Error: 2207026/);
  assert.equal(r.body.data.jobs[0].via, '');
});

const stagedSetup = async (t, handlers) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const { keepChunk } = await import('../../server/core/pubvideo.js');
  const size = IG_CHUNK + 4;
  const ctx = await setup(t, { ...IGACCT, ...handlers });
  await keepChunk(ctx.env, UID, 0, bytes(IG_CHUNK));
  await keepChunk(ctx.env, UID, IG_CHUNK, bytes(4));
  return { ...ctx, size };
};

test('IG 超過一段：file_url 回失敗、但容器還沒被判 ERROR → 不判失敗，先確認處理狀態；處理完成（FINISHED）才發布', async (t) => {
  let status = { status_code: 'IN_PROGRESS', status: 'In Progress: Media is still being processed.', video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 }, processing_phase: { status: 'error' } } };
  const { env, headers, f, size } = await stagedSetup(t, {
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
    'GET /5551': () => status,
    'POST /9001/media_publish': () => ({ id: 'M1' }),
    'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }) });
  const r = await call(env, headers, '/fb/ig/start', { ...START, size });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.jobs[0].state, 'processing', '回失敗也不判死');
  assert.equal(r.body.data.jobs[0].via, 'verify');
  assert.match(r.body.data.jobs[0].urlError, /Request processing failed.*先確認處理狀態.*處理完成才發布/);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 1, '不另外建容器（避免重複發布）');
  let j = await tick(env, JID);
  assert.notEqual(j.status, 'done', '還在處理：不發布');
  assert.equal(f.calls.filter((c) => c.path === '/9001/media_publish').length, 0);
  status = { status_code: 'FINISHED', status: 'Finished' };   // Instagram 後來自己處理好了
  j = await tick(env, JID);
  assert.equal(j.status, 'done'); assert.equal(j.result.mediaId, 'M1');
  assert.equal(f.calls.filter((c) => c.path === '/9001/media_publish').length, 1);
  const s = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(s.body.data.jobs[0].state, 'published');
});

test('IG 超過一段：file_url 回失敗後等滿驗證時間仍沒處理完 → 這才判失敗，訊息帶 Instagram 的階段；容器 ERROR 則立刻失敗', async (t) => {
  const { env, headers, size, f } = await stagedSetup(t, {
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
    'GET /5551': () => ({ status_code: 'IN_PROGRESS', status: 'In Progress: Media is still being processed.', video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 }, processing_phase: { status: 'error' } } }) });
  let r = await call(env, headers, '/fb/ig/start', { ...START, size });
  assert.equal(r.body.data.jobs[0].state, 'processing');
  const inst = env.FB_TIMER.instances.get('job:' + JID);
  const job = await inst.state.storage.get('job');
  assert.ok(job.payload.verifyUntil > nowSec(), '有驗證期限');
  job.payload.verifyUntil = nowSec() - 1;   // 模擬已等滿
  await inst.state.storage.put('job', job);
  const reads = () => f.calls.filter(c => c.path === '/5551').length;
  assert.equal(reads(), 1);
  const j = await tick(env, JID);
  assert.equal(reads(), 2, '逾時確認只再查一次');
  assert.equal(j.status, 'failed');
  assert.match(j.error, /Request processing failed.*等了 15 分鐘.*IN_PROGRESS.*上傳階段 error.*已收 0 位元組.*重新上傳 IG/s);
  r = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(r.body.data.jobs[0].state, 'failed');
});

test('IG 超過一段：file_url 回失敗且容器已是 ERROR → 立刻失敗；改用 video_url 也失敗時，訊息帶出兩邊原因', async (t) => {
  const { env, headers, size } = await stagedSetup(t, {
    'POST /9001/media': (c) => (c.body.video_url ? gErr(2207052, 400, 'The media could not be fetched from this uri') : { id: '5551', uri: RU }),
    ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
    'GET /5551': () => ({ status_code: 'ERROR', status: 'Error: 2207003 It takes too long to download the media', video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 } } }) });
  const r = await call(env, headers, '/fb/ig/start', { ...START, size });
  assert.equal(r.body.data.jobs[0].state, 'failed');
  assert.match(r.body.data.jobs[0].error, /Request processing failed.*Instagram 回報：ERROR.*2207003.*改用 video_url 也失敗：/s);
});

// ===== 2026-12-28：取片回報失敗、Instagram 一直沒收到檔案 → 短暫確認後改走標準 video_url =====
const NOBYTES = { status_code: 'IN_PROGRESS', status: 'In Progress: Media is still being processed.', video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 }, processing_phase: { status: 'error' } } };
const altHandlers = (state) => ({
  'POST /9001/media': (c) => (c.body.video_url ? (state.reject ? gErr(352, 400, 'The video format is not supported') : { id: '5552' }) : { id: '5551', uri: RU }),
  ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
  'GET /5551': () => state.first,
  'GET /5552': () => state.second,
  'POST /9001/media_publish': (c) => { state.published.push(c.body.creation_id); return { id: 'M1' }; },
  'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' })
});
// 模擬短暫確認期已過
async function passGrace(env) {
  const inst = env.FB_TIMER.instances.get('job:' + JID);
  const job = await inst.state.storage.get('job');
  assert.ok(job.payload.altAt > nowSec() && job.payload.altAt <= nowSec() + 60, '短暫確認期最多 60 秒');
  job.payload.altAt = nowSec() - 1;
  await inst.state.storage.put('job', job);
}

for (const path of ['start', 'chunk']) test('IG 取片失敗且收到 0 位元組（' + path + ' 路徑）：確認期後改用 video_url，只發布新容器', async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const size = IG_CHUNK + 4;
  const state = { first: NOBYTES, second: { status_code: 'IN_PROGRESS' }, published: [] };
  let ctx;
  if (path === 'start') ctx = await stagedSetup(t, altHandlers(state));
  else {
    ctx = await setup(t, { ...IGACCT, ...altHandlers(state) });
    await call(ctx.env, ctx.headers, '/fb/ig/start', { ...START, size });
    await call(ctx.env, ctx.headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(IG_CHUNK));
  }
  const { env, headers, f } = ctx;
  if (path === 'start') await call(env, headers, '/fb/ig/start', { ...START, size });
  else await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=${IG_CHUNK}`, undefined, bytes(4));
  const media = () => f.calls.filter((c) => c.path === '/9001/media');
  await tick(env, JID);
  assert.equal(media().length, 1, '確認期內不改道');
  await passGrace(env);
  let j = await tick(env, JID);
  assert.equal(media().length, 2);
  assert.match(media()[1].body.video_url, /^https:\/\/api\.test\/pubv\/[0-9a-f]{32}\.mp4$/);
  assert.equal(media()[1].body.caption, START.caption);
  assert.equal(j.payload.container, '5552');
  let s = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(s.body.data.jobs[0].via, 'video_url');
  assert.match(s.body.data.jobs[0].urlError, /標準網址上傳/);
  state.first = { status_code: 'FINISHED' };   // 舊容器事後才好：也不能發
  state.second = { status_code: 'FINISHED' };
  j = await tick(env, JID);
  assert.equal(j.status, 'done');
  assert.deepEqual(state.published, ['5552']);
  s = await call(env, headers, '/fb/ig/status?ids=' + UID);
  assert.equal(s.body.data.jobs[0].state, 'published');
});

test('IG 改用 video_url 也被拒：只試一次，繼續等原容器，逾時訊息帶出原因', async (t) => {
  const state = { first: NOBYTES, published: [], reject: true };
  const { env, headers, f, size } = await stagedSetup(t, altHandlers(state));
  await call(env, headers, '/fb/ig/start', { ...START, size });
  await passGrace(env);
  await tick(env, JID);
  let j = await tick(env, JID);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 2);
  assert.equal(j.payload.container, '5551');
  j.payload.verifyUntil = nowSec() - 1;
  await env.FB_TIMER.instances.get('job:' + JID).state.storage.put('job', j);
  j = await tick(env, JID);
  assert.equal(j.status, 'failed');
  assert.match(j.error, /改用 video_url 也失敗/);
});

test('IG 取片回報失敗但 Instagram 已收到部分資料：不改道', async (t) => {
  const state = { first: { status_code: 'IN_PROGRESS', video_status: { uploading_phase: { status: 'in_progress', bytes_transferred: 1024 } } }, published: [] };
  const { env, headers, f, size } = await stagedSetup(t, altHandlers(state));
  await call(env, headers, '/fb/ig/start', { ...START, size });
  await passGrace(env);
  await tick(env, JID);
  assert.equal(f.calls.filter((c) => c.path === '/9001/media').length, 1);
});

test('IG 一段以內的影片照舊：單次 POST 帶 offset 0 與 file_size，不經 R2', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => ({ success: true }) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 8 });
  const r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(8));
  assert.equal(r.body.data.jobs[0].state, 'processing');
  const up = f.calls.find((c) => c.path === RU);
  assert.equal(up.headers.offset, '0');
  assert.equal(up.headers.file_size, '8');
  assert.equal([...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/igv/')).length, 0);
});

test('/pubv：缺段或亂碼 404、HEAD 回長度、cron 清超過 1 天的暫存', async () => {
  const pv = await import('../../server/core/pubvideo.js');
  const env = mkEnv();
  const w = await load();
  const get = (p, init) => w.fetch(new Request('https://api.test' + p, init), env, { waitUntil() {} });
  assert.equal((await get('/pubv/' + 'z'.repeat(32) + '.mp4')).status, 404);
  await pv.keepChunk(env, UID, 4, bytes(4));
  const tok = await pv.videoToken(env, UID);
  assert.equal((await get('/pubv/' + tok + '.mp4')).status, 404, '開頭缺段');
  await pv.keepChunk(env, UID, 0, bytes(4));
  const h = await get('/pubv/' + tok + '.mp4', { method: 'HEAD' });
  assert.equal(h.status, 200); assert.equal(h.headers.get('content-length'), '8');
  assert.ok(await pv.fullVideo(env, UID, 8)); assert.equal(await pv.fullVideo(env, UID, 9), null);
  const many = 'd'.repeat(32);
  for (let i = 0; i <= pv.IGV_MAX_PARTS; i++) await pv.keepChunk(env, many, i, bytes(1));
  assert.equal(await pv.fullVideo(env, many, pv.IGV_MAX_PARTS + 1), null, '段數太多改回瀏覽器分段');
  for (const e of env.FILES.store.values()) e.uploaded = new Date(Date.now() - 2 * 86400000);
  await pv.cleanupVideo(env, Date.now());
  assert.equal(env.FILES.store.size, 0);
});

test('公司 IG 影片可先上傳，只有明確送出才排工作，同一請求重試不會重發', async (t) => {
  const { env, headers, f } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }),
    'GET /5551': () => ({ status_code: 'FINISHED' }),
    'POST /9001/media_publish': () => ({ id: 'M1' }),
    'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }) });
  const release = { ref: UID, page: '111', at: null };
  const draft = await call(env, headers, '/fb/ig/start', { ...START, draft: true });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.data.jobs[0].sent, false);
  assert.equal((await call(env, headers, '/fb/ig/release', release)).status, 400);
  const uploaded = await call(env, headers, '/fb/ig/chunk?u=' + UID + '&p=111&start=0', undefined, bytes(8));
  assert.equal(uploaded.body.data.jobs[0].state, 'uploaded');
  assert.equal(uploaded.body.data.jobs[0].sent, false);
  assert.equal(uploaded.body.data.next, null);
  assert.equal(env.FB_TIMER.instances.has('job:' + JID), false);
  assert.equal((await call(env, headers, '/fb/ig/jobs')).body.data.length, 0);

  const results = await Promise.all([call(env, headers, '/fb/ig/release', release), call(env, headers, '/fb/ig/release', release)]);
  assert.ok(results.some((result) => result.status === 200));
  const confirmed = await call(env, headers, '/fb/ig/release', release);
  assert.equal(confirmed.body.data.jobs[0].state, 'processing');
  assert.equal((await tick(env, JID)).status, 'done');
  assert.equal((await call(env, headers, '/fb/ig/release', release)).body.data.jobs[0].state, 'published');
  assert.equal(f.calls.filter((record) => record.path === '/9001/media_publish').length, 1);
  assert.equal(f.calls.filter((record) => record.path === '/9001/media').length, 1);
});

test('取消已上傳的公司 IG 草稿後無法發布，普通工作也不能使用預傳發布端點', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }) });
  const release = { ref: UID, page: '111', at: null };
  await call(env, headers, '/fb/ig/start', { ...START, draft: true });
  await call(env, headers, '/fb/ig/chunk?u=' + UID + '&p=111&start=0', undefined, bytes(8));
  assert.equal((await call(env, headers, '/fb/ig/cancel', { ref: UID, page: '111' })).status, 200);
  assert.equal((await call(env, headers, '/fb/ig/release', release)).status, 404);
  assert.equal(env.FB_TIMER.instances.has('job:' + JID), false);

  const ordinary = { ...START, ref: 'c'.repeat(32) };
  await call(env, headers, '/fb/ig/start', ordinary);
  assert.equal((await call(env, headers, '/fb/ig/release', { ...release, ref: ordinary.ref })).status, 404);
});

test('公司 IG 尚未發布的影片只允許上傳者操作，容器到期不排工作', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }) });
  await call(env, headers, '/fb/ig/start', { ...START, draft: true });
  assert.equal((await igMod.chunkIg(env, UID, '111', 0, bytes(8), { who: { uid: 'other' } })).error, 'forbidden');
  assert.equal((await igMod.statusIg(env, UID, { who: { uid: 'other' } })).error, 'not_found');
  assert.equal((await igMod.cancelIg(env, UID, '111', { who: { uid: 'other' } })).error, 'forbidden');
  await call(env, headers, '/fb/ig/chunk?u=' + UID + '&p=111&start=0', undefined, bytes(8));
  await env.DB.prepare('UPDATE fb_ig_jobs SET created = ? WHERE ref = ? AND page = ?')
    .bind(Date.now() - 25 * 3600 * 1000, UID, '111').run();
  const result = await call(env, headers, '/fb/ig/release', { ref: UID, page: '111', at: null });
  assert.equal(result.body.code, 'fb_bad_time');
  assert.equal(env.FB_TIMER.instances.has('job:' + JID), false);
});

test('POST /fb/ig/cover：預傳用，只存 JPEG 到封面暫存，不需要臉書上傳紀錄', async (t) => {
  const { env, headers } = await setup(t, {});
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  assert.equal((await call(env, headers, '/fb/ig/cover?u=' + UID, undefined, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]))).status, 400, 'PNG 不收');
  assert.equal((await call(env, headers, '/fb/ig/cover?u=bad', undefined, jpg)).status, 400, 'ref 格式不對');
  const r = await call(env, headers, '/fb/ig/cover?u=' + UID, undefined, jpg);
  assert.equal(r.status, 200);
  const got = await env.CACHE.getWithMetadata('fbv:cover:' + UID, 'arrayBuffer');
  assert.deepEqual([...new Uint8Array(got.value)], [...jpg]);
  assert.equal(got.metadata.type, 'image/jpeg');
});

// ---- 統一登入連結的 IG（沒有臉書粉專）：同一套流程，帳號與權杖改從 igl_accounts 讀 ----
const DIRECT = '17841424759427268';
const addDirect = async (env, o = {}) => {
  const { upsertAccount } = await import('../../server/fb/iglogin.js');
  await upsertAccount(env, { id: DIRECT, username: 'tvbs_wealth', token: 'BISU', expires: 0, via: 'unified', ...o });
};

test('統一登入的 IG：列在帳號清單（direct），不回權杖；已由粉專連結的同一帳號與 Instagram 登入帳號不重複列', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT });
  await addDirect(env);
  await addDirect(env, { id: '9001', username: 'tvbs_news' });
  await addDirect(env, { id: '999', username: 'old_mode', via: '' });
  const r = await call(env, headers, '/fb/ig/accounts');
  assert.deepEqual(r.body.data, [
    { page: '111', igId: '9001', username: 'tvbs_news' },
    { page: DIRECT, igId: DIRECT, username: 'tvbs_wealth', name: 'tvbs_wealth', direct: true }
  ]);
  assert.ok(!JSON.stringify(r.body).includes('BISU'));
});

test('統一登入的 IG：start → chunk → 發布都用它自己的權杖與 IG ID，不查粉專', async (t) => {
  const { env, headers, f } = await setup(t, {
    ['POST /' + DIRECT + '/media']: () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: () => ({ success: true }),
    'GET /5551': () => ({ status_code: 'FINISHED' }),
    ['POST /' + DIRECT + '/media_publish']: () => ({ id: 'M1' }),
    'GET /M1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }) });
  await addDirect(env);
  let r = await call(env, headers, '/fb/ig/start', { ...START, page: DIRECT });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(f.calls.find((c) => c.path === '/' + DIRECT + '/media').body.access_token, 'BISU');
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=${DIRECT}&start=0`, undefined, bytes(8));
  assert.equal(r.body.data.jobs[0].state, 'processing', JSON.stringify(r.body));
  assert.equal(f.calls.find((c) => c.path === RU).headers.authorization, 'OAuth BISU');
  const j = await tick(env, 'ig:' + UID + ':' + DIRECT);
  assert.equal(j.status, 'done', JSON.stringify(j));
  assert.equal(f.calls.find((c) => c.path === '/' + DIRECT + '/media_publish').body.access_token, 'BISU');
  assert.ok(!f.calls.some((c) => c.path === '/' + DIRECT), '不向臉書查 instagram_business_account');
});

test('IG 串流中途取消，保留 FB 重試需要的分段，不復活 IG 工作', async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const { env, headers } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }) });
  const fb = await import('../../server/fb/video.js');
  await fb.rows(env, UID);
  await env.DB.prepare("INSERT INTO fb_video_jobs (upload_id,page,kind,size,state,created,updated) VALUES (?, '111','reel',16777220,'failed',1,1)").bind(UID).run();
  env.VIDEO_KEEP_FB_RETRY = '1';
  env.VIDEO_R2_STREAM_STAFF = 'SYS1';
  await call(env, headers, '/fb/ig/start', { ...START, size: IG_CHUNK + 4 });
  const put = env.FILES.put;
  let canceled;
  env.FILES.put = async (key, body) => {
    assert.ok(body instanceof ReadableStream);
    const buf = await new Response(body).arrayBuffer();
    await put(key, buf);
    canceled = await call(env, headers, '/fb/ig/cancel', { ref: UID });
    return { size: buf.byteLength };
  };
  const r = await call(env, { ...headers, 'content-length': String(IG_CHUNK) }, '/fb/ig/chunk?u=' + UID + '&p=111&start=0', undefined, bytes(IG_CHUNK));
  assert.equal(canceled?.status, 200);
  assert.equal(r.status, 503);
  assert.equal(await env.DB.prepare('SELECT state FROM fb_ig_jobs WHERE ref = ?').bind(UID).first('state'), 'canceled');
  assert.equal(env.FILES.store.size, 1);
  await env.DB.prepare("UPDATE fb_video_jobs SET state = 'published' WHERE upload_id = ?").bind(UID).run();
  await call(env, headers, '/fb/ig/cancel', { ref: UID });
  assert.equal(env.FILES.store.size, 0);
});

for (const [mode, stream] of [['指定員工', true], ['未指定員工', false], ['只開 FB', false]]) test('IG 分段寫入與完整取片 ' + mode, async (t) => {
  const { IG_CHUNK } = await import('../../server/fb/ig.js');
  const size = IG_CHUNK + 2;
  let length;
  const { env, headers } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    ['POST ' + RU]: async (c) => {
      const res = await (await load()).fetch(new Request(c.headers.file_url, { method: 'HEAD' }), env, { waitUntil() {} });
      length = res.headers.get('content-length');
      return { success: true };
    } });
  const { saveVideoOpts, R2_KEY } = await import('../../server/fb/videostream.js');
  await saveVideoOpts(env, { stream: true, who: 'all', staff: [] });
  await saveVideoOpts(env, { stream: true, who: 'some', staff: [mode === '未指定員工' ? 'A001' : 'SYS1'], platforms: mode === '只開 FB' ? ['fb'] : ['fb', 'ig'] }, R2_KEY);
  const put = env.FILES.put;
  const types = [];
  env.FILES.put = async (key, body) => {
    types.push(body instanceof ReadableStream);
    const buf = await new Response(body).arrayBuffer();
    await put(key, buf);
    return { size: buf.byteLength };
  };
  await call(env, headers, '/fb/ig/start', { ...START, size });
  const send = (offset, n) => call(env, { ...headers, 'content-length': String(n) },
    '/fb/ig/chunk?u=' + UID + '&p=111&start=' + offset, undefined, bytes(n));
  const r = await send(0, IG_CHUNK);
  assert.equal(!!r.body.data.ms.r2Stream, stream);
  assert.equal(r.body.data.next.start, IG_CHUNK);
  await send(IG_CHUNK, 2);
  assert.deepEqual(types, [stream, false]);
  assert.equal(length, String(size));
});

for (const endState of ['FINISHED', 'ERROR', 'EXPIRED', 'PUBLISHED', 'canceled']) {
  test('IG 預傳取片回 400、0 bytes 但仍 IN_PROGRESS：只確認原容器，不發布 ' + endState, async (t) => {
    let status = 'IN_PROGRESS';
    const { env, headers, f } = await setup(t, { ...IGACCT,
      'POST /9001/media': () => ({ id: '5551', uri: RU }),
      ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
      'GET /5551': () => ({ status_code: status, status: '原容器說明', video_status: {
        uploading_phase: { status: 'error', bytes_transferred: 0 }, processing_phase: { status: 'error' }
      } })
    });
    const { IG_CHUNK } = await import('../../server/fb/ig.js');
    const post = (op) => call(env, headers, '/fb/ig/' + op, { ref: UID, page: '111' });
    const start = () => call(env, headers, '/fb/ig/start', { ...START, draft: true, size: IG_CHUNK + 4 });
    await start();
    const send = (s,n) => call(env, headers, '/fb/ig/chunk?u=' + UID + '&p=111&start=' + s, undefined, bytes(n));
    await send(0, IG_CHUNK);
    const last = await send(IG_CHUNK, 4);
    assert.equal(f.calls.filter(c => c.path === '/5551').length, 1, '錯誤說明與判斷共用一次查詢');
    assert.equal(last.body.data.jobs[0].state, 'verifying');
    assert.equal(last.body.data.next, null);
    assert.equal((await start()).body.data.jobs[0].state, 'verifying');
    assert.equal((await post('release')).status, 400);
    assert.equal((await post('draft-status')).body.data.jobs[0].state, 'verifying');
    if (endState === 'canceled') await post('cancel');
    status = endState === 'canceled' ? 'FINISHED' : endState;
    const j = (await post('draft-status')).body.data.jobs[0];
    assert.equal(j.state, endState === 'FINISHED' ? 'uploaded' : endState === 'PUBLISHED' ? 'published' : endState === 'canceled' ? 'canceled' : 'failed');
    assert.equal(j.sent, false);
    if (endState === 'ERROR') assert.match(j.error, /原容器說明/);
    assert.equal(f.calls.filter(c => c.path === RU).length, 1);
    assert.equal(f.calls.filter(c => c.path === '/9001/media').length, 1);
    assert.equal(f.calls.filter(c => c.path === '/9001/media_publish').length, 0);
  });
}

test('舊版誤判失敗的預傳重新上傳時復用處理中的容器，狀態查詢暫時失敗不重傳', async (t) => {
  let code = 'IN_PROGRESS';
  const { env, headers, f } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }),
    'GET /5551': () => ({ status_code: code, video_status: { uploading_phase: { status: 'error', bytes_transferred: 0 } } })
  });
  const start = () => call(env, headers, '/fb/ig/start', { ...START, size: 201835596, draft: true });
  await start();
  await env.DB.prepare("UPDATE fb_ig_jobs SET next_start = 201326592, state = 'failed', error = 'Instagram 從伺服器取片失敗：ProcessingFailedError' WHERE ref = ?").bind(UID).run();
  const retry = (await start()).body.data;
  assert.equal(retry.jobs[0].state, 'verifying');
  assert.equal(retry.next, null);
  const check = () => call(env, headers, '/fb/ig/draft-status', { ref: UID, page: '111' });
  code = null;
  assert.equal((await check()).status, 503);
  code = 'FINISHED';
  assert.equal((await check()).body.data.jobs[0].state, 'uploaded');
  assert.equal(f.calls.filter(c => c.path === '/9001/media').length, 1);
  assert.equal(env.FB_TIMER.instances.has('job:' + JID), false);
});

for (const status of ['FINISHED', 'PUBLISHED']) {
  test('取片被拒但已確認 ' + status + '：不再排額外驗證或重傳', async (t) => {
    const { env, headers, f, size } = await stagedSetup(t, {
      'POST /9001/media': () => ({ id: '5551', uri: RU }),
      ['POST ' + RU]: () => DBG(false, 'Request processing failed'),
      'GET /5551': () => ({ status_code: status })
    });
    const r = await call(env, headers, '/fb/ig/start', { ...START, size });
    const j = r.body.data.jobs[0];
    assert.equal(f.calls.filter(c => c.path === '/5551').length, 1);
    assert.equal(f.calls.filter(c => c.path === '/9001/media_publish').length, 0);
    assert.equal(r.body.data.next, null);
    const timer = env.FB_TIMER.instances.get('job:' + JID);
    if (status === 'PUBLISHED') {
      assert.equal(j.state, 'published');
      assert.equal(timer, undefined);
    } else {
      assert.equal(j.via, 'url');
      assert.equal((await timer.state.storage.get('job')).payload.verifyUntil, undefined);
    }
  });
}

test('送出紀錄改時間／取消：工作換成新時間、取消後不發；範圍外、快到時間、非排程中拒絕', async (t) => {
  let published = 0;
  const { env, headers } = await setup(t, { ...IGACCT,
    'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + new URL(RU).pathname]: () => ({ success: true }),
    'GET /5551': () => ({ status_code: 'FINISHED' }), 'POST /9001/media_publish': () => { published++; return { id: '7001' }; },
    'GET /7001': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }) });
  const at = nowSec() + 3600;
  await call(env, headers, '/fb/ig/start', { ...START, at });
  let r = await call(env, headers, '/fb/ig/chunk?u=' + UID + '&p=111&start=0', undefined, bytes(8));
  assert.equal(r.body.data.jobs[0].state, 'scheduled', JSON.stringify(r.body));
  const edit = (path, extra) => call(env, headers, '/fb/ig/' + path, { ref: UID, page: '111', ...extra });

  r = await edit('reschedule', { at: nowSec() + 60 });
  assert.equal(r.body.ok, false, '低於 5 分鐘');
  r = await edit('reschedule', { at: nowSec() + 24 * 3600 });
  assert.equal(r.body.ok, false, '超過 23 小時');
  r = await edit('reschedule', { at: at + 600 });
  assert.equal(r.body.data.jobs[0].at, at + 600, JSON.stringify(r.body));
  let job = await tick(env, JID);
  assert.equal(job.payload.at, at + 600);
  assert.equal(published, 0, '還沒到新時間');

  // 到點前 10 秒內：不能改也不能取消
  const inst = env.FB_TIMER.instances.get('job:' + JID);
  const stored = await inst.state.storage.get('job');
  await inst.state.storage.put('job', { ...stored, payload: { ...stored.payload, at: nowSec() + 5 } });
  r = await edit('unschedule');
  assert.match(r.body.error, /已到發布時間/);
  await inst.state.storage.put('job', stored);

  r = await edit('unschedule');
  assert.equal(r.body.data.jobs[0].state, 'canceled', JSON.stringify(r.body));
  assert.equal((await inst.state.storage.get('job')).status, 'canceled');
  assert.equal(published, 0);
  r = await edit('reschedule', { at: at + 900 });
  assert.equal(r.body.ok, false, '取消後不能改');
});
