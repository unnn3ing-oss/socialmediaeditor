const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod;
const PAGES = ['111', '222', '333'];
const ACCOUNTS = { data: PAGES.map((id) => ({ id, name: 'P' + id, access_token: 'PT' + id })) };
class Timer { async fetch() { return Response.json({ ok: true }); } }
const U = 'e'.repeat(32);

async function setup(t) {
  const handlers = { 'GET /me/accounts': () => ACCOUNTS };
  for (const p of PAGES) handlers['POST video:/' + p + '/videos'] = (c) => c.body.upload_phase === 'start'
    ? { upload_session_id: 'S' + p, video_id: 'V' + p, start_offset: '0', end_offset: '4' }
    : c.body.upload_phase === 'transfer' ? { start_offset: '4', end_offset: '4' } : { success: true };
  const f = installFetch(handlers); t.after(f.restore);
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(Timer, () => env) });
  env.SYS_STAFF_ID = 'SYS1';
  worker = worker || (await import('../../server/index.js')).default;
  tokenMod = tokenMod || await import('../../server/core/token.js');
  const headers = { authorization: 'Bearer ' + (await tokenMod.signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  const call = async (path, body, raw) => {
    const init = { method: 'POST', headers: { origin: ORIGIN, ...headers } };
    if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
    else { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
    const r = await worker.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  const start = (pages) => call('/fb/video/start', { uploadId: U, kind: 'video', size: 4, pages });
  const publish = (pages) => call('/fb/video/publish', { uploadId: U, title: '標題', description: '說明', pages });
  const chunk = () => call(`/fb/video/chunk?u=${U}&start=0`, undefined, new Uint8Array(4).fill(1));
  return { call, start, publish, chunk };
}
const states = (r) => r.body.data.jobs.map((j) => [j.page, j.state, j.sent]).sort();

test('補送出：已送出的影片可以再加沒送過的粉專，舊的不受影響', async (t) => {
  const { start, publish, chunk } = await setup(t);
  await start(['111']); await chunk();
  await publish([{ page: '111', at: null }]);
  const s = await start(['222']);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const p = await publish([{ page: '222', at: null }]);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const c = await chunk();
  assert.deepEqual(states(c), [['111', 'processing', true], ['222', 'processing', true]]);
});

test('補送出：已送出的粉專不能重開或重送', async (t) => {
  const { start, publish, chunk } = await setup(t);
  await start(['111']); await chunk();
  await publish([{ page: '111', at: null }]);
  assert.equal((await start(['111'])).status, 400);
  assert.equal((await start(['222', '111'])).status, 400);
});

test('補送出：已經由多文送到的粉專不能再送', async (t) => {
  const { start, publish, chunk } = await setup(t);
  await start(['111']); await chunk();
  await publish([{ page: '111', at: null, cross: ['222'] }]);
  assert.equal((await start(['222'])).status, 400, '多文目標不能再開上傳');
  await start(['333']);
  assert.equal((await publish([{ page: '333', at: null, cross: ['222'] }])).status, 400, '不能重複多文到同一粉專');
  assert.equal((await publish([{ page: '333', at: null, cross: ['111'] }])).status, 400, '不能多文到已送出的粉專');
  assert.equal((await publish([{ page: '333', at: null }])).status, 200);
});
