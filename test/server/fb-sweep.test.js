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
  assert.equal(snaps.get('111').find((p) => p.id === '111_1').href, 'https://news.tvbs.com.tw/politics/401111');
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

test('scheduled：*/4 跑巡檢；其他 cron 跑每日清理，但一天最多一次', async (t) => {
  const f = installFetch(fakeFb(['111'], 1)); t.after(f.restore);
  const w = await worker(); const s = await sw();
  const env = fbEnv();
  await s.saveTrendCfg(env, { on: true });
  const run = async (cron) => { let p; await w.scheduled({ cron }, env, { waitUntil: (x) => { p = x; } }); await p; };
  await run('*/4 * * * *');
  assert.ok((await s.readSweepState(env)).at > 0, '巡檢有跑');
  const gone = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM logs WHERE tool = 'gone'").get().n;
  const add = () => env.DB.raw.prepare('INSERT INTO logs (at, tool, code) VALUES (?, ?, ?)').run(Date.now() - 400 * 24 * 60 * MIN, 'gone', 'x');
  add();
  await run('17 19 * * *');
  assert.equal(gone(), 0, '每日清理有跑');
  add();
  await run('0 0 * * *');
  assert.equal(gone(), 1, '同一天第二次不再清理');
  const env2 = fbEnv();
  env2.DB.raw.prepare('INSERT INTO logs (at, tool, code) VALUES (?, ?, ?)').run(Date.now() - 400 * 24 * 60 * MIN, 'gone', 'x');
  let p; await w.scheduled({ cron: '19 17 * * *' }, env2, { waitUntil: (x) => { p = x; } }); await p;
  assert.equal(env2.DB.raw.prepare("SELECT COUNT(*) AS n FROM logs WHERE tool = 'gone'").get().n, 0, '本機拼法不同的每日 cron 也會清理');
});

test('單一粉專壞掉不拖垮整輪：其他粉專快照照寫、錯誤記下來', async (t) => {
  const now = Date.now();
  const h = fakeFb(['111', '222'], 2, { t0: now, link: () => 'https://news.tvbs.com.tw/x/1234' });
  h['GET /111/published_posts'] = () => new Response('not json', { status: 200 });
  const f = installFetch(h); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const st = await s.sweep(env, now);
  assert.ok((await s.readSnaps(env)).get('222'), '222 照寫');
  assert.match(st.error, /111/);
});

test('巡檢讓路門檻 70%：粉專用量 75% 就略過該粉專', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111', '222'], 1, { t0: now, link: () => 'https://news.tvbs.com.tw/x/1234' })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('rate_usage', JSON.stringify({ app: null, throttle: null, pages: { 111: { callCount: 75, totalTime: 1, totalCputime: 1, at: now } } })).run();
  await s.sweep(env, now);
  assert.equal(graphCalls(f).filter((c) => c.path === '/111/published_posts').length, 0);
  assert.equal(graphCalls(f).filter((c) => c.path === '/222/published_posts').length, 1);
});

test('讀不到瀏覽（例如缺權限）要記錯誤；舊貼文第一次讀到瀏覽不算入帳延遲', async (t) => {
  const now = Date.now();
  const h = fakeFb(['111'], 1, { t0: now - 5 * 60 * MIN, link: () => 'https://news.tvbs.com.tw/x/1234', views: {} });
  let denied = true;
  const views = h['GET /'];
  h['GET /'] = (c) => (denied ? Response.json({ error: { code: 10, message: 'no perm' } }, { status: 400 }) : views(c));
  const f = installFetch(h); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  assert.match((await s.sweep(env, now)).error, /insights/);
  denied = false;
  h['GET /'] = (c) => Object.fromEntries(String(c.query.ids).split(',').map((id) => [id, { insights: { data: [{ name: 'post_media_view', values: [{ value: 900 }] }] } }]));
  const st = await s.sweep(env, now + 4 * MIN);
  assert.equal(st.viewLag.length, 0, '發文 5 小時的舊貼文不記');
});

test('網址查詢每個粉專都分得到、預算不夠時不消耗次數', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111', '222', '333'], 20, { t0: now })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  await s.sweep(env, now);
  for (const pg of ['111', '222', '333']) assert.ok(graphCalls(f).some((c) => c.path.startsWith('/' + pg + '_') && c.path.endsWith('/comments')), pg + ' 有查');
  const snaps = await s.readSnaps(env);
  const tried = [...snaps.entries()].filter(([k]) => !k.startsWith('base:')).flatMap(([, v]) => v).filter((p) => p.linkTry > 0).length;
  assert.equal(tried, (await s.readSweepState(env)).links, '有查才加次數');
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
  assert.equal((await w.fetch(new Request('https://api.test/admin/fb/trend', { method: 'POST', headers: h, body: 'oops' }), env, { waitUntil() {} })).status, 400, '壞 JSON 不存成預設');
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

test('讀瀏覽整批遇臉書 100：這輪逐篇讀、不支援的貼文標記後不再放進整批，下一輪整批恢復', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const now = Date.now();
  const h = fakeFb(['111'], 3, { t0: now, views: { '111_1': 500, '111_3': 300 } });
  const ins = (v) => ({ data: [{ name: 'post_media_view', values: [{ value: v }] }, { name: 'post_clicks', values: [{ value: 1 }] }] });
  const batch = h['GET /'];
  h['GET /'] = (c) => (String(c.query.ids).split(',').includes('111_2') ? gErr(100, 400, 'Unsupported') : batch(c));
  h['GET /111_1/insights'] = () => ins(500);
  h['GET /111_2/insights'] = () => gErr(100, 400, 'Unsupported');
  h['GET /111_3/insights'] = () => ins(300);
  const f = installFetch(h); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  let st = await s.sweep(env, now);
  assert.equal(st.error, '', '逐篇讀到了就不算錯誤');
  let snap = (await s.readSnaps(env)).get('111');
  assert.equal(snap.find((p) => p.id === '111_1').views, 500);
  assert.equal(snap.find((p) => p.id === '111_2').noInsAt, now);
  const before = graphCalls(f).length;
  st = await s.sweep(env, now + 4 * MIN);
  const round2 = graphCalls(f).slice(before);
  const b = round2.find((c) => c.path === '/' && c.query.ids);
  assert.ok(b && !b.query.ids.split(',').includes('111_2'), '不支援的貼文不再放進整批');
  assert.ok(!round2.some((c) => /\/insights$/.test(c.path)), '整批成功就不逐篇');
  assert.equal(st.error, '');
  const { pickInsightIds, NO_INS_MS } = await import('../../server/fb/trendcalc.js');
  snap = (await s.readSnaps(env)).get('111');
  assert.ok(pickInsightIds(snap, now + NO_INS_MS + MIN).includes('111_2'), '6 小時後再試');
});

test('診斷：限流紀錄帶路徑與權杖種類、錯誤日誌最多每 5 分鐘一筆；巡檢錯誤標籤帶 HTTP 狀態與訊息', async () => {
  const { noteThrottle, readUsage } = await import('../../server/fb/usage.js');
  const { pathOf } = await import('../../server/fb/graph.js');
  const { errTag } = await import('../../server/fb/sweep.js');
  const { GraphError } = await import('../../server/fb/graph.js');
  assert.equal(pathOf('https://graph.facebook.com/v27.0/419217714880192/insights?metric=x&access_token=SECRET'), '/:id/insights', '不含查詢字串與權杖');
  assert.equal(pathOf('https://graph.facebook.com/v27.0/me/accounts'), '/me/accounts');
  assert.equal(pathOf('not a url'), '');
  assert.equal(errTag(new GraphError(-1, '讀不到臉書的回應', 200)), '-1 HTTP 200 讀不到臉書的回應');
  assert.equal(errTag(new GraphError(100, 'x', 0)), '100 x', '沒有 HTTP 狀態就不帶');
  assert.equal(errTag(new Error('boom'), 3), 'boo');
  const env = mkEnv({});
  await noteThrottle(env, 4, 'app limit', 1000000, { path: '/me/accounts', kind: 'user' });
  await noteThrottle(env, 4, 'app limit', 1000000 + 60000, { path: '/:id/insights', kind: 'page' });
  const u = await readUsage(env);
  assert.equal(u.throttle.kind, 'page'); assert.equal(u.throttle.path, '/:id/insights');
  const rows = env.DB.raw.prepare("SELECT detail FROM logs WHERE code = 'fb_throttle'").all();
  assert.equal(rows.length, 1, '5 分鐘內只記一筆');
  assert.match(rows[0].detail, /使用者權杖.*\/me\/accounts/);
  await noteThrottle(env, 4, 'x', 1000000 + 6 * 60000, { kind: 'bogus', path: 5 });
  const v = await readUsage(env);
  assert.equal(v.throttle.kind, undefined, '不認得的種類不記'); assert.equal(v.throttle.path, undefined);
});

const twAt = (hhmm) => Date.parse('2026-12-20T' + hhmm + ':00+08:00');

test('讀瀏覽的避開時段：07:56–08:15 與每個整點那一輪', async () => {
  const { viewsQuiet } = await sw();
  for (const t of ['07:56', '08:00', '08:12', '08:15', '07:00', '13:00', '00:00']) assert.equal(viewsQuiet(twAt(t)), true, t);
  for (const t of ['07:52', '08:16', '07:04', '13:04', '12:56', '23:56']) assert.equal(viewsQuiet(twAt(t)), false, t);
});

test('避開時段：貼文照讀、不讀瀏覽；管理頁立即巡檢仍會讀', async (t) => {
  const now = Date.now();
  const f = installFetch(fakeFb(['111'], 2, { t0: now, views: { '111_1': 500 } })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const st = await s.sweep(env, now, { noViews: true });
  assert.equal(st.posts, 2);
  assert.ok(!graphCalls(f).some((c) => c.query.ids || /insights$/.test(c.path)));
  await s.sweep(env, now + 4 * MIN, { noViews: true, force: true });
  assert.ok(graphCalls(f).some((c) => c.query.ids));
});

test('讀瀏覽被限流：暫停 30 分鐘只停瀏覽，其他粉專與貼文照讀', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const now = Date.now();
  const h = fakeFb(['111', '222'], 2, { t0: now });
  const batch = h['GET /'];
  let limited = true;
  h['GET /'] = (c) => (limited ? gErr(100, 400, 'Unsupported') : batch(c));
  h['GET /111_1/insights'] = () => gErr(4, 400, 'Page Insights is temporarily rate limited.');
  const f = installFetch(h); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await s.saveTrendCfg(env, { on: true });
  const st = await s.sweep(env, now);
  assert.equal(st.viewsHold, now + 30 * MIN);
  assert.equal(st.error, '');
  assert.equal(st.posts, 4, '222 的貼文照讀');
  assert.equal(graphCalls(f).filter((c) => c.query.ids).length, 1, '被擋後不再讀別的粉專瀏覽');
  limited = false;
  let before = graphCalls(f).length;
  const held = await s.sweep(env, now + 4 * MIN);
  assert.equal(held.skipped, '', '瀏覽限流不讓整輪跳過');
  assert.equal(held.posts, 4);
  assert.ok(!graphCalls(f).slice(before).some((c) => c.query.ids));
  before = graphCalls(f).length;
  const after = await s.sweep(env, now + 32 * MIN);
  assert.equal(after.viewsHold, 0);
  assert.ok(graphCalls(f).slice(before).some((c) => c.query.ids));
});
