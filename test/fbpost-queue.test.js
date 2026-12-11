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

test('背景收尾（tail）：那則維持送出中、下一則照送；收尾完成才算完成，失敗就標失敗（2026-12-04）', async () => {
  const { createQueue } = await import('../tools/fbpost/queue.js');
  const q = createQueue({ idb: null });
  let release, reject2;
  const order = [];
  q.setRunner(async (job) => {
    order.push(job.id);
    if (job.id === 'a') return { status: 'ok', results: [{ page: 'th:1', ok: true, th: 'running' }], tail: new Promise((r) => { release = r; }) };
    if (job.id === 'c') return { status: 'ok', results: [], tail: new Promise((_, rj) => { reject2 = rj; }) };
    return { status: 'ok', results: [] };
  });
  await q.add({ id: 'a', pages: [] }); await q.add({ id: 'b', pages: [] }); await q.add({ id: 'c', pages: [] });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(order, ['a', 'b', 'c'], 'a 等收尾時 b、c 照送');
  assert.equal(q.get('a').status, 'run'); assert.equal(q.get('a').results[0].th, 'running');
  assert.equal(q.get('b').status, 'ok');
  release({ status: 'ok', results: [{ page: 'th:1', ok: true, th: 'done' }] });
  reject2(new Error('壞了'));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(q.get('a').status, 'ok'); assert.equal(q.get('a').results[0].th, 'done'); assert.equal(q.get('a').tail, undefined);
  assert.equal(q.get('c').status, 'fail'); assert.equal(q.get('c').error, '壞了');
});

test('立即發布的待送項目放超過 8 小時視為過期；排程與未超過的不受影響（#13）', async () => {
  const { isStale, WAIT_MAX_MS } = await import('../tools/fbpost/queue.js');
  assert.equal(WAIT_MAX_MS, 8 * 3600 * 1000);
  const now = 10 * 24 * 3600 * 1000;
  const job = (status, ageMs, targets) => ({ id: 'j', status, at: now - ageMs, payload: { targets } });
  const imm = [{ page: '1', at: null }], sch = [{ page: '1', at: 1800000000 }];
  assert.equal(isStale(job('wait', WAIT_MAX_MS + 1, imm), now), true, 'wait 超過 8 小時、立即發布');
  assert.equal(isStale(job('run', WAIT_MAX_MS + 1, imm), now), true, 'run（中斷）也算');
  assert.equal(isStale(job('wait', WAIT_MAX_MS, imm), now), false, '剛好 8 小時還不算');
  assert.equal(isStale(job('wait', WAIT_MAX_MS - 1000, imm), now), false, '未超過');
  assert.equal(isStale(job('wait', WAIT_MAX_MS * 3, sch), now), false, '全是排程不受影響');
  assert.equal(isStale(job('wait', WAIT_MAX_MS * 3, [...sch, ...imm]), now), true, '混有立即發布的粉專就算');
  assert.equal(isStale(job('fail', WAIT_MAX_MS * 3, imm), now), false, '失敗的不重複處理');
  assert.equal(isStale(job('ok', WAIT_MAX_MS * 3, imm), now), false);
  assert.equal(isStale({ id: 'x', status: 'wait', at: 0 }, now), false, '沒有 payload 不處理');
});
