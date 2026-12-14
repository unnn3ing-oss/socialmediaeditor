// 後台版面（admin/layout.js）：卡片寬度、順序套用、移動、偏好存取
const test = require('node:test');
const assert = require('node:assert/strict');

test('sizeOf：有列的用指定寬度，沒列的一律整列（表格與長表單不被擠）', async () => {
  const { sizeOf } = await import('../admin/layout.js');
  assert.equal(sizeOf('usCard'), 'm');
  assert.equal(sizeOf('sfCard'), 'xl');
  assert.equal(sizeOf('不存在'), 'xl');
});

test('applyOrder：存的順序優先，已消失的略過，新出現的接在後面', async () => {
  const { applyOrder } = await import('../admin/layout.js');
  assert.deepEqual(applyOrder(['a', 'b', 'c'], ['c', 'a']), ['c', 'a', 'b']);
  assert.deepEqual(applyOrder(['a', 'b'], ['x', 'b', 'b', 'a']), ['b', 'a']);
  assert.deepEqual(applyOrder(['a', 'b'], null), ['a', 'b']);
});

test('moveId：往前往後換一格，到頭不動且不改原陣列', async () => {
  const { moveId } = await import('../admin/layout.js');
  const o = ['a', 'b', 'c'];
  assert.deepEqual(moveId(o, 'c', -1), ['a', 'c', 'b']);
  assert.deepEqual(moveId(o, 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(moveId(o, 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(moveId(o, 'x', 1), ['a', 'b', 'c']);
  assert.deepEqual(o, ['a', 'b', 'c']);
});

test('readPrefs／writePrefs：依登入者分開存；壞資料退回預設便當盒', async () => {
  const { readPrefs, writePrefs } = await import('../admin/layout.js');
  const m = new Map();
  const st = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  assert.deepEqual(readPrefs(st, 'A1'), { mode: 'bento', order: {} });
  writePrefs(st, 'A1', { mode: 'masonry', order: { conn: ['usCard', 'fsCard'] } });
  assert.deepEqual(readPrefs(st, 'A1'), { mode: 'masonry', order: { conn: ['usCard', 'fsCard'] } });
  assert.deepEqual(readPrefs(st, 'B2'), { mode: 'bento', order: {} });
  m.set('tbx-admin-layout:A1', '{壞掉');
  assert.deepEqual(readPrefs(st, 'A1'), { mode: 'bento', order: {} });
  m.set('tbx-admin-layout:A1', JSON.stringify({ mode: 'hack', order: { 'x y': ['a'], conn: [1, 'ok'] } }));
  assert.deepEqual(readPrefs(st, 'A1'), { mode: 'bento', order: { conn: ['ok'] } });
});
