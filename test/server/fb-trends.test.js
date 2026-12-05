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
      if (d === 'unifiedScreenName') return { rows: [{ dimensionValues: [{ value: '台北耶誕季開跑' }], metricValues: [{ value: '300' }] }] };
      return { rows: [{ metricValues: [{ value: '1512' }] }] }; },
    [DATA + ':runReport']: (c) => { ga++; const d = c.body.dimensions.map((x) => x.name).join(',');
      if (d === 'hour') return { rows: Array.from({ length: 24 }, (_, h) => ({ dimensionValues: [{ value: String(h).padStart(2, '0') }], metricValues: [{ value: String(7 * 60 * 100) }] })) };
      if (d === 'hour,sessionSource,sessionMedium') return { rows: [
        ['00', 'facebook', 'fbarticlepic', 600], [HH, 'facebook', 'fbarticlepic', 0], ['00', 'google', 'organic', 200], [HH, 'LineNewsPush', 'enewsline', 100], [HH, '(direct)', '(none)', 100]
      ].map(([h, s, m, v]) => ({ dimensionValues: [{ value: h }, { value: s }, { value: m }], metricValues: [{ value: String(v) }] })) };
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
  assert.deepEqual(d.series[0], { min: 29, views: null, users: null }, '未回傳的分鐘保留空值');
  assert.deepEqual(d.series[27], { min: 2, views: 0, users: 0 }, '實際回傳的零保留為零');
  assert.deepEqual(d.series.slice(-2).map((x) => x.views), [2299, 800], '由舊到新');
  assert.equal(d.kpi.pv, 2299, '取上一分鐘（完整）');
  assert.equal(d.kpi.active5, 1512);
  assert.equal(d.kpi.views30, 3099);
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
