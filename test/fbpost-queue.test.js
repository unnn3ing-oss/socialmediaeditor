// 排程發布背景送出佇列：完成的只留最新 5 則，失敗的不受限（2026-12-01）
const test = require('node:test');
const assert = require('node:assert/strict');

test('完成的超過 5 則自動移除最舊的；失敗的都保留', async () => {
  const { createQueue, OK_KEEP } = await import('../tools/fbpost/queue.js');
  let t = 1000;
  const q = createQueue({ idb: null, now: () => t++ });
  let n = 0;
  q.setRunner(async () => (n++ % 3 === 0 ? { status: 'fail', error: 'x' } : { status: 'ok' }));
  for (let i = 0; i < 12; i++) await q.add({ id: 'j' + i, label: String(i), pages: [] });
  await new Promise((r) => setTimeout(r, 20));
  const c = q.counts();
  assert.equal(OK_KEEP, 5);
  assert.equal(c.fail, 4, '失敗 4 則都在');
  assert.equal(c.ok, 5, '完成只留 5 則');
  const okIds = q.list().filter((j) => j.status === 'ok').map((j) => j.id);
  assert.deepEqual(okIds, ['j5', 'j7', 'j8', 'j10', 'j11'], '留最新的');
});
