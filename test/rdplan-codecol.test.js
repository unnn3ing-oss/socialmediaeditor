// rdPlan 時間依據：先看右側（隔天欄）分鐘碼；沒有就用 A 欄時段＋日期欄，不借用別天欄位的分鐘碼
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'fixtures/rundown-gs-full.js'), 'utf8'), ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.rdPlan(...a)));

// 欄：0＝A、1＝舊日期欄（只剩別天留下的分鐘碼）、2＝P(1215)、3＝Q(1216，要寫的欄)、4＝R(1217，Q 的右側)
const W = 5, P = 2, Q = 3, R = 4;
const row = (a, c = {}) => { const r = Array(W).fill(''); r[0] = a; for (const [k, v] of Object.entries(c)) r[+k] = v; return r; };
function sheet() {
  return [
    row(''),
    row('少康粉'),
    row('0800', { [P]: '少康6', [Q]: '少康6' }),                                  // 2
    row('', { 1: '3', [P]: '246/圖文/台灣', [Q]: '1' }),                         // 3：Q 欄的 1 是 P 的分鐘碼
    row('', { 1: '4', [P]: '248/圖文/愛吃', [Q]: '2' }),                         // 4
    row('', { [P]: '熟文/瘦瘦針早', [Q]: '21' }),                                // 5
    row(''), row(''),                                                            // 6、7
    row('0900', { [P]: '少康上', [Q]: '少康上' })                                // 8
  ];
}

test('右側沒有分鐘碼：不借用別天欄位的碼，用 A 欄 0800＋日期欄，08:45 寫在標題下第一個可填格', () => {
  assert.deepEqual(plan(sheet(), Q, 'shaokang', '08:45', '4065797/圖文/雙座樹'), { status: 'write', row: 3, time: '08:45' });
});

test('右側有分鐘碼：以右側碼為準（08:20 接在 :10 後面）', () => {
  const V = sheet(); V[3][R] = '1'; V[3][Q] = '4065797/圖文/雙座樹'; V[4][R] = '3'; V[4][Q] = '4065799/圖文/x';
  assert.equal(plan(V, Q, 'shaokang', '08:20', '4065800/文字/梁傑').row, 4);
});
