// ui/rollnum.js 的純函式 diffDigits：只捲有變的位數，方向看大小
const test = require('node:test');
const assert = require('node:assert/strict');

test('diffDigits：變大往上、只標有變的位數（由右對齊，逗號不算）', async () => {
  const { diffDigits } = await import('../ui/rollnum.js');
  const r = diffDigits('1,234', '1,239');
  assert.equal(r.dir, 'up');
  assert.deepEqual(r.cells.map((c) => c.old), ['', '', '', '', '4']);
  const carry = diffDigits('1,299', '1,301');
  assert.deepEqual(carry.cells.map((c) => c.old), ['', '', '2', '9', '9']);
});

test('diffDigits：變小往下；沒變、無數字回空方向', async () => {
  const { diffDigits } = await import('../ui/rollnum.js');
  assert.equal(diffDigits('500', '480').dir, 'down');
  assert.equal(diffDigits('500', '500').dir, '');
  assert.equal(diffDigits('—', '12').dir, '', '舊的不是數字不動畫');
  assert.equal(diffDigits('12', '—').dir, '');
});

test('diffDigits：位數變多時新位數從 0 捲出來；前綴文字（約、~）不影響', async () => {
  const { diffDigits } = await import('../ui/rollnum.js');
  const r = diffDigits('999', '1,000');
  assert.equal(r.dir, 'up');
  assert.deepEqual(r.cells.map((c) => c.ch).join(''), '1,000');
  assert.equal(r.cells[0].old, '0');
  const p = diffDigits('約 1,200', '約 1,250');
  assert.deepEqual(p.cells.map((c) => c.old), ['', '', '', '', '', '0', '']);
});
