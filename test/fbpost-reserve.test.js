// 排程發布「預留 RD」：預設起訖時間
const test = require('node:test');
const assert = require('node:assert/strict');
const at = (h, m) => new Date(2026, 11, 25, h, m).getTime();

test('起＝下一個整點／半點、訖＝值班班段結束', async () => {
  const { reserveDefaults } = await import('../tools/fbpost/reserve.js');
  assert.deepEqual(reserveDefaults(at(18, 40), '2026-12-25-pm'), { from: '19:00', to: '23:55' });
  assert.deepEqual(reserveDefaults(at(19, 0), '2026-12-25-pm'), { from: '19:00', to: '23:55' });
  assert.deepEqual(reserveDefaults(at(14, 45), '2026-12-25-am'), { from: '15:00', to: '16:25' });
  assert.deepEqual(reserveDefaults(at(23, 45), '2026-12-25-pm'), { from: '23:45', to: '23:55' });
  assert.deepEqual(reserveDefaults(at(16, 27), '2026-12-25-am'), { from: '16:25', to: '16:25' });
});
