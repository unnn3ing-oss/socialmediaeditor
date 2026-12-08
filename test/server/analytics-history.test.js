const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const NOW = Date.parse('2026-12-05T05:34:56+08:00');
const API = 'https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport';
const params = (range, opts = {}) => new URLSearchParams({ range, ...opts });
const row = ([...values], views) => ({ dimensionValues: values.map((value) => ({ value })), metricValues: [{ value: String(views) }] });
async function module() { return import('../../server/fb/analytics-history.js'); }
async function ga4(t, handler) {
  const calls = [];
  const f = installFetch({
    'https://oauth2.googleapis.com/token': () => ({ access_token: 'AT', expires_in: 3600 }),
    [API]: ({ body }) => { calls.push(body); return handler(body); }
  });
  t.after(f.restore);
  const env = mkEnv();
  const { encryptToken } = await import('../../server/fb/tokenstore.js');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS fb_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  const conf = { property: '123456789', clientId: 'test.apps.googleusercontent.com', secret: await encryptToken(env, 'S'), refresh: await encryptToken(env, 'R'), lastOk: NOW };
  await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('ga4', ?, 0)").bind(JSON.stringify(conf)).run();
  return { env, calls };
}

test('GA4 歷史區間使用台北時間，並驗證自訂分鐘區間及來源', async () => {
  const { historyWindow } = await module();
  const today = historyWindow(params('today'), NOW);
  assert.equal(today.start, Date.parse('2026-12-05T00:00:00+08:00'));
  assert.equal(today.end, Date.parse('2026-12-05T05:34:00+08:00'));
  assert.equal(today.comparison.end, Date.parse('2026-12-04T05:34:00+08:00'));
  const week = historyWindow(params('7d'), NOW);
  assert.equal(week.end - week.start, 7 * 86400000);
  assert.equal(week.granularity, 'day');
  assert.equal(historyWindow(params('8h', { source: 'arbitrary' }), NOW), null);
  for (const range of [
    { start: '2026-02-30T00:00:00Z', end: '2026-03-03T00:00:00Z' },
    { start: '2026-11-25T00:00:00Z', end: '2026-12-04T00:00:00Z' },
    { start: '2026-12-04T00:00:00', end: '2026-12-04T01:00:00Z' },
    { start: '2026-12-04T00:00:13Z', end: '2026-12-04T01:00:00Z' },
    { start: '2026-12-04T00:00:00Z', end: '2026-12-06T01:00:00Z' }
  ]) assert.equal(historyWindow(params('custom', range), NOW), null);
});

test('跨午夜的 GA4 篩選精確到分鐘，文章查詢採相同區間', async (t) => {
  const { historyWindow, analyticsHistory } = await module();
  const { env, calls } = await ga4(t, () => ({ rows: [] }));
  const range = { start: '2026-12-04T23:48:00+08:00', end: '2026-12-05T01:17:00+08:00' };
  const d = await analyticsHistory(env, historyWindow(params('custom', range), NOW), NOW);
  assert.equal(calls.length, 4, '已過完整小時的區間也查前期');
  assert.deepEqual(calls[0].dateRanges, [{ startDate: '2026-12-04', endDate: '2026-12-05' }]);
  assert.deepEqual(calls[0].dimensionFilter, calls[1].dimensionFilter);
  const expressions = calls[0].dimensionFilter.orGroup.expressions;
  const matches = (value) => expressions.filter(({ filter }) => {
    assert.equal(filter.fieldName, 'dateHourMinute');
    return new RegExp('^(?:' + filter.stringFilter.value + ')$').test(value);
  }).length;
  for (const value of ['202612042348', '202612042359', '202612050000', '202612050100', '202612050116']) assert.equal(matches(value), 1);
  for (const value of ['202612042347', '202612050117']) assert.equal(matches(value), 0);
  assert.equal(d.kpi.views, null);
  assert.deepEqual(d.series.map((bucket) => bucket.views), [null, null, null]);
  assert.equal(d.coverage.provisional, true);
  assert.equal(d.coverage.latestBucketEnd, null);
});

test('來源互斥、自然搜尋排除付費、平台排行穩定分組，完整期間可計前期', async (t) => {
  const { historyWindow, analyticsHistory } = await module();
  const { env, calls } = await ga4(t, (body) => {
    const isTraffic = body.dimensions[0].name === 'dateHour';
    // 本期 03:00–04:00，前期 02:00–03:00。同一天，以 API 的分鐘篩選區別。
    const previous = new RegExp('^(?:' + body.dimensionFilter.filter.stringFilter.value + ')$').test('202612040200');
    const hour = previous ? '2026120402' : '2026120403';
    const dim = isTraffic ? [hour] : ['news.tvbs.com.tw', '/politics/1234567', '測試文章'];
    const rows = [
      row([...dim, 'facebook', 'news-pic', 'Organic Social'], previous ? 10 : 15),
      row([...dim, 'google', 'organic', 'Organic Search'], previous ? 12 : 20),
      row([...dim, 'google', 'cpc', 'Paid Search'], previous ? 8 : 30),
      row([...dim, 'line', 'enewsline', 'Referral'], 2),
      row([...dim, '(direct)', '(none)', 'Direct'], 5)
    ];
    if (!isTraffic) {
      rows.push(row(['news.tvbs.com.tw', '/', '首頁', 'facebook', 'social', 'Organic Social'], 999));
      rows.push(row(['news.tvbs.com.tw', '/politics/1234567/', '更早標題', 'facebook', 'social', 'Organic Social'], 1));
    }
    return { rows, rowCount: rows.length, metadata: { timeZone: 'Asia/Taipei' } };
  });
  const range = { start: '2026-12-04T03:00:00+08:00', end: '2026-12-04T04:00:00+08:00' };
  const window = historyWindow(params('custom', { ...range, source: 'fb' }), NOW);
  const d = await analyticsHistory(env, window, NOW);
  assert.deepEqual(d.kpi, { views: 72, social: 15, search: 20, selected: 15, previous: 10, growth: 0.5 });
  assert.deepEqual(d.series.map((x) => [x.selected, x.previous]), [[15, 10]]);
  assert.equal(d.groups.find((x) => x.key === 'direct').views, 35);
  assert.deepEqual(d.top, [{ id: '1234567', href: 'https://news.tvbs.com.tw/politics/1234567', category: '政治',
    title: '測試文章', views: 16, compared: 16, previous: 11, growth: 5 / 11 }]);
  assert.equal(d.coverage.comparisonPartial, false);
  assert.equal(d.coverage.rankingPartial, false);
  const social = await analyticsHistory(env, { ...window, source: 'search' }, NOW);
  assert.equal(social.top[0].views, 20);
  assert.equal(calls.length, 4, '同時段切換平台不多查 GA4');
});

test('當天報表暫計；有缺漏時保留 gap、零值與排行榜狀態', async (t) => {
  const { historyWindow, analyticsHistory } = await module();
  const { env } = await ga4(t, (body) => body.dimensions[0].name === 'dateHour' ? {
    rowCount: 40,
    rows: [row(['2026120500', 'google', 'organic', 'Organic Search'], 0),
      row(['2026120502', 'google', 'organic', 'Organic Search'], 5)]
  } : Response.json({ error: { message: 'GA4 ranking unavailable' } }, { status: 503 }));
  const d = await analyticsHistory(env, historyWindow(params('today'), NOW), NOW);
  assert.equal(d.coverage.trafficPartial, true);
  assert.equal(d.coverage.comparisonPartial, true);
  assert.equal(d.coverage.rankingUnavailable, true);
  assert.equal(d.kpi.growth, null);
  assert.deepEqual(d.series.slice(0, 3).map((x) => x.views), [0, null, 5]);
  assert.equal(d.coverage.latestBucketEnd, Date.parse('2026-12-05T03:00:00+08:00'));
});

test('今天比到上一個完整小時：本期與昨天同時段都截到整點，走勢保留完整對照', async (t) => {
  const { historyWindow, analyticsHistory, compareCut } = await module();
  const hours = ['00', '01', '02', '03', '04', '05'];
  const match = (body, value) => {
    const f = body.dimensionFilter;
    const list = f.orGroup ? f.orGroup.expressions : [f];
    return list.some(({ filter }) => new RegExp('^(?:' + filter.stringFilter.value + ')$').test(value));
  };
  const { env, calls } = await ga4(t, (body) => {
    const yesterday = match(body, '202612040000');
    const date = yesterday ? '20261204' : '20261205';
    const has = (h) => match(body, date + h + '00');
    if (body.dimensions[0].name === 'dateHour') {
      const rows = hours.filter(has).map((h) => row([date + h, 'facebook', 'news', 'Organic Social'], yesterday ? 10 : 20));
      return { rows, rowCount: rows.length, metadata: { timeZone: 'Asia/Taipei' } };
    }
    // 文章：本期到現在 999、本期到 05:00 為 100、昨天到 05:00 為 40
    const views = yesterday ? 40 : has('05') ? 999 : 100;
    return { rows: [row(['news.tvbs.com.tw', '/politics/1234567', '測試文章', 'facebook', 'news', 'Organic Social'], views)], rowCount: 1 };
  });
  const window = historyWindow(params('today'), NOW);
  assert.equal(compareCut(window, NOW), Date.parse('2026-12-05T05:00:00+08:00'));
  const d = await analyticsHistory(env, window, NOW);
  assert.equal(calls.length, 5);
  assert.equal(d.comparison.until, Date.parse('2026-12-05T05:00:00+08:00'));
  assert.equal(d.coverage.provisional, true);
  assert.equal(d.kpi.views, 120, '總數仍算到現在');
  assert.equal(d.kpi.previous, 50, '昨天只加到 05:00');
  assert.equal(d.kpi.growth, 1, '本期 00–05 共 100 比 50');
  assert.deepEqual(d.series.map((x) => x.previous), [10, 10, 10, 10, 10, 10]);
  assert.deepEqual(d.top.map(({ views, compared, previous, growth }) => ({ views, compared, previous, growth })), [{ views: 999, compared: 100, previous: 40, growth: 1.5 }]);
  assert.equal(compareCut(historyWindow(params('today'), Date.parse('2026-12-05T00:40:00+08:00')), Date.parse('2026-12-05T00:40:00+08:00')), null, '不到一小時不比');
});

test('歷史路由沿用 report 權限，未連線回 ga4_off', async () => {
  const { registerAnalyticsHistory } = await module();
  const routes = [];
  registerAnalyticsHistory((...args) => routes.push(args));
  const [[method, path, handler, permission]] = routes;
  assert.equal(method, 'GET');
  assert.ok(path.test('/fb/trends/history'));
  assert.equal(permission, 'report');
  const env = mkEnv();
  const response = await handler(new Request('https://api.test/fb/trends/history?range=7d'), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'ga4_off');
});

test('歷史路由替排行補各粉專還沒發／RD 已排', async (t) => {
  const { registerAnalyticsHistory } = await module();
  const { env } = await ga4(t, (body) => ({
    rows: [row(body.dimensions[0].name === 'dateHour' ? ['2026120503', 'facebook', 'news', 'Organic Social'] :
      ['news.tvbs.com.tw', '/politics/1234567', '測試文章', 'facebook', 'news', 'Organic Social'], 9)], rowCount: 1
  }));
  const routes = [];
  const status = async () => ({ statusOf: (id) => ({ todo: id === '1234567' ? ['111'] : null, planned: [{ id: '222', t: '09:30' }] }),
    pages: [{ id: '111', name: '新聞', pic: '' }] });
  registerAnalyticsHistory((...args) => routes.push(args), { status });
  const response = await routes[0][2](new Request('https://api.test/fb/trends/history?range=8h'), env);
  const body = await response.json();
  const d = body.data || body;
  assert.deepEqual(d.top[0].todo, ['111']);
  assert.deepEqual(d.top[0].planned, [{ id: '222', t: '09:30' }]);
  assert.deepEqual(d.pages, [{ id: '111', name: '新聞', pic: '' }]);
});
