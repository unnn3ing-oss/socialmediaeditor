const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../tools/fbpost/cmwatch.js');

async function mk(list, answers) {
  const { createCommentWatch } = await load();
  const calls = [], painted = [];
  let t = 0;
  const w = createCommentWatch({
    api: { call: async (url) => { calls.push(url); const a = answers.shift(); if (a instanceof Error) throw a; return { states: a || {} }; } },
    items: () => list, paint: (it) => painted.push(it.id), now: () => t, timer: () => {}
  });
  return { w, calls, painted, pass: (ms) => { t += ms; } };
}

test('只問還在等的列；狀態變了才重畫；好了就不再問', async () => {
  const list = [{ id: '1_1', comment: 'pending' }, { id: '1_2', comment: 'done' }, { id: '1_3', comment: 'none' }];
  const { w, calls, painted } = await mk(list, [{ '1_1': 'pending' }, { '1_1': { status: 'pending', first: true } }, { '1_1': 'done' }]);
  await w.tick();
  assert.equal(calls[0], '/fb/comment/states?ids=1_1'); assert.deepEqual(painted, []);
  await w.tick(); await w.tick(); await w.tick();
  assert.deepEqual(painted, ['1_1', '1_1']); assert.equal(list[0].comment, 'done'); assert.equal(calls.length, 3);
});

test('問了約 3 分鐘後改每 60 秒；讀不到不壞掉', async () => {
  const { FAST_TIMES } = await load();
  const { w, calls, pass } = await mk([{ id: '1_1', comment: 'pending' }], [new Error('x')]);
  for (let i = 0; i < FAST_TIMES + 5; i++) { pass(5000); await w.tick(); }
  assert.equal(calls.length, FAST_TIMES);
  pass(60000); await w.tick();
  assert.equal(calls.length, FAST_TIMES + 1);
});

test('重新留言中：還在等就維持那行字，成功或又出錯才換掉', async () => {
  const list = [{ id: '1_1', comment: { status: 'failed', alert: true }, retrying: true }];
  const { w, painted } = await mk(list, [{ '1_1': 'pending' }, { '1_1': 'done' }]);
  await w.tick();
  assert.equal(list[0].retrying, true); assert.deepEqual(painted, []);
  await w.tick();
  assert.equal(list[0].retrying, false); assert.deepEqual(painted, ['1_1']);
});

test('重試第 1 則成功、後面還有延後的：馬上換成第 1 則已留；重試其他則最多約 1 分鐘後換掉；按重試後重新快查', async () => {
  const first = { status: 'pending', first: true };
  const a = [{ id: '1_1', comment: { status: 'failed', alert: true, seq: 1 }, retrying: true }];
  const x = await mk(a, [{ '1_1': first }]);
  await x.w.tick();
  assert.equal(a[0].retrying, false); assert.deepEqual(a[0].comment, first);

  const { RETRY_TIMES, FAST_TIMES } = await load();
  const b = [{ id: '1_2', comment: 'pending' }];
  const y = await mk(b, []);
  const states = [];
  for (let i = 0; i < FAST_TIMES; i++) await y.w.tick();
  await y.w.tick(); states.push(y.calls.length);
  b[0].retrying = true; b[0].comment = { status: 'failed', alert: true, seq: 2 };
  y.w.reset('1_2');
  await y.w.tick(); states.push(y.calls.length);
  assert.deepEqual(states, [FAST_TIMES, FAST_TIMES + 1]);
  assert.ok(RETRY_TIMES < FAST_TIMES);
  const c = [{ id: '1_3', comment: { status: 'failed', alert: true, seq: 2 }, retrying: true }];
  const z = await mk(c, Array.from({ length: RETRY_TIMES + 1 }, () => ({ '1_3': first })));
  for (let i = 0; i <= RETRY_TIMES; i++) await z.w.tick();
  assert.equal(c[0].retrying, false); assert.deepEqual(z.painted, ['1_3']);
});
