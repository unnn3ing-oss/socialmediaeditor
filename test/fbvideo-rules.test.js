const test = require('node:test');
const assert = require('node:assert/strict');
let R;
const load = async () => (R = R || (await import('../tools/fbvideo/rules.js')));

test('檔名 → 標題：去副檔名、內建 Reels_／Shorts_、自訂前後綴', async () => {
  const { titleFromName } = await load();
  assert.equal(titleFromName('立法院今三讀通過.mp4'), '立法院今三讀通過');
  assert.equal(titleFromName('Reels_立法院.mp4'), '立法院');
  assert.equal(titleFromName('shorts_立法院.MOV'), '立法院');
  assert.equal(titleFromName('Reels_1118_立法院_v2.mp4', { prefixes: ['1118_'], suffixes: ['_v2'] }), '立法院');
  assert.equal(titleFromName('Reels_.mp4'), 'Reels_', '整個名字都是前綴就不去');
  assert.equal(titleFromName('a.b.c.mp4'), 'a.b.c');
});

test('Reels 判斷與自動 hashtag 條件', async () => {
  const { autoKind, isReelsName } = await load();
  assert.equal(autoKind('Reels_a.mp4', 1920, 1080), 'reel');
  assert.equal(autoKind('Shorts_a.mp4', 1920, 1080), 'reel');
  assert.equal(autoKind('a.mp4', 1080, 1920), 'reel');
  assert.equal(autoKind('a.mp4', 1920, 1080), 'video');
  assert.equal(autoKind('a.mp4', 0, 0), 'video');
  assert.equal(isReelsName('Reels_a.mp4'), true);
  assert.equal(isReelsName('Shorts_a.mp4'), false);
});

test('預設排法與換標題', async () => {
  const { defaultText, setTitle } = await load();
  assert.equal(defaultText('標', '#t', '授權'), '\n【標】\n#t\n授權');
  assert.equal(defaultText('標'), '\n【標】');
  assert.equal(setTitle('', '新'), '\n【新】');
  assert.equal(setTitle('小編\n第二行\n【舊】\n#t', '新'), '小編\n第二行\n【新】\n#t');
  assert.equal(setTitle('只有小編文', '新'), '只有小編文\n【新】');
});

test('hashtag：標題下一行；加、移除、空了刪行；小編文多行不跑位；沒標題退回第 3 行', async () => {
  const { toggleTag, tagsIn } = await load();
  let r = toggleTag('\n【標】', '#a');
  assert.equal(r.text, '\n【標】\n#a');
  r = toggleTag(r.text, '#b');
  assert.equal(r.text, '\n【標】\n#a #b');
  assert.deepEqual(tagsIn(r.text), ['#a', '#b']);
  r = toggleTag(r.text, '#a');
  assert.equal(r.text, '\n【標】\n#b');
  r = toggleTag(r.text, '#b');
  assert.equal(r.text, '\n【標】');
  r = toggleTag('第一行\n第二行\n【標】\n授權', '#a');
  assert.equal(r.text, '第一行\n第二行\n【標】\n#a\n授權');
  r = toggleTag('沒有標題', '#a');
  assert.deepEqual([r.text, r.fallback], ['沒有標題\n\n#a', true]);
});

test('授權：原地換、清空刪行、插在 hashtag 行下；照原樣', async () => {
  const { setLicense } = await load();
  let r = setLicense('\n【標】\n#a', '畫面：A台');
  assert.equal(r.text, '\n【標】\n#a\n畫面：A台');
  r = setLicense(r.text, '畫面：B台', '畫面：A台');
  assert.equal(r.text, '\n【標】\n#a\n畫面：B台');
  r = setLicense(r.text, '', '畫面：B台');
  assert.equal(r.text, '\n【標】\n#a');
  r = setLicense('\n【標】', 'X');
  assert.equal(r.text, '\n【標】\nX');
  r = setLicense('a\nb\nc\n【標】\n#t\n結尾', 'X');
  assert.equal(r.text, 'a\nb\nc\n【標】\n#t\nX\n結尾');
  r = setLicense('沒有標題', 'X');
  assert.deepEqual([r.text, r.fallback], ['沒有標題\n\n\nX', true]);
});

test('RD 與 SLUG、去開頭空行', async () => {
  const { rdText, slugOf, stripLead } = await load();
  assert.equal(rdText('video', '立法院今'), '純影/立法院今');
  assert.equal(rdText('reel', '立法院今'), 'Reels/立法院今');
  assert.equal(slugOf('', '快訊／立法院今三讀'), '立法院今');
  assert.equal(slugOf('手填 SLUG!', '標'), '手填SLUG');
  assert.equal(stripLead('\n\n【標】\n#a'), '【標】\n#a');
});

test('routeOf：直式 3～90 秒走 Reels，其他（超過 90 秒、不到 3 秒、讀不到長度、橫式）走一般影片', async () => {
  const { routeOf, routeText } = await import('../tools/fbvideo/rules.js');
  assert.equal(routeOf('reel', 30), 'reel');
  assert.equal(routeOf('reel', 90), 'reel');
  assert.equal(routeOf('reel', 3), 'reel');
  assert.equal(routeOf('reel', 90.5), 'video');
  assert.equal(routeOf('reel', 2), 'video');
  assert.equal(routeOf('reel', NaN), 'video');
  assert.equal(routeOf('video', 30), 'video');
  assert.match(routeText('reel', 120), /超過 90 秒/);
  assert.equal(routeText('reel', 30), '上傳方式：Reels');
});

test('YouTube 片名：依管理頁後綴去尾巴，空白差異不影響；整個都是後綴就不去', async () => {
  const { titleFromSource } = await load();
  const st = { suffixes: ['｜TVBS新聞 @TVBSNEWS01'] };
  assert.equal(titleFromSource('立法院三讀通過｜TVBS新聞 @TVBSNEWS01', st), '立法院三讀通過');
  assert.equal(titleFromSource('立法院三讀通過 ｜TVBS新聞  @TVBSNEWS01 ', st), '立法院三讀通過');
  assert.equal(titleFromSource('立法院三讀通過｜tvbs新聞 @tvbsnews01', st), '立法院三讀通過');
  assert.equal(titleFromSource('沒有後綴', st), '沒有後綴');
  assert.equal(titleFromSource('｜TVBS新聞 @TVBSNEWS01', st), '｜TVBS新聞 @TVBSNEWS01');
  assert.equal(titleFromSource('1118_不去前綴', { prefixes: ['1118_'], suffixes: [] }), '1118_不去前綴');
});

test('橫式排法：【標題】／小編文／hashtag／授權；送出去掉空的小編文行', async () => {
  const { defaultText, setTitle, toggleTag, tagsIn, setLicense, stripLead, stripEmptyLead } = await load();
  assert.equal(defaultText('標', '#t', '授權', 'video'), '【標】\n\n#t\n授權');
  assert.equal(setTitle('', '新', 'video'), '【新】\n');
  assert.equal(setTitle('【舊】\n小編\n#t', '新', 'video'), '【新】\n小編\n#t');
  assert.equal(setTitle('只有小編文', '新', 'video'), '【新】\n只有小編文');
  let r = toggleTag('【標】\n', '#a', 'video');
  assert.equal(r.text, '【標】\n\n#a');
  r = toggleTag('【標】\n小編第一行\n小編第二行', '#a', 'video');
  assert.equal(r.text, '【標】\n小編第一行\n小編第二行\n#a');
  r = toggleTag(r.text, '#b', 'video');
  assert.equal(r.text, '【標】\n小編第一行\n小編第二行\n#a #b');
  assert.deepEqual(tagsIn(r.text, 'video'), ['#a', '#b']);
  r = toggleTag('【標】\n小編\n授權', '#a', 'video', '授權');
  assert.equal(r.text, '【標】\n小編\n#a\n授權', '沒有 hashtag 行：插在授權前');
  r = setLicense('【標】\n小編\n#a', 'X', '', 'video');
  assert.equal(r.text, '【標】\n小編\n#a\nX');
  r = setLicense('【標】\n小編', 'X', '', 'video');
  assert.equal(r.text, '【標】\n小編\nX');
  assert.equal(stripEmptyLead(stripLead('【標】\n\n#a')), '【標】\n#a');
  assert.equal(stripEmptyLead(stripLead('【標】\n小編\n#a')), '【標】\n小編\n#a');
});

test('切換類型：小編文在標題上下搬動，hashtag／授權不動', async () => {
  const { relayout } = await load();
  assert.equal(relayout('小編\n【標】\n#a\n授權', 'video'), '【標】\n小編\n#a\n授權');
  assert.equal(relayout('\n【標】\n#a', 'video'), '【標】\n\n#a');
  assert.equal(relayout('【標】\n小編一\n小編二\n#a', 'reel'), '小編一\n小編二\n【標】\n#a');
  assert.equal(relayout('【標】\n\n#a', 'reel'), '\n【標】\n#a');
  assert.equal(relayout('【標】\n小編\n授權', 'reel', '授權'), '小編\n【標】\n授權');
  assert.equal(relayout('沒有標題', 'video'), '沒有標題');
});

test('RD 欄位：業配寫「業配/名稱」洋紅且不進預留格；純影／Reels 照舊', async () => {
  const { rdFields } = await load();
  assert.deepEqual(rdFields({ kind: 'video', slug: '颱風假' }), { text: '純影/颱風假', style: 'video' });
  assert.deepEqual(rdFields({ kind: 'reel', slug: '颱風假', draft: true }), { text: 'Reels/颱風假', style: 'video', slot: 'draft', kind: 'reel' });
  assert.deepEqual(rdFields({ kind: 'reel', slug: 'x', q2359: 'Shorts_x.mp4' }), { text: 'Shorts/x', style: 'video', slot: 'q2359', kind: 'reel' });
  assert.deepEqual(rdFields({ kind: 'video', slug: 'x', cross: true }), { text: '純影/x', style: 'video', slot: 'cross', kind: 'video' });
  for (const extra of [{}, { draft: true }, { cross: true }, { q2359: 'a.mp4' }]) assert.deepEqual(rdFields({ kind: 'video', slug: '某品牌', ad: true, ...extra }), { text: '業配/某品牌', style: 'ad' });
});

test('排2359 上限：IG、Threads 凌晨超過 23 小時、23:49 後都不能排', async () => {
  const { q2359Within } = await import('../tools/fbvideo/rules.js');
  const at = (h, m) => new Date(2027, 0, 5, h, m).getTime();
  assert.equal(q2359Within(at(0, 30), 600, 23 * 3600), null);
  assert.equal(q2359Within(at(23, 50), 600, 23 * 3600), null);
  assert.equal(q2359Within(at(10, 0), 600, 23 * 3600), Math.floor(at(23, 59) / 1000));
});
