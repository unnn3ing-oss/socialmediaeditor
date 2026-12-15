// Apps Script 補丁 docs/rundown-gs/rdread.js：讀某天某區段的稿子（rdDayPlan／rdDay）與寫稿後的時間碼（rdTimeMarkPlan／rdTimeMark）
// 資料全是自編的假資料；格式照 2026.12 分頁：A 欄區段與時段、今天欄稿子、隔天欄分鐘碼
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
for (const f of ['../docs/rundown-gs/rdcore.js', '../docs/rundown-gs/rdread.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.rdDayPlan(...a)));
const mp = (...a) => JSON.parse(JSON.stringify(ctx.rdTimeMarkPlan(...a)));

// 欄：0＝A（區段／時段），1＝今天（1201），2＝隔天（分鐘碼）
const row = (a, b = '', c = '') => [a, b, c];
function sheet() {
  return [
    row('', '1201', '1202'),            // 0 日期列
    row('主粉'),                         // 1
    row('0800', '稿A', '0'),             // 2 08:00
    row('', '稿B', '-5'),                // 3 08:05
    row('', '稿C', '1'),                 // 4 08:10
    row('', '稿D', ''),                  // 5 沒碼 → 沿用 08:10
    row('', '', '15'),                   // 6 空白列跳過
    row('', '/文字/', '2'),              // 7 預留格 08:20（有字，照收）
    row('0830', '稿E', '3'),             // 8 08:30（新區塊）
    row('', '稿F', '5'),                 // 9 碼是 08:50，但有註記 0847
    row('0900', '稿G', '0'),             // 10
    row('', '稿H', '1'),                 // 11 註記不合法 → 09:10
    row('少康粉'),                       // 12
    row('0800', '少A', '0'),             // 13
    row('', '少B', '1')                  // 14
  ];
}
function notes(V, set) { const N = V.map((r) => r.map(() => '')); for (const [r, c, v] of Object.entries(set).map(([k, v]) => [...k.split(',').map(Number), v])) N[r][c] = v; return N; }

test('rdDayPlan：時間用分鐘碼／沿用上一列，空白列跳過，預留格照收', () => {
  const V = sheet();
  const p = plan(V, notes(V, {}), 1, 'news');
  assert.deepEqual(p.rows.slice(0, 5), [
    { t: '08:00', text: '稿A' }, { t: '08:05', text: '稿B' }, { t: '08:10', text: '稿C' },
    { t: '08:10', text: '稿D' }, { t: '08:20', text: '/文字/' }
  ]);
});

test('rdDayPlan：x 欄註記（4 碼）優先於分鐘碼；不合法註記退回原時間', () => {
  const V = sheet();
  const p = plan(V, notes(V, { '9,1': '0847', '11,1': '2575', '3,1': 'abc', '4,1': ' 0811 ' }), 1, 'news');
  const byText = Object.fromEntries(p.rows.map((r) => [r.text, r.t]));
  assert.equal(byText['稿F'], '08:47');
  assert.equal(byText['稿H'], '09:10');
  assert.equal(byText['稿B'], '08:05');
  assert.equal(byText['稿C'], '08:11');   // 去空白後仍是有效註記
  assert.equal(byText['稿E'], '08:30');
});

test('rdDayPlan：只取該區段；N 可為 undefined；區段不存在回 error', () => {
  const V = sheet();
  const p = plan(V, undefined, 1, 'shaokang');
  assert.deepEqual(p.rows, [{ t: '08:00', text: '少A' }, { t: '08:10', text: '少B' }]);
  const main = plan(V, undefined, 1, 'news');
  assert.equal(main.rows.length, 9);
  assert.ok(!main.rows.some((r) => r.text.startsWith('少')));
  assert.match(plan(V, undefined, 1, 'ent').error, /娛樂粉/);
});

test('熱文ID備註：可和時間碼並存、不重複，且不影響時間判讀', () => {
  assert.equal(ctx.rdrNoteAid('熱文ID:4042359'), '4042359');
  assert.equal(ctx.rdrNoteAid('0811\n熱文ID：4042359'), '4042359');
  assert.equal(ctx.rdrNoteAid('1755'), '');
  assert.equal(ctx.rdAidNoteText('', '4042359'), '熱文ID:4042359');
  assert.equal(ctx.rdAidNoteText('0811', '4042359'), '0811\n熱文ID:4042359');
  assert.equal(ctx.rdAidNoteText('熱文ID:4042359', '4042359'), '熱文ID:4042359');
  assert.equal(ctx.rdrNoteTime('熱文ID:4042359'), -1);
  assert.equal(ctx.rdrNoteTime('0811\n熱文ID:4042359'), 8 * 60 + 11);
});

test('rdrNoteTime：備註可寫 1755、16:31、全形冒號，也可夾在其他字裡；不合法回 -1', () => {
  const f = (v) => ctx.rdrNoteTime(v);
  assert.equal(f('1755'), 17 * 60 + 55);
  assert.equal(f('16:31'), 16 * 60 + 31);
  assert.equal(f('9:05'), 9 * 60 + 5);
  assert.equal(f('16：31'), 16 * 60 + 31);
  assert.equal(f(' 0811 \n'), 8 * 60 + 11);
  assert.equal(f('改到 17:55 發'), 17 * 60 + 55);
  assert.equal(f('1755 急件'), 17 * 60 + 55);
  assert.equal(f('2400'), -1);
  assert.equal(f('12:60'), -1);
  assert.equal(f('17550'), -1);
  assert.equal(f('第3則'), -1);
  assert.equal(f(''), -1);
  assert.equal(f(undefined), -1);
});

test('rdTimeMarkPlan：右邊空白或分鐘碼 → 寫碼；別的字 → 註記', () => {
  assert.deepEqual(mp('', '08:00'), { kind: 'code', code: '0' });
  assert.deepEqual(mp('  ', '08:05'), { kind: 'code', code: '-5' });
  assert.deepEqual(mp('1', '08:10'), { kind: 'code', code: '1' });
  assert.deepEqual(mp('15', '08:11'), { kind: 'code', code: '11' });
  assert.deepEqual(mp('-5', '08:15'), { kind: 'code', code: '15' });
  assert.deepEqual(mp('', '09:50'), { kind: 'code', code: '5' });
  assert.deepEqual(mp('', '23:03'), { kind: 'code', code: '-3' });
  assert.deepEqual(mp('', '23:59'), { kind: 'code', code: '59' });
  assert.deepEqual(mp('4042359/圖文/別天稿', '08:11'), { kind: 'note', note: '0811' });
  assert.deepEqual(mp('/文字/', '00:00'), { kind: 'note', note: '0000' });
});

// 假試算表：rdDay、rdTimeMark
function fakeSs(V, N, name) {
  const rg = { getDisplayValues: () => V, getNotes: () => N };
  return { getSheets: () => [{ getName: () => name }], getSheetByName: (n) => (n === name ? { getDataRange: () => rg } : null) };
}
test('rdDay：驗格式、找分頁與日期欄、回 rows', () => {
  const V = sheet(), ss = fakeSs(V, notes(V, {}), '2026/12');
  const r = JSON.parse(JSON.stringify(ctx.rdDay(ss, { date: '2026-12-01', page: 'news' })));
  assert.equal(r.ok, true); assert.equal(r.sheet, '2026/12'); assert.equal(r.rows[0].text, '稿A');
  assert.equal(ctx.rdDay(ss, { date: '2026/12/01', page: 'news' }).ok, false);
  assert.equal(ctx.rdDay(ss, { date: '2026-12-01', page: 'xx' }).ok, false);
  assert.match(ctx.rdDay(ss, { date: '2026-11-01', page: 'news' }).error, /分頁/);
  assert.match(ctx.rdDay(ss, { date: '2026-12-09', page: 'news' }).error, /1209/);
});

function fakeSheet(right) {
  const log = [];
  const cell = (r, c) => ({
    getDisplayValue: () => (r === 6 && c === 4 ? right : ''),
    setValue(v) { log.push(['value', r, c, v]); return this; }, setFontColor(v) { log.push(['color', v]); return this; },
    setFontWeight(v) { log.push(['weight', v]); return this; }, setFontSize(v) { log.push(['size', v]); return this; },
    setFontFamily(v) { log.push(['font', v]); return this; }, setHorizontalAlignment(v) { log.push(['align', v]); return this; },
    setNote(v) { log.push(['note', r, c, v]); return this; }
  });
  return { log, getMaxColumns: () => 5, getRange: (r, c) => cell(r, c) };
}
test('rdTimeMark：右邊空白寫藍色 12 級 Arial 粗體置中碼；別天稿子改在稿子格加註記', () => {
  const a = fakeSheet('');
  assert.equal(ctx.rdTimeMark(a, 5, 2, '08:11'), 'code');   // 稿子在 (row 5, x 2) → 右邊是 (6, 4)，稿子格是 (6, 3)（1 起算）
  assert.deepEqual(a.log, [['value', 6, 4, '11'], ['color', '#3c78d8'], ['weight', 'bold'], ['size', 12], ['font', 'Arial'], ['align', 'center']]);
  const b = fakeSheet('別天稿子');
  assert.equal(ctx.rdTimeMark(b, 5, 2, '08:11'), 'note');
  assert.deepEqual(b.log, [['note', 6, 3, '0811']]);
});
