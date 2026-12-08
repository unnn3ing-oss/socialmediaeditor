const test = require('node:test');
const assert = require('node:assert/strict');

let T;
const load = async () => (T = T || (await import('../../server/fb/trendcalc.js')));
const MIN = 60000;
const NOW = Date.UTC(2026, 11, 5, 2, 0, 0);
const iso = (ms) => new Date(ms).toISOString().replace('Z', '+0000');
const gp = (id, createdMs, { reactions = 0, comments = 0, shares, msg = '【標題】內文', pic } = {}) => ({
  id, created_time: iso(createdMs), message: msg, full_picture: pic,
  reactions: { summary: { total_count: reactions } }, comments: { summary: { total_count: comments } },
  ...(shares !== undefined ? { shares: { count: shares } } : {})
});

test('articleId：新聞數字 ID、去 utm、解臉書轉址、其他網域、非網址', async () => {
  const { articleId, unwrapFb } = await load();
  assert.equal(articleId('https://news.tvbs.com.tw/politics/4046330?utm_source=fb'), '4046330');
  assert.equal(articleId('https://l.facebook.com/l.php?u=https%3A%2F%2Fnews.tvbs.com.tw%2Fworld%2F4053093%3Futm_medium%3Dx&h=AT1'), '4053093');
  assert.equal(articleId('https://supertaste.tvbs.com.tw/food/123/?utm_campaign=a'), 'supertaste.tvbs.com.tw/food/123');
  assert.equal(articleId('https://news.tvbs.com.tw/entertainment/variety/4062309'), '4062309', '兩層分類也取最後的數字');
  assert.equal(articleId('https://news.tvbs.com.tw/4062309'), 'news.tvbs.com.tw/4062309', '沒有分類不算文章');
  assert.equal(articleId('abc'), '');
  assert.equal(articleId('javascript:alert(1)'), '');
  assert.equal(unwrapFb('https://example.com/a'), 'https://example.com/a');
});

test('engOf：心情＋留言＋分享，缺欄位當 0', async () => {
  const { engOf } = await load();
  assert.equal(engOf(gp('1', NOW, { reactions: 5, comments: 2, shares: 3 })), 10);
  assert.equal(engOf(gp('1', NOW, { reactions: 5 })), 5);
  assert.equal(engOf({ id: '1' }), 0);
});

test('mergeSnap：第一次沒有速度、第二次算互動速度、瀏覽兩次都有才算瀏覽速度、hist 最多 6、24 小時修剪', async () => {
  const { mergeSnap } = await load();
  const c = NOW - 20 * MIN;
  let s = mergeSnap([], [gp('p_1', c, { reactions: 100 })], new Map(), NOW);
  assert.equal(s.length, 1);
  assert.equal(s[0].speed, null);
  assert.equal(s[0].title, '標題');
  s = mergeSnap(s, [gp('p_1', c, { reactions: 340 })], new Map([['p_1', { views: 1000, clicks: 5 }]]), NOW + 4 * MIN);
  assert.equal(s[0].espeed, 60);
  assert.equal(s[0].vspeed, null);
  assert.equal(s[0].basis, 'eng');
  assert.equal(s[0].speed, 60);
  s = mergeSnap(s, [gp('p_1', c, { reactions: 400 })], new Map([['p_1', { views: 3000, clicks: 9 }]]), NOW + 8 * MIN);
  assert.equal(s[0].vspeed, 500);
  assert.equal(s[0].basis, 'view');
  assert.equal(s[0].speed, 500);
  assert.equal(s[0].prevSpeed, 60);
  for (let i = 3; i < 10; i++) s = mergeSnap(s, [gp('p_1', c, { reactions: 400 + i })], new Map(), NOW + 4 * i * MIN);
  assert.ok(s[0].hist.length <= 6);
  const old = mergeSnap(s, [gp('p_2', NOW - 25 * 60 * MIN)], new Map(), NOW + 40 * MIN);
  assert.ok(!old.find((p) => p.id === 'p_2'));
  assert.ok(old.find((p) => p.id === 'p_1'), '清單沒回但還在 24 小時內的照留');
});

test('mergeSnap：保留網址、留言巡檢欄位；縮圖只收 https fbcdn', async () => {
  const { mergeSnap } = await load();
  const c = NOW - 10 * MIN;
  let s = mergeSnap([], [gp('p_1', c, { pic: 'https://scontent.xx.fbcdn.net/a.jpg' }), gp('p_2', c, { pic: 'http://evil.com/a.jpg' })], new Map(), NOW);
  assert.equal(s.find((p) => p.id === 'p_1').pic, 'https://scontent.xx.fbcdn.net/a.jpg');
  assert.equal(s.find((p) => p.id === 'p_2').pic, '');
  s[0].url = '4046330'; s[0].linkTry = 2; s[0].gc = 123; s[0].gcCount = 4; s[0].viral = { since: 1 };
  s = mergeSnap(s, [gp(s[0].id, c)], new Map(), NOW + 4 * MIN);
  const p = s.find((x) => x.url === '4046330');
  assert.deepEqual([p.linkTry, p.gc, p.gcCount, p.viral.since], [2, 123, 4, 1]);
});

test('baseOf／recordBase：樣本不足 3 個不給基準；滿 2 小時記早期速度、最多 50', async () => {
  const { baseOf, recordBase } = await load();
  assert.deepEqual(baseOf({ view: [], eng: [10, 20] }), { view: 0, eng: 0, nView: 0, nEng: 2 });
  assert.equal(baseOf({ view: [], eng: [10, 30, 20] }).eng, 20);
  const posts = [{ id: 'a', created: NOW - 130 * MIN, ev: 12, vv: 300 }, { id: 'b', created: NOW - 30 * MIN, ev: 5, vv: null }];
  const samples = recordBase({ view: Array(50).fill(1), eng: [] }, posts, NOW);
  assert.equal(samples.view.length, 50);
  assert.equal(samples.view[49], 300);
  assert.deepEqual(samples.eng, [12]);
  assert.equal(posts[0].based, true);
  assert.ok(!posts[1].based);
  assert.equal(recordBase(samples, posts, NOW).eng.length, 1, '記過的不重記');
});

test('label：只有一次採樣＝calc；基準不足不標飆升；飆升、上升、熱門、太新', async () => {
  const { label, TREND_DEFAULTS: cfg } = await load();
  const base = { view: 100, eng: 10, nView: 5, nEng: 5 };
  const p = (o) => ({ created: NOW - 20 * MIN, speed: 40, prevSpeed: 30, basis: 'eng', prevAt: NOW - 4 * MIN, ...o });
  assert.equal(label(p({ prevAt: null, speed: null }), base, cfg, new Set(), NOW), 'calc');
  assert.equal(label(p({}), base, cfg, new Set(), NOW), 'surge');
  assert.equal(label(p({}), { ...base, nEng: 2 }, cfg, new Set(), NOW), '', '基準樣本不足');
  assert.equal(label(p({ speed: 16, prevSpeed: 10 }), base, cfg, new Set(), NOW), 'rise');
  assert.equal(label(p({ speed: 16, prevSpeed: 20 }), base, cfg, new Set(), NOW), '');
  assert.equal(label(p({ created: NOW - 5 * MIN }), base, cfg, new Set(), NOW), '', '發文不到 8 分鐘不標');
  assert.equal(label(p({ speed: 2, prevSpeed: 1, id: 'h' }), base, cfg, new Set(['h']), NOW), 'hot');
  assert.equal(label(p({ basis: 'view', speed: 400, prevSpeed: 100 }), base, cfg, new Set(), NOW), 'surge');
  assert.equal(label(p({ basis: 'view', speed: 40, prevSpeed: 10 }), { ...base, view: 10 }, cfg, new Set(), NOW), '', '瀏覽低於最低速度 50');
});

test('pickInsightIds：3 小時內最新 10 篇；不足時補最久沒讀的舊貼文', async () => {
  const { pickInsightIds } = await load();
  const young = Array.from({ length: 12 }, (_, i) => ({ id: 'y' + i, created: NOW - (i + 1) * MIN, vat: 0 }));
  assert.deepEqual(pickInsightIds(young, NOW), young.slice(0, 10).map((p) => p.id));
  const mix = [{ id: 'y', created: NOW - 10 * MIN, vat: 0 }, { id: 'o1', created: NOW - 5 * 60 * MIN, vat: NOW - MIN }, { id: 'o2', created: NOW - 6 * 60 * MIN, vat: NOW - 30 * MIN }];
  assert.deepEqual(pickInsightIds(mix, NOW, 2), ['y', 'o2']);
});

test('Budget：用完回 false', async () => {
  const { Budget } = await load();
  const b = new Budget(2);
  assert.equal(b.take(), true);
  assert.equal(b.take(), true);
  assert.equal(b.take(), false);
  assert.equal(b.used, 2);
  assert.equal(new Budget(3).take(4), false);
});

test('isViral：瀏覽門檻、互動門檻、飆升', async () => {
  const { isViral } = await load();
  const g = { viewMain: 30000, viewOther: 10000, engMain: 2000, engOther: 500 };
  assert.equal(isViral({ views: 30000, eng: 0 }, g, true, ''), true);
  assert.equal(isViral({ views: 20000, eng: 0 }, g, true, ''), false);
  assert.equal(isViral({ views: 10000, eng: 0 }, g, false, ''), true);
  assert.equal(isViral({ views: null, eng: 600 }, g, false, ''), true);
  assert.equal(isViral({ views: null, eng: 10 }, g, false, 'surge'), true);
});

test('mergeSnap：這輪沒讀瀏覽時速度退回互動速度，不沿用舊的瀏覽速度', async () => {
  const { mergeSnap } = await load();
  const c = NOW - 20 * MIN;
  let s = mergeSnap([], [gp('p_1', c, { reactions: 10 })], new Map([['p_1', { views: 1000 }]]), NOW);
  s = mergeSnap(s, [gp('p_1', c, { reactions: 20 })], new Map([['p_1', { views: 3000 }]]), NOW + 4 * MIN);
  assert.equal(s[0].basis, 'view');
  s = mergeSnap(s, [gp('p_1', c, { reactions: 60 })], new Map(), NOW + 8 * MIN);
  assert.equal(s[0].basis, 'eng');
  assert.equal(s[0].speed, 10);
});

test('cleanHref：解轉址、去 utm／fbclid、保留其他參數；不是 http(s) 回空', async () => {
  const c = await import('../../server/fb/trendcalc.js');
  assert.equal(c.cleanHref('https://l.facebook.com/l.php?u=https%3A%2F%2Fnews.tvbs.com.tw%2Fworld%2F4053093%3Futm_medium%3Dx%26fbclid%3Dabc'), 'https://news.tvbs.com.tw/world/4053093');
  assert.equal(c.cleanHref('https://supertaste.tvbs.com.tw/food/123?a=1&utm_source=fb'), 'https://supertaste.tvbs.com.tw/food/123?a=1');
  assert.equal(c.cleanHref('javascript:alert(1)'), '');
  const t0 = Date.now();
  const g = { id: '1_1', created_time: new Date(t0 - 60000).toISOString().replace(/\.\d{3}Z$/, '+0000'), message: 'x' };
  const a = c.mergeSnap([], [g], new Map(), t0);
  a[0].href = 'https://news.tvbs.com.tw/world/1';
  assert.equal(c.mergeSnap(a, [g], new Map(), t0 + 240000)[0].href, 'https://news.tvbs.com.tw/world/1', '下一輪保留');
});
