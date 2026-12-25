// 共用排程工作掛點（server/fb/jobs.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerJob, jobFetch, jobAlarm, JOB_PURGE } from '../../server/fb/jobs.js';

function fakeState() {
  const m = new Map(); let alarm = null;
  return { alarm: () => alarm, storage: {
    get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); },
    setAlarm: async (t) => { alarm = t; }, deleteAlarm: async () => { alarm = null; }, deleteAll: async () => m.clear()
  } };
}
const body = (r) => r.json();

test('jobs：arm → alarm 執行 handler，wait 後再跑、done 後排 14 天清除', async () => {
  let n = 0;
  registerJob('t-demo', { async run(env, job) { n++; job.state.seen = n; return n < 2 ? { wait: 30 } : { done: true, result: { id: 'x' } }; } });
  const st = fakeState();
  const at = Math.floor(Date.now() / 1000) + 100;
  assert.equal((await body(await jobFetch(st, 'job-arm', { id: 'a1', kind: 't-demo', at, payload: { a: 1 } }))).ok, true);
  assert.equal(st.alarm(), at * 1000);
  assert.equal((await body(await jobFetch(st, 'job-arm', { id: 'a1', kind: 't-demo', at }))).ok, false, '進行中不能重排');
  await jobAlarm(st, {}, await st.storage.get('job'));
  assert.equal((await st.storage.get('job')).status, 'running');
  await jobAlarm(st, {}, await st.storage.get('job'));
  const j = await st.storage.get('job');
  assert.equal(j.status, 'done'); assert.deepEqual(j.result, { id: 'x' }); assert.equal(j.state.seen, 2);
  assert.ok(st.alarm() >= Date.now() + JOB_PURGE - 5000);
  const s = await body(await jobFetch(st, 'job-status', {}));
  assert.equal(s.status, 'done'); assert.equal(s.payload, undefined, '狀態不回 payload');
  await jobAlarm(st, {}, j);
  assert.equal(await st.storage.get('job'), undefined, '清除時間到刪掉');
});

test('jobs：fail、取消、不支援的種類', async () => {
  registerJob('t-fail', { async run() { return { fail: '壞了' }; } });
  const st = fakeState();
  assert.equal((await body(await jobFetch(st, 'job-arm', { id: 'b', kind: 'nope', at: 1 }))).ok, false);
  await jobFetch(st, 'job-arm', { id: 'b', kind: 't-fail', at: 1 });
  await jobAlarm(st, {}, await st.storage.get('job'));
  assert.equal((await st.storage.get('job')).error, '壞了');
  const st2 = fakeState();
  await jobFetch(st2, 'job-arm', { id: 'c', kind: 't-fail', at: 1 });
  await jobFetch(st2, 'job-cancel', {});
  assert.equal((await st2.storage.get('job')).status, 'canceled');
});

test('jobs：改時間重設進度；快發布時拒絕；執行中被取消／改時間不會被收尾蓋掉', async () => {
  const now = Math.floor(Date.now() / 1000);
  const st = fakeState();
  let during = null;
  registerJob('t-edit', { async run(env, job) { job.state.container = 'C1'; if (during) await during(); return { wait: 30 }; } });
  await jobFetch(st, 'job-arm', { id: 'e1', kind: 't-edit', at: now, payload: { pubAt: now + 3600 } });
  await jobAlarm(st, {}, await st.storage.get('job'));
  let r = await body(await jobFetch(st, 'job-edit', { pubAt: now + 7200, at: now + 7020 }));
  assert.equal(r.ok, true);
  let j = await st.storage.get('job');
  assert.equal(j.payload.pubAt, now + 7200); assert.deepEqual(j.state, {}); assert.equal(j.status, 'pending'); assert.equal(st.alarm(), (now + 7020) * 1000);
  during = () => jobFetch(st, 'job-edit', { pubAt: now + 9000, at: now + 8820 });
  await jobAlarm(st, {}, await st.storage.get('job'));
  j = await st.storage.get('job');
  assert.equal(j.payload.pubAt, now + 9000); assert.deepEqual(j.state, {}); assert.equal(st.alarm(), (now + 8820) * 1000);
  during = () => jobFetch(st, 'job-edit', { cancel: true });
  await jobAlarm(st, {}, await st.storage.get('job'));
  assert.equal((await st.storage.get('job')).status, 'canceled');
  r = await body(await jobFetch(st, 'job-edit', { pubAt: now + 7200, at: now + 7020 }));
  assert.equal(r.ok, false, '已取消不能改');
  const st2 = fakeState();
  await jobFetch(st2, 'job-arm', { id: 'e2', kind: 't-edit', at: now, payload: { pubAt: now + 5 } });
  assert.equal((await body(await jobFetch(st2, 'job-edit', { cancel: true }))).ok, false);
  assert.equal((await body(await jobFetch(st2, 'job-edit', { pubAt: now + 7200, at: now }))).ok, false);
});
