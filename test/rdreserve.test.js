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

test('已有稿子的時間不重複填；中間缺的時段插在它們之間，後面的稿子往下移', () => {
  const V = sheet();
  V[2][2] = '4050001/圖文/a'; V[2][3] = '0';
  V[3][2] = '4050002/文字/b'; V[3][3] = '1';   // 19:10
  const p = plan(V, 2, 'news', '19:00', '19:15');
  assert.deepEqual(codes(p), [[3, '-5'], [5, '15']]);
  assert.deepEqual(p.moves.map((m) => [m.from, m.to]), [[3, 4]]);
  assert.deepEqual([p.exists, p.full], [2, 0]);
});

test('蓋掉前一天分鐘碼時，左邊稿子已有時間備註就不重寫', () => {
  const V = sheet();
  V[2][1] = '4040000/圖文/x'; V[2][2] = '2';
  const N = V.map((r) => r.map(() => '')); N[2][1] = '1920';
  const p = plan(V, 2, 'news', '19:00', '19:05', N);
  assert.deepEqual(codes(p), [[2, '0'], [3, '-5']]);
  assert.deepEqual(p.notes, []);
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

// ---- 2026-12-26：蓋掉前一天留下的時間碼、已排的稿子依時間往下移 ----
const lay = (p) => ({ cells: codes(p), moves: p.moves.map((m) => [m.from, m.to]), codes: p.codes.map((c) => [c.row, c.code]), notes: p.notes.map((n) => [n.row, n.col, n.note]) });

test('今天欄是前一天的時間碼 → 直接蓋過去，不往下找；左邊稿子沒有時間備註就補上', () => {
  const V = sheet();
  ['3', '35', '4', '45', '5', '55'].forEach((c, i) => { V[11 + i][2] = c; });   // 1930 區塊（列 11 起）
  V[11][1] = '4059001/圖文/昨天';
  const p = plan(V, 2, 'news', '19:30', '19:55');
  assert.deepEqual(codes(p), [[11, '3'], [12, '35'], [13, '4'], [14, '45'], [15, '5'], [16, '55']]);
  assert.deepEqual(lay(p).notes, [[11, 1, '1930']]);
  assert.deepEqual([p.exists, p.full], [0, 0]);
});

test('已經有排好的稿子 → 前面的時段補佔位，稿子移到它的時間順序', () => {
  const V = sheet();
  V[2][2] = '4070976/圖文/日本'; V[2][3] = '25';   // 19:25 排在區塊第一列
  ['1', '15', '2', '25'].forEach((c, i) => { V[3 + i][2] = c; });
  const p = plan(V, 2, 'news', '19:00', '19:25');
  assert.deepEqual(lay(p).cells, [[2, '0'], [3, '-5'], [4, '1'], [5, '15'], [6, '2']]);
  assert.deepEqual(lay(p).moves, [[2, 7]]);
  assert.deepEqual(lay(p).codes, [[7, '25']]);
  assert.equal(p.exists, 1);
});

test('重按：佔位和稿子都在正確位置 → 什麼都不動', () => {
  const V = sheet();
  ['0', '-5', '1'].forEach((c, i) => { V[2 + i][2] = '/文字/'; V[2 + i][3] = c; });
  V[5][2] = '4070976/圖文/日本'; V[5][3] = '15';
  const p = plan(V, 2, 'news', '19:00', '19:15');
  assert.deepEqual([lay(p).cells, lay(p).moves, p.exists], [[], [], 4]);
});

test('區塊放不下：稿子一定保留，少填最晚的佔位', () => {
  const V = sheet(3);   // 1900 區塊只有 4 列
  V[2][2] = '4070976/圖文/日本'; V[2][3] = '25';
  const p = plan(V, 2, 'news', '19:00', '19:25');
  assert.deepEqual(lay(p).cells, [[2, '0'], [3, '-5'], [4, '1']]);
  assert.deepEqual(lay(p).moves, [[2, 5]]);
  assert.equal(p.full, 2);
});

test('寫入：先記備註、再搬稿子（moveTo 保留格式）、填佔位；分鐘碼是藍色粗體', () => {
  const ops = [];
  const rng = (r, c) => {
    const o = {
      setNote(v) { ops.push(['note', r, c, v]); return o; }, moveTo(t) { ops.push(['move', r, c, t.r, t.c]); return o; },
      setValue(v) { ops.push(['set', r, c, v]); return o; }, clearContent() { ops.push(['clear', r, c]); return o; },
      setFontSize() { return o; }, setFontWeight(v) { ops.push(['weight', r, c, v]); return o; },
      setFontColor(v) { ops.push(['color', r, c, v]); return o; }, setHorizontalAlignment() { return o; }, r, c
    };
    return o;
  };
  const V = sheet();
  V[2][2] = '4070976/圖文/日本'; V[2][3] = '25';
  ['1', '15', '2', '25'].forEach((c, i) => { V[3 + i][2] = c; });
  V[3][1] = '4059001/圖文/昨天';
  ctx.rdReserveApply({ getRange: rng }, ctx.rdReservePlan(V, 2, 'news', '19:00', '19:25'));
  assert.deepEqual(ops[0], ['note', 4, 2, '1910']);
  assert.deepEqual(ops[1], ['move', 3, 3, 8, 3]);
  assert.ok(ops.some((o) => o[0] === 'color' && o[2] === 4 && o[3] === '#3c78d8'), '分鐘碼藍色');
  assert.ok(ops.some((o) => o[0] === 'weight' && o[2] === 4 && o[3] === 'bold'));
  assert.deepEqual(ops.filter((o) => o[0] === 'set' && o[1] === 8), [['set', 8, 4, '25']], '搬走的稿子分鐘碼跟著寫');
});
