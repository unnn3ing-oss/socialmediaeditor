// 新聞批次排程的純規則：發布時段、時間表、挑稿、貼文組字、標題檢查
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../tools/newsbatch/plan.js');
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();   // 本機時間

test('inWindow：08:00–16:00，早於就當天 08:00、晚於就隔天 08:00', async () => {
  const { inWindow } = await load();
  assert.equal(inWindow(at(30, 8)), at(30, 8));
  assert.equal(inWindow(at(30, 16)), at(30, 16));
  assert.equal(inWindow(at(30, 7, 55)), at(30, 8));
  assert.equal(inWindow(at(30, 16, 5)), at(31, 8));
  assert.equal(inWindow(at(31, 23)), new Date(2027, 0, 1, 8).getTime());
});

test('schedule：間隔、避開占用時段、跨日', async () => {
  const { schedule } = await load();
  const r = schedule(3, { start: at(30, 15, 30), gap: 30, busy: new Set([at(30, 16)]) });
  assert.deepEqual(r.map((x) => x.at), [at(30, 15, 30), at(31, 8), at(31, 8, 30)]);
  assert.deepEqual(r.map((x) => [x.skipped, x.moved]), [[false, false], [true, true], [false, false]]);
});

test('autoPick：最新優先，排除影音、已有紀錄、RD 查到', async () => {
  const { autoPick } = await load();
  const items = [{ aid: '1', title: '影音／x' }, { aid: '2', title: 'a', record: { status: 'scheduled' } }, { aid: '3', title: 'b', inRd: true },
    { aid: '4', title: 'c' }, { aid: '5', title: 'd', record: { status: 'deleted' } }, { aid: '6', title: 'e', record: { status: 'failed' } }, { aid: '7', title: 'f' }];
  assert.deepEqual(autoPick(items, 2).map((x) => x.aid), ['4', '6']);
});

test('composeMessage：小編文留空用預設；【標題】併成一行；圖說與 hashtag', async () => {
  const { composeMessage } = await load();
  assert.equal(composeMessage({ lead: '  ', title: '第一行\n第二行', caption: '（圖／路透社）', tags: ['美國', '川普', '很長的標籤文字'] }),
    '【看更多新聞內容】\n【第一行 第二行】\n（圖／路透社）\n#美國 #川普');
  assert.equal(composeMessage({ lead: '哇', title: 't', caption: '', tags: [] }), '哇\n【t】');
});

test('titleProblems：缺標題、超過 4 行擋；超過 15 字要確認', async () => {
  const { titleProblems } = await load();
  assert.deepEqual(titleProblems('', false), ['缺標題']);
  assert.deepEqual(titleProblems('a\nb\nc\nd\ne', true), ['標題超過 4 行']);
  assert.deepEqual(titleProblems('一二三四五六七八九十一二三四五六', false), ['字數待確認']);
  assert.deepEqual(titleProblems('一二三四五六七八九十一二三四五六', true), []);
});

test('自訂時段與 Threads 字數', async () => {
  const { inWindow, schedule, threadsLen } = await load();
  const win = { open: '10:30', close: '20:00' };
  assert.equal(inWindow(at(30, 9), win), at(30, 10, 30));
  assert.equal(inWindow(at(30, 19, 55), win), at(30, 19, 55));
  assert.deepEqual(schedule(2, { start: at(30, 20), gap: 30, window: win }).map((x) => x.at), [at(30, 20), at(31, 10, 30)]);
  assert.equal(threadsLen('ab😀'), 6);
});

test('圖上標題分行：短詞併行、長句在標點拆、最多 4 行', async () => {
  const { wrapTitle } = await import('../tools/newsbatch/plan.js');
  assert.equal(wrapTitle('川普 宣布對中國加徵關稅'), '川普 宣布對中國加徵關稅');
  assert.equal(wrapTitle('快訊！ 台北大停電'), '快訊！ 台北大停電');
  for (const line of wrapTitle('暴風雪襲美國東岸航班大亂，數千旅客滯留機場過夜').split('\n')) assert.ok(line.length <= 15 && line.length >= 4, line);
  assert.ok(wrapTitle('一一一一 二二二二 三三三三 四四四四 五五五五 六六六六').split('\n').length <= 4);
});

test('快訊過 2 小時去掉前綴', async () => {
  const { dropStaleBreaking } = await import('../tools/newsbatch/plan.js');
  const now = Date.now();
  assert.equal(dropStaleBreaking('快訊／台北停電', now - 3 * 3600000, now), '台北停電');
  assert.equal(dropStaleBreaking('快訊/台北停電', now - 3 * 3600000, now), '台北停電');
  assert.equal(dropStaleBreaking('快訊／台北停電', now - 3600000, now), '快訊／台北停電');
  assert.equal(dropStaleBreaking('台北快訊／停電', now - 3 * 3600000, now), '台北快訊／停電');
});
