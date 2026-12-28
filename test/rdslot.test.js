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

test('依粉專區段：少康粉的草稿內收網新/', () => {
  assert.deepEqual({ ...plan(sheet(), 1, 'shaokang', '08:15', 'draft', 'video') }, { row: 11, col: 4 });
  assert.deepEqual({ ...plan(sheet(), 1, 'shaokang', '08:15', 'cross', 'video') }, { row: 12, col: 5 });
});

// ---- 清單測試用的版面（藍色粗體 2359 標記）----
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

// ---- 多文：欄滿自動換欄（每欄內容最多 15 格，標題不算）----
// 欄 3＝多文內（標題在 2 列）；區塊 0800 的列 2～19（標題＋17 格空間），0900 在列 20
const jp = (...a) => JSON.parse(JSON.stringify(plan(...a)));
function bigSheet(fillA, extra = {}) {
  const V = [row('', { 1: '1119' }), row('主粉'), row('0800', { 3: '多文內' })];
  for (let i = 1; i <= 17; i++) V.push(row('', { 3: i <= fillA ? '純影/s' + i : '' }));
  V.push(row('0900', { 3: '多文內' }), row('0910'));
  for (const [k, v] of Object.entries(extra)) { const [r, c] = k.split(',').map(Number); V[r][c] = v; }
  return V;
}
const HDR = { row: 2, col: 4, text: '多文內', from: 3 };

test('欄內容 < 15：接著寫在內容下面第一個空白格', () => {
  assert.deepEqual(jp(bigSheet(14), 1, 'news', '08:15', 'cross', 'video'), { row: 17, col: 3 });
});

test('欄內容滿 15：換到右邊欄，第一格寫同樣的標題，內容從標題下一格開始（直接覆蓋預留格）', () => {
  assert.deepEqual(jp(bigSheet(15), 1, 'news', '08:15', 'cross', 'video'), { row: 3, col: 4, header: HDR });
  const V = bigSheet(15, { '3,4': '純影/', '4,4': '網新/' });   // 右邊欄只有預留格 → 直接覆蓋
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 3, col: 4, header: HDR });
});

test('右邊欄有別的內容 → 只在這個區塊的列範圍把該欄起往右推（insertCells），再寫標題與內容', () => {
  const V = bigSheet(15, { '5,4': '別天稿' });
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 3, col: 4, header: HDR, insertCells: { from: 2, to: 19, col: 4 } });
});

test('先前換出來的同標題欄還沒滿 → 接著填；也滿了再往右換', () => {
  const V = bigSheet(15);
  V[2][4] = '多文內'; for (let i = 3; i <= 5; i++) V[i][4] = '純影/n' + i;
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 6, col: 4 });
  for (let i = 6; i <= 17; i++) V[i][4] = '純影/n' + i;   // 這欄也滿 15 格
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 3, col: 5, header: { ...HDR, col: 5 } });
});

test('寫在區塊最後一列（貼近下一個時段）→ 加 gapAfter，先插一整列；沒有空間 → 插 2 列', () => {
  const V = bigSheet(0); for (let i = 3; i <= 18; i++) V[i][3] = '4041/x' + i;   // 區塊 0800 只剩最後一列（19）空白；內容已是 16 格 → 這欄算滿
  // 內容 > 15 視為滿，往右換欄
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 3, col: 4, header: HDR });
  const V2 = bigSheet(0); for (let i = 3; i <= 16; i++) V2[i][3] = '4041/x' + i; V2[17][3] = '4041/y'; V2[18][3] = '';   // 15 格內容 → 滿
  assert.equal(jp(V2, 1, 'news', '08:15', 'cross', 'video').col, 4);
  const V3 = bigSheet(0); for (let i = 3; i <= 17; i++) V3[i][3] = i % 2 ? '4041/a' : '';   // 8 格內容，其餘空白
  const last = jp(V3, 1, 'news', '08:15', 'cross', 'video');
  assert.equal(last.col, 3); assert.equal(last.gapAfter, undefined);
});

test('rdslOverflow：區塊每格都有字、內容不到 15 → 在區塊最後一列下面插 2 列，寫第 1 列', () => {
  const V = [row('', { 1: '1119' }), row('主粉'), row('0800', { 3: '多文內' }), row('', { 3: '4041/a' }), row('0900')];
  assert.deepEqual(jp(V, 1, 'news', '08:15', 'cross', 'video'), { row: 4, col: 3, insertRows: { after: 3, n: 2 } });
});

test('rdSlotAdd（假試算表）：欄滿換欄的寫入順序＝插整列 → 插儲存格 → 標題（沿用格式）→ 內容置中', () => {
  const V = bigSheet(15, { '5,4': '別天稿' }); V[0][2] = '';
  const ops = [], fonts = [];
  const rng = (r, c, h = 1, w = 1) => ({
    setValue(v) { ops.push(['set', r, c, v]); return this; }, setHorizontalAlignment() { return this; },
    setFontSize(v) { fonts.push([r, c, 'size', v]); return this; }, setFontFamily(v) { fonts.push([r, c, 'family', v]); return this; },
    setFontWeight(v) { fonts.push([r, c, 'weight', v]); return this; }, setFontColor(v) { fonts.push([r, c, 'color', v]); return this; },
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
  const res = ctx.rdSlotAdd({ getSheetByName: () => sh }, ['2026/12'], { page: 'news', date: '2026-12-14', time: '08:15', text: '純影/新片', slot: 'cross', kind: 'video' });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(JSON.parse(JSON.stringify(ops)), [['insCells', 3, 5, 18, 'COLUMNS'], ['fmt', 3, 4, 'to'], ['set', 3, 5, '多文內'], ['set', 4, 5, '純影/新片']]);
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

// ---- 2026-12-26.2：以「標題區」為單位（標題不必切齊 A 欄時間），每欄 12 格，滿了在右邊開欄 ----
// 欄 1＝今天；3～6＝純影已上傳；7＝排2359。標題列在 1900 時段的上一列。
const TIMES = ['1900', '1910', '1920', '1930', '1945'];
function live(fill = [12, 12, 12, 4], { reels = 0 } = {}) {
  const r = (a, c = {}) => { const l = Array(10).fill(''); l[0] = a; for (const k in c) l[+k] = c[k]; return l; };
  const V = [r('', { 1: '1226' }), r('主粉'), r('1800'), r('', { 3: '純影已上傳', 4: '純影已上傳', 5: '純影已上傳', 6: '純影已上傳', 7: '排2359' })];
  for (let i = 0; i < 12; i++) {
    const c = {};
    fill.forEach((n, k) => { c[3 + k] = i < n ? '純影/舊' : '純影/'; });
    c[7] = i < 6 ? (i < reels ? 'reels/舊' : 'reels/') : i === 6 ? '網新已上傳' : '網新/';
    V.push(r(TIMES[i] || '', c));   // 列 4～15
  }
  V.push(r(''));
  return V;
}
const at = (V, hhmm, kind = 'video') => JSON.parse(JSON.stringify(plan(V, 1, 'news', hhmm, 'draft', kind)));

test('標題區：標題在上一個時段也讀得到，填最左邊有空位的欄、不插列（實際回報的版面）', () => {
  assert.deepEqual(at(live(), '19:05'), { row: 8, col: 6 });
  assert.deepEqual(at(live([12, 3, 12, 4]), '19:05'), { row: 7, col: 4 });
});

test('標題區：範圍＝現在往前 2 小時到 23:30；超出就不寫', () => {
  assert.deepEqual(at(live(), '21:45'), { row: 8, col: 6 });            // 過去剛好 2 小時
  assert.match(at(live(), '21:46').error, /過去 2 小時到 23:30/);       // 超過 2 小時、後面沒有
  assert.deepEqual(at(live(), '08:00'), { row: 8, col: 6 });            // 過去沒有 → 往後到 23:30 內
});

// 兩個預放區：標題列 3（1900～1945）與列 17（下面指定的時段）
function two(lateTime) {
  const V = live([12, 3, 12, 4]);
  const r = (a, c = {}) => { const l = Array(10).fill(''); l[0] = a; for (const k in c) l[+k] = c[k]; return l; };
  V.push(r('', { 3: '純影已上傳' }), r(lateTime, { 3: '純影/' }));
  return V;
}
test('標題區：過去 2 小時內有就用最近的過去區，即使後面的區更近', () => {
  assert.deepEqual(at(two('2200'), '21:30'), { row: 7, col: 4 });   // 過去區差 105 分，後面區只差 30 分
});
test('標題區：過去 2 小時內沒有才往後找最近的一區；23:30 以後的不算', () => {
  assert.deepEqual(at(two('2300'), '21:46'), { row: 18, col: 3 });
  assert.deepEqual(at(two('2330'), '21:46'), { row: 18, col: 3 });
  assert.match(at(two('2340'), '21:46').error, /過去 2 小時到 23:30/);
});

test('標題區：每欄 12 格都滿 → 右邊開新欄（只搬這一區、鋪 12 格佔位、不插列）', () => {
  assert.deepEqual(at(live([12, 12, 12, 12]), '19:05'), { row: 4, col: 7, header: { row: 3, col: 7, text: '純影已上傳', from: 6, slots: 12, ph: '純影/' }, insertCells: { from: 3, to: 15, col: 7 } });
});

test('標題區：有多個時取最接近現在的；全滿也不跑去較遠的那一區', () => {
  const V = live([12, 12, 12, 12]);
  const r = (a, c = {}) => { const l = Array(10).fill(''); l[0] = a; for (const k in c) l[+k] = c[k]; return l; };
  V.push(r('2300', { 3: '純影已上傳' }), r('2310', { 3: '純影/' }));   // 列 17、18：較晚的預放區
  assert.equal(at(V, '20:30').header.row, 3);
  assert.deepEqual(at(V, '22:40'), { row: 18, col: 3 });
});

test('標題區：Reels 草稿填排2359 下的 reels/，讀到「網新已上傳」就停、開新欄', () => {
  assert.deepEqual(at(live(), '19:05', 'reel'), { row: 4, col: 7 });
  const full = at(live([12, 12, 12, 4], { reels: 6 }), '19:05', 'reel');
  assert.equal(full.col, 8); assert.equal(full.row, 4); assert.equal(full.header.ph, 'reels/');
});

test('標題區：放待排 2359 同一套讀法（藍色粗體標題、不切齊時間也讀得到）', () => {
  const V = live(), F = V.map((r) => r.map(() => '#000000')), W = V.map((r) => r.map(() => 'normal'));
  F[3][7] = '#3c78d8'; W[3][7] = 'bold';
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.rdQ2359Plan(V, F, W, 1, 'news', '21:30'))), { row: 4, col: 7 });
});

test('rdSlotAdd：開新欄時先推格子、寫標題、鋪 12 格佔位，這則寫第一格；不插列', () => {
  const V = live([12, 12, 12, 12]); V[0][1] = '1226';
  const ops = [], fonts = [];
  const rng = (r, c) => ({
    setValue(v) { ops.push(['set', r, c, v]); return this; }, setHorizontalAlignment() { return this; },
    setFontSize(v) { fonts.push([r, c, 'size', v]); return this; }, setFontFamily(v) { fonts.push([r, c, 'family', v]); return this; },
    setFontWeight(v) { fonts.push([r, c, 'weight', v]); return this; }, setFontColor(v) { fonts.push([r, c, 'color', v]); return this; },
    copyTo() { return this; }, insertCells() { ops.push(['insCells', r, c]); return this; }
  });
  const sh = { getDataRange: () => ({ getDisplayValues: () => V }), getRange: rng, getMaxColumns: () => 20, insertRowsAfter: () => ops.push(['insRows']), insertColumnsAfter: () => ops.push(['insCols']) };
  const c2 = vm.createContext({ SpreadsheetApp: { Dimension: {}, CopyPasteType: {} } });
  for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdslot.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), c2);
  const res = c2.rdSlotAdd({ getSheetByName: () => sh }, ['2026/12'], { page: 'news', date: '2026-12-26', time: '19:05', text: '純影/新片', slot: 'draft', kind: 'video' });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(ops[0][0], 'insCells');
  assert.ok(!ops.some((o) => o[0] === 'insRows'));
  const sets = ops.filter((o) => o[0] === 'set');
  assert.equal(sets[0][3], '純影已上傳');
  assert.equal(sets.filter((o) => o[3] === '純影/').length, 12);
  assert.deepEqual(JSON.parse(JSON.stringify(sets.at(-1))), ['set', 5, 8, '純影/新片']);
  assert.deepEqual(fonts.filter((f) => f[0] === 5 && f[1] === 8).slice(-4).map((f) => f.slice(2)), [['size', 12], ['family', 'Arial'], ['weight', 'bold'], ['color', '#38761d']], '12pt Arial 粗體綠字');
});
