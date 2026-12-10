// 每 4 分鐘 cron 的時段閘門（server/index.js）：背景巡檢夜間降頻、GA4 暖快取只在白天
const test = require('node:test');
const assert = require('node:assert/strict');
const tw = (h, m) => ({ scheduledTime: Date.UTC(2026, 11, 9, h - 8, m) });   // 台灣時間 h:m（UTC+8）

test('背景巡檢：台灣 01:00–07:30 每 12 分鐘一次，其餘時間每 4 分鐘', async () => {
  const { sweepDue } = await import('../../server/index.js');
  for (const [h, m] of [[0, 56], [7, 32], [7, 36], [12, 4], [23, 56]]) assert.equal(sweepDue(tw(h, m)), true, `白天 ${h}:${m}`);
  const night = [];
  for (let min = 60; min < 450; min += 4) if (sweepDue(tw(Math.floor(min / 60), min % 60))) night.push(min);
  assert.ok(night.length >= 31 && night.length <= 33, '夜間 6.5 小時約 32 次（每 12 分鐘）：' + night.length);
  assert.ok(night.every((x, i) => !i || x - night[i - 1] === 12), '間隔 12 分鐘');
  assert.equal(sweepDue({}), sweepDue({ scheduledTime: Date.now() }), '沒給時間用現在');
});

test('GA4 暖快取閘門：台灣 07:30–01:00、每 20 分鐘（已有測試涵蓋邊界）', async () => {
  const { warmDue } = await import('../../server/index.js');
  assert.equal(warmDue(tw(12, 40)), true);
  assert.equal(warmDue(tw(3, 0)), false);
});
