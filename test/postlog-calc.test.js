// 發文紀錄前端純函式（tools/postlog/calc.js）
const test = require('node:test');
const assert = require('node:assert/strict');
let C;
const load = async () => (C = C || (await import('../tools/postlog/calc.js')));
const TW = 8 * 3600e3;
// 台北時間 → epoch 毫秒（以 UTC 組出台北牆上時間再扣 8 小時）
const tw = (y, mo, d, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s) - TW;
const row = (o) => ({ sn: '1', source: '工具箱', id: '', page: '主粉', pageName: '新聞', t: 0, title: '', msg: '', link: '', post: '', rd: '', by: '', byName: '', ...o });

test('prevHourRange：台北時間前一個整點', async () => {
  const { prevHourRange } = await load();
  assert.deepEqual(prevHourRange(tw(2026, 12, 17, 14, 30)), { dayFrom: '2026-12-17', dayTo: '2026-12-17', timeFrom: '13:00', timeTo: '13:59' });
  assert.deepEqual(prevHourRange(tw(2026, 12, 17, 14, 0, 0)), { dayFrom: '2026-12-17', dayTo: '2026-12-17', timeFrom: '13:00', timeTo: '13:59' });
});

test('prevHourRange：00:xx 回到昨天 23:00–23:59，且 dayFrom===dayTo', async () => {
  const { prevHourRange } = await load();
  assert.deepEqual(prevHourRange(tw(2026, 12, 17, 0, 20)), { dayFrom: '2026-12-16', dayTo: '2026-12-16', timeFrom: '23:00', timeTo: '23:59' });
});

test('prevHourRange：月初跨月正確', async () => {
  const { prevHourRange } = await load();
  assert.deepEqual(prevHourRange(tw(2026, 12, 1, 0, 5)), { dayFrom: '2026-11-30', dayTo: '2026-11-30', timeFrom: '23:00', timeTo: '23:59' });
});

test('groupRows：同 id 歸為一組，組內舊→新', async () => {
  const { groupRows } = await load();
  const g = groupRows([
    row({ sn: '2', id: 'A', t: 200, title: '新' }),
    row({ sn: '1', id: 'A', t: 100, title: '舊' })
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].key, 'A');
  assert.equal(g[0].id, 'A');
  assert.deepEqual(g[0].rows.map((r) => r.sn), ['1', '2']);
});

test('groupRows：id 空則以 link（去參數與 hash、去尾斜線）歸組', async () => {
  const { groupRows } = await load();
  const g = groupRows([
    row({ sn: '1', id: '', link: 'https://www.threads.net/@x/post/1/?igshid=abc#h', t: 100 }),
    row({ sn: '2', id: '', link: 'https://www.threads.net/@x/post/1', t: 200 })
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].rows.length, 2);
});

test('groupRows：id 與連結都空的列各自成組，不併成同一篇', async () => {
  const { groupRows } = await load();
  const g = groupRows([
    row({ sn: '1', id: '', link: '', t: 100 }),
    row({ sn: '2', id: '', link: '', t: 200 })
  ]);
  assert.equal(g.length, 2);
  assert.deepEqual(g.map((x) => x.key).sort(), ['1', '2']);
});

test('groupRows：組間依最新一列時間新→舊排序', async () => {
  const { groupRows } = await load();
  const g = groupRows([
    row({ sn: '1', id: 'OLD', t: 100 }),
    row({ sn: '2', id: 'NEW', t: 500 }),
    row({ sn: '3', id: 'OLD', t: 300 })
  ]);
  assert.deepEqual(g.map((x) => x.id), ['NEW', 'OLD']);
});

test('fmtTime：台北時間 yyyy/M/d HH:mm', async () => {
  const { fmtTime } = await load();
  assert.equal(fmtTime(tw(2026, 12, 11, 13, 30) / 1000), '2026/12/11 13:30');
  assert.equal(fmtTime(tw(2026, 1, 5, 0, 7) / 1000), '2026/1/5 00:07');
});

test('safePostUrl：只放行 facebook 與 threads 的 https 網址', async () => {
  const { safePostUrl } = await load();
  assert.equal(safePostUrl('https://www.facebook.com/220050085932_1389765516904923'), 'https://www.facebook.com/220050085932_1389765516904923');
  assert.equal(safePostUrl('https://threads.net/@x/post/1'), 'https://threads.net/@x/post/1');
  assert.equal(safePostUrl('https://www.threads.com/@x/post/1'), 'https://www.threads.com/@x/post/1');
  assert.equal(safePostUrl('javascript:alert(1)'), '');
  assert.equal(safePostUrl('http://www.facebook.com/x'), '');
  assert.equal(safePostUrl('https://news.tvbs.com.tw/money/1'), '');
  assert.equal(safePostUrl('https://www.facebook.com.evil.test/x'), '');
  assert.equal(safePostUrl(null), '');
  assert.equal(safePostUrl(123), '');
});

test('rangeLabel：單日含時間、單日無時間、跨日（有無時間）', async () => {
  const { rangeLabel } = await load();
  assert.equal(rangeLabel({ dayFrom: '2026-12-17', dayTo: '2026-12-17', timeFrom: '13:00', timeTo: '13:59' }), '2026-12-17 13:00–13:59');
  assert.equal(rangeLabel({ dayFrom: '2026-12-17', dayTo: '2026-12-17' }), '2026-12-17');
  assert.equal(rangeLabel({ dayFrom: '2026-12-11', dayTo: '2026-12-17', timeFrom: '09:00', timeTo: '18:00' }), '2026-12-11～2026-12-17 09:00–18:00');
  assert.equal(rangeLabel({ dayFrom: '2026-12-11', dayTo: '2026-12-17' }), '2026-12-11～2026-12-17');
});

test('parseAccounts：逗號／頓號／空白分隔、去重不分大小寫、驗證格式與上限', async () => {
  const { parseAccounts } = await load();
  assert.deepEqual(parseAccounts('az1, b_2，c.3'), { list: ['az1', 'b_2', 'c.3'], error: '' });
  assert.deepEqual(parseAccounts('az1、b2  c3'), { list: ['az1', 'b2', 'c3'], error: '' });
  assert.deepEqual(parseAccounts('AZ1 az1'), { list: ['AZ1'], error: '' });
  assert.deepEqual(parseAccounts(''), { list: [], error: '' });
  assert.deepEqual(parseAccounts(' , '), { list: [], error: '' });
  assert.equal(parseAccounts('a1 a2 a3 a4 a5').list.length, 5);
  const six = parseAccounts('a1 a2 a3 a4 a5 a6');
  assert.deepEqual(six.list, []); assert.match(six.error, /最多 5 個/);
  const cjk = parseAccounts('小明'); assert.deepEqual(cjk.list, []); assert.match(cjk.error, /「小明」格式不對/);
  assert.equal(parseAccounts('a'.repeat(40)).error, '');
  assert.match(parseAccounts('a'.repeat(41)).error, /格式不對/);
  assert.equal(parseAccounts(null).error, '');
});
