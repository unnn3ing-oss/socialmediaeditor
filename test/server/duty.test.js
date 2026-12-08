const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const mod = () => import('../../server/fb/duty.js');
const SHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const at = (s) => Date.parse(s + '+08:00');

async function setup(t, { sheet = true, sheetFail = null } = {}) {
  const calls = { report: [], realtime: [], sheet: [] };
  const f = installFetch({
    'https://oauth2.googleapis.com/token': () => ({ access_token: 'AT', expires_in: 3600 }),
    'https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport': ({ body }) => { calls.report.push(body); return { rows: [{ metricValues: [{ value: '111236' }] }] }; },
    'https://analyticsdata.googleapis.com/v1beta/properties/123456789:runRealtimeReport': ({ body }) => {
      calls.realtime.push(body);
      return { rows: [{ metricValues: [{ value: body.dimensionFilter ? '8892' : '24460' }] }] };
    },
    '*': (call) => {
      if (!call.path.startsWith('https://sheets.googleapis.com/v4/spreadsheets/' + SHEET)) return Response.json({ error: { message: 'no' } }, { status: 404 });
      calls.sheet.push(call);
      if (sheetFail) return Response.json({ error: { message: sheetFail } }, { status: 403 });
      return call.method === 'GET' ? { values: calls.sheet.length > 2 ? [['日期']] : [] } : { updates: {} };
    }
  });
  t.after(f.restore);
  const env = mkEnv();
  const { encryptToken } = await import('../../server/fb/tokenstore.js');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS fb_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  const conf = { property: '123456789', clientId: 'test.apps.googleusercontent.com', secret: await encryptToken(env, 'S'), refresh: await encryptToken(env, 'R'), lastOk: Date.now() };
  await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('ga4', ?, 0)").bind(JSON.stringify(conf)).run();
  if (sheet) await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('duty', ?, 0)").bind(JSON.stringify({ sheet: SHEET })).run();
  return { env, calls };
}

test('值班時段：08:00 起每 2 小時加 15:00、23:00、23:59；到點 30 分鐘內才記，23:59 跨午夜由 00:00 補記', async () => {
  const { SLOTS, dueSlots, sheetIdOf } = await mod();
  assert.deepEqual(SLOTS, ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '18:00', '20:00', '22:00', '23:00', '23:59']);
  assert.deepEqual(dueSlots(at('2026-12-08T07:58:00')), []);
  assert.deepEqual(dueSlots(at('2026-12-08T08:00:00')), [{ day: '2026-12-08', slot: '08:00' }]);
  assert.deepEqual(dueSlots(at('2026-12-08T08:29:00')), [{ day: '2026-12-08', slot: '08:00' }]);
  assert.deepEqual(dueSlots(at('2026-12-08T08:30:00')), []);
  assert.deepEqual(dueSlots(at('2026-12-09T00:00:00')), [{ day: '2026-12-08', slot: '23:59' }]);
  assert.equal(sheetIdOf('https://docs.google.com/spreadsheets/d/' + SHEET + '/edit?usp=sharing'), SHEET);
  assert.equal(sheetIdOf('https://example.com/x'), '');
});

test('到點記三個數字、只記一次，並追加到試算表（第一次補標題列）', async (t) => {
  const { dutyTick, dutyDay, FB_SOURCES } = await mod();
  const { env, calls } = await setup(t);
  const now = at('2026-12-08T14:01:00');
  await dutyTick(env, now);
  await dutyTick(env, now + 4 * 60_000);
  assert.equal(calls.report.length, 1, '同一時段只記一次');
  assert.deepEqual(calls.report[0].dateRanges, [{ startDate: '2026-12-08', endDate: '2026-12-08' }]);
  assert.deepEqual(calls.report[0].dimensionFilter.filter, { fieldName: 'sessionSourceMedium', stringFilter: { matchType: 'CONTAINS', value: 'facebook', caseSensitive: false } });
  const fbq = calls.realtime.find((b) => b.dimensionFilter);
  assert.deepEqual(fbq.dimensionFilter.filter, { fieldName: 'firstUserSource', inListFilter: { values: FB_SOURCES, caseSensitive: true } });
  const d = await dutyDay(env, '2026-12-08', now + 5 * 60_000);
  assert.deepEqual(d.rows.map(({ slot, fbViews, active, fbActive, error, sheet }) => ({ slot, fbViews, active, fbActive, error, sheet })),
    [{ slot: '14:00', fbViews: 111236, active: 24460, fbActive: 8892, error: '', sheet: 'ok' }]);
  assert.equal(d.next, '15:00');
  const append = calls.sheet.find((c) => c.method === 'POST');
  assert.match(append.path, /values\/A1:append$/);
  assert.equal(append.query.valueInputOption, 'USER_ENTERED');
  assert.deepEqual(append.body.values[0].slice(0, 2), ['日期', '時段'], '空白試算表先寫標題列');
  assert.deepEqual(append.body.values[1], ['2026-12-08', '14:00', '14:01', 111236, '', 24460, 8892, '36.4%']);
  assert.equal(calls.sheet.filter((c) => c.method === 'POST').length, 1, '寫過就不重寫');
});

test('試算表權限不足：記錄照存、標原因，之後補寫；沒設試算表不打 Sheets', async (t) => {
  const { dutyTick, dutyDay } = await mod();
  const { env, calls } = await setup(t, { sheetFail: 'Request had insufficient authentication scopes.' });
  await dutyTick(env, at('2026-12-08T10:03:00'));
  const d = await dutyDay(env, '2026-12-08', at('2026-12-08T10:05:00'));
  assert.equal(d.rows[0].fbViews, 111236);
  assert.match(d.rows[0].sheet, /重新連結 GA4/);
  const none = await setup(t, { sheet: false });
  await dutyTick(none.env, at('2026-12-08T10:03:00'));
  assert.equal(none.calls.sheet.length, 0);
  assert.equal(calls.report.length, 1);
});
