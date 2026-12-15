// Apps Script 補丁 docs/rundown-gs/rdmove.js：改時間時找出 RD 舊格子（rdMovePlan）＋搬移流程（rdMove，用假試算表）
// 資料全是自編的假資料；版面同 rdread.test.js：A 欄時段、今天欄稿子、隔天欄分鐘碼
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdread.js', '../docs/rundown-gs/rdmove.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.rdMovePlan(...a)));

const row = (a, b = '', c = '') => [a, b, c];
function sheet() {
  return [
    row('', '1201', '1202'),                 // 0
    row('主粉'),                              // 1
    row('0800', '4050001/圖文/早安', '0'),    // 2 08:00
    row('', '4050002/圖文/颱風', '-5'),       // 3 08:05
    row('', '4050003/文字/重複', '1'),        // 4 08:10
    row('0830', '4050003/文字/重複', '3'),    // 5 08:30
    row('', '4050004/圖文/註記', '5'),        // 6 碼 08:50，註記 0847
    row('少康粉'),                            // 7
    row('0800', '4050002/圖文/別區', '0')     // 8
  ];
}
const notes = (V, set = {}) => { const N = V.map((r) => r.map(() => '')); for (const [k, v] of Object.entries(set)) { const [r, c] = k.split(',').map(Number); N[r][c] = v; } return N; };

test('rdMovePlan：只找該區段、文章 ID 開頭的格子', () => {
  const V = sheet();
  assert.deepEqual(plan(V, notes(V), 1, 'news', '4050002', '08:05'), { row: 3, text: '4050002/圖文/颱風' });
  assert.deepEqual(plan(V, notes(V), 1, 'shaokang', '4050002', '08:00'), { row: 8, text: '4050002/圖文/別區' });
  // 只有一格時，時間對不上也照搬（例如有人手動挪過）
  assert.deepEqual(plan(V, notes(V), 1, 'news', '4050001', '09:00'), { row: 2, text: '4050001/圖文/早安' });
  // 不會把 ID 前綴相同的其他 ID 當成同一篇
  assert.equal(plan(V, notes(V), 1, 'news', '405000', '08:00').notFound, true);
});

test('rdMovePlan：多格取時間相符的；都不符就失敗；註記優先', () => {
  const V = sheet();
  assert.equal(plan(V, notes(V), 1, 'news', '4050003', '08:30').row, 5);
  assert.equal(plan(V, notes(V), 1, 'news', '4050003', '08:10').row, 4);
  assert.match(plan(V, notes(V), 1, 'news', '4050003', '09:00').error, /2 格/);
  const N = notes(V, { '6,1': '0847' });
  assert.equal(plan(V, N, 1, 'news', '4050004', '08:47').row, 6);
});

test('rdMovePlan：沒有這篇 → notFound；沒有區段 → error', () => {
  const V = sheet();
  const p = plan(V, notes(V), 1, 'news', '4059999', '08:00');
  assert.equal(p.notFound, true);
  assert.match(plan(V, notes(V), 1, 'intl', '4050001', '08:00').error, /國際/);
});

// 假試算表：只實作 rdMove 用到的方法
function fakeSs(V, N) {
  const writes = [];
  const sh = {
    getDataRange: () => ({ getDisplayValues: () => V, getNotes: () => N }),
    getRange: (r, c) => ({
      clearContent() { V[r - 1][c - 1] = ''; writes.push(['clear', r, c]); return this; },
      clearNote() { N[r - 1][c - 1] = ''; return this; },
      setValue(v) { V[r - 1][c - 1] = v; writes.push(['set', r, c, v]); return this; },
      setNote(v) { N[r - 1][c - 1] = v; return this; }
    })
  };
  return { writes, ss: { getSheets: () => [{ getName: () => '2026/12' }], getSheetByName: () => sh } };
}
const BODY = { page: 'news', aid: '4050004', from: { date: '2026-12-01', time: '08:47' }, to: { date: '2026-12-01', time: '09:10' } };

test('rdMove：清舊格（文字＋註記）再照一般排入；回新舊位置', () => {
  const V = sheet(), N = notes(V, { '6,1': '0847' }), { ss, writes } = fakeSs(V, N);
  let added = null;
  ctx.rdAddOne = (s, names, en) => { added = { names, en }; return { ok: true, page: en.page, status: 'insert', cell: '2026/12!B12', time: en.time, addedRow: false }; };
  const r = JSON.parse(JSON.stringify(ctx.rdMove(ss, BODY)));
  assert.deepEqual(r, { ok: true, page: 'news', from: '2026/12!B7', cell: '2026/12!B12', time: '09:10', status: 'insert', addedRow: false });
  assert.deepEqual(JSON.parse(JSON.stringify(added)), { names: ['2026/12'], en: { page: 'news', date: '2026-12-01', time: '09:10', text: '4050004/圖文/註記' } });
  assert.equal(V[6][1], ''); assert.equal(N[6][1], ''); assert.equal(V[6][2], '5', '分鐘碼不動');
  assert.deepEqual(writes, [['clear', 7, 2]]);
});

test('rdMove：新時間寫入失敗 → 還原舊格（文字＋註記）', () => {
  const V = sheet(), N = notes(V, { '6,1': '0847' }), { ss } = fakeSs(V, N);
  ctx.rdAddOne = () => ({ ok: false, error: '區塊滿了' });
  const r = ctx.rdMove(ss, BODY);
  assert.equal(r.ok, false); assert.match(r.error, /已還原.*區塊滿了/);
  assert.equal(V[6][1], '4050004/圖文/註記'); assert.equal(N[6][1], '0847');
});

test('rdMove：找不到 → notFound、不寫；資料不完整擋下', () => {
  const V = sheet(), N = notes(V), { ss, writes } = fakeSs(V, N);
  ctx.rdAddOne = () => { throw new Error('不該呼叫'); };
  const r = ctx.rdMove(ss, { ...BODY, aid: '4059999' });
  assert.equal(r.ok, false); assert.equal(r.notFound, true); assert.equal(writes.length, 0);
  assert.equal(ctx.rdMove(ss, { ...BODY, aid: 'abc' }).error, '資料不完整');
  assert.equal(ctx.rdMove(ss, { ...BODY, to: { date: '2026-12-01', time: '9:10' } }).error, '資料不完整');
});

test('rdMovePlan：熱文靠備註「熱文ID:」認；rdMove 搬稿帶 style hot 與 aid', () => {
  const V = sheet(); V[3][1] = '熱文/颱風假';
  const N = notes(V, { '3,1': '0805\n熱文ID:4050009' });
  assert.deepEqual(plan(V, N, 1, 'news', '4050009', '08:05'), { row: 3, text: '熱文/颱風假', hot: true });
  assert.equal(plan(V, N, 1, 'news', '4050008', '08:05').notFound, true);   // 備註 ID 不同不算
  const { ss } = fakeSs(V, N);
  let added = null;
  ctx.rdAddOne = (s, names, en) => { added = en; return { ok: true, page: en.page, status: 'insert', cell: '2026/12!B12', time: en.time, addedRow: false }; };
  const r = ctx.rdMove(ss, { ...BODY, aid: '4050009', from: { date: '2026-12-01', time: '08:05' } });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(added)), { page: 'news', date: '2026-12-01', time: '09:10', text: '熱文/颱風假', style: 'hot', aid: '4050009' });
  assert.equal(V[3][1], ''); assert.equal(N[3][1], '');
});
