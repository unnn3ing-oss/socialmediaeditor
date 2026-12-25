// 發布穩定性（2026-12-25 審查 A 批）：取消不被執行中的工作覆蓋、對外請求逾時、UTM 查不到不拖垮送出、Threads 工作 ID 固定
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const J = () => import('../../server/fb/jobs.js');
const T = () => import('../../server/fb/threads.js');

function fakeState() {
  const m = new Map(); let alarm = null;
  return { alarm: () => alarm, storage: {
    get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); },
    setAlarm: async (t) => { alarm = t; }, deleteAlarm: async () => { alarm = null; }, deleteAll: async () => m.clear()
  } };
}
// 讓 handler 停在執行中，模擬執行期間收到其他請求
async function during(kind, finish, meanwhile) {
  const { registerJob, jobFetch, jobAlarm } = await J();
  let release, seen;
  const gate = new Promise((r) => { release = r; });
  registerJob(kind, { async run(env, job, ctx) { await gate; seen = await ctx.canceled(); return finish; } });
  const st = fakeState();
  await jobFetch(st, 'job-arm', { id: 'x', kind, at: 1 });
  const running = jobAlarm(st, {}, await st.storage.get('job'));
  await meanwhile(st, jobFetch);
  release(); await running;
  return { st, seen, job: await st.storage.get('job') };
}

test('取消：執行中收到取消，工作結束後仍是 canceled、不再排下一次', async () => {
  let purge;
  const r = await during('s-wait', { wait: 30 }, async (st, jobFetch) => { await jobFetch(st, 'job-cancel', {}); purge = st.alarm(); });
  assert.equal(r.seen, true, 'handler 看得到已取消');
  assert.equal(r.job.status, 'canceled');
  assert.equal(r.st.alarm(), purge);
});

test('取消：來不及擋（已發布完成）就照實記 done', async () => {
  const r = await during('s-done', { done: true, result: { postId: 'p' } }, (st, jobFetch) => jobFetch(st, 'job-cancel', {}));
  assert.equal(r.job.status, 'done');
});

test('取消後用同一 ID 重排：舊的那次執行不能蓋掉新工作', async () => {
  const r = await during('s-rearm', { wait: 30 }, async (st, jobFetch) => {
    await jobFetch(st, 'job-cancel', {});
    await jobFetch(st, 'job-arm', { id: 'x', kind: 's-rearm', at: 9999999999 });
  });
  assert.equal(r.seen, true);
  assert.equal(r.job.status, 'pending');
  assert.equal(r.job.at, 9999999999);
});

test('Threads 發布前發現已取消：不呼叫 threads_publish', async (t) => {
  await T();
  const { jobFetch, jobAlarm } = await J();
  const env = mkEnv();
  const th = await T();
  await th.upsertAccount(env, { id: '111', username: 'tbx', token: 'LONG', expires: Date.now() + 60 * 86400000 });
  const calls = [], orig = globalThis.fetch;
  t.after(() => { globalThis.fetch = orig; });
  const st = fakeState();
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    calls.push(u.pathname);
    if (u.pathname === '/v1.0/C1') { await jobFetch(st, 'job-cancel', {}); return Response.json({ status: 'FINISHED' }); }
    return Response.json({ id: 'P1' });
  };
  await jobFetch(st, 'job-arm', { id: 'th-111-aaaaaaaaaaaa', kind: 'threads', at: 1, payload: { account: '111', text: 'a', images: [], replies: [] } });
  const job = await st.storage.get('job');
  job.state = { container: 'C1' };
  await st.storage.put('job', job);
  await jobAlarm(st, env, await st.storage.get('job'));
  assert.deepEqual(calls, ['/v1.0/C1']);
  assert.equal((await st.storage.get('job')).status, 'canceled');
});

// 攔 fetch 拿 init.signal，回傳最後一次的
function captureSignal(t, reply = () => Response.json({ id: '1' })) {
  const orig = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init = {}) => { seen.push(init.signal); return reply(); };
  t.after(() => { globalThis.fetch = orig; });
  return seen;
}

test('逾時：臉書與 Threads 的對外請求都帶 signal；呼叫端自帶的不覆蓋、串流不加', async (t) => {
  const g = await import('../../server/fb/graph.js');
  const th = await T();
  const seen = captureSignal(t);
  const env = mkEnv();
  await g.graph(env, 'GET', '/me', {}, 'x');
  await g.graph(env, 'POST', '/me/feed', { message: 'a' }, 'x');
  await th.th('GET', '/v1.0/me', {}, 'x');
  assert.ok(seen.every((s) => s instanceof AbortSignal), String(seen));
  const own = new AbortController().signal;
  await g.graphFetch(env, 'https://graph.facebook.com/v27.0/me', { method: 'POST', signal: own }, 'x');
  assert.equal(seen.at(-1), own);
  await g.graphFetch(env, 'https://graph.facebook.com/v27.0/me', { method: 'POST', body: new ReadableStream(), duplex: 'half' }, 'x');
  assert.equal(seen.at(-1), undefined);
  const v = await import('../../server/fb/video.js');
  await v.ruploadPart({ upload_url: 'https://rupload.facebook.com/x', size: 3 }, 'x', 0, new Uint8Array(3)).catch(() => {});
  assert.ok(seen.at(-1) instanceof AbortSignal);
});

test('逾時：Threads 回 200 但內容讀到一半中斷＝結果不明，不當成功', async (t) => {
  const th = await T();
  captureSignal(t, () => new Response(new ReadableStream({ pull(c) { c.error(new DOMException('t', 'TimeoutError')); } })));
  await assert.rejects(th.th('POST', '/v1.0/me/threads_publish', { creation_id: 'C' }, 'x'), (e) => e.uncertain === true);
});

// ---- Threads 送出路由 ----
async function route(timer) {
  const th = await T();
  let h;
  th.registerThreads((method, re, fn) => { if (method === 'POST' && re.test('/fb/threads/post')) h = fn; });
  const env = mkEnv({ FB_TIMER: { idFromName: (n) => n, get: (id) => ({ fetch: async (u, init) => timer(String(u).split('/').pop(), id, JSON.parse(init.body)) }) } });
  await th.upsertAccount(env, { id: '111', username: 'tbx', token: 'LONG', expires: Date.now() + 60 * 86400000 });
  const send = async (extra = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ account: '111', text: '貼文', sendId: 'send-stab-01', ...extra })) fd.append(k, v);
    if (!extra.noImage) fd.append('image', new Blob([new Uint8Array([1])], { type: 'image/png' }), 'a.png');
    return (await (await h(new Request('https://api.test/fb/threads/post', { method: 'POST', body: fd }), env, {}, [], { who: { uid: 'U1', name: 'n' } })).json()).data;
  };
  const stored = () => [...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/pub/')).length;
  return { env, send, stored };
}

test('Threads：排程回應遺失但其實排上了 → 算成功、保留圖片', async () => {
  const jobs = new Map();
  const { send, stored } = await route(async (action, id, body) => {
    if (action === 'job-arm') { jobs.set(id, body); throw new Error('Network connection lost'); }
    return Response.json(jobs.has(id) ? { ok: true, status: 'pending' } : { ok: true, status: 'none' });
  });
  const r = await send();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(stored(), 1);
  assert.equal(jobs.size, 1);
});

test('Threads：排程結果查不到 → 待確認、保留圖片；重送用同一個工作 ID 且不重排', async () => {
  const jobs = new Map(); let down = true; const armed = [];
  const { env, send, stored } = await route(async (action, id, body) => {
    if (action === 'job-arm') { armed.push(id); jobs.set(id, body); if (down) throw new Error('lost'); return Response.json({ ok: true }); }
    if (down) throw new Error('lost');
    return Response.json(jobs.has(id) ? { ok: true, status: 'running' } : { ok: true, status: 'none' });
  });
  const r1 = await send();
  assert.equal(r1.ok, false); assert.equal(r1.unknown, true, JSON.stringify(r1));
  assert.equal(stored(), 1);
  down = false;
  const r2 = await send({ retry: '1', noImage: true });
  assert.equal(r2.ok, true, JSON.stringify(r2)); assert.equal(r2.dup, true);
  assert.equal(armed.length, 1);
  // 排程清單靠操作紀錄找工作：這條路也要記
  const log = await env.DB.prepare('SELECT action, post FROM fb_audit').first();
  assert.deepEqual([log?.action, log?.post], ['threads_publish', armed[0].replace(/^job:/, '')]);
});

test('Threads：確定沒排上 → 失敗並刪暫存圖；重送沿用同一個工作 ID', async () => {
  const armed = []; let refuse = true;
  const { send, stored } = await route(async (action, id) => {
    if (action === 'job-arm') { armed.push(id); return Response.json(refuse ? { ok: false, error: 'no' } : { ok: true }); }
    return Response.json({ ok: true, status: 'none' });
  });
  const r1 = await send();
  assert.equal(r1.ok, false); assert.ok(!r1.unknown);
  assert.equal(stored(), 0);
  refuse = false;
  assert.equal((await send()).ok, true);
  assert.equal(armed[0], armed[1]);
});

test('Threads：排程重送對上原工作 → 記 threads_schedule 與原本的發布時間', async () => {
  const at = Math.floor(Date.now() / 1000) + 7200;
  let down = true;
  const { env, send } = await route(async (action) => {
    if (down) throw new Error('lost');
    return Response.json(action === 'job-status' ? { ok: true, status: 'pending', publishAt: at } : { ok: true });
  });
  assert.equal((await send({ at: String(at) })).unknown, true);
  down = false;
  assert.equal((await send({ at: String(at), retry: '1', noImage: true })).dup, true);
  const log = await env.DB.prepare('SELECT action, detail FROM fb_audit').first();
  assert.deepEqual([log?.action, log?.detail], ['threads_schedule', 'at=' + at]);
});
