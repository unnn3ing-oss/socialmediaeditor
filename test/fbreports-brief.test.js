// 數據報表「現在狀態」快報（tools/fbreports/analytics-brief.js）
const test = require('node:test');
const assert = require('node:assert/strict');
let B;
const load = async () => (B = B || (await import('../tools/fbreports/analytics-brief.js')));
const rt = (pv, base) => ({ at: 0, kpi: { pv, views30: 70000 }, base: base ? { pvMin: base } : null,
  groups: [{ key: 'social', name: '社群', share: 0.69, subs: [{ name: 'Threads', share: 0.07 }, { name: 'FB', share: 0.61 }] }, { key: 'search', name: '搜尋', share: 0.06, subs: [] }] });
const A = (id, views, recent, previous) => ({ id, title: 'T' + id, href: 'https://news.tvbs.com.tw/x/' + id, views, recent, previous });

test('常態判讀用顯示的整數 %：−15% 算低於常態、−14% 算符合', async () => {
  const { baseline } = await load();
  assert.equal(baseline(2299, 2704).tone, 'down');
  assert.equal(baseline(2330, 2704).tone, 'ok');
  assert.equal(baseline(3200, 2704).tone, 'up');
  assert.equal(baseline(100, null), null);
});

test('快報：主力來源、升降溫計數與建議（升溫最多 3、低於常態、前 5 名降溫最多 2）', async () => {
  const { briefData } = await load();
  const items = [A(1, 1100, 210, 100), A(2, 900, 40, 60), A(3, 760, 120, 110), A(4, 640, 160, 40), A(5, 300, 30, 10), A(6, 200, 90, 30)];
  const b = briefData(rt(2299, 2704), items);
  assert.equal(b.lead.name, '社群'); assert.equal(b.lead.sub.name, 'FB');
  assert.equal(b.compared, 5, '前 5 分 < 25 PV 不比較');
  assert.deepEqual([b.rise, b.fall], [4, 1]);
  assert.deepEqual(b.cues.map((c) => [c.tone, c.id || c.kind]), [['hot', '4'], ['hot', '1'], ['hot', '6'], ['warn', 'site'], ['cool', '2']]);
  assert.match(b.cues[1].detail, /升溫 \+110%・近 5 分 42 PV／分・近 30 分第 1 名/);
});

test('快報：常態內、沒有升降溫時不給建議；沒有即時資料回 null', async () => {
  const { briefData, cuesHtml } = await load();
  const b = briefData(rt(2700, 2704), [A(1, 500, 100, 100)]);
  assert.deepEqual(b.cues, []);
  assert.match(cuesHtml(b), /目前沒有明顯升溫、降溫的文章/);
  assert.equal(briefData(null, []), null);
  assert.equal(cuesHtml(null), '');
});

test('快報 HTML 轉義標題；沒有 https 文章網址的項目（含 javascript:）不進建議', async () => {
  const { briefData, cuesHtml } = await load();
  const h = cuesHtml(briefData(rt(2299, 2704), [{ ...A(1, 1000, 300, 100), title: '<img src=x>' }]), { canPost: true });
  assert.ok(!h.includes('<img src=x>')); assert.ok(h.includes('&lt;img'));
  const bad = briefData(rt(2299, 2704), [{ ...A(1, 1000, 300, 100), href: 'javascript:alert(1)' }]);
  assert.ok(!bad.cues.some((c) => c.kind === 'article'), 'javascript: 不是文章');
  assert.ok(!cuesHtml(bad, { canPost: true }).includes('javascript:'));
});

test('快報：首頁、列表頁（GA4 的 home、article 這類沒有文章網址的頁面）不列進升降溫建議', async () => {
  const { briefData } = await load();
  const items = [A(1, 5000, 400, 200), { id: '', title: 'article', href: '', views: 4000, recent: 470, previous: 750 }, { id: '', title: 'home', href: '', views: 3000, recent: 250, previous: 400 }];
  const b = briefData(rt(2299, 2704), items);
  assert.deepEqual(b.cues.filter((c) => c.kind === 'article').map((c) => c.title), ['T1']);
  assert.ok(!b.cues.some((c) => ['article', 'home'].includes(c.title)));
});

test('立即發文：只在有發文權限且有 https 原文時出現', async () => {
  const { briefData, cuesHtml } = await load();
  const b = briefData(rt(2299, 2704), [A(1, 1000, 300, 100)]);
  assert.match(cuesHtml(b, { canPost: true }), /data-brief-sync="https:\/\/news\.tvbs\.com\.tw\/x\/1" data-brief-id="1">立即發文</);
  assert.doesNotMatch(cuesHtml(b, { canPost: false }), /立即發文/);
  // 帶入還沒發的粉專數；全部已發或 RD 已排（todo 空陣列）就不給按鈕
  assert.match(cuesHtml(briefData(rt(2299, 2704), [{ ...A(1, 1000, 300, 100), todo: ['222', '333'] }]), { canPost: true }), />立即發文（2）</);
  assert.doesNotMatch(cuesHtml(briefData(rt(2299, 2704), [{ ...A(1, 1000, 300, 100), todo: [] }]), { canPost: true }), /立即發文/);
});
