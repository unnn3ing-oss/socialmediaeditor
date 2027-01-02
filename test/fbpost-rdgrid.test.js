// 排程發布左欄 RD 檢查表：isFilled／articleId／buildGrid（純函式，自編假資料）
const test = require('node:test');
const assert = require('node:assert/strict');
let mod;
const load = async () => (mod = mod || (await import('../tools/fbpost/rdgrid.js')));
const NOW = new Date(2026, 11, 4, 10, 12);   // 2026-12-04 10:12 本機時間
const RANGE = { from: '08:00', to: '23:59' };
const grid = async (rows, o = {}) => (await load()).buildGrid(rows, { now: NOW, date: '2026-12-04', range: RANGE, ...o });
const slotOf = (g, m) => g.hours.flatMap((h) => h.slots).find((s) => s.m === m);

test('isFilled：空白、預留格、純分鐘碼不算；一般文字算', async () => {
  const { isFilled } = await load();
  for (const t of ['', '  ', '/文字/', ' /圖文/ ', '/ 文字 /', '0', '-5', '1', '15', '55', '-3', null]) assert.equal(isFilled(t), false, String(t));
  for (const t of ['4051394/圖文/abc', '熱文', '業配', 'reels/', '純影/x', '/文字/abc', '60', '-0', '06']) assert.equal(isFilled(t), true, String(t));
});

test('articleId：開頭 5 碼以上數字加斜線', async () => {
  const { articleId } = await load();
  assert.equal(articleId('4051394/圖文/abc'), '4051394');
  assert.equal(articleId(' 12345/文字/x'), '12345');
  assert.equal(articleId('1234/圖文/x'), null);
  assert.equal(articleId('熱文'), null);
  assert.equal(articleId(''), null);
});

test('歸格：:47→:45、同格兩則、各格依時間', async () => {
  const g = await grid([{ t: '08:47', text: '4051001/圖文/a' }, { t: '08:45', text: '4051002/圖文/b' }, { t: '08:00', text: '4051003/文字/c' }, { t: '08:04', text: '熱文' }]);
  const s45 = slotOf(g, '08:45');
  assert.equal(s45.items.length, 2);
  assert.equal(s45.filled, true);
  assert.equal(slotOf(g, '08:00').items.length, 2);   // :04 歸 :00
  assert.equal(slotOf(g, '08:05').filled, false);
  assert.equal(g.total, 4);
  assert.deepEqual([...g.ids].sort(), ['4051001', '4051002', '4051003']);
});

test('預留格 /文字/ 不算有稿（但仍列在格子裡）；有 items 無 filled', async () => {
  const g = await grid([{ t: '11:00', text: '/文字/' }, { t: '11:05', text: '/圖文/' }]);
  const s = slotOf(g, '11:00');
  assert.equal(s.filled, false); assert.equal(s.gap, true); assert.equal(s.items.length, 1); assert.equal(s.items[0].filled, false);
  assert.equal(g.total, 0);
});

test('hours：範圍內的小時＋範圍外有稿的小時；每小時 12 格；依時間排序', async () => {
  const g = await grid([{ t: '07:20', text: '早鳥' }, { t: '00:30', text: '深夜' }]);
  assert.deepEqual(g.hours.map((h) => h.h), [0, 7, ...Array.from({ length: 16 }, (_, i) => i + 8)]);
  assert.ok(g.hours.every((h) => h.slots.length === 12));
  assert.equal(g.hours[1].slots[4].m, '07:20');
});

test('範圍外不標空檔；範圍內沒稿才是 gap', async () => {
  const g = await grid([{ t: '07:20', text: '早鳥' }], { range: { from: '08:00', to: '09:00' } });
  const early = slotOf(g, '07:05');
  assert.equal(early.inRange, false); assert.equal(early.gap, false);
  assert.equal(slotOf(g, '08:00').gap, true);
  assert.equal(slotOf(g, '09:00').inRange, true);
  assert.equal(slotOf(g, '09:05').inRange, false);
  assert.deepEqual(g.hours.map((h) => h.h), [7, 8, 9]);
});

test('今天：past 看格子結束 ≤ 現在；isNow 落在 10:10 格；整小時已過', async () => {
  const g = await grid([]);
  assert.equal(slotOf(g, '10:05').past, true);    // 10:10 ≤ 10:12
  assert.equal(slotOf(g, '10:10').past, false);   // 10:15 > 10:12
  assert.equal(slotOf(g, '10:10').isNow, true);
  assert.equal(slotOf(g, '10:05').isNow, false);
  assert.equal(g.hours.find((h) => h.h === 9).past, true);
  assert.equal(g.hours.find((h) => h.h === 10).past, false);
  assert.equal(g.hours.find((h) => h.h === 9).gaps, 0);   // 已過的空檔不算未過空檔
});

test('剛好整點：10:15 時 10:10 格已過', async () => {
  const g = await grid([], { now: new Date(2026, 11, 4, 10, 15) });
  assert.equal(slotOf(g, '10:10').past, true);
  assert.equal(slotOf(g, '10:15').isNow, true);
});

test('過去日期全部 past（無 isNow）；未來日期全部未過', async () => {
  const past = await grid([], { date: '2026-12-03' });
  assert.ok(past.hours.every((h) => h.past && h.slots.every((s) => s.past && !s.isNow)));
  assert.equal(past.gapsAhead, 0); assert.equal(past.nextGap, null);
  const fut = await grid([], { date: '2026-12-05' });
  assert.ok(fut.hours.every((h) => !h.past && h.slots.every((s) => !s.past && !s.isNow)));
  assert.equal(fut.nextGap, '08:00');
  assert.equal(fut.gapsAhead, 16 * 12);
});

test('nextGap／gapsAhead：只算未過的空檔', async () => {
  const g = await grid([{ t: '10:10', text: '甲' }, { t: '10:15', text: '乙' }, { t: '10:20', text: '丙' }]);
  assert.equal(g.nextGap, '10:25');
  // 10:25～23:55 共 (23:55-10:25)/5+1 格
  assert.equal(g.gapsAhead, ((23 * 60 + 55) - (10 * 60 + 25)) / 5 + 1);
  const h10 = g.hours.find((h) => h.h === 10);
  assert.equal(h10.gaps, 7);   // 10:25～10:55
  assert.equal(h10.count, 3);
});

test('每小時 count 只算有稿的則數；壞資料列略過', async () => {
  const g = await grid([{ t: '09:00', text: 'a' }, { t: '09:02', text: 'b' }, { t: '09:03', text: '/文字/' }, { t: 'xx', text: 'c' }, { t: '25:00', text: 'd' }, null]);
  assert.equal(g.hours.find((h) => h.h === 9).count, 2);
  assert.equal(g.total, 2);
});

// 2359／網新 清單：現在前後 2 小時、由早到晚、標出現在／之後／已過
test('pickQ2359：挑現在前後 2 小時的區塊，依時間排序並標狀態、算則數；沒有內容的區塊不列', async () => {
  const { pickQ2359 } = await load();
  const B = (t, ...items) => ({ t, items: items.map((text) => ({ text })) });
  const blocks = [B('22:00', 'Reels/c'), B('18:00', 'Reels/a'), B('20:00', 'Reels/b', '網新/d'), B('19:00'), B('15:00', 'Reels/e')];
  const r = pickQ2359(blocks, 20 * 60 + 12);
  assert.deepEqual(r.groups.map((g) => [g.t, g.state]), [['18:00', 'past'], ['20:00', 'now'], ['22:00', 'next']], '15:00 超過 2 小時、19:00 沒內容都不列；排序由早到晚');
  assert.equal(r.count, 4);
  assert.equal(pickQ2359(blocks, null).groups.length, 4, '非今天：全列（仍略過沒內容的）、不標狀態');
  assert.equal(pickQ2359(blocks, null).groups[0].state, '');
  assert.deepEqual(pickQ2359(null, 100), { groups: [], count: 0 });
});

test('pickQ2359：標記與預留格（舊版後端回傳）也不列', async () => {
  const { pickQ2359 } = await load();
  const r = pickQ2359([{ t: '22:00', items: [{ text: 'reels/' }, { text: '網新已上傳' }, { text: '網新/' }, { text: 'Reels/甲' }] }, { t: '23:00', items: [{ text: '網新/' }] }], 22 * 60);
  assert.deepEqual(r.groups.map((g) => g.items.map((i) => i.text)), [['Reels/甲']]);
  assert.equal(r.count, 1);
});

test('非整格的稿不吃掉整格空格：:03／:07 有稿時 :00／:05 仍是空檔，排在整格那一分鐘才算占用', async () => {
  const g = await grid([{ t: '11:07', text: '乙' }, { t: '11:03', text: '甲' }, { t: '11:10', text: '丙' }, { t: '11:12', text: '丁' }]);
  assert.deepEqual(['11:00', '11:05', '11:10'].map((m) => slotOf(g, m).gap), [true, true, false]);
  assert.deepEqual(slotOf(g, '11:10').items.map((i) => i.t), ['11:10', '11:12']);
  const h = g.hours.find((x) => x.h === 11);
  assert.equal(h.gaps, 11);
  assert.equal(h.count, 4);
});
