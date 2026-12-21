// 不改版面的小修：清空可復原、分段鈕焦點框、上傳框鍵盤操作、非圖片檔提示、卡片浮起、首頁卡片進工具後的焦點
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const BATCH = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'livereq', 'batch.txt'), 'utf8');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const txt = { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('x') };

async function livereq() {
  const t = await openTool(browser, srv.url, 'livereq');
  await t.frame.evaluate(() => localStorage.clear());
  await t.frame.fill('#src', BATCH);
  await t.frame.click('#run');
  return t;
}

test('直播需求單：清空後可復原，卡片上改過的內容還在', async () => {
  const { frame, page } = await livereq();
  await frame.fill('#dutyName', '甲');
  await frame.locator('.lr-card:not([hidden]) [data-out]').fill('手改過的內容');
  await frame.click('#clear');
  assert.equal(await frame.locator('.lr-card').count(), 0);
  await frame.click('.tbx-toast .t-act');
  assert.equal(await frame.locator('.lr-card').count(), 6);
  assert.equal(await frame.inputValue('#src'), BATCH);
  assert.equal(await frame.locator('.lr-card:not([hidden]) [data-out]').inputValue(), '手改過的內容');
  assert.equal(await frame.textContent('#count'), '共 6 場');
  assert.equal(await frame.locator('.lr-dot').count(), 6);
  assert.equal(await frame.isVisible('#copy'), true);
  await page.close();
});

test('直播需求單：清空後已貼新內容就不蓋掉；本來就空的不跳提醒', async () => {
  const { frame, page } = await livereq();
  await frame.click('#clear');
  await frame.fill('#src', '新的需求單');
  await frame.click('.tbx-toast .t-act');
  assert.equal(await frame.inputValue('#src'), '新的需求單');
  assert.equal(await frame.locator('.lr-card').count(), 0);
  await frame.fill('#src', '');
  await frame.locator('.tbx-toast').first().waitFor({ state: 'attached' });
  await frame.evaluate(() => document.querySelectorAll('.tbx-toast').forEach((e) => e.remove()));
  await frame.click('#clear');
  assert.equal(await frame.locator('.tbx-toast').count(), 0);
  await page.close();
});

for (const [tool, sel] of [['watermark', '.bg-toggle button.active'], ['design', '.bg-toggle button.active']]) {
  test(`${tool}：選中的分段鈕用鍵盤聚焦時看得到焦點框`, async () => {
    const { frame, page } = await openTool(browser, srv.url, tool, { viewport: { width: 1280, height: 900 } });
    await frame.waitForSelector(sel, { state: 'attached' });
    const css = await frame.evaluate((sel) => {
      const el = [...document.querySelectorAll(sel)].find((b) => b.checkVisibility()) || document.querySelector(sel);
      // 設計工具的背景切換在屬性面板裡，沒顯示就複製一顆到 body 量樣式
      let target = el;
      if (!el.checkVisibility()) { const box = document.createElement('div'); box.className = el.parentElement.className; target = el.cloneNode(true); box.append(target); document.body.append(box); }
      target.focus({ focusVisible: true });
      const s = getComputedStyle(target);
      return [target.matches(':focus-visible'), s.outlineStyle, s.outlineWidth];
    }, sel);
    assert.deepEqual(css, [true, 'solid', '2px']);
    await page.close();
  });
}

test('圖片套版：上傳框可用 Enter 與空白鍵開啟選檔', async () => {
  const { frame, page } = await openTool(browser, srv.url, 'pattern');
  const dz = frame.locator('.batch-item-block .dropzone').first();
  await dz.waitFor();
  assert.equal(await dz.getAttribute('role'), 'button');
  // 攔下檔案框的 click 來數次數（真的開系統對話框，連開兩次時 Playwright 偶爾收不到事件）
  await dz.evaluate((el) => { el.opened = 0; el.querySelector('input[type=file]').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); el.opened++; }); });
  for (const key of ['Enter', 'Space']) { await dz.focus(); await page.keyboard.press(key); }
  assert.equal(await dz.evaluate((el) => el.opened), 2);
  await page.close();
});

for (const [tool, input] of [['resize', '#rsDrop + input'], ['collage', '#cgDrop + input'], ['watermark', '#wmPhotoDrop + input'], ['watermark', '#wmLogoDrop + input']]) {
  test(`${tool} ${input}：放進非圖片檔要有說明`, async () => {
    const { frame, page } = await openTool(browser, srv.url, tool);
    await frame.setInputFiles(input, txt);
    const want = input.includes('Logo') ? /無法辨識「note\.txt」為圖片檔/ : /略過 1 個不是圖片的檔案/;
    await frame.waitForFunction((s) => new RegExp(s).test(document.body.textContent), want.source, { timeout: 3000 });
    await page.close();
  });
}

test('卡片浮起效果只給可點的卡片', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(srv.url + 'admin/index.html');
  const card = page.locator('#login');
  await card.waitFor();
  const read = () => card.evaluate((el) => { const s = getComputedStyle(el); return [s.borderTopColor, s.backgroundColor, s.boxShadow, s.cursor]; });
  const before = await read();
  await card.hover({ position: { x: 4, y: 4 } });
  await page.waitForTimeout(300);
  assert.deepEqual(await read(), before);
  assert.notEqual(before[3], 'pointer');
  await page.goto(srv.url + 'index.html');
  await page.waitForSelector('#showcase button.card');
  assert.equal(await page.$eval('#showcase button.card', (e) => getComputedStyle(e).cursor), 'pointer');
  await page.close();
});

test('首頁卡片進工具後，焦點移到工具', async () => {
  const page = await browser.newPage();
  await page.goto(srv.url + 'index.html');
  await page.focus('#showcase .card[data-tool=livereq]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#work .pane:not([hidden]) iframe');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'IFRAME');
  await page.close();
});
