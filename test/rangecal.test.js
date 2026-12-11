// ui/rangecal.js 的純函式：月曆格、選取狀態（含 7 天上限、未來日期）、快速選取
const test = require('node:test');
const assert = require('node:assert/strict');

test('monthCells：42 格、週日起、含前後月補位', async () => {
  const { monthCells } = await import('../ui/rangecal.js');
  const c = monthCells(2026, 11);   // 2026-11-01 是週日
  assert.equal(c.length, 42);
  assert.equal(c[0], '2026-11-01');
  assert.equal(c[29], '2026-11-30');
  assert.equal(c[41], '2026-12-12');
  const feb = monthCells(2026, 2);   // 2026-02-01 是週日；閏年與跨年補位用 1 月測
  assert.equal(feb[0], '2026-02-01');
  const jan = monthCells(2026, 1);   // 2026-01-01 是週四 → 前面補 12/28～12/31
  assert.equal(jan[0], '2025-12-28');
});

test('dayState：已選區間、滑過預覽、7 天上限、晚於 max', async () => {
  const { dayState } = await import('../ui/rangecal.js');
  const done = { s: '2026-11-13', e: '2026-11-18', max: '2026-11-18' };
  assert.deepEqual([dayState('2026-11-13', done).start, dayState('2026-11-18', done).end, dayState('2026-11-15', done).mid], [true, true, true]);
  assert.equal(dayState('2026-11-19', done).disabled, true, '晚於 max 不能點');
  const pick = { s: '2026-11-01', max: '2026-11-30', maxDays: 7 };
  assert.equal(dayState('2026-11-07', pick).disabled, false, '第 7 天（含起日）可選');
  assert.equal(dayState('2026-11-08', pick).disabled, true, '第 8 天不可選');
  assert.equal(dayState('2026-10-31', pick).disabled, true, '早於起日不可選');
  const hov = dayState('2026-11-03', { ...pick, hover: '2026-11-05' });
  assert.equal(hov.mid, true);
  assert.equal(dayState('2026-11-05', { ...pick, hover: '2026-11-05' }).end, true);
  assert.equal(dayState('2026-11-04', { s: '2026-11-01', e: '2026-11-04', maxDays: 7 }).disabled, false, '選完後不再套用上限');
});

test('quickRange：今天、昨天、近 N 天；超過 maxDays 不給', async () => {
  const { quickRange } = await import('../ui/rangecal.js');
  assert.deepEqual(quickRange('today', '2026-12-12'), { from: '2026-12-12', to: '2026-12-12' });
  assert.deepEqual(quickRange('yesterday', '2026-12-01'), { from: '2026-11-30', to: '2026-11-30' });
  assert.deepEqual(quickRange('7', '2026-12-12'), { from: '2026-12-06', to: '2026-12-12' });
  assert.equal(quickRange('30', '2026-12-12', 7), null);
  assert.ok(quickRange('30', '2026-12-12', 31));
});
