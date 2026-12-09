// ui/datetime.js 的純函式：時間打 4 碼補冒號、解析、本機 datetime-local 格式
const test = require('node:test');
const assert = require('node:assert/strict');

test('typing：剛好 4 碼補冒號，其他原樣', async () => {
  const { typing } = await import('../ui/datetime.js');
  assert.equal(typing('2130'), '21:30');
  assert.equal(typing('0905'), '09:05');
  assert.equal(typing('213'), '213');
  assert.equal(typing('21:30'), '21:30');
  assert.equal(typing(''), '');
});

test('parseHM：4 碼、冒號、單位數小時；超出範圍回 null', async () => {
  const { parseHM } = await import('../ui/datetime.js');
  assert.deepEqual(parseHM('2130'), { h: 21, m: 30 });
  assert.deepEqual(parseHM('9:05'), { h: 9, m: 5 });
  assert.deepEqual(parseHM('930'), { h: 9, m: 30 });
  assert.deepEqual(parseHM('00:00'), { h: 0, m: 0 });
  for (const bad of ['2460', '2575', '24:00', '12:60', 'ab', '', '1', '12345']) assert.equal(parseHM(bad), null, bad);
});

test('toLocalInput：本機時間 YYYY-MM-DDTHH:mm', async () => {
  const { toLocalInput } = await import('../ui/datetime.js');
  assert.equal(toLocalInput(new Date(2026, 11, 10, 9, 5).getTime()), '2026-12-10T09:05');
});

test('typingDate：剛好 8 碼補成 YYYY-MM-DD，其他原樣', async () => {
  const { typingDate } = await import('../ui/datetime.js');
  assert.equal(typingDate('20261210'), '2026-12-10');
  assert.equal(typingDate('2026121'), '2026121');
  assert.equal(typingDate('2026-12-10'), '2026-12-10');
});

test('parseYMD：統一成 YYYY-MM-DD；不存在的日子回 null', async () => {
  const { parseYMD } = await import('../ui/datetime.js');
  assert.equal(parseYMD('2026-12-10'), '2026-12-10');
  assert.equal(parseYMD('2026/1/5'), '2026-01-05');
  assert.equal(parseYMD('2026.12.10'), '2026-12-10');
  assert.equal(parseYMD('20261210'), '2026-12-10');
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '12/09/2026', '26-12-10', '', 'abc']) assert.equal(parseYMD(bad), null, bad);
});

test('shiftYMD：加減天數，跨月跨年；不合法回 null', async () => {
  const { shiftYMD } = await import('../ui/datetime.js');
  assert.equal(shiftYMD('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftYMD('2027-03-01', -1), '2027-02-28');
  assert.equal(shiftYMD('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftYMD('2026-12-09', 0), '2026-12-09');
  assert.equal(shiftYMD('nope', 1), null);
});
