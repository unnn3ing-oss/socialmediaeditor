// 影片發布上傳計時（tools/fbvideo/timing.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../tools/fbvideo/timing.js');

test('有後端 ms：分開顯示傳到伺服器／轉給臉書', async () => {
  const { newTiming, addChunk, timingText } = await load();
  const t = newTiming(0);
  addChunk(t, { bytes: 8 * 1048576, total: 4000, ms: { read: 2500, fwd: 1500 }, now: 4000 });
  addChunk(t, { bytes: 8 * 1048576, total: 4000, ms: { read: 2500, fwd: 1500 }, retries: 1, now: 8000 });
  assert.equal(t.up, 5000); assert.equal(t.fb, 3000);
  assert.equal(timingText(t, { now: 8000 }), '一般緩衝．已花 8 秒．平均 2.0 MB/秒．傳到伺服器 5 秒｜轉給臉書 3 秒（2 段，重試 1 次）');
  assert.match(timingText(t, { done: true }), /^一般緩衝．上傳耗時 8 秒/);
});

test('舊後端沒有 ms：只有總時間與速度', async () => {
  const { newTiming, addChunk, timingText } = await load();
  const t = newTiming(0);
  addChunk(t, { bytes: 1048576, total: 1000, now: 65000 });
  assert.equal(timingText(t, { done: true }), '上傳耗時 1 分 05 秒．平均 16 KB/秒（1 段）');
});

test('串流：兩段同時，只顯示轉給臉書總時間', async () => {
  const { newTiming, addChunk, timingText } = await load();
  const t = newTiming(0);
  addChunk(t, { bytes: 2 * 1048576, total: 2000, ms: { fwd: 1900, stream: true }, now: 2000 });
  assert.equal(timingText(t, { done: true }), 'FB 串流．上傳耗時 2 秒．平均 1.0 MB/秒（1 段）');
});

test('還沒傳任何一段：不顯示；fwd 大於總時間不出現負數', async () => {
  const { newTiming, addChunk, timingText } = await load();
  assert.equal(timingText(newTiming()), '');
  const t = newTiming(0);
  addChunk(t, { bytes: 1, total: 100, ms: { read: 0, fwd: 300 }, now: 100 });
  assert.equal(t.up, 0); assert.equal(t.fb, 100);
});

test('R2 串流和一般尾段混用時只顯示整支總耗時', async () => {
  const { newTiming, addChunk, timingText } = await load();
  const t = newTiming(0);
  addChunk(t, { bytes: 8388608, total: 4000, ms: { r2Stream: true, r2: 3900 }, now: 4000 });
  addChunk(t, { bytes: 2048, total: 1000, ms: { read: 200, fwd: 800 }, now: 5000 });
  const text = timingText(t, { done: true });
  assert.match(text, /^R2 串流．上傳耗時 5 秒.*2 段/);
  assert.doesNotMatch(text, /傳到伺服器|轉給臉書/);
});

test('R2 寫入耗時為零仍辨識緩衝，重傳及未知回應不沿用模式', async () => {
  const { newTiming, addChunk, uploadMode } = await load();
  const t = newTiming();
  addChunk(t, { bytes: 1, total: 1, ms: { r2: 0, read: 1, fwd: 0 } });
  assert.equal(uploadMode(t), 'R2 緩衝');
  assert.equal(uploadMode(newTiming()), '');
  assert.equal(uploadMode(null), '');
});
