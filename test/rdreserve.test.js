// Apps Script docs/rundown-gs/rdreserve.js：值班粉專 RD 預留佔位
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
for (const f of ['rdcore.js', 'rdread.js', 'rdreserve.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/rundown-gs', f), 'utf8'), ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.rdReservePlan(...a)));

// 欄：0＝A、1＝前一天、2＝今天、3＝明天
const row = (a = '', prev = '', today = '', next = '') => [a, prev, today, next];
function sheet(extra = 8) {
  const V = [row('', '1224', '1225', '1226'), row('主粉'), row('1900')];
  for (let i = 0; i < extra; i++) V.push(row());
  V.push(row('1930'));
  for (let i = 0; i < extra; i++) V.push(row());
  V.push(row('少康粉'), row('1900'));
  return V;
}
const codes = (p) => p.cells.map((c) => [c.row, c.code]);

test('每 5 分鐘一格，右欄分鐘碼 0、-5、1、15…', () => {
  const p = plan(sheet(), 2, 'news', '19:00', '19:35');
  assert.deepEqual(codes(p), [[2, '0'], [3, '-5'], [4, '1'], [5, '15'], [6, '2'], [7, '25'], [11, '3'], [12, '35']]);
  assert.ok(p.cells.every((c) => c.col === 2));
  assert.deepEqual([p.exists, p.full, p.blocked], [0, 0, 0]);
});

test('重按不重複：填過的時間跳過', () => {
  const V = sheet();
  for (const c of plan(V, 2, 'news', '19:00', '19:25').cells) { V[c.row][2] = '/文字/'; V[c.row][3] = c.code; }
  const p = plan(V, 2, 'news', '19:00', '19:25');
  assert.deepEqual([p.cells.length, p.exists], [0, 6]);
});

test('已有稿子的時間跳過，不覆蓋、不下推，順序維持', () => {
  const V = sheet();
  V[2][2] = '4050001/圖文/a'; V[2][3] = '0';
  V[3][2] = '4050002/文字/b'; V[3][3] = '1';   // 19:10
  const p = plan(V, 2, 'news', '19:00', '19:15');
  assert.deepEqual(codes(p), [[4, '15']]);   // 19:05 前後都有稿、沒有中間空格 → full
  assert.deepEqual([p.exists, p.full], [2, 1]);
});

test('今天欄裡左欄稿子的分鐘碼保留不動', () => {
  const V = sheet();
  V[2][1] = '4040000/圖文/x'; V[2][2] = '2';
  const p = plan(V, 2, 'news', '19:00', '19:05');
  assert.deepEqual(codes(p), [[3, '0'], [4, '-5']]);
});

test('右欄是別天稿子：整個區塊不填', () => {
  const V = sheet();
  V[4][3] = '4060000/圖文/明天';
  const p = plan(V, 2, 'news', '19:00', '19:35');
  assert.equal(p.blocked, 6);
  assert.deepEqual(codes(p), [[11, '3'], [12, '35']]);
});

test('空格不足記 full、不超出區塊；沒有時段也記 full', () => {
  const p = plan(sheet(2), 2, 'news', '19:00', '19:25');
  assert.deepEqual([p.cells.length, p.full], [3, 3]);
  assert.equal(plan(sheet(), 2, 'news', '08:00', '08:10').full, 3);
  assert.match(plan(sheet(), 2, 'ent', '19:00', '19:05').error, /娛樂粉/);
});
