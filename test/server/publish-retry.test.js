// 發布成功率（2026-12-25 審查 B 批）：改排程時間免重傳、Reels 重試免重傳、卡住的上傳結案
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }] };
const UID = 'b'.repeat(32);
const RU = 'https://rupload.facebook.com/video-upload/v27.0/R1';
class Timer { async fetch() { return Response.json({ ok: true }); } }

async function setup(t, handlers) {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS, ...handlers }); t.after(f.restore);
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(Timer, () => env) });
  const { signToken } = await import('../../server/core/token.js');
  env.SYS_STAFF_ID = 'SYS1';
  const auth = 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1));
  const worker = (await import('../../server/index.js')).default;
  const call = async (path, body, raw) => {
    const init = { method: body === undefined && !raw ? 'GET' : 'POST', headers: { origin: ORIGIN, authorization: auth } };
    if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
    const r = await worker.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  return { f, env, call };
}
const videoFb = {
  'POST video:/111/videos': (c) => c.body.upload_phase === 'start'
    ? { upload_session_id: 'S1', video_id: 'V1', start_offset: '0', end_offset: '4' }
    : c.body.upload_phase === 'transfer' ? { start_offset: '4', end_offset: '4' } : { success: true }
};
const finishes = (f) => f.calls.filter((c) => c.body?.upload_phase === 'finish');
const job = (r) => r.body.data.jobs[0];
const sql = (env, q, ...a) => env.DB.raw.prepare(q).run(...a);

// 排程中的影片傳完時，排程時間已經太近
async function tooLate(t) {
  const s = await setup(t, videoFb);
  await s.call('/fb/video/start', { uploadId: UID, kind: 'video', size: 4, pages: ['111'] });
  await s.call('/fb/video/publish', { uploadId: UID, title: 't', description: 'd', pages: [{ page: '111', at: nowSec() + 3600 }] });
  sql(s.env, 'UPDATE fb_video_jobs SET at = ?', nowSec() + 60);
  const r = await s.call(`/fb/video/chunk?u=${UID}&start=0`, undefined, new Uint8Array(4));
  return { ...s, r };
}

test('改排程時間：傳完才發現太近 → 標 needsTime；改時間後直接發布，不重傳', async (t) => {
  const { f, call, r } = await tooLate(t);
  assert.equal(job(r).state, 'failed'); assert.equal(job(r).needsTime, true);
  assert.equal(finishes(f).length, 0);
  const at = nowSec() + 7200;
  const x = await call('/fb/video/retime', { uploadId: UID, page: '111', at });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(job(x).state, 'scheduled'); assert.equal(job(x).at, at); assert.ok(!job(x).needsTime);
  assert.equal(finishes(f).length, 1);
  assert.equal(finishes(f)[0].body.scheduled_publish_time, String(at));
  assert.equal(f.calls.filter((c) => c.body?.upload_phase === 'transfer').length, 1);
});

test('改排程時間：時間仍太近、或不是時間失敗的紀錄 → 拒絕', async (t) => {
  const { f, call } = await tooLate(t);
  assert.equal((await call('/fb/video/retime', { uploadId: UID, page: '111', at: nowSec() + 30 })).status, 400);
  assert.equal((await call('/fb/video/retime', { uploadId: UID, page: '111', at: nowSec() + 7200 })).status, 200);
  assert.equal((await call('/fb/video/retime', { uploadId: UID, page: '111', at: nowSec() + 9000 })).status, 400, '已排程的不能再走這條');
  assert.equal(finishes(f).length, 1);
});

test('卡住的上傳：已送出、超過 6 小時沒進度 → 列表標失敗；還在傳的不動', async (t) => {
  const { env, call } = await setup(t, videoFb);
  for (const [uploadId, hours] of [['1'.repeat(32), 7], ['2'.repeat(32), 1]]) {
    await call('/fb/video/start', { uploadId, kind: 'video', size: 4, pages: ['111'] });
    await call('/fb/video/publish', { uploadId, title: 't', description: 'd', pages: [{ page: '111', at: null }] });
    sql(env, 'UPDATE fb_video_jobs SET updated = ? WHERE upload_id = ?', Date.now() - hours * 3600000, uploadId);
  }
  const list = (await call('/fb/video/jobs')).body.data;
  const by = Object.fromEntries(list.map((j) => [j.uploadId[0], j]));
  assert.equal(by['1'].state, 'failed'); assert.match(by['1'].error, /6 小時/); assert.ok(by['1'].failedAt);
  assert.equal(by['2'].state, 'uploading');
});

test('Reels 取片失敗後重試：影片還暫存著 → 後端叫臉書重抓，瀏覽器不用重傳', async (t) => {
  let fetchOk = false, n = 0;
  const { f, env, call } = await setup(t, {
    'POST /111/video_reels': (c) => c.body.upload_phase === 'start' ? { video_id: 'R' + ++n, upload_url: RU } : { success: true },
    ['POST ' + RU]: () => fetchOk ? { success: true } : Response.json({ debug_info: { message: 'ProcessingFailedError' } }, { status: 400 })
  });
  const { REEL_CHUNK } = await import('../../server/fb/video.js');
  const size = REEL_CHUNK + 10;
  await call('/fb/video/start', { uploadId: UID, kind: 'reel', size, pages: ['111'] });
  await call('/fb/video/publish', { uploadId: UID, title: 't', description: 'd', pages: [{ page: '111', at: null }] });
  await call(`/fb/video/chunk?u=${UID}&start=0`, undefined, new Uint8Array(REEL_CHUNK));
  const r = await call(`/fb/video/chunk?u=${UID}&start=${REEL_CHUNK}`, undefined, new Uint8Array(10));
  assert.equal(job(r).state, 'failed', JSON.stringify(r.body));
  fetchOk = true;
  const x = await call('/fb/video/retry', { uploadId: UID, kind: 'reel', size, pages: ['111'] });
  assert.equal(x.body.data.next, null, '不需要瀏覽器再傳');
  assert.equal(job(x).state, 'processing', JSON.stringify(x.body));
  assert.equal(finishes(f).length, 1);
  assert.ok(f.calls.filter((c) => c.path === RU).at(-1).headers.file_url);
});
