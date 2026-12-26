// Apps Script 補丁 docs/rundown-gs/rdslot.js：草稿／多文填預留格
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdslot.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
const plan = (...a) => ctx.rdSlotPlan(...a);

// 欄：0＝A，1＝今天（1119），2～9＝右邊；10＝超過 8 欄
const W = 11;
const row = (a, cells = {}) => { const r = Array(W).fill(''); r[0] = a; for (const [k, v] of Object.entries(cells)) r[+k] = v; return r; };
function sheet() {
  return [
    row('', { 1: '1119', 2: '1120' }),                                   // 0 日期列
    row('主粉'),                                                          // 1
    row('0800', { 1: '4041/圖文/a', 6: '純影已上傳', 7: '草稿內', 8: '排2359', 9: '多文內', 10: '純影已上傳' }),   // 2 區塊開頭
    row('0810', { 1: '4042359/文字/b', 6: '純影/x', 7: '網新/', 8: 'reels/', 9: '純影/y', 10: '純影/' }),          // 3
    row('0820', { 6: '純影/', 7: '純影/', 8: 'Reels/', 9: '純影/', 10: '純影/' }),                               // 4
    row('0830', { 6: '純影 /', 9: '純影/' }),                                                                    // 5
    row(''),                                                              // 6
    row('0900', { 6: '純影已上傳', 9: '多文' }),                           // 7 下一個區塊
    row('0910', { 6: '純影/', 9: '純影/' }),                              // 8
    row('少康粉'),                                                        // 9
    row('0800', { 4: '草稿內', 5: '多文內' }),                             // 10
    row('0810', { 4: '網新/', 5: '純影/z' }),                              // 11
    row('0820', { 4: '網新/', 5: '純影/' })                                // 12
  ];
}

test('橫式草稿：純影已上傳下面第一格「純影/」（跳過已填的）', () => {
  assert.deepEqual({ ...plan(sheet(), 1, 'news', '08:15', 'draft', 'video') }, { row: 4, col: 6 });
});

test('純影已上傳滿了 → 草稿內的「網新/」也可以覆蓋', () => {
  const V = sheet(); V[4][6] = '純影/q'; V[5][6] = '純影/r';
  assert.deepEqual({ ...plan(V, 1, 'news', '08:15', 'draft', 'video') }, { row: 3, col: 7 });
});

test('Reels 草稿：標記含 2359 的欄，reels/ 不分大小寫；內容裡的 4042359 不算標記', () => {
  assert.deepEqual({ ...plan(sheet(), 1, 'news', '08:15', 'draft', 'reel') }, { row: 3, col: 8 });
  const V = sheet(); V[3][8] = 'Reels/a';
  assert.deepEqual({ ...plan(V, 1, 'news', '08:15', 'draft', 'reel') }, { row: 4, col: 8 });
  assert.equal(ctx.rdslMarker('4042359/文字/b'), '');
  assert.equal(ctx.rdslMarker('排2359'), 'reel');
});

test('從現在所在的區塊開始找：09:05 先找 0900 區塊', () => {
  assert.deepEqual({ ...plan(sheet(), 1, 'news', '09:05', 'draft', 'video') }, { row: 8, col: 6 });
});

test('目前區塊沒有空位 → 找相近的區塊', () => {
  const V = sheet(); V[8][6] = '純影/full';
  // 0900 區塊滿了 → 往前到 0800 區塊
  assert.deepEqual({ ...plan(V, 1, 'news', '09:05', 'draft', 'video') }, { row: 4, col: 6 });
});

test('多文：多文內欄最後一格有內容的下面第一格「純影/」', () => {
  // 欄 9：純影/y（有內容）→ 純影/（空）→ 純影/（空）
  assert.deepEqual({ ...plan(sheet(), 1, 'news', '08:15', 'cross', 'video') }, { row: 4, col: 9 });
  const V = sheet(); V[4][9] = ''; V[5][9] = '純影/';   // 中間空一格，仍找有內容之後的第一個 純影/
  assert.deepEqual({ ...plan(V, 1, 'news', '08:15', 'cross', 'video') }, { row: 5, col: 9 });
});

test('多文沒有預留格：不退回其他欄，接著寫在多文欄內容下面；貼近下一個時段先插一列', () => {
  const V = sheet(); V[4][9] = '純影/a'; V[5][9] = '純影/b'; V[8][9] = '純影/c';
  assert.deepEqual({ ...plan(V, 1, 'news', '08:15', 'cross', 'video') }, { row: 6, col: 9, gapAfter: 6 });
});

test('優先欄都沒預留格 → 有標記欄就接著寫／換欄，不去用沒標記欄的「純影/」，也不碰多文欄', () => {
  const V = sheet();
  V[4][6] = '純影/a'; V[5][6] = '純影/b'; V[3][7] = '網新/x'; V[4][7] = '純影/c'; V[8][6] = '純影/d';
  V[3][3] = '純影/';   // 沒標記的欄：有標記欄時不再用（改照欄滿換欄的規則）
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 7, header: { row: 2, col: 7, text: '純影已上傳', from: 6, slots: 3 }, insertCells: { from: 2, to: 6, col: 7 } });
  V[3][3] = '';
  // 多文欄（9）和第 10 欄（超過 8 欄）都有空的 純影/，不能用 → 在純影已上傳欄右邊加一欄
  assert.equal(jp(V, 1, 'news', '08:15', 'draft', 'video').col, 7);
});

test('依粉專區段：少康粉的草稿內收網新/', () => {
  assert.deepEqual({ ...plan(sheet(), 1, 'shaokang', '08:15', 'draft', 'video') }, { row: 11, col: 4 });
  assert.deepEqual({ ...plan(sheet(), 1, 'shaokang', '08:15', 'cross', 'video') }, { row: 12, col: 5 });
});

// ---- 放待排 2359（slot q2359）：今天欄右邊第 3～10 欄、藍色粗體 2359 標記下第一個 reels/、±2 小時由近到遠 ----
const BLUE = '#3c78d8';
function qsheet() {
  // 欄：0＝A，1＝今天，2～11＝右邊 1～10，12＝右邊 11（超出）
  const w = 13, mk = (a, cells = {}) => { const r = Array(w).fill(''); r[0] = a; for (const [k, v] of Object.entries(cells)) r[+k] = v; return r; };
  const V = [
    mk('', { 1: '1124' }),
    mk('主粉'),
    mk('1000', { 3: '2359', 5: '排2359', 12: '2359' }),   // 2：col 3＝右邊第 2 欄（不在範圍）、col 5＝第 4 欄
    mk('1010', { 3: 'reels/', 5: 'reels/學生揮刀', 12: 'reels/' }),
    mk('1020', { 5: 'reels/' }),
    mk(''),
    mk('1200', { 6: '2359' }),                              // 6：中午區塊
    mk('1210', { 6: 'reels/' }),
    mk(''),
    mk('1500', { 6: '2359' }),                              // 9：超過 2 小時
    mk('1510', { 6: 'reels/' })
  ];
  const F = V.map((r) => r.map(() => '#000000')), Wt = V.map((r) => r.map(() => 'normal'));
  for (const [r, c] of [[2, 3], [2, 5], [2, 12], [6, 6], [9, 6]]) { F[r][c] = BLUE; Wt[r][c] = 'bold'; }
  return { V, F, Wt };
}
const qplan = (s, hhmm) => ({ ...ctx.rdQ2359Plan(s.V, s.F, s.Wt, 1, 'news', hhmm) });

test('放待排 2359：最接近的區塊、右邊第 3～10 欄的藍色粗體 2359 下第一個空 reels/', () => {
  const s = qsheet();
  assert.deepEqual(qplan(s, '10:05'), { row: 4, col: 5 }, '跳過已填的 reels/學生揮刀；右邊第 2 欄與第 11 欄不算');
  assert.deepEqual(qplan(s, '11:50'), { row: 7, col: 6 }, '12:00 比 10:00 近');
});

test('放待排 2359：不是藍色或不是粗體的 2359 不算；最近區塊滿了找 2 小時內其他區塊', () => {
  const s = qsheet(); s.Wt[6][6] = 'normal';
  assert.deepEqual(qplan(s, '11:50'), { row: 4, col: 5 }, '中午的 2359 不是粗體 → 找 10:00');
  const s2 = qsheet(); s2.F[6][6] = '#38761d';
  assert.deepEqual(qplan(s2, '11:50'), { row: 4, col: 5 });
  const s3 = qsheet(); s3.V[4][5] = 'Reels/x';
  assert.deepEqual(qplan(s3, '10:05'), { row: 7, col: 6 }, '10:00 滿了 → 12:00（2 小時內）');
  s3.V[7][6] = 'Reels/y';
  assert.ok(!qplan(s3, '10:05').error, '範圍內的標記都沒預留格了 → 接著寫（不再失敗）');
  assert.ok(qplan(s3, '10:05').row > 0);
  const none = qsheet(); for (const r of [2, 6]) none.Wt[r][5] = none.Wt[r][6] = 'normal';
  assert.match(qplan(none, '10:05').error, /2 小時內找不到/, '範圍內完全沒有藍色粗體 2359 → 仍失敗');
});

test('放待排 2359：超過 2 小時的區塊不找', () => {
  const s = qsheet();
  assert.deepEqual(qplan(s, '15:30'), { row: 10, col: 6 });
  s.V[10][6] = 'Reels/y';
  const r = qplan(s, '15:30');
  assert.equal(r.col, 6, '15:00 區塊的標記欄滿了預留格 → 往下接著寫，不跑去 12:00（差 3.5 小時）');
  assert.ok(r.row > 10 || r.row === 10 || r.row >= 9);
});


// ---- 欄滿自動換欄（每欄內容最多 15 格，標題不算）----
// 欄 3＝草稿內（標題在 2 列）；區塊 0800 的列 2～19（標題＋17 格空間），0900 在列 20
const jp = (...a) => JSON.parse(JSON.stringify(plan(...a)));
function bigSheet(fillA, extra = {}) {
  const V = [row('', { 1: '1119' }), row('主粉'), row('0800', { 3: '草稿內' })];
  for (let i = 1; i <= 17; i++) V.push(row('', { 3: i <= fillA ? '純影/s' + i : '' }));
  V.push(row('0900', { 3: '草稿內' }), row('0910'));
  for (const [k, v] of Object.entries(extra)) { const [r, c] = k.split(',').map(Number); V[r][c] = v; }
  return V;
}
const HDR = { row: 2, col: 4, text: '草稿內', from: 3 };

test('欄內容 < 15：接著寫在內容下面第一個空白格', () => {
  assert.deepEqual(jp(bigSheet(14), 1, 'news', '08:15', 'draft', 'video'), { row: 17, col: 3 });
});

test('欄內容滿 15：換到右邊欄，第一格寫同樣的標題，內容從標題下一格開始（直接覆蓋預留格）', () => {
  assert.deepEqual(jp(bigSheet(15), 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 4, header: HDR });
  const V = bigSheet(15, { '3,4': '純影/', '4,4': '網新/' });   // 右邊欄只有預留格 → 直接覆蓋
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 4, header: HDR });
});

test('右邊欄有別的內容 → 只在這個區塊的列範圍把該欄起往右推（insertCells），再寫標題與內容', () => {
  const V = bigSheet(15, { '5,4': '別天稿' });
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 4, header: HDR, insertCells: { from: 2, to: 19, col: 4 } });
});

test('先前換出來的同標題欄還沒滿 → 接著填；也滿了再往右換', () => {
  const V = bigSheet(15);
  V[2][4] = '草稿內'; for (let i = 3; i <= 5; i++) V[i][4] = '純影/n' + i;
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 6, col: 4 });
  for (let i = 6; i <= 17; i++) V[i][4] = '純影/n' + i;   // 這欄也滿 15 格
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 5, header: { ...HDR, col: 5 } });
});

test('寫在區塊最後一列（貼近下一個時段）→ 加 gapAfter，先插一整列；沒有空間 → 插 2 列', () => {
  const V = bigSheet(0); for (let i = 3; i <= 18; i++) V[i][3] = '4041/x' + i;   // 區塊 0800 只剩最後一列（19）空白；內容已是 16 格 → 這欄算滿
  // 內容 > 15 視為滿，往右換欄
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 4, header: HDR });
  const V2 = bigSheet(0); for (let i = 3; i <= 16; i++) V2[i][3] = '4041/x' + i; V2[17][3] = '4041/y'; V2[18][3] = '';   // 15 格內容 → 滿
  assert.equal(jp(V2, 1, 'news', '08:15', 'draft', 'video').col, 4);
  const V3 = bigSheet(0); for (let i = 3; i <= 17; i++) V3[i][3] = i % 2 ? '4041/a' : '';   // 8 格內容，其餘空白
  const last = jp(V3, 1, 'news', '08:15', 'draft', 'video');
  assert.equal(last.col, 3); assert.equal(last.gapAfter, undefined);
});

test('rdslOverflow：區塊每格都有字、內容不到 15 → 在區塊最後一列下面插 2 列，寫第 1 列', () => {
  const V = [row('', { 1: '1119' }), row('主粉'), row('0800', { 3: '草稿內' }), row('', { 3: '4041/a' }), row('0900')];
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 4, col: 3, insertRows: { after: 3, n: 2 } });
});

test('rdSlotAdd（假試算表）：欄滿換欄的寫入順序＝插整列 → 插儲存格 → 標題（沿用格式）→ 內容置中', () => {
  const V = bigSheet(15, { '5,4': '別天稿' }); V[0][2] = '';
  const ops = [];
  const rng = (r, c, h = 1, w = 1) => ({
    setValue(v) { ops.push(['set', r, c, v]); return this; }, setHorizontalAlignment() { return this; },
    copyTo(t, what) { ops.push(['fmt', r, c, 'to']); return this; }, insertCells(d) { ops.push(['insCells', r, c, h, d]); return this; }
  });
  const sh = {
    getDataRange: () => ({ getDisplayValues: () => V, getFontColors: () => V.map((x) => x.map(() => '#000')), getFontWeights: () => V.map((x) => x.map(() => 'normal')) }),
    getRange: rng, getMaxColumns: () => 20, insertRowsAfter: (a, n) => ops.push(['insRows', a, n]), insertColumnsAfter: () => ops.push(['insCols'])
  };
  const ctx = vm.createContext({});
  for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdslot.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
  ctx.SpreadsheetApp = { Dimension: { COLUMNS: 'COLUMNS' }, CopyPasteType: { PASTE_FORMAT: 'F' } };
  V[1][0] = '主粉'; V[0][1] = '1214';
  const res = ctx.rdSlotAdd({ getSheetByName: () => sh }, ['2026/12'], { page: 'news', date: '2026-12-14', time: '08:15', text: '純影/新片', slot: 'draft', kind: 'video' });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(JSON.parse(JSON.stringify(ops)), [['insCells', 3, 5, 18, 'COLUMNS'], ['fmt', 3, 4, 'to'], ['set', 3, 5, '草稿內'], ['set', 4, 5, '純影/新片']]);
});

// ---- 2359／網新 清單（唯讀）：標記下「已填 SLUG」的格子，依時段由早到晚 ----
const L = (s) => JSON.parse(JSON.stringify(ctx.rdQ2359ListPlan(s.V, s.F, s.Wt, 1, 'news')));
test('清單：只收已填 SLUG 的格子，預留格（reels/）不列；沒有已填格子的區塊不列', () => {
  const s = qsheet();
  const r = L(s);
  assert.deepEqual(r.blocks, [{ t: '10:00', items: [{ text: 'reels/學生揮刀' }] }], '右邊第 2、11 欄的標記不算；12:00、15:00 只有預留格 → 不列');
});

test('清單：「網新已上傳」也是標記欄（不限顏色），收網新/SLUG；遇到別的標記就停', () => {
  const s = qsheet();
  s.V[6][7] = '網新已上傳'; s.V[7][7] = '網新/長片'; s.V[8][7] = '網新/';   // 12:00 區塊：row 6～8 同欄
  // 同一欄 reels 之後接另一個標記：標記之後的格子不算 2359
    s.V[2][6] = '2359'; s.F[2][6] = '#3c78d8'; s.Wt[2][6] = 'bold'; s.V[3][6] = 'reels/A'; s.V[4][6] = '草稿內'; s.V[5][6] = 'reels/不收';
  const r = L(s);
  assert.deepEqual(r.blocks.map((b) => [b.t, b.items.map((i) => i.text)]), [['10:00', ['reels/學生揮刀', 'reels/A']], ['12:00', ['網新/長片']]]);
});

test('清單：不是藍色粗體的 2359 不算；找不到區段回 error', () => {
  const s = qsheet(); s.Wt[2][5] = 'normal';
  assert.deepEqual(L(s).blocks, []);
  assert.match(ctx.rdQ2359ListPlan(s.V, s.F, s.Wt, 1, 'intl').error, /找不到/);
});

// ---- 2026-12-25 純影已上傳：預留格用完往右接，不寫到欄位下面 ----
// 4 欄「純影已上傳」，各預留 12 格（列 3～14），下面是沒格式的空列
function fourCols(filled, extra = {}) {
  const V = [row('', { 1: '1225' }), row('主粉'), row('0800', { 2: '純影已上傳', 3: '純影已上傳', 4: '純影已上傳', 5: '純影已上傳' })];
  for (let i = 1; i <= 17; i++) V.push(row('', i <= 12 ? Object.fromEntries(filled.map((n, k) => [k + 2, i <= n ? '純影/s' + i : '純影/'])) : {}));
  V.push(row('0900'));
  for (const [k, v] of Object.entries(extra)) { const [r, c] = k.split(',').map(Number); V[r][c] = v; }
  return V;
}

test('純影：左邊欄預留格用完 → 接到右邊欄的預留格，不寫到下面', () => {
  assert.deepEqual(jp(fourCols([12, 12, 12, 6]), 1, 'news', '08:15', 'draft', 'video'), { row: 9, col: 5 });
});

test('純影：右邊的同標題欄超過第 8 欄，照樣接過去', () => {
  const V = fourCols([12, 12, 12, 6]);
  for (const r of V) r.splice(2, 0, '', '', '', '', '');   // 四欄往右移到第 7～10 欄
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 9, col: 10 });
});

test('純影：每欄預留格都用完 → 右邊加一欄（同標題＋同數量預留格）', () => {
  const V = fourCols([12, 12, 12, 12]);
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'draft', 'video'), { row: 3, col: 6, header: { row: 2, col: 6, text: '純影已上傳', from: 5, slots: 12 } });
});

test('rdSlotAdd：加新欄時寫標題、這則稿子、其餘預留格，格式沿用左欄', () => {
  const V = fourCols([12, 12, 12, 12]);
  const ops = [];
  const rng = (r, c) => ({
    setValue(v) { ops.push(['set', r, c, v]); return this; }, setHorizontalAlignment() { return this; },
    copyTo(t) { ops.push(['fmt', r, c]); return this; }, insertCells() { ops.push(['insCells']); return this; }
  });
  const sh = { getDataRange: () => ({ getDisplayValues: () => V }), getRange: rng, getMaxColumns: () => 20, insertRowsAfter: () => ops.push(['insRows']), insertColumnsAfter: () => ops.push(['insCols']) };
  const c2 = vm.createContext({ SpreadsheetApp: { Dimension: {}, CopyPasteType: {} } });
  for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdslot.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), c2);
  const res = c2.rdSlotAdd({ getSheetByName: () => sh }, ['2026/12'], { page: 'news', date: '2026-12-25', time: '08:15', text: '純影/新片', slot: 'draft', kind: 'video' });
  assert.equal(res.ok, true, JSON.stringify(res));
  const sets = JSON.parse(JSON.stringify(ops.filter((o) => o[0] === 'set')));
  assert.deepEqual(sets.slice(0, 2), [['set', 3, 7, '純影已上傳'], ['set', 4, 7, '純影/']]);
  assert.equal(sets.filter((o) => o[3] === '純影/').length, 12, '鋪 12 格預留');
  assert.deepEqual(sets.at(-1), ['set', 4, 7, '純影/新片'], '這則寫在第一格');
  assert.ok(!ops.some((o) => o[0] === 'insRows' || o[0] === 'insCells'), '右邊是空欄，不推格子');
});

// ---- 草稿只填「現在前後 3 小時內、最接近」的時段（2026-12-26）----
const spanSheet = (blocks) => [row('', { 1: '1119' }), row('主粉'), ...blocks.flatMap(([t, cell]) => [row(t, { 6: '草稿內' }), row('', { 6: cell })])];

test('草稿：取時間最接近的時段（不是固定先取目前所在區塊）', () => {
  const V = spanSheet([['0800', '純影/'], ['1000', '純影/']]);   // 列 2/3、4/5
  assert.deepEqual({ ...plan(V, 1, 'news', '09:50', 'draft', 'video') }, { row: 5, col: 6 });
});

test('草稿：超過 3 小時的預留格不填，改寫在 3 小時內最近的時段', () => {
  const V = spanSheet([['0600', '純影/'], ['1000', '純影/a'], ['1900', '純影/']]);   // 目前 10:05，只有 0600／1900 還有預留格
  const p = plan(V, 1, 'news', '10:05', 'draft', 'video');
  assert.ok(p.row === 6 || p.insertRows?.after === 5, JSON.stringify(p));   // 寫在 1000 區塊（列 4～5 之後）
});

test('草稿：剛好 3 小時算在內；整天只有更遠的標記欄就回報失敗', () => {
  assert.deepEqual({ ...plan(spanSheet([['0700', '純影/']]), 1, 'news', '10:00', 'draft', 'video') }, { row: 3, col: 6 });
  assert.match(plan(spanSheet([['0700', '純影/']]), 1, 'news', '10:01', 'draft', 'video').error, /前後 3 小時內/);
});
