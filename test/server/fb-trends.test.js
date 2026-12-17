// 趨勢唯讀 API（server/fb/trends.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const MIN = 60000;
const DATA = 'https://analyticsdata.googleapis.com/v1beta/properties/123456789';
const nowSec = () => Math.floor(Date.now() / 1000);
const HOUR = new Date(Date.now() + 8 * 3600000).getUTCHours();
const HH = String(HOUR).padStart(2, '0');
let W;
const worker = async () => (W = W || (await import('../../server/index.js')).default);
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }, { id: '222', name: '少康', access_token: 'PT222' }, { id: '333', name: '娛樂', access_token: 'PT333' }] };

async function setup(t, handlers = {}) {
  let ga = 0;
  const f = installFetch({
    'GET /me/accounts': () => ACCOUNTS,
    'https://oauth2.googleapis.com/token': () => ({ access_token: 'AT', expires_in: 3600 }),
    [DATA + ':runRealtimeReport']: (c) => { ga++; const d = (c.body.dimensions || []).map((x) => x.name).join(',');
      if (d === 'minutesAgo') return { rows: [{ dimensionValues: [{ value: '02' }], metricValues: [{ value: '0' }, { value: '0' }] }, { dimensionValues: [{ value: '01' }], metricValues: [{ value: '2299' }, { value: '50' }] }, { dimensionValues: [{ value: '00' }], metricValues: [{ value: '800' }, { value: '60' }] }] };
      if (d === 'unifiedScreenName' && c.body.minuteRanges) return {
        dimensionHeaders: [{ name: 'unifiedScreenName' }, { name: 'dateRange' }],
        rows: (c.body.minuteRanges[0].name === 'recent'
          ? [['台北耶誕季開跑', 'recent', 120], ['台北耶誕季開跑', 'previous', 80]]
          : [['台北耶誕季開跑', 'm1', 40], ['台北耶誕季開跑', 'm5', 200], ['改過的標題', 'm1', 20]])
          .map(([title, range, views]) => ({ dimensionValues: [{ value: title }, { value: range }], metricValues: [{ value: String(views) }] }))
      };
      if (d === 'unifiedScreenName') return { rows: [{ dimensionValues: [{ value: '台北耶誕季開跑' }], metricValues: [{ value: '300' }] }] };
      return { rows: [{ metricValues: [{ value: '1512' }] }] }; },
    [DATA + ':runReport']: (c) => { ga++; const d = c.body.dimensions.map((x) => x.name).join(',');
      if (d === 'hour') return { rows: Array.from({ length: 24 }, (_, h) => ({ dimensionValues: [{ value: String(h).padStart(2, '0') }], metricValues: [{ value: String(7 * 60 * 100) }] })) };
      if (d === 'hour,sessionSource,sessionMedium,sessionDefaultChannelGroup') return { rows: [
        ['00', 'facebook', 'fbarticlepic', 600], [HH, 'facebook', 'fbarticlepic', 0], ['00', 'google', 'organic', 200], [HH, 'LineNewsPush', 'enewsline', 100], [HH, '(direct)', '(none)', 100]
      ].map(([h, s, m, v]) => ({ dimensionValues: [{ value: h }, { value: s }, { value: m }], metricValues: [{ value: String(v) }] })) };
      if (d === 'hostName,pagePath,pageTitle,sessionSource,sessionMedium,sessionDefaultChannelGroup') return { rows: [
        ['facebook', 'fbarticlecomments', 45], ['facebook', '(none)', 5],
        ['google', 'organic', 25], ['line', 'enewsline', 20], ['(direct)', '(none)', 5]
      ].map(([s, m, v]) => ({
        dimensionValues: ['news.tvbs.com.tw', '/politics/4046330', '台北耶誕季開跑', s, m].map((value) => ({ value })),
        metricValues: [{ value: String(v) }]
      })) };
      if (c.body.dimensionFilter) return { rows: [{ dimensionValues: [{ value: 'news.tvbs.com.tw' }, { value: '/politics/4046330' }], metricValues: [{ value: '400' }] }] };
      return { rows: [{ dimensionValues: [{ value: 'news.tvbs.com.tw' }, { value: '/politics/4046330' }, { value: '台北耶誕季開跑' }], metricValues: [{ value: '1000' }] }] }; },
    ...handlers
  });
  t.after(f.restore);
  const env = mkEnv({ FB_USER_TOKEN: 'U', SYS_STAFF_ID: 'SYS1' });
  const { signToken } = await import('../../server/core/token.js');
  const headers = { origin: ORIGIN, authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  const w = await worker();
  const call = async (path) => { const r = await w.fetch(new Request('https://api.test' + path, { headers }), env, { waitUntil() {} }); return { status: r.status, body: await r.json() }; };
  return { env, call, f, ga: () => ga };
}
async function seedSnap(env, page, posts, base = { view: [], eng: [10, 10, 10, 10] }) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS fb_trend_snap (page TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL)').run();
  for (const [k, v] of [[page, posts], ['base:' + page, base]]) await env.DB.prepare('INSERT INTO fb_trend_snap (page, at, v) VALUES (?, ?, ?)').bind(k, Date.now(), JSON.stringify(v)).run();
}
const P = (id, o = {}) => ({ id, created: Date.now() - 30 * MIN, title: '標題' + id, pic: '', type: 'image', eng: 100, views: null, clicks: null, at: Date.now(), prevAt: Date.now() - 4 * MIN, speed: 40, prevSpeed: 20, basis: 'eng', hist: [10, 20, 40], url: '', ...o });
async function linkGa4(env) {
  const { encryptToken } = await import('../../server/fb/tokenstore.js');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS fb_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('ga4', ?, 0)").bind(JSON.stringify({ clientId: 'c.apps.googleusercontent.com', secret: await encryptToken(env, 'S'), property: '123456789', refresh: await encryptToken(env, 'R') })).run();
}

test('trends/fb：同一文章在哪些粉專已發、還沒發；飆升排前面；加速倍數', async (t) => {
  const { env, call } = await setup(t);
  await seedSnap(env, '111', [P('111_1', { url: '4046330', href: 'https://news.tvbs.com.tw/politics/4046330', speed: 50, prevSpeed: 10 }), P('111_2', { url: '999', speed: 1, prevSpeed: 1, eng: 1 })]);
  await seedSnap(env, '222', [P('222_1', { url: '4046330', speed: 2, prevSpeed: 2 })]);
  const r = await call('/fb/trends/fb');
  assert.equal(r.status, 200);
  const d = r.body.data;
  const a = d.items.find((x) => x.id === '111_1');
  assert.equal(a.label, 'surge');
  assert.equal(d.items[0].id, '111_1', '飆升排第一');
  assert.deepEqual(a.posted.sort(), ['111', '222']);
  assert.deepEqual(a.todo, ['333']);
  assert.equal(a.acc, 5);
  assert.equal(a.pageName, '新聞');
  assert.equal(a.href, 'https://news.tvbs.com.tw/politics/4046330');
  assert.equal(d.counts.surge, 1);
  const noUrl = d.items.find((x) => x.id === '111_2');
  assert.ok(noUrl);
});

test('trends/fb：沒有網址的貼文不列還沒發（不知道是哪則新聞）；不在顯示中的粉專不回', async (t) => {
  const { env, call } = await setup(t);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS fb_pages (id TEXT PRIMARY KEY, short TEXT NOT NULL DEFAULT \'\', utm TEXT NOT NULL DEFAULT \'\', rd TEXT NOT NULL DEFAULT \'\', ord INTEGER NOT NULL DEFAULT 999, show INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL DEFAULT 0)').run().catch(() => {});
  await env.DB.prepare("INSERT OR REPLACE INTO fb_pages (id, short, show, updated) VALUES ('333', '娛樂', 0, 0)").run().catch(async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO fb_pages (id, short, show, updated, utm_text) VALUES ('333', '娛樂', 0, 0, '')").run();
  });
  await seedSnap(env, '111', [P('111_1', { url: '' })]);
  await seedSnap(env, '333', [P('333_1', { url: '1' })]);
  const d = (await call('/fb/trends/fb')).body.data;
  assert.ok(!d.items.find((x) => x.id === '333_1'), '不顯示的粉專不回');
  assert.deepEqual(d.items.find((x) => x.id === '111_1').todo, []);
});

test('trends/site 即時：每分鐘 PV、7 日此時均值、來源占比；60 秒內第二次不打 GA4；沒連結回 ga4_off', async (t) => {
  const { env, call, ga } = await setup(t);
  assert.equal((await call('/fb/trends/site?view=realtime')).body.code, 'ga4_off');
  await linkGa4(env);
  const r = await call('/fb/trends/site?view=realtime');
  assert.equal(r.status, 200);
  const d = r.body.data;
  assert.equal(d.series.length, 30, '補滿 30 分鐘');
  assert.deepEqual(d.series[0], { min: 29, views: null, users: null, base: 100 }, '未回傳的分鐘保留空值，仍附 7 日均值');
  assert.deepEqual(d.series[27], { min: 2, views: 0, users: 0, base: 100 }, '實際回傳的零保留為零');
  assert.deepEqual(d.series.slice(-2).map((x) => x.views), [2299, 800], '由舊到新');
  assert.equal(d.kpi.pv, 2299, '取上一分鐘（完整）');
  assert.equal(d.kpi.active5, 1512);
  assert.equal(d.kpi.views30, 3099);
  // 這小時累計：整點到現在，GA4 只回到 2 分鐘前時從最早那分鐘起算
  const min = new Date(d.at).getUTCMinutes();
  const reach = Math.min(min, 2);
  assert.deepEqual(d.kpi.hour, { views: [800, 2299, 0].slice(0, reach + 1).reduce((a, b) => a + b, 0),
    from: Math.floor(d.at / 60000) * 60000 - reach * 60000, full: reach === min });
  assert.deepEqual(d.base, { pvMin: 100, hour: HOUR });
  const soc = d.groups.find((x) => x.key === 'social');
  assert.equal(soc.share, 0.6);
  assert.equal(d.groups.find((x) => x.key === 'line').subs[0].name, '娛樂');
  assert.equal(d.top[0].title, '台北耶誕季開跑');
  const n = ga();
  await call('/fb/trends/site?view=realtime');
  assert.equal(ga(), n, '快取');
  assert.equal(await env.CACHE.get('ga4:rt'), null, '不寫 KV');
});

test('trends/site 即時：沒有分鐘資料時，不回傳 0 PV', async (t) => {
  const { env, call } = await setup(t, {
    [DATA + ':runRealtimeReport']: () => ({ rows: [] })
  });
  await linkGa4(env);
  const r = await call('/fb/trends/site?view=realtime');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.kpi.pv, null);
  assert.equal(r.body.data.kpi.active5, null);
  assert.equal(r.body.data.kpi.views30, null);
  assert.ok(r.body.data.series.every((x) => x.views === null));
});

test('trends/site 今天：每小時對 7 日均值、來源實數、粉專導流、熱門新聞帶已發／未發', async (t) => {
  const { env, call } = await setup(t);
  await linkGa4(env);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_pages (id TEXT PRIMARY KEY, short TEXT NOT NULL DEFAULT '', utm TEXT NOT NULL DEFAULT '', utm_text TEXT NOT NULL DEFAULT '', rd TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL DEFAULT 999, show INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL DEFAULT 0)").run();
  await env.DB.prepare("INSERT INTO fb_pages (id, short, utm, updated) VALUES ('111', '新聞', '?utm_source=facebook&utm_medium=fbarticlepic', 0)").run();
  await seedSnap(env, '111', [P('111_1', { url: '4046330' })]);
  const d = (await call('/fb/trends/site?view=today')).body.data;
  assert.equal(d.total, 1000);
  assert.equal(d.hours.length, HOUR + 1);
  assert.equal(d.hours[0].base, 6000);
  assert.ok(d.baseToNow >= 6000 * HOUR);
  const g = Object.fromEntries(d.groups.map((x) => [x.key, x]));
  assert.equal(g.social.views, 600);
  assert.equal(g.social.hours[0], 600);
  assert.equal(g.search.views, 200);
  assert.deepEqual(d.fbPages, [{ name: '新聞', page: '111', views: 600 }]);
  assert.equal(d.fbSrc, undefined, '原始來源不回前端');
  const a = d.top[0];
  assert.equal(a.id, '4046330');
  assert.equal(a.views, 1000);
  assert.equal(a.fb, 400);
  assert.deepEqual(a.posted, ['111']);
  assert.deepEqual(a.todo.sort(), ['222', '333']);
  assert.equal((await call('/fb/trends/site?view=x')).status, 400);
});

test('渠道明細：GA4 推估、今天實數、未標示粉專與巡檢快照共用快取', async (t) => {
  const { env, call, ga } = await setup(t, { 'GET /me/accounts': () => { throw new Error('明細不可打臉書 API'); } });
  await linkGa4(env);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS fb_pages (id TEXT PRIMARY KEY, short TEXT NOT NULL DEFAULT '', utm TEXT NOT NULL DEFAULT '', utm_text TEXT NOT NULL DEFAULT '', rd TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL DEFAULT 999, show INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL DEFAULT 0)").run();
  await env.DB.prepare("INSERT INTO fb_pages (id, short, utm, updated) VALUES ('111', '新聞', '?utm_medium=fbarticlepic', 0)").run();
  await seedSnap(env, '111', [
    P('111_1', { url: '4046330', pic: 'https://example.com/news.jpg', views: 192 }),
    P('111_2', { url: '4046330', created: Date.now() - 25 * 3600e3 }),
    P('111_3', { url: '123' })
  ]);
  const rt = '/fb/trends/site?view=realtime';
  const td = '/fb/trends/site?view=today';
  await call(rt);
  const before = ga();
  const response = await call(rt + '&ch=social&r=1');
  assert.equal(response.status, 200);
  assert.equal(ga() - before, 2, '新增即時時段與文章來源查詢各一次');
  const [a, unmatched] = response.body.data.items;
  assert.equal(a.title, '台北耶誕季開跑');
  assert.equal(a.views, 20);
  assert.equal(a.articleShare, 0.5);
  assert.equal(a.channelShare, 20 / (2299 * 0.6));
  assert.equal(a.category, '政治');
  assert.equal(a.pic, 'https://example.com/news.jpg');
  assert.deepEqual(a.sources, [
    { name: '新聞', page: '111', views: 45, share: 0.9, posts: [
      { title: '標題111_1', views: 192, href: 'https://www.facebook.com/111/posts/1' }
    ] },
    { name: '未標示粉專', page: '', views: 5, share: 0.1, posts: [] }
  ]);
  assert.equal(unmatched.title, '改過的標題');
  assert.equal(unmatched.views, null);
  assert.equal((await call(rt + '&ch=social&r=5')).body.data.items[0].views, 100);
  assert.equal((await call(rt + '&ch=social&r=30')).body.data.items[0].views, 150);
  const search = (await call(td + '&ch=search')).body.data.items[0];
  assert.equal(search.views, 25);
  assert.deepEqual(search.sources, [{ name: 'Google', views: 25, share: 1 }]);
  assert.equal((await call(td + '&ch=line')).body.data.items[0].sources[0].name, '娛樂');
  assert.deepEqual((await call(td + '&ch=direct')).body.data.items[0].sources, []);
  assert.equal(ga() - before, 2, '切不同渠道與時段共用快取');
  for (const path of [rt + '&ch=bad', rt + '&ch=line&r=15', rt + '&r=5', td + '&ch=line&r=5']) {
    assert.equal((await call(path)).status, 400);
  }
});

test('即時文章：用完成的兩個 5 分鐘區間，並用同名 GA4 資料辨識原文與粉專占比', async (t) => {
  const { env, call } = await setup(t, { 'GET /111': (c) => (c.query.fields === 'picture{url}' ? { picture: { data: { url: 'https://scontent.example/111.jpg' } } } : {}) });
  await linkGa4(env);
  await seedSnap(env, '111', [P('111_1', { url: '4046330' })]);
  const res = await call('/fb/trends/live-articles');
  assert.equal(res.status, 200);
  const article = res.body.data.items[0];
  assert.equal(article.id, '4046330');
  assert.equal(article.href, 'https://news.tvbs.com.tw/politics/4046330');
  assert.equal(article.category, '政治');
  assert.equal(article.views, 300);
  assert.equal(article.recent, 120);
  assert.equal(article.previous, 80);
  assert.equal(article.shares.fb, 0.5);
  assert.equal(article.pages.reduce((sum, p) => sum + p.share, 0), 0.5);
  assert.deepEqual(article.todo, ['222', '333'], '新聞已發，其餘顯示中的粉專列為還沒發');
  assert.deepEqual(Object.keys(article.posts), ['111'], '各粉專近 24 小時發過這篇的貼文（來自巡檢快照）');
  const [post] = article.posts['111'];
  assert.equal(post.id, '111_1');
  assert.equal(post.type, 'image');
  assert.equal(typeof post.created, 'number');
  assert.equal(post.href, 'https://www.facebook.com/111/posts/1');
  assert.ok('views' in post && 'eng' in post && 'speed' in post && 'comments' in post);
  assert.deepEqual(res.body.data.pages.map((p) => p.id), ['111', '222', '333']);
  assert.equal(res.body.data.pages[0].pic, 'https://scontent.example/111.jpg', '粉專頭貼網址');
  assert.equal(res.body.data.pages[1].pic, '', '讀不到頭貼回空字串，前端退回首字');
  assert.ok(!JSON.stringify(res.body.data).includes('PT111'), '不回粉專 token');
});

test('社群即時跑馬燈：社群每分鐘 PV、近 5 分鐘 ≥30 且 ≥ 前 5 分鐘 1.5 倍才列；回共用快取欄位；不碰 KV', async (t) => {
  const { env, call, ga } = await setup(t);
  await linkGa4(env);
  const res = await call('/fb/trends/social-ticker');
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.pvMin, 1379, '社群每分鐘＝上一分鐘 PV 2299 × 社群占比 0.6（不含 LINE；估算）');
  assert.equal(d.windowsAvailable, true);
  assert.equal(d.items.length, 1);
  assert.deepEqual(d.items[0], { id: '4046330', title: '台北耶誕季開跑', href: 'https://news.tvbs.com.tw/politics/4046330', recent: 60, previous: 40, accel: 1.5 }, '120×0.5、80×0.5（LINE 不算）');
  assert.equal(d.nextRefreshAt - d.fetchedAt, 60000);
  assert.equal(d.stale, false);
  const card = (await call('/fb/trends/site?view=realtime')).body.data;
  const g = card.groups.find((x) => x.key === 'social');
  assert.equal(d.pvMin, Math.round(g.share * card.kpi.pv), '跑馬燈的社群PV＝即時頁「社群」卡片的數字（同一份快取、同一個算式）');
  assert.equal(d.fetchedAt, card.fetchedAt, '資料時間也同一份，兩邊同一分鐘換數字');
  assert.equal(d.nextRefreshAt, card.nextRefreshAt);
  const n = ga();
  await call('/fb/trends/social-ticker');
  assert.equal(ga(), n, '60 秒內不再打 GA4');
  assert.equal(env.CACHE.puts?.length ?? 0, 0, '不寫 KV');
  assert.ok(!JSON.stringify(d).includes('PT111'));
});

test('還沒發：先看今天 RD 有沒有排，再看 24 小時內已發布；RD 讀不到就只比對已發布', async (t) => {
  const GAS = 'https://script.google.com/macros/s/AKfy_rd/exec';
  let rdCalls = 0;
  const { env, call } = await setup(t, { [GAS]: (c) => { rdCalls++; return c.body.page === 'shaokang'
    ? { ok: true, rows: [{ t: '21:30', text: '4046330/圖文/taipei-xmas' }, { t: '22:00', text: '文字' }] }
    : { ok: true, rows: [] }; } });
  Object.assign(env, { RUNDOWN_URL: GAS, RUNDOWN_TOKEN: 'rd-token-123456' });
  await env.DB.prepare("INSERT OR REPLACE INTO fb_pages (id, short, rd, show, updated) VALUES ('111', '新聞', 'news', 1, 0), ('222', '少康', 'shaokang', 1, 0), ('333', '娛樂', '', 1, 0)").run();
  await seedSnap(env, '111', [P('111_1', { url: '4046330', href: 'https://news.tvbs.com.tw/politics/4046330' })]);
  const a = (await call('/fb/trends/fb')).body.data.items.find((x) => x.id === '111_1');
  assert.deepEqual(a.posted, ['111']);
  assert.deepEqual(a.planned, [{ id: '222', t: '21:30' }], 'RD 已排算排程中，不列還沒發');
  assert.deepEqual(a.todo, ['333']);
  assert.equal(rdCalls, 2, '只讀有設定 RD 的區段（新聞、少康）');
  env.RUNDOWN_TOKEN = '';
  const b = (await call('/fb/trends/fb')).body.data.items.find((x) => x.id === '111_1');
  assert.deepEqual(b.planned, []);
  assert.deepEqual(b.todo, ['222', '333'], 'RD 沒設定就只比對已發布');
});

// 另一個執行個體＝同一個 D1、但沒有記憶體快取（記憶體快取以 env.DB 物件為 key）
const otherIsolate = (env) => ({ ...env, DB: new Proxy(env.DB, {}) });
async function callOn(env, path) {
  const { signToken } = await import('../../server/core/token.js');
  const headers = { origin: ORIGIN, authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  const r = await (await worker()).fetch(new Request('https://api.test' + path, { headers }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}

test('GA4 共用快取：存在 D1 一列、其他執行個體直接讀（不打 GA4、不碰 KV），回 fetchedAt／nextRefreshAt／cached／stale', async (t) => {
  const { env, call, ga } = await setup(t);
  await linkGa4(env);
  const first = (await call('/fb/trends/site?view=realtime')).body.data;
  assert.equal(first.cached, false);
  assert.equal(first.stale, false);
  assert.equal(first.nextRefreshAt - first.fetchedAt, 60000, '新鮮期 60 秒，由後端告訴前端何時再來');
  const row = await env.DB.prepare("SELECT at FROM ga4_cache WHERE k = 'rt'").first();
  assert.ok(row, 'D1 有一列快照');
  const n = ga();
  const second = (await callOn(otherIsolate(env), '/fb/trends/site?view=realtime')).body.data;
  assert.equal(ga(), n, '另一個執行個體不用再打 GA4');
  assert.equal(second.cached, true);
  assert.equal(second.fetchedAt, first.fetchedAt, '同一份資料');
  assert.equal(await env.CACHE.get('ga4:rt'), null, '不寫 KV');
  assert.equal(env.CACHE.puts?.length ?? 0, 0, '沒有任何 KV 寫入');
});

test('GA4 共用快取：GA4 失敗時回上次資料並標 stale；快照太舊或從沒有過才回錯誤', async (t) => {
  let fail = false;
  const { env, ga } = await setup(t, {
    [DATA + ':runRealtimeReport']: (c) => fail ? Response.json({ error: { message: 'boom' } }, { status: 400 })
      : { rows: [{ dimensionValues: [{ value: '01' }], metricValues: [{ value: '2299' }, { value: '50' }] }] }
  });
  await linkGa4(env);
  const ok1 = await callOn(otherIsolate(env), '/fb/trends/site?view=realtime');
  assert.equal(ok1.status, 200);
  fail = true;
  await env.DB.prepare("UPDATE ga4_cache SET at = at - 120000").run();   // 快照過期 2 分鐘，但在可容忍範圍
  const stale = await callOn(otherIsolate(env), '/fb/trends/site?view=realtime');
  assert.equal(stale.status, 200, 'GA4 失敗不讓畫面變空');
  assert.equal(stale.body.data.stale, true);
  assert.equal(stale.body.data.kpi.pv, 2299, '是上次的資料');
  await env.DB.prepare("UPDATE ga4_cache SET at = at - 3600000").run();   // 超過 15 分鐘
  const tooOld = await callOn(otherIsolate(env), '/fb/trends/site?view=realtime');
  assert.notEqual(tooOld.status, 200, '太舊就回錯誤，不假裝正常');
});

test('GA4 共用快取：D1 讀寫都壞掉時照常回資料（只是每次打 GA4）', async (t) => {
  const { env, ga } = await setup(t);
  await linkGa4(env);
  const broken = { ...env, DB: new Proxy(env.DB, { get: (target, prop) => prop === 'prepare'
    ? (sql) => /ga4_cache/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('d1 down'); }, run: async () => { throw new Error('d1 down'); } }), run: async () => { throw new Error('d1 down'); } } : target.prepare(sql)
    : Reflect.get(target, prop) }) };
  const r = await callOn(broken, '/fb/trends/site?view=realtime');
  assert.equal(r.status, 200);
  assert.ok(ga() > 0);
});

test('排程暖快取：每 4 分鐘的 cron 只在台灣 07:30–01:00、UTC 分鐘數整除 20 的那次查 GA4 寫進 D1，其餘不碰', async (t) => {
  const { warmDue } = await import('../../server/index.js');
  const tw = (h, m) => ({ scheduledTime: Date.UTC(2026, 11, 9, h - 8, m) });   // 台灣時間 h:m
  for (const [h, m, due] of [[7, 20, false], [7, 40, true], [8, 0, true], [12, 24, false], [12, 40, true], [23, 40, true], [0, 0, true], [0, 40, true], [1, 0, false], [1, 20, false], [3, 0, false], [7, 0, false]]) {
    assert.equal(warmDue(tw(h, m)), due, `台灣 ${h}:${String(m).padStart(2, '0')}`);
  }
  const { env } = await setup(t);
  await linkGa4(env);
  const w = await worker();
  const { SWEEP_CRON } = await import('../../server/fb/sweep.js');
  const run = async (e) => { let p; await w.scheduled({ cron: SWEEP_CRON, ...e }, env, { waitUntil: (x) => { p = x; } }); await p; };
  const keys = async () => (await env.DB.prepare('SELECT k FROM ga4_cache').all().catch(() => ({ results: [] }))).results.map((r) => r.k);
  await run(tw(12, 24));
  assert.ok(!(await keys()).includes('ticker'), '12:24 不暖');
  await run(tw(3, 0));
  assert.ok(!(await keys()).includes('ticker'), '03:00（時段外）不暖');
  await run(tw(12, 40));
  const ks = await keys();
  assert.ok(ks.includes('rt') && ks.includes('ticker'), '12:40 暖，快取寫進 D1：' + ks.join(','));
});

test('有人看才輪詢：每分鐘 cron 沒人看不碰 GA4；有人看（趨勢頁／跑馬燈）後 10 分鐘內每分鐘刷新共用快取，超過就停', async (t) => {
  const { env, call, ga } = await setup(t);
  await linkGa4(env);
  const { POLL_CRON, sweepDue } = await import('../../server/index.js');
  assert.equal(POLL_CRON, '* * * * *');
  assert.equal(sweepDue({ scheduledTime: Date.UTC(2026, 11, 9, 4, 8) }), true);
  assert.equal(sweepDue({ scheduledTime: Date.UTC(2026, 11, 9, 4, 9) }), false);
  const w = await worker();
  const tick = async (ms) => { let p; await w.scheduled({ cron: POLL_CRON, scheduledTime: ms }, env, { waitUntil: (x) => { p = x; } }); await p; };
  const noon = Date.UTC(2026, 11, 9, 4, 1);   // 台灣 12:01（sweepDue 為 false，只測輪詢）
  await tick(noon);
  assert.equal(ga(), 0, '沒人看：不打 GA4');
  assert.equal((await call('/fb/trends/social-ticker')).status, 200);
  const first = ga();
  assert.ok(first > 0);
  const row = async (k) => env.DB.prepare('SELECT at FROM ga4_cache WHERE k = ?').bind(k).first();
  assert.ok(await row('demand'), '有人看：記下時間');
  // 有人看後第一次輪詢：把還沒快取的「今天」補上；之後馬上再輪詢，快取還新，不重打（提早量 20 秒內）
  await tick(Date.now() + 500);
  const warmed = ga();
  assert.ok(warmed >= first);
  await tick(Date.now() + 1000);
  assert.equal(ga(), warmed, '快取還新：不重複查');
  // 55 秒後：落在提早量內 → 刷新
  const before = (await row('rt')).at;
  await tick(Date.now() + 55000);
  assert.ok(ga() > warmed, '快取快到期：輪詢刷新');
  assert.ok((await row('rt')).at > before);
  // 最後有人看超過 10 分鐘 → 停止
  const g2 = ga();
  await tick(Date.now() + 11 * 60000);
  assert.equal(ga(), g2, '超過 10 分鐘沒人看：不輪詢');
});

test('GA4 單飛鎖：快取過期時同時多個請求只打一次 GA4，其餘等結果', async (t) => {
  const { env, call, ga } = await setup(t);
  await linkGa4(env);
  const rs = await Promise.all([call('/fb/trends/site?view=realtime'), call('/fb/trends/site?view=realtime'), call('/fb/trends/site?view=realtime')]);
  assert.ok(rs.every((r) => r.status === 200));
  const once = ga();
  assert.ok(rs.every((r) => r.body.data.fetchedAt === rs[0].body.data.fetchedAt), '三份是同一份快照');
  const solo = await setup(t);
  await linkGa4(solo.env);
  await solo.call('/fb/trends/site?view=realtime');
  assert.equal(once, solo.ga(), '同時三個請求的 GA4 次數＝單一請求');
});
