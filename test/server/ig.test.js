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
  await savePages(env, [{ id: '222', short: '少康', utm: '', utmText: '', rd: '', order: 0, show: false }]);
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
  const { env, headers, f } = await setup(t, { ...IGACCT, 'POST /9001/media': () => ({ id: '5551', uri: RU }), ['POST ' + RU]: () => (fail ? gErr(100, 400, 'bad chunk') : { success: true }) });
  await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  let r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=0`, undefined, bytes(4));
  fail = true;
  r = await call(env, headers, `/fb/ig/chunk?u=${UID}&p=111&start=4`, undefined, bytes(6));
  assert.equal(r.body.data.jobs[0].state, 'failed');
  assert.equal(r.body.data.next, null);
  fail = false;
  r = await call(env, headers, '/fb/ig/start', { ...START, size: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.next, { start: 4, end: 10 });
  assert.equal(r.body.data.jobs[0].state, 'uploading');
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
