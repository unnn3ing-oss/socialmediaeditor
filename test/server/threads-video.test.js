// 影片發布 → Threads：暫存影片、建立 VIDEO 容器、到點發布
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const REF = 'c'.repeat(32);
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, T, P, jobsMod, token;

async function setup(t) {
  worker = worker || (await import('../../server/index.js')).default;
  T = T || (await import('../../server/fb/threads.js'));
  P = P || (await import('../../server/core/pubvideo.js'));
  jobsMod = jobsMod || (await import('../../server/fb/jobs.js'));
  token = token || (await import('../../server/core/token.js'));
  const state = { status: 'IN_PROGRESS', created: [], published: [] };
  const f = installFetch({});
  t.after(f.restore);
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname !== 'graph.threads.com') return real(url, init);
    const body = init.body ? Object.fromEntries(init.body) : {};
    let data = {};
    if (u.pathname === '/v1.0/me/threads') { state.created.push(body); data = { id: '7001' }; }
    else if (u.pathname === '/v1.0/me/threads_publish') { state.published.push(body.creation_id); data = { id: '9001' }; }
    else if (u.pathname === '/v1.0/7001') data = { status: state.status };
    else if (u.pathname === '/v1.0/9001') data = { permalink: 'https://www.threads.com/@tbx/post/abc' };
    return new Response(JSON.stringify(data));
  };
  const { FbCommentTimer } = await import('../../server/index.js');
  let env;
  env = mkEnv({ FB_TIMER: fakeNamespace(FbCommentTimer, () => env) });
  env.SYS_STAFF_ID = 'SYS1';
  await T.upsertAccount(env, { id: '111', username: 'tbx', token: 'TOK', expires: Date.now() + 60 * 86400000 });
  const auth = 'Bearer ' + (await token.signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1));
  const call = async (path, body, raw) => {
    const init = { method: body === undefined && !raw ? 'GET' : 'POST', headers: { origin: ORIGIN, authorization: auth } };
    if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
    const r = await worker.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
    return (await r.json());
  };
  const tick = async (id) => {
    const inst = env.FB_TIMER.instances.get('job:' + id);
    const job = await inst.state.storage.get('job');
    for (const k of ['readyAt']) if (job.state[k]) job.state[k] = Date.now() - 1;
    await inst.state.storage.put('job', job);
    await jobsMod.jobAlarm(inst.state, env, job);
    return inst.state.storage.get('job');
  };
  return { env, call, tick, state };
}
const START = { ref: REF, account: '111', name: 'a.mp4', size: 8, caption: '影片內文', at: null, duration: 30 };

test('暫存沒有影片就要求上傳；傳完再送才排工作；處理完成才發布，重送不重複', async (t) => {
  const { env, call, tick, state } = await setup(t);
  assert.equal((await call('/fb/threads/video/accounts')).data[0].id, '111');
  let r = await call('/fb/threads/video/start', START);
  assert.equal(r.data.need, true);
  assert.ok(r.data.chunk > 0);
  await call(`/fb/threads/video/chunk?u=${REF}&start=0&size=8`, undefined, new Uint8Array(8).fill(1));
  r = await call('/fb/threads/video/start', START);
  const id = r.data.jobId;
  assert.match(id, /^thv-111-[0-9a-f]{12}$/);
  await P.dropVideo(env, REF);
  assert.ok(await P.fullVideo(env, REF, 8), 'Threads 還沒取完影片，IG 清理不能刪');
  await tick(id);
  assert.equal(state.created[0].media_type, 'VIDEO');
  assert.match(state.created[0].video_url, /^https:\/\/api\.test\/pubv\/[0-9a-f]{32}\.mp4$/);
  assert.equal(state.created[0].text, '影片內文');
  await tick(id);
  assert.equal(state.published.length, 0, '還在處理不發布');
  state.status = 'FINISHED';
  const j = await tick(id);
  assert.equal(j.status, 'done');
  assert.deepEqual(state.published, ['7001']);
  await P.dropVideo(env, REF);
  assert.equal(await P.fullVideo(env, REF, 8), null, '發完就放行清理');
  assert.equal((await call('/fb/threads/video/start', START)).data.jobId, id);
  assert.equal(state.published.length, 1);
  const s = await call('/fb/threads/video/status?ids=' + id);
  assert.equal(s.data[id].status, 'done');
});

test('超過 500 字、超過 5 分鐘、超過 300MB、排程超過 23 小時：不要求上傳、不排工作', async (t) => {
  const { call } = await setup(t);
  for (const [patch, re] of [[{ caption: '字'.repeat(501) }, /500 字/], [{ duration: 301 }, /5 分鐘/], [{ size: 301 * 1024 * 1024 }, /300MB/], [{ at: nowSec() + 30 * 3600 }, /23 小時/]]) {
    const r = await call('/fb/threads/video/start', { ...START, ...patch });
    assert.equal(r.ok, false);
    assert.match(r.error, re);
  }
});

test('排程：處理完先等到時間；取消後不發布', async (t) => {
  const { call, tick, state } = await setup(t);
  await call(`/fb/threads/video/chunk?u=${REF}&start=0&size=8`, undefined, new Uint8Array(8));
  const id = (await call('/fb/threads/video/start', { ...START, at: nowSec() + 3600 })).data.jobId;
  state.status = 'FINISHED';
  await tick(id);
  const j = await tick(id);
  assert.equal(j.status, 'running');
  assert.equal(state.published.length, 0);
  assert.equal((await call('/fb/threads/video/cancel', { jobId: id })).ok, true);
  assert.equal((await call('/fb/threads/video/status?ids=' + id)).data[id].status, 'canceled');
});

test('影片排程出現在「已排程」；可改時間（上傳後 23 小時內）與刪除', async (t) => {
  const { env, call } = await setup(t);
  await call(`/fb/threads/video/chunk?u=${REF}&start=0&size=8`, undefined, new Uint8Array(8).fill(1));
  const at = nowSec() + 3600;
  const id = (await call('/fb/threads/video/start', { ...START, at })).data.jobId;
  const list = async () => (await call('/fb/threads/scheduled?account=111')).data.items;
  assert.deepEqual((await list()).map((x) => [x.id, x.at, x.kind, x.message]), [[id, at, 'video', '影片內文']]);
  assert.equal((await call('/fb/threads/reschedule', { jobId: id, at: at + 1800 })).ok, true);
  assert.equal((await list())[0].at, at + 1800);
  const far = await call('/fb/threads/reschedule', { jobId: id, at: nowSec() + 30 * 3600 });
  assert.equal(far.ok, false);
  assert.match(far.error, /23 小時/);
  assert.equal((await call('/fb/threads/cancel', { jobId: id })).ok, true);
  assert.deepEqual(await list(), []);
  assert.ok(![...env.FILES.store.keys()].some((k) => k.startsWith('tmp/hold/')), '刪除後放掉暫存影片');
});

test('送出紀錄：列出這個工具送的 Threads 影片（排程、已取消），帶同一支影片的代號', async (t) => {
  const { env, call } = await setup(t);
  await call(`/fb/threads/video/chunk?u=${REF}&start=0&size=8`, undefined, new Uint8Array(8).fill(1));
  const at = nowSec() + 3600;
  const id = (await call('/fb/threads/video/start', { ...START, at })).data.jobId;
  const get = async () => (await call('/fb/threads/video/jobs')).data;
  let [j] = await get();
  assert.deepEqual([j.uploadId, j.page, j.kind, j.state, j.at, j.name, j.size, j.title], [REF, 'th:111', 'threads', 'scheduled', at, 'a.mp4', 8, '影片內文']);
  assert.match(j.pageName, /Threads$/);
  assert.ok(j.created > 0);
  await call('/fb/threads/cancel', { jobId: id });
  [j] = await get();
  assert.equal(j.state, 'canceled');
});
