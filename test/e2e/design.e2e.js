const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool, fakeAsset } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, rawBrowser, browser;
test.before(async () => {
  srv = await serve(ROOT);
  rawBrowser = await launch();
  // 沙盒沒有網路：Google Fonts 一律回空樣式表，避免噪音
  browser = {
    newPage: async (o) => {
      const p = await rawBrowser.newPage(o);
      await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      return p;
    },
  };
});
test.after(async () => { await rawBrowser.close(); await srv.close(); });

async function open(opts = {}) {
  const t = await openTool(browser, srv.url, 'design', opts);
  const errors = [];
  t.page.on('pageerror', (e) => errors.push(e.message));
  t.page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  t.errors = errors;
  await t.frame.waitForFunction(() => document.documentElement.dataset.designReady === '1' && window.QPTDesign.ui && QPTDesign.ui.state.zoom > 0);
  await t.frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return t;
}
const curPage = (f) => f.evaluate(() => { const s = QPTDesign.ui.state; return JSON.parse(JSON.stringify(s.doc.pages.find((p) => p.id === s.pageId))); });
async function add(f, what) {
  const before = (await curPage(f)).objects.length;
  await f.click(`#designApp [data-add="${what}"]`);
  await f.waitForFunction((n) => { const s = QPTDesign.ui.state; return s.doc.pages.find((p) => p.id === s.pageId).objects.length > n; }, before);
}
// 用 canvas 產生測試圖
const testPng = (f) => f.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 200; c.height = 120;
  const x = c.getContext('2d'); x.fillStyle = '#e33'; x.fillRect(0, 0, 200, 120);
  const b = await new Promise((r) => c.toBlob(r, 'image/png'));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
});

test('沒密碼：能開啟、加文字／貼圖／形狀並匯出 PNG，沒有錯誤', async () => {
  const { page, frame, errors } = await open();
  await add(frame, 'text');
  await add(frame, 'shape:rect');
  await add(frame, 'sticker:smile');
  assert.equal((await curPage(frame)).objects.length, 3);
  const [dl] = await Promise.all([page.waitForEvent('download'), (async () => {
    await frame.click('#dzExportBtn');
    await frame.waitForSelector('#dzExportDlg:not([hidden])');
    await frame.click('#dzExpGo');
  })()]);
  const buf = fs.readFileSync(await dl.path());
  assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(errors, []);
});

test('沒密碼：加入圖片檔（setInputFiles）後畫布有圖', async () => {
  const { frame, errors } = await open();
  const bytes = await testPng(frame);
  await frame.setInputFiles('#dzImgFile', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
  await frame.waitForFunction(() => QPTDesign.ui.state.doc.pages[0].objects.some((o) => o.type === 'image'));
  assert.deepEqual(errors, []);
});

test('沒密碼：通用貼紙生效、沒有 TVBS 字樣與 WHZ-Heavy', async () => {
  const { frame, requested } = await open();
  const src = await frame.getAttribute('#designApp [data-add="sticker:smile"] img', 'src');
  assert.match(src, /assets-public\/stickers\/smile\.webp$/);
  assert.ok(await frame.evaluate(() => [...document.querySelectorAll('.dz-sticker img')].every((i) => i.complete && i.naturalWidth > 0)));
  await add(frame, 'text');
  const opts = await frame.locator('#dzFont option').evaluateAll((o) => o.map((x) => x.value));
  assert.ok(!opts.includes('WHZ-Heavy'));
  assert.ok(opts.includes('noto-sans-tc-900'));
  assert.equal(await frame.inputValue('#dzFont'), 'noto-sans-tc-900');
  const text = await frame.evaluate(() => document.body.innerText + document.documentElement.outerHTML);
  assert.ok(!/tvbs|WHZ/i.test(text.replace(/<script[\s\S]*?<\/script>/g, '')), '不應出現 TVBS／WHZ 字樣');
  assert.ok(!requested.some((k) => /^(tbao|font-whz)/.test(k)));
});

test('沒密碼：舊專案檔裡的 WHZ-Heavy 會退回預設字型（選單不留空白）', async () => {
  const { frame, errors } = await open();
  await add(frame, 'text');
  await frame.evaluate(() => {
    const s = QPTDesign.ui.state; const id = s.selection[0];
    QPTDesign.core.findObject(s.doc, id).obj.font = 'WHZ-Heavy';
    QPTDesign.ui.select([]); QPTDesign.ui.select([id]);
  });
  assert.equal(await frame.inputValue('#dzFont'), 'noto-sans-tc-900');
  assert.deepEqual(errors, []);
});

test('切換「屬性／圖層」只改 hidden，內容與選取不消失', async () => {
  const { frame } = await open();
  await add(frame, 'text');
  await frame.fill('#dzTextContent', '颱風假');
  const bodyHandle = await frame.$('#dzPanelBody');
  await frame.click('#dzTabLayers');
  assert.equal(await frame.isVisible('#dzPanelBody'), false);
  assert.equal(await frame.isVisible('#dzLayers'), true);
  await frame.click('#dzTabProps');
  assert.equal(await frame.isVisible('#dzPanelBody'), true);
  assert.equal(await frame.inputValue('#dzTextContent'), '颱風假');
  assert.equal(await frame.evaluate((el) => el.isConnected, bodyHandle), true);
  const o = (await curPage(frame)).objects[0];
  assert.equal(o.text, '颱風假');
});

test('切換頁面再切回來，物件還在；切換匯出範圍不重設其他設定', async () => {
  const { frame } = await open();
  await add(frame, 'shape:ellipse');
  await frame.click('#dzPageAdd');
  await frame.waitForFunction(() => QPTDesign.ui.state.doc.pages.length === 2);
  assert.equal((await curPage(frame)).objects.length, 0);
  await frame.evaluate(() => { const s = QPTDesign.ui.state; document.querySelectorAll('#dzPages > *')[0].click(); });
  await frame.waitForFunction(() => QPTDesign.ui.state.doc.pages[0].id === QPTDesign.ui.state.pageId);
  assert.equal((await curPage(frame)).objects.length, 1);
  await frame.click('#dzExportBtn');
  await frame.waitForSelector('#dzExportDlg:not([hidden])');
  await frame.click('#dzExpFmt button[data-v="jpg"]');
  await frame.click('#dzExpRange button[data-v="all"]');
  await frame.click('#dzExpRange button[data-v="cur"]');
  assert.equal(await frame.getAttribute('#dzExpFmt button[data-v="jpg"]', 'class'), 'active');
});

test('頁面順序：不用拖曳，按前移／後移或 Alt＋方向鍵就能調整，並念出新位置', async () => {
  const { page, frame } = await open();
  await frame.click('#dzPageAdd');
  await frame.click('#dzPageAdd');
  await frame.waitForFunction(() => QPTDesign.ui.state.doc.pages.length === 3);
  const ids = () => frame.evaluate(() => QPTDesign.ui.state.doc.pages.map(p => p.id));
  const before = await ids();
  // 目前在第 3 頁：後移不可按、前移可按
  assert.equal(await frame.isDisabled('#dzPageRight'), true);
  await frame.click('#dzPageLeft');
  let now = await ids();
  assert.deepEqual(now, [before[0], before[2], before[1]]);
  assert.match(await frame.textContent('#dzStatus'), /第 3 頁移到第 2 個/);
  // 鍵盤：在目前頁縮圖上按 Alt+ArrowLeft 再往前一格
  await frame.focus('#dzPages .dz-thumb.active');
  await page.keyboard.press('Alt+ArrowLeft');
  now = await ids();
  assert.deepEqual(now, [before[2], before[0], before[1]]);
  assert.equal(await frame.isDisabled('#dzPageLeft'), true);
});

test('沒用 localStorage 存設計內容', async () => {
  const { page, frame } = await open();
  await add(frame, 'text');
  await frame.click('#dzTabLayers');
  const keys = await frame.evaluate(() => Object.keys(localStorage));
  assert.deepEqual(keys.filter((k) => /design/i.test(k)), []);
  void page;
});

test('有密碼：要求公司貼圖與字型、WHZ-Heavy 出現在選單並成為預設', async () => {
  const { frame, requested, errors } = await open({ company: true, assets: { 'font-whz-heavy': fakeAsset() } });
  assert.ok(requested.includes('font-whz-heavy'), requested.join());
  for (const s of ['smile', 'shock', 'cry', 'angry', 'kiss', 'laugh', 'meh']) assert.ok(requested.includes('tbao-' + s), s);
  const src = await frame.getAttribute('#designApp [data-add="sticker:smile"] img', 'src');
  assert.match(src, /^blob:/);
  await add(frame, 'text');
  const opts = await frame.locator('#dzFont option').evaluateAll((o) => o.map((x) => x.value));
  assert.ok(opts.includes('WHZ-Heavy'));
  assert.equal(await frame.inputValue('#dzFont'), 'WHZ-Heavy');
  assert.equal((await curPage(frame)).objects[0].font, 'WHZ-Heavy');
  // 假字型檔不是真的字型，載入失敗只會退回備用字型，不應丟錯
  assert.deepEqual(errors.filter((e) => !/font|Failed to load/i.test(e)), []);
});

test('快捷鍵提示預設收起，按「？快捷鍵」顯示，Esc 關閉；「套用」不斷行', async () => {
  const t = await open();
  const f = t.frame;
  assert.equal(await f.locator('#dzKeys').isHidden(), true);
  await f.click('#dzKeysBtn');
  assert.equal(await f.locator('#dzKeys').isVisible(), true);
  await t.page.keyboard.press('Escape');
  assert.equal(await f.locator('#dzKeys').isHidden(), true);
  await f.click('#dzKeysBtn'); await f.click('#dzKeysBtn');
  assert.equal(await f.locator('#dzKeys').isHidden(), true);
  const h = await f.evaluate(() => { const b = document.getElementById('dzPageApply'); return [b.getBoundingClientRect().height, parseFloat(getComputedStyle(b).lineHeight) || 0, getComputedStyle(b).whiteSpace]; });
  assert.equal(h[2], 'nowrap');
  assert.ok(h[0] < 48, `套用按鈕高度 ${h[0]}`);
  await t.page.close();
});

// ---- 手機：畫布優先，屬性／圖層用底部抽屜 ----
async function openMobile(w = 390) {
  const t = await openTool(browser, srv.url, 'design', { viewport: { width: w, height: 760 } });
  t.errors = [];
  t.page.on('pageerror', (e) => t.errors.push(e.message));
  await t.frame.waitForFunction(() => document.documentElement.dataset.designReady === '1' && window.QPTDesign.ui && QPTDesign.ui.state.zoom > 0);
  return t;
}

test('手機：屬性／圖層抽屜切換後內容保留，ARIA 正確，320px 無水平溢位', async () => {
  for (const w of [320, 390]) {
    const { page, frame, errors } = await openMobile(w);
    assert.equal(await frame.isVisible('#dzPanel'), false, '預設收合，畫布優先');
    assert.equal(await frame.getAttribute('#dzSheetProps', 'aria-expanded'), 'false');
    await add(frame, 'text');
    await frame.click('#dzSheetProps');
    assert.equal(await frame.isVisible('#dzPanel'), true);
    assert.equal(await frame.getAttribute('#dzSheetProps', 'aria-expanded'), 'true');
    assert.equal(await frame.getAttribute('#dzSheetLayers', 'aria-expanded'), 'false');
    // 改一個屬性值（弧度數字框），切到圖層再切回，值與 DOM 節點都還在
    await frame.evaluate(() => { window.__mark = document.getElementById('dzPanelBody').firstElementChild; });
    await frame.fill('#dzF-arcNum', '45');
    await frame.click('#dzSheetLayers');
    assert.equal(await frame.isVisible('#dzLayers'), true);
    assert.equal(await frame.isVisible('#dzPanelBody'), false);
    assert.ok(await frame.locator('.dz-layer').count() >= 1);
    await frame.click('#dzSheetProps');
    assert.equal(await frame.inputValue('#dzF-arcNum'), '45');
    assert.equal(await frame.evaluate(() => window.__mark === document.getElementById('dzPanelBody').firstElementChild), true, 'DOM 沒有重建');
    // 收合後再開，內容仍在
    await frame.click('#dzSheetClose');
    assert.equal(await frame.isVisible('#dzPanel'), false);
    await frame.click('#dzSheetProps');
    assert.equal(await frame.inputValue('#dzF-arcNum'), '45');
    // 保留的功能入口都還在
    for (const id of ['#dzUndoBtn', '#dzRedoBtn', '#dzOpenBtn', '#dzSaveBtn', '#dzPageAdd', '#dzExportBtn']) assert.equal(await frame.locator(id).count(), 1, id);
    // 無整頁水平捲動
    const ov = await frame.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(ov.sw <= ov.cw, `${w}px 水平溢位 ${ov.sw}>${ov.cw}`);
    // 面板內可輸入欄位都有可及名稱、輸入字 >=16px
    const bad = await frame.evaluate(() => [...document.querySelectorAll('#dzPanel input, #dzPanel select, #dzPanel textarea')].filter((e) => e.type !== 'hidden' && e.offsetParent !== null).filter((e) => {
      const lab = e.getAttribute('aria-label') || (e.labels && e.labels.length) || e.getAttribute('aria-labelledby') || e.title;
      const small = parseFloat(getComputedStyle(e).fontSize) < 16 && !['range', 'checkbox', 'radio', 'color'].includes(e.type);
      return !lab || small;
    }).map((e) => e.id || e.className));
    assert.deepEqual(bad, []);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('手機：工具列在畫布正下方；開啟／存專案收在「更多」選單，Esc 關閉', async () => {
  const { page, frame } = await open({ viewport: { width: 375, height: 740 } });
  const box = (s) => frame.locator(s).boundingBox();
  const stage = await box('#dzStage'), tools = await box('#dzTools'), pages = await box('.dz-pagebar');
  assert.ok(tools.y > stage.y && tools.y < pages.y, '工具列在畫布與頁面列之間');
  assert.equal(await frame.isVisible('#dzSaveBtn'), false);
  await frame.click('#dzMoreBtn');
  assert.equal(await frame.getAttribute('#dzMoreBtn', 'aria-expanded'), 'true');
  assert.equal(await frame.isVisible('#dzSaveBtn'), true);
  await frame.press('#dzMoreBtn', 'Escape');
  assert.equal(await frame.isVisible('#dzSaveBtn'), false);
  await page.close();
});

test('仙人掌明體分片：常用字只載核心片（不載 10MB 整檔）；輸入罕用字才補載對應分片', async () => {
  const { page, frame, errors } = await open();
  const woff = [];
  page.on('request', (r) => { const m = /\/(cactus-classical-serif[^/?]*\.woff2)/.exec(r.url()); if (m) woff.push(m[1]); });
  await add(frame, 'text');
  await frame.selectOption('#dzFont', 'cactus');
  await frame.fill('#dzTextContent', '臺灣新聞小編，今天 ABC123！');
  await frame.waitForFunction(() => QPTDesign.fonts.state('cactus') === 'loaded');
  await page.waitForTimeout(300);
  assert.deepEqual(woff, ['cactus-classical-serif.s00.woff2']);
  await frame.fill('#dzTextContent', '臺灣新聞小編，今天 ABC123！龘');
  await frame.waitForFunction(() => QPTDesign.fonts.state('cactus') === 'loaded');
  await frame.waitForFunction(() => [...document.fonts].filter((f) => f.family.includes('Cactus') && f.status === 'loaded').length === 2);
  assert.equal(woff.length, 2);
  assert.ok(!woff.includes('cactus-classical-serif.woff2'), '分片模式不該載整檔');
  assert.deepEqual(errors, []);
  await page.close();
});

test('有密碼：貼圖下載慢時介面先能用、貼圖列是骨架格，到齊後補上', async () => {
  const delays = {};
  for (const s of ['smile', 'shock', 'cry', 'angry', 'kiss', 'laugh', 'meh']) delays['tbao-' + s] = 3000;
  const { frame } = await open({ company: true, delays });
  assert.equal(await frame.locator('#designApp .dz-sticker img.sk').count(), 7);
  await add(frame, 'text');   // 貼圖還沒到就能操作
  await add(frame, 'sticker:smile');
  await frame.waitForFunction(() => !document.querySelector('#designApp .dz-sticker img.sk'), null, { timeout: 8000 });
  await frame.waitForFunction(() => [...document.querySelectorAll('.dz-sticker img')].every((i) => /^blob:/.test(i.src) && i.complete && i.naturalWidth > 0));
});
