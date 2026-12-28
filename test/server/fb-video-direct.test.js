const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, gErr, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod, directMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }, { id: '222', name: '娛樂', access_token: 'PT222' }] };
class Timer { async fetch() { return Response.json({ ok: true }); } }
const MB = 1024 * 1024;
const SIZE = 17 * MB;   // 兩段：16MB＋1MB

async function setup(t, handlers, { on = true } = {}) {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS, ...handlers }); t.after(f.restore);
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(Timer, () => env) });
  tokenMod = tokenMod || await import('../../server/core/token.js');
  directMod = directMod || await import('../../server/fb/direct.js');
  const { saveVideoOpts } = await import('../../server/fb/videostream.js');
  await saveVideoOpts(env, { stream: on, who: 'some', staff: ['SYS1'] }, directMod.DIRECT_KEY);
  env.SYS_STAFF_ID = 'SYS1';
  const headers = { authorization: 'Bearer ' + (await tokenMod.signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  return { f, env, headers };
}
async function call(env, headers, path, body, raw) {
  const w = await load();
  const init = { method: body === undefined && !raw ? 'GET' : 'POST', headers: { origin: ORIGIN, ...headers } };
  if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; init.headers['content-length'] = String(raw.length); }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await w.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}
const start = (env, headers, uploadId, extra = {}) => call(env, headers, '/fb/video/start', { uploadId, kind: 'video', size: SIZE, pages: ['111', '222'], direct: true, ...extra });
const part = (env, headers, u, s, n) => call(env, headers, `/fb/video/direct/part?u=${u}&start=${s}`, undefined, new Uint8Array(n).fill(3));
const publish = (env, headers, uploadId) => call(env, headers, '/fb/video/publish', { uploadId, title: '標題', description: '說明', pages: [{ page: '111', at: null }, { page: '222', at: null }] });
const states = (r) => r.body.data.jobs.map((j) => [j.page, j.state]);
const fbOk = (page) => ({ ['POST video:/' + page + '/videos']: (c) => ({ id: 'V' + page }) });
const stored = (env) => [...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/igv/'));

test('直傳：開工不呼叫臉書；分段可亂序；傳完且送出後臉書用 file_url 自己抓', async (t) => {
  const u = '1'.repeat(32);
  const { env, headers, f } = await setup(t, { ...fbOk('111'), ...fbOk('222') });
  const s = await start(env, headers, u);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.deepEqual(s.body.data.next, { direct: 16 * MB });
  assert.ok(!f.calls.some((c) => /videos/.test(c.url || c.path || '')), '開工不該呼叫臉書影片 API');
  assert.equal((await part(env, headers, u, 16 * MB, MB)).status, 200);
  const early = await call(env, headers, '/fb/video/direct/done?u=' + u, {});
  assert.equal(early.status, 400, '缺段不能算完成');
  assert.equal((await part(env, headers, u, 0, 16 * MB)).status, 200);
  const d = await call(env, headers, '/fb/video/direct/done?u=' + u, {});
  assert.deepEqual(states(d), [['111', 'uploaded'], ['222', 'uploaded']]);
  const p = await publish(env, headers, u);
  assert.deepEqual(states(p), [['111', 'processing'], ['222', 'processing']], JSON.stringify(p.body));
  assert.deepEqual(p.body.data.jobs.map((j) => j.videoId), ['V111', 'V222']);
  assert.equal(stored(env).length, 2, '臉書確認抓完之前不能刪');
});

test('直傳：分段位置或長度不對會拒收', async (t) => {
  const u = '2'.repeat(32);
  const { env, headers } = await setup(t, {});
  await start(env, headers, u);
  assert.equal((await part(env, headers, u, 5, 16 * MB)).status, 400);
  assert.equal((await part(env, headers, u, 0, MB)).status, 400);
  assert.equal(stored(env).length, 0);
});

test('直傳：臉書明確拒絕 file_url → 自動改回分段上傳', async (t) => {
  const u = '3'.repeat(32);
  const reject = (c) => c.body.upload_phase === 'start' ? { upload_session_id: 'S', video_id: 'V', start_offset: '0', end_offset: String(MB) } : gErr(389, 400, 'Unable to fetch video file from URL.');
  const { env, headers } = await setup(t, { 'POST video:/111/videos': reject, 'POST video:/222/videos': reject });
  await start(env, headers, u);
  await part(env, headers, u, 0, 16 * MB); await part(env, headers, u, 16 * MB, MB);
  await call(env, headers, '/fb/video/direct/done?u=' + u, {});
  const p = await publish(env, headers, u);
  assert.deepEqual(states(p), [['111', 'uploading'], ['222', 'uploading']], JSON.stringify(p.body));
  assert.deepEqual(p.body.data.next, { start: 0, end: MB });
});

test('直傳：結果不明（5xx）標待確認，不自動重送', async (t) => {
  const u = '4'.repeat(32);
  const boom = () => new Response('oops', { status: 500 });
  const { env, headers } = await setup(t, { 'POST video:/111/videos': boom, 'POST video:/222/videos': boom });
  await start(env, headers, u);
  await part(env, headers, u, 0, 16 * MB); await part(env, headers, u, 16 * MB, MB);
  await call(env, headers, '/fb/video/direct/done?u=' + u, {});
  const p = await publish(env, headers, u);
  assert.deepEqual(states(p), [['111', 'unknown'], ['222', 'unknown']]);
});

test('直傳：瀏覽器傳分段失敗時可主動改回分段上傳', async (t) => {
  const u = '5'.repeat(32);
  const startOk = () => ({ upload_session_id: 'S', video_id: 'V', start_offset: '0', end_offset: String(MB) });
  const { env, headers } = await setup(t, { 'POST video:/111/videos': startOk, 'POST video:/222/videos': startOk });
  await start(env, headers, u);
  const r = await call(env, headers, '/fb/video/direct/abort?u=' + u, {});
  assert.deepEqual(r.body.data.next, { start: 0, end: MB });
});

test('直傳：沒開功能、舊版前端或超過大小上限都走原本流程', async (t) => {
  const startOk = () => ({ upload_session_id: 'S', video_id: 'V', start_offset: '0', end_offset: String(MB) });
  const h = { 'POST video:/111/videos': startOk, 'POST video:/222/videos': startOk };
  const off = await setup(t, h, { on: false });
  assert.equal((await start(off.env, off.headers, '6'.repeat(32))).body.data.next.end, MB);
  const on = await setup(t, h);
  assert.equal((await start(on.env, on.headers, '7'.repeat(32), { direct: undefined })).body.data.next.end, MB);
  assert.equal((await start(on.env, on.headers, '8'.repeat(32), { size: directMod.DIRECT_MAX + 1 })).body.data.next.end, MB);
});
