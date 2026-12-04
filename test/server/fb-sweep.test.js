const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const MIN = 60000;
let S, W;
const sw = async () => (S = S || (await import('../../server/fb/sweep.js')));
const worker = async () => (W = W || (await import('../../server/index.js')).default);
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
const fbEnv = () => mkEnv({ FB_USER_TOKEN: 'USERTOKEN' });
const accounts = (ids) => ({ data: ids.map((id) => ({ id, name: '粉專' + id, access_token: 'PT' + id })) });
const graphCalls = (f) => f.calls.filter((c) => !c.path.startsWith('http'));

// 每粉專 n 篇；state.eng 可改互動數；views 由 ins 決定
function fakeFb(ids, n, opt = {}) {
  const t0 = opt.t0 || Date.now();
  const eng = opt.eng || {};
  const views = opt.views || {};
  const h = {
    'GET /me/accounts': () => accounts(ids),
    'GET /': (c) => Object.fromEntries(String(c.query.ids || '').split(',').filter(Boolean).map((id) => [id, { id, insights: { data: [
      { name: 'post_media_view', values: [{ value: views[id] || 0 }] }, { name: 'post_clicks', values: [{ value: 1 }] }] } }]))
  };
  for (const pg of ids) {
    h[`GET /${pg}/published_posts`] = () => ({ data: Array.from({ length: n }, (_, i) => {
      const id = `${pg}_${i + 1}`;
      return { id, created_time: iso(t0 - (i + 1) * 10 * MIN), message: `【標題${id}】`,
        attachments: { data: [{ type: 'share', unshimmed_url: opt.link ? opt.link(id) : '' }] },
        reactions: { summary: { total_count: eng[id] || 0 } }, comments: { summary: { total_count: 0 } } };
    }) });
    h[`GET /${pg}/comments`] = () => ({ data: [] });
  }
  for (let i = 1; i <= n; i++) for (const pg of ids) h[`GET /${pg}_${i}/comments`] = () => ({ data: [] });
  return h;
}

test('沒開採樣：0 次臉書呼叫；留言管理 mode 是 hide 也不會自己開（Task 5 前）', async (t) => {
  const f = installFetch(fakeFb(['111'], 2)); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  const { saveGuard, DEFAULT_RULES } = await import('../../server/fb/guard.js');
  await saveGuard(env, { mode: 'hide', profile: 'p1', pages: ['111'], rules: structuredClone(DEFAULT_RULES) });
  const st = await s.sweep(env, Date.now());
  assert.equal(st.skipped, 'off');
  assert.equal(graphCalls(f).length, 0);
});

test('一輪：每粉專快照 1 列、呼叫數在預算內、文章網址先用免費的 unshimmed_url', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111', '222'], 3, { t0: now, link: (id) => 'https://news.tvbs.com.tw/politics/40' + id.replace('_', '') })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const st = await s.sweep(env, now);
  assert.equal(st.skipped, '');
  const rows = env.DB.raw.prepare("SELECT page FROM fb_trend_snap WHERE page NOT LIKE 'base:%' ORDER BY page").all().map((r) => r.page);
  assert.deepEqual(rows, ['111', '222']);
  const snaps = await s.readSnaps(env);
  assert.equal(snaps.get('111').find((p) => p.id === '111_1').url, '401111');
  assert.equal(graphCalls(f).filter((c) => /comments$/.test(c.path)).length, 0, '有 unshimmed_url 就不讀留言找網址');
  assert.ok(st.calls <= 45);
  assert.ok(graphCalls(f).length <= st.calls);
});

test('冷啟動：3 粉專×20 篇全新貼文、沒有網址 → 總呼叫 ≤ 45，網址查詢每輪 ≤ 8', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111', '222', '333'], 20, { t0: now })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const st = await s.sweep(env, now);
  assert.ok(st.calls <= 45, 'calls=' + st.calls);
  assert.ok(graphCalls(f).length <= 45);
  assert.ok(st.links <= 8, 'links=' + st.links);
});

test('限流中：整輪跳過、0 次臉書呼叫', async (t) => {
  const f = installFetch(fakeFb(['111'], 2)); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const { noteThrottle } = await import('../../server/fb/usage.js');
  await noteThrottle(env, 32, 'too many');
  const st = await s.sweep(env, Date.now());
  assert.equal(st.skipped, 'throttle');
  assert.equal(graphCalls(f).length, 0);
});

test('第二輪：有速度；瀏覽從 0 變有值記入帳延遲；2 分鐘內重跑會跳過', async (t) => {
  const now = Date.now();
  const opt = { t0: now, eng: {}, views: {}, link: () => 'https://news.tvbs.com.tw/x/1234' };
  const f = installFetch(fakeFb(['111'], 2, opt)); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  await s.sweep(env, now);
  assert.equal((await s.sweep(env, now + MIN)).skipped, 'recent');
  opt.eng['111_1'] = 80; opt.views['111_1'] = 500;
  const st = await s.sweep(env, now + 4 * MIN);
  const p = (await s.readSnaps(env)).get('111').find((x) => x.id === '111_1');
  assert.equal(p.espeed, 20);
  assert.equal(st.viewLag.length, 1);
  assert.equal(st.viewLag[0], 14, '發文 10 分鐘前＋4 分鐘');
});

test('查不到網址：最多試 3 輪', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111'], 1, { t0: now })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  for (let i = 0; i < 5; i++) await s.sweep(env, now + i * 4 * MIN);
  assert.equal(graphCalls(f).filter((c) => c.path === '/111_1/comments').length, 3);
  assert.equal((await s.readSnaps(env)).get('111')[0].linkTry, 3);
});

test('scheduled：*/4 跑巡檢、17 19 跑清理、其他 cron 什麼都不做', async (t) => {
  const f = installFetch(fakeFb(['111'], 1)); t.after(f.restore);
  const w = await worker(); const s = await sw();
  const env = fbEnv();
  await s.saveTrendCfg(env, { on: true });
  const run = async (cron) => { let p; await w.scheduled({ cron }, env, { waitUntil: (x) => { p = x; } }); await p; };
  await run('*/4 * * * *');
  assert.ok((await s.readSweepState(env)).at > 0, '巡檢有跑');
  env.DB.raw.prepare('INSERT INTO logs (at, tool, code) VALUES (?, ?, ?)').run(Date.now() - 400 * 24 * 60 * MIN, 'gone', 'x');
  await run('0 0 * * *');
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM logs WHERE tool = 'gone'").get().n, 1, '不認得的 cron 不清理');
  await run('17 19 * * *');
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM logs WHERE tool = 'gone'").get().n, 0);
});

test('管理頁 /admin/fb/trend：讀設定與巡檢摘要（入帳延遲中位數）、存設定擋範圍外', async (t) => {
  const f = installFetch({}); t.after(f.restore);
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const { signToken } = await import('../../server/core/token.js');
  const h = { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600)), 'content-type': 'application/json', origin: 'https://unnn3ing-oss.github.io' };
  const w = await worker();
  const req = (method, body) => w.fetch(new Request('https://api.test/admin/fb/trend', { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
  let r = await req('POST', { on: true, surgeX: 99 });
  assert.equal(r.status, 400);
  r = await req('POST', { on: true, surgeX: 4 });
  assert.equal(r.status, 200);
  const s = await sw();
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('sweep_state', JSON.stringify({ at: 5, viewLag: [10, 30, 20], posts: 9 })).run();
  const d = (await (await req('GET')).json()).data;
  assert.equal(d.cfg.on, true);
  assert.equal(d.cfg.surgeX, 4);
  assert.equal(d.state.lagMedian, 20);
  assert.equal(d.state.lagN, 3);
  assert.equal((await s.readTrendCfg(env)).surgeX, 4);
});
