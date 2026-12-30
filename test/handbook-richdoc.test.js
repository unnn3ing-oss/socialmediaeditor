// 工作手冊新版文件模型：行內文字（粗斜底線、刪除線、連結）與膠囊的切割、套用、合併（純函式）
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../tools/handbook/doc.js');
const t = (text, extra) => ({ type: 'text', text, ...extra });
const pill = (label) => ({ type: 'pill', label, tone: 'red' });

test('長度把膠囊算一格；切割與合併不掉字，相鄰同格式會併起來', async () => {
  const { runsLength, sliceRuns, joinRuns, plainRuns } = await load();
  const runs = [t('將封面交給 '), pill('YT 導播'), t(' 與你')];
  assert.equal(runsLength(runs), 6 + 1 + 3);
  assert.equal(plainRuns(runs), '將封面交給 YT 導播 與你');
  for (let i = 0; i <= runsLength(runs); i++) assert.deepEqual(joinRuns(sliceRuns(runs, 0, i), sliceRuns(runs, i)), runs, '切在 ' + i);
  assert.deepEqual(joinRuns([t('a')], [t('b')]), [t('ab')]);
  assert.deepEqual(joinRuns([t('a', { marks: ['b'] })], [t('b')]), [t('a', { marks: ['b'] }), t('b')]);
});

test('套用與取消格式、連結、清除格式只影響選取範圍', async () => {
  const { toggleMark, setLink, clearRuns } = await load();
  const bold = toggleMark([t('直播設定')], 0, 2, 'b');
  assert.deepEqual(bold, [t('直播', { marks: ['b'] }), t('設定')]);
  assert.deepEqual(toggleMark(bold, 0, 4, 'b'), [t('直播設定', { marks: ['b'] })], '部分有就整段套上');
  assert.deepEqual(toggleMark(bold, 0, 2, 'b'), [t('直播設定')]);
  const linked = setLink([t('看這裡')], 1, 3, 'https://example.com/a');
  assert.deepEqual(linked, [t('看'), t('這裡', { href: 'https://example.com/a' })]);
  assert.deepEqual(setLink(linked, 1, 3, ''), [t('看這裡')]);
  assert.deepEqual(clearRuns(toggleMark(linked, 0, 3, 'i'), 0, 3), [t('看這裡')]);
});

test('只接受 http、https、mailto 連結', async () => {
  const { safeHref } = await load();
  for (const ok of ['https://example.com/a?b=1', 'http://example.com', 'mailto:a@example.com']) assert.equal(safeHref(ok), ok);
  for (const bad of ['javascript:alert(1)', ' data:text/html,x', 'file:///etc', 'example.com', '']) assert.equal(safeHref(bad), '', bad);
});

test('匯出：新版文件照順序輸出，清單併在一起、連結帶網址、停用另外列；Word 有項目符號', async () => {
  const { buildDoc, buildDocx } = await import('../admin/handbook-doc.js');
  const b = (type, content, extra) => ({ id: type + content.length + Math.random(), type, content, ...extra });
  const data = { cats: [], rules: {}, quick: [], articles: [{ id: 'd1', format: 2, cat: '工作流程', nav: '', title: '直播設定', aliases: [], blocks: [
    b('heading', [t('封面交接')], { level: 2 }),
    b('paragraph', [t('交給 '), pill('YT 導播'), t(' 看'), t('這裡', { href: 'https://example.com/' })]),
    b('bullet', [t('甲')]), b('bullet', [t('乙')]),
    b('callout', [t('先確認')], { tone: 'warning' }),
    b('paragraph', [t('舊做法')], { off: { reason: '示例', date: '2026-12-01', replace: '新' } }),
  ] }] };
  const doc = buildDoc(data, {});
  const text = JSON.stringify(doc);
  assert.ok(text.indexOf('封面交接') < text.indexOf('交給 YT 導播 看這裡（https://example.com/）'));
  assert.deepEqual(doc.find((n) => n.t === 'list'), { t: 'list', kind: 'bullet', items: ['甲', '乙'] });
  assert.ok(text.includes('注意：先確認'));
  assert.ok(text.indexOf('本章已停用的做法') < text.indexOf('舊做法'));
  const docx = Buffer.from(await (new Blob([buildDocx(doc, new Map(), {})])).arrayBuffer()).toString('utf8');
  assert.ok(docx.includes('w:numId w:val="1000"'));
});

test('匯出：圖片區塊帶圖說；不含圖時只留圖說', async () => {
  const { buildDoc, shotsOf } = await import('../admin/handbook-doc.js');
  const data = { cats: [], rules: {}, quick: [], articles: [{ id: 'd1', format: 2, cat: '工作流程', nav: '', title: '直播設定', aliases: [], blocks: [{ id: 'i1', type: 'image', image: 'img:abcdefgh12345678', caption: '交接畫面' }] }] };
  assert.deepEqual(shotsOf(buildDoc(data, { img: true })), [{ t: 'shot', key: 'img-i1', ref: 'img:abcdefgh12345678', box: null, caption: '交接畫面' }]);
  const plain = buildDoc(data, { img: false });
  assert.equal(shotsOf(plain).length, 0);
  assert.ok(JSON.stringify(plain).includes('交接畫面'));
});

test('收合區：標題加上後面標了 fold 的區塊是一組；沒有標題可掛的 fold 會拿掉', async () => {
  const { units, normalizeFold } = await import('../tools/handbook/doc.js');
  const b = (id, type = 'paragraph', fold) => ({ id, type, ...(fold ? { fold: true } : {}) });
  const list = [b('a', 'paragraph', true), b('t', 'toggle'), b('c1', 'paragraph', true), b('c2', 'bullet', true), b('d'), b('e', 'paragraph', true)];
  normalizeFold(list);
  assert.deepEqual(list.map((x) => !!x.fold), [false, false, true, true, false, false]);
  assert.deepEqual(units(list).map((u) => u.map((x) => x.id)), [['a'], ['t', 'c1', 'c2'], ['d'], ['e']]);
});

test('匯出：收合區展開成小標＋內容，複製文字照行輸出', async () => {
  const { buildDoc } = await import('../admin/handbook-doc.js');
  const data = { cats: [], rules: {}, quick: [], articles: [{ id: 'd1', format: 2, cat: '工作流程', nav: '', title: '直播設定', aliases: [], blocks: [
    { id: 't', type: 'toggle', content: [t('完整步驟')] }, { id: 'c', type: 'paragraph', fold: true, content: [t('裡面的內容')] },
    { id: 'k', type: 'copy', content: [t('【直播】示例標題\n第二行')] },
  ] }] };
  const doc = buildDoc(data, {});
  const at = doc.findIndex((n) => n.t === 'h3' && n.text === '完整步驟');
  assert.deepEqual(doc.slice(at + 1, at + 4).map((n) => n.text), ['裡面的內容', '【直播】示例標題', '第二行']);
});

test('匯出：按鈕寫成「名稱（網址）」', async () => {
  const { buildDoc } = await import('../admin/handbook-doc.js');
  const data = { cats: [], rules: {}, quick: [], articles: [{ id: 'd1', format: 2, cat: '工作流程', nav: '', title: '直播設定', aliases: [], blocks: [{ id: 'b', type: 'button', label: '開啟示例後台', href: 'https://example.com/' }] }] };
  assert.ok(buildDoc(data, {}).some((n) => n.text === '開啟示例後台（https://example.com/）'));
});
