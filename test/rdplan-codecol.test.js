// rdcore.js 的寫入規劃：時間依據（備註 → 右側分鐘碼 → A 欄時段＋日期欄）、不借用別天欄位的碼、蓋掉別天分鐘碼時把時間記成備註
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdread.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.rdPlan(...a)));

// 欄：0＝A、1＝舊日期欄（只剩別天留下的分鐘碼）、2＝P(1215)、3＝Q(1216，要寫的欄)、4＝R(1217，Q 的右側)
const W = 5, P = 2, Q = 3, R = 4;
const row = (a, c = {}) => { const r = Array(W).fill(''); r[0] = a; for (const [k, v] of Object.entries(c)) r[+k] = v; return r; };
function sheet() {   // 少康粉 0800 區塊（照使用者的試算表）：Q 欄的 1、2、21 是 P 欄稿子的分鐘碼
  return [
    row(''),
    row('少康粉'),
    row('0800', { [P]: '少康6', [Q]: '少康6' }),                                  // 2
    row('', { 1: '3', [P]: '246/圖文/台灣', [Q]: '1' }),                         // 3
    row('', { 1: '4', [P]: '248/圖文/愛吃', [Q]: '2' }),                         // 4
    row('', { [P]: '熟文/瘦瘦針早', [Q]: '21' }),                                // 5
    row(''), row(''),                                                            // 6、7
    row('0900', { [P]: '少康上', [Q]: '少康上' })                                // 8
  ];
}
const notes = () => sheet().map((r) => r.map(() => ''));

test('右側沒有分鐘碼：不借用別天欄位的碼（舊版會落到第 4 列），用 A 欄 0800＋日期欄寫在標題下第一個可填格', () => {
  const p = plan(sheet(), Q, 'shaokang', '08:45', 'x');
  assert.equal(p.status, 'write'); assert.equal(p.row, 3);
});

test('蓋掉 P 欄稿子的分鐘碼前，回傳 keep：把時間記成 P 稿子的備註（1＝:10 → 0810）', () => {
  assert.deepEqual(plan(sheet(), Q, 'shaokang', '08:10', 'x').keep, { row: 3, col: P, note: '0810' });
});

test('keep 不重複：左邊稿子已有時間備註、左邊沒有稿子、目標格不是碼，都不產生', () => {
  const N = notes(); N[3][P] = '0812';
  assert.equal(plan(sheet(), Q, 'shaokang', '08:10', 'x', N).keep, undefined);
  const V = sheet(); V[3][P] = '';
  assert.equal(plan(V, Q, 'shaokang', '08:10', 'x').keep, undefined);
  const V2 = sheet(); V2[3][Q] = '';
  assert.equal(plan(V2, Q, 'shaokang', '08:10', 'x').keep, undefined);
});

test('右側只有 1 個分鐘碼也算分鐘碼欄；右側有別天稿子就不算', () => {
  const V = sheet(); V[3][R] = '1'; V[3][Q] = '4065797/圖文/雙座樹';
  const blk = ctx.rdBlocks(V, ctx.rdFindSection(V, 'shaokang'))[0];
  assert.equal(ctx.rdCodeCol(V, blk, Q), R);
  V[4][R] = '4060000/文字/明天的稿';
  assert.equal(ctx.rdCodeCol(V, blk, Q), -1);
});

test('時間依據含備註：沒有碼的列，備註 0815 的稿子排在 08:20 之前', () => {
  const V = sheet(); V[3][Q] = '4065797/圖文/甲'; V[4][Q] = '4065798/圖文/乙'; V[3][R] = '4060000/文字/明天'; // 右側被占用 → 只能靠備註
  const N = notes(); N[3][Q] = '0815'; N[4][Q] = '0830';
  const p = plan(V, Q, 'shaokang', '08:20', 'x', N);
  assert.equal(p.row, 4, '08:20 接在 08:15 後面、08:30 前面（插在乙的位置）');
  assert.equal(p.status, 'insert');
});

// ---- 使用者案例：連續排兩筆（08:10、08:20），要落在 Q917／Q918（這裡是第 3、4 列），右邊補 1、2，P 欄稿子的時間留成備註 ----
function fakeSheet(V, N) {
  const cell = (r, c) => ({
    setValue(v) { V[r - 1][c - 1] = String(v); return this; },
    setNote(v) { N[r - 1][c - 1] = v; return this; }, getNote: () => N[r - 1][c - 1],
    getDisplayValue: () => V[r - 1][c - 1],
    setFontSize() { return this; }, setFontWeight() { return this; }, setFontColor() { return this; }, setFontFamily() { return this; }, setHorizontalAlignment() { return this; }
  });
  return { getDataRange: () => ({ getDisplayValues: () => V, getNotes: () => N }), getRange: cell, getMaxColumns: () => W };
}
test('rdAddOne：08:10、08:20 連續寫入 → 第 3、4 列，右邊補碼，P 欄稿子留備註', () => {
  const V = sheet(), N = notes(), sh = fakeSheet(V, N);
  const ss = { getSheetByName: () => sh };
  V[0][P] = '1215'; V[0][Q] = '1216'; V[0][R] = '1217';
  const a = ctx.rdAddOne(ss, ['2026/12'], { page: 'shaokang', date: '2026-12-16', time: '08:10', text: '4065797/圖文/雙座樹' });
  const b = ctx.rdAddOne(ss, ['2026/12'], { page: 'shaokang', date: '2026-12-16', time: '08:20', text: '4065800/文字/梁傑' });
  assert.equal(a.ok, true); assert.equal(b.ok, true);
  assert.equal(V[3][Q], '4065797/圖文/雙座樹'); assert.equal(V[3][R], '1');
  assert.equal(V[4][Q], '4065800/文字/梁傑'); assert.equal(V[4][R], '2');
  assert.equal(V[5][Q], '21', '沒被動到的碼還在');
  assert.equal(N[3][P], '0810'); assert.equal(N[4][P], '0820');
});

test('rdAddOne：時間不合法（25:00、08:75）直接回資料不完整', () => {
  const ss = { getSheetByName: () => null };
  for (const t of ['25:00', '08:75', '8:10']) assert.equal(ctx.rdAddOne(ss, ['2026/12'], { page: 'shaokang', date: '2026-12-16', time: t, text: 'x' }).error, '資料不完整');
});

test('0730 區塊（使用者案例）：右側只有 :50 一個碼，07:40 要插在 :50 那筆上面，不是排到它下面', () => {
  const V = [row(''), row('少康粉'), row('0730', { [P]: '少康5', [Q]: '少康5' }),
    row('', { [P]: '4065244/圖文/女生養生', [Q]: '4065811/文字/內湖陳屍', [R]: '5' }),
    row('', { [P]: '4065158/文字/天生互補' }), row(''), row('0800', { [P]: '少康6', [Q]: '少康6' })];
  const p = plan(V, Q, 'shaokang', '07:40', 'x');
  assert.deepEqual([p.status, p.row, p.shiftTo, p.code], ['insert', 3, 4, '4']);
});

test('doGet 回報版本，用來確認部署的是新版', () => {
  assert.match(String(ctx.RD_VERSION), /^\d{4}-\d{2}-\d{2}/);
});
