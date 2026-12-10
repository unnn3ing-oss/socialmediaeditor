// 新增發文「今日 RD」比對（tools/fbpost/rdcheck.js matchRows，純函式）
const test = require('node:test');
const assert = require('node:assert/strict');
let M;
const load = async () => (M = M || (await import('../tools/fbpost/rdcheck.js')));

test('只比對三個區段：新聞粉、少康、娛樂', async () => {
  const { SECTIONS } = await load();
  assert.deepEqual(SECTIONS.map((x) => x[0]), ['news', 'shaokang', 'ent']);
});

test('同一篇文章出現的時間由早到晚、時間已過算已發、還沒到算預排', async () => {
  const { matchRows } = await load();
  const rows = [
    { t: '14:40', text: '4046330/圖文/taipei-xmas' }, { t: '12:15', text: '4046330/文字/taipei-xmas' },
    { t: '18:20', text: '4046330/圖文/taipei-xmas' }, { t: '13:00', text: '4051111/圖文/other' }
  ];
  assert.deepEqual(matchRows(rows, '4046330', 15 * 60), [{ t: '12:15', past: true }, { t: '14:40', past: true }, { t: '18:20', past: false }]);
  assert.deepEqual(matchRows(rows, '4046330', 14 * 60 + 40).map((x) => x.past), [true, true, false], '剛好到點算已過');
});

test('空白、預留格、別篇文章、壞資料都不算；同一時間重複只算一次', async () => {
  const { matchRows } = await load();
  const rows = [null, { t: '09:00', text: '' }, { t: '09:05', text: '/圖文/' }, { t: '09:10', text: '40463300/圖文/x' }, { t: 'xx', text: '4046330/圖文/x' },
    { t: '09:20', text: '4046330/圖文/x' }, { t: '9:20', text: '4046330/圖文/y' }];
  assert.deepEqual(matchRows(rows, '4046330', 600), [{ t: '09:20', past: true }]);
  assert.deepEqual(matchRows(undefined, '4046330', 600), []);
});
