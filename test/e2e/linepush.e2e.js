const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool, fakeAsset } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const RED = fakeAsset([200, 30, 30]);
const BLUE = fakeAsset([30, 60, 200]);

// 目前顯示的版面裡，第 i 格的檔案輸入／文字輸入
const cellSel = (i) => `#cellsList > div:not([hidden]) .cell-box:nth-child(${i + 1})`;
async function putPhoto(frame, i, buf = RED) {
  await frame.setInputFiles(`${cellSel(i)} input[type=file]`, { name: `p${i}.png`, mimeType: 'image/png', buffer: buf });
}
async function setLine(frame, i, text, which = 0) {
  await frame.evaluate(({ sel, text, which }) => {
    const el = document.querySelectorAll(`${sel} .field-row input`)[which];
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, { sel: cellSel(i), text, which });
}
async function clickTab(frame, text) {
  await frame.locator('.mode-tab', { hasText: text }).click();
}
async function open(opts = {}) {
  const { touch = false, ...toolOpts } = opts;
  let target = browser;
  if (touch) {
    const context = await browser.newContext({ hasTouch: true, viewport: toolOpts.viewport || { width: 400, height: 900 } });
    target = { newPage: () => context.newPage() };
  }
  const t = await openTool(target, srv.url, 'linepush', { viewport: { width: 1280, height: 860 }, ...toolOpts });
  await t.frame.waitForSelector('.mode-tab');
  await t.frame.evaluate(() => document.fonts.ready);
  const errors = [];
  t.page.on('pageerror', (e) => errors.push(e.message));
  t.page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|fonts\.g/.test(m.text())) errors.push(m.text()); });
  t.errors = errors;
  return t;
}
// 下載本頁並解出像素：回傳 { w, h, px(x,y) → [r,g,b,a] }
async function exportPage(t) {
  await t.frame.click('#nextStepBtn');
  await t.frame.waitForSelector('#downloadJpgBtn:not([hidden])');
  const [dl] = await Promise.all([t.page.waitForEvent('download'), t.frame.click('#downloadJpgBtn')]);
  const file = await dl.path();
  const b64 = fs.readFileSync(file).toString('base64');
  const info = await t.frame.evaluate(async (b64) => {
    const img = new Image();
    await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    window.__exp = x.getImageData(0, 0, c.width, c.height);
    return { w: img.width, h: img.height };
  }, b64);
  const px = (x, y) => t.frame.evaluate(([x, y]) => { const d = window.__exp, i = (y * d.width + x) * 4; return [d.data[i], d.data[i + 1], d.data[i + 2], d.data[i + 3]]; }, [x, y]);
  return { ...info, px, name: dl.suggestedFilename() };
}
const near = (a, b, tol = 6) => b.every((v, i) => Math.abs(a[i] - v) <= tol);

test('沒密碼：頁面沒有公司字樣與公司版面選項', async () => {
  const t = await open();
  const text = await t.frame.evaluate(() => document.body.innerText + ' ' + document.body.textContent);
  assert.ok(!/TVBS/i.test(text), '不該出現 TVBS');
  assert.ok(!/黃色標題條|拍立得|T寶|娛樂/.test(text), '不該出現公司版面字樣');
  const tabs = await t.frame.$$eval('.mode-tab', (els) => els.map((e) => e.textContent));
  assert.deepEqual(tabs, ['六宮格', '四格']);
  assert.deepEqual(t.errors, []);
});

test('沒密碼：四格 輸出 1040×1040，格縫是底色，說明留空不畫', async () => {
  const t = await open();
  await clickTab(t.frame, '四格');
  await t.frame.evaluate(() => {
    const el = document.getElementById('g4Bg'); el.value = '#112233'; el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (let i = 0; i < 4; i++) await putPhoto(t.frame, i, i % 2 ? BLUE : RED);
  await setLine(t.frame, 0, '第一格說明');          // 只有第 1 格有說明
  const out = await exportPage(t);
  assert.equal(out.w, 1040);
  assert.equal(out.h, 1040);
  assert.ok(near(await out.px(519, 100), [0x11, 0x22, 0x33]), '直縫是底色 ' + await out.px(519, 100));
  assert.ok(near(await out.px(100, 519), [0x11, 0x22, 0x33]), '橫縫是底色');
  assert.ok(near(await out.px(519, 519), [0x11, 0x22, 0x33]), '中心是底色');
  assert.ok(near(await out.px(100, 100), [200, 30, 30]), '第 1 格是照片');
  assert.ok(near(await out.px(800, 100), [30, 60, 200]), '第 2 格是照片');
  // 第 1 格說明條位置 x 24..、y 514-24-60=430..490：條內是 #202124 混照片(.88)，約 (45,42,45)
  const bar = await out.px(30, 460);
  assert.ok(bar[0] < 80 && bar[2] < 80, `第 1 格有說明條 ${bar}`);
  // 第 2 格沒填說明：同一位置仍是照片
  assert.ok(near(await out.px(526 + 30, 460), [30, 60, 200]), '第 2 格說明留空不畫');
  assert.deepEqual(t.errors, []);
});

test('沒密碼：六宮格（單張）輸出 1040×800', async () => {
  const t = await open();
  for (let i = 0; i < 6; i++) { await putPhoto(t.frame, i); await setLine(t.frame, i, `標題${i}`, 0); await setLine(t.frame, i, '第二行', 1); }
  const out = await exportPage(t);
  assert.equal(out.w, 1040);
  assert.equal(out.h, 800);
  assert.deepEqual(t.errors, []);
});

test('工具內切換不清空內容（版面、頁面、說明、照片）', async () => {
  const t = await open();
  // 六宮格填內容
  await setLine(t.frame, 0, '甲標題', 0);
  await setLine(t.frame, 0, '甲第二行', 1);
  await putPhoto(t.frame, 0);
  // 切到四格 填內容
  await clickTab(t.frame, '四格');
  await setLine(t.frame, 1, '四格說明', 0);
  await putPhoto(t.frame, 1, BLUE);
  await t.frame.evaluate(() => { const el = document.getElementById('g4Cap'); el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await t.frame.click('.page-tab[data-page="1"]');
  await setLine(t.frame, 2, '第二頁說明', 0);
  // 回六宮格：內容還在
  await clickTab(t.frame, '六宮格');
  assert.equal(await t.frame.inputValue(`${cellSel(0)} .field-row input >> nth=0`), '甲標題');
  assert.equal(await t.frame.inputValue(`${cellSel(0)} .field-row input >> nth=1`), '甲第二行');
  assert.match(await t.frame.textContent(`${cellSel(0)} .dz-text`), /已載入/);
  // 再回四格：說明、照片、第二頁、字色都在
  await clickTab(t.frame, '四格');
  assert.equal(await t.frame.inputValue(`${cellSel(2)} .field-row input >> nth=0`), '第二頁說明');
  await t.frame.click('.page-tab[data-page="0"]');
  assert.equal(await t.frame.inputValue(`${cellSel(1)} .field-row input >> nth=0`), '四格說明');
  assert.match(await t.frame.textContent(`${cellSel(1)} .dz-text`), /已載入/);
  assert.equal(await t.frame.inputValue('#g4Cap'), '#ff0000');
  await t.frame.click('.page-tab[data-page="1"]');
  assert.equal(await t.frame.inputValue('#g4Cap'), '#ffffff', '字色每頁各自一份');
  // 步驟 1 ↔ 2 切換後也還在
  await t.frame.click('#nextStepBtn');
  await t.frame.click('#backStepBtn');
  assert.equal(await t.frame.inputValue(`${cellSel(2)} .field-row input >> nth=0`), '第二頁說明');
  assert.deepEqual(t.errors, []);
});

test('有密碼：要求黃色標題條與娛樂四格素材，公司版面出現，沒有四格', async () => {
  const t = await open({ company: true });
  await t.frame.waitForFunction(() => document.querySelectorAll('.mode-tab').length === 2);
  assert.ok(t.requested.includes('line-header') || t.requested.includes('line-grid4-ent'), `requested=${t.requested}`);
  assert.ok(t.requested.includes('line-header'));
  assert.ok(t.requested.includes('line-grid4-ent'));
  assert.ok(t.requested.includes('font-taipei-sans-bold'), `requested=${t.requested}`);
  assert.ok(t.requested.some((k) => k.startsWith('tbao-')), '貼圖走公司素材');
  const tabs = await t.frame.$$eval('.mode-tab', (els) => els.map((e) => e.textContent));
  assert.deepEqual(tabs, ['新聞', '娛樂']);
  assert.ok(!tabs.includes('四格'), '公司模式不出現四格');
  // 新聞與娛樂切換不清空
  await setLine(t.frame, 0, '新聞一', 0);
  await clickTab(t.frame, '娛樂');
  await setLine(t.frame, 0, '娛樂一', 0);
  await clickTab(t.frame, '新聞');
  assert.equal(await t.frame.inputValue(`${cellSel(0)} .field-row input >> nth=0`), '新聞一');
  await clickTab(t.frame, '娛樂');
  assert.equal(await t.frame.inputValue(`${cellSel(0)} .field-row input >> nth=0`), '娛樂一');
  // 新聞第 1 頁有頂部標籤（公司版）
  await clickTab(t.frame, '新聞');
  assert.ok(t.errors.length === 0, t.errors.join('|'));
});


async function useClipboard(t, { fail = false, fallback = false } = {}) {
  await t.frame.evaluate(({ fail, fallback }) => {
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => {
      if (fail) throw new Error('blocked');
      window.__copied.push(text);
    } } });
    document.execCommand = () => {
      if (!fallback) return false;
      window.__copied.push(document.querySelector('textarea[style*="-9999px"]').value);
      return true;
    };
  }, { fail, fallback });
}
async function fillLink(t, url, title = '第一則標題') {
  await t.page.route('https://og-image-proxy.19jpz-3.workers.dev/**', r => r.fulfill({
    contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: RED,
  }));
  await t.frame.fill('#quickfillText', '★' + title + '\n' + url);
  await t.frame.click('#quickfillBtn');
  await t.frame.waitForFunction(() => /圖片抓取完成/.test(document.getElementById('statusToast').textContent));
}
async function cellPoint(t, index = 0, cols = 3) {
  const b = await t.frame.locator('#canvas').boundingBox();
  return { x: b.x + b.width * ((index % cols) + .5) / cols, y: b.y + b.height * (Math.floor(index / cols) + .5) / 2 };
}
async function hoverCell(t, index = 0, cols = 3) {
  const p = await cellPoint(t, index, cols);
  await t.page.mouse.move(p.x, p.y);
  await t.frame.waitForSelector('#cellCopyBtn:not([hidden])');
}

test('Super8：送出本頁 JPG 與各格 UTM，確認草稿回覆後才顯示成功', async () => {
  const t = await open({ viewport: { width: 400, height: 900 } });
  await t.frame.evaluate(() => {
    window.__super8 = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.source !== 'tbx-web' || data.op !== 'linepush.super8_save_draft') return;
      window.__super8.push(data.payload);
      window.postMessage({ source: 'tbx-ext', nonce: data.nonce, ok: true, data: window.__super8.length === 1 ? { saved: true } : { filled: true } }, '*');
    });
  });
  const action = t.frame.locator('#super8FillBtn');
  assert.equal(await action.isHidden(), true);
  await fillLink(t, 'https://news.tvbs.com.tw/world/7654321?old=1', '第一則標題\nhttps://news.tvbs.com.tw/life/1234567?old=1\n★第二則\n★第三則\n★第四則');
  for (let i = 0; i < 6; i++) {
    await putPhoto(t.frame, i, i < 3 ? RED : BLUE);
    await setLine(t.frame, i, `標題 ${i + 1}`);
    await setLine(t.frame, i, '第二行', 1);
  }
  await t.frame.click('#nextStepBtn');
  // 側欄：網址不足 6 則，建立鈕停用並在上方寫出原因
  assert.match(await t.frame.textContent('#s8pWhy'), /請先補齊第 1 頁/);
  assert.equal(await t.frame.getAttribute('#super8CreateBtn', 'aria-disabled'), 'true');
  const box = await action.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 400 && box.height >= 44);
  await action.click();
  await t.frame.waitForFunction(() => /已存成 Super8 草稿/.test(document.querySelector('#statusToast').textContent));
  const result = await t.frame.evaluate(async () => {
    const { image, ...payload } = window.__super8[0];
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + image;
    await img.decode();
    return { ...payload, bytes: atob(image).length, jpeg: image.startsWith('/9j/'), size: [img.width, img.height] };
  });
  assert.deepEqual(result.size, [1040, 800]);
  assert.deepEqual([result.width, result.height], result.size);
  assert.ok(result.jpeg && result.bytes <= 2_000_000);
  const [top, lower] = result.areas;
  assert.equal(result.areas.length, 2);
  assert.equal(top.url, 'https://news.tvbs.com.tw/life/1234567?utm_source=LineNewsPush&utm_medium=push');
  assert.equal(lower.url, 'https://news.tvbs.com.tw/world/7654321?utm_source=LineNewsPush&utm_medium=push');
  assert.deepEqual([top.x, top.width, lower.x, lower.width], [0, 347, 0, 347]);
  assert.ok(top.y + top.height <= lower.y && lower.y + lower.height === 800);
  await action.click();
  await t.frame.waitForFunction(() => document.querySelector('#statusToast').classList.contains('error'));
  assert.match(await t.frame.textContent('#statusToast'), /無法確認 Super8 是否已儲存草稿/);
  await t.frame.click('.page-tab[data-page="1"]');
  assert.equal(await action.isHidden(), true);
  assert.deepEqual(t.errors, []);
});

test('複製推播連結：最後一步 hover、只複製網址並清除舊參數，切頁／返回編輯清掉按鈕', async () => {
  const t = await open();
  await useClipboard(t);
  await fillLink(t, 'https://news.tvbs.com.tw/world/7654321?other=old#top', '第一則標題\nhttps://news.tvbs.com.tw/life/1234567?utm_source=old&x=1#top\n★第二則\n★第三則\n★第四則\n★第五則\n★第六則\n★第二頁標題');
  assert.equal(await t.frame.isHidden('#cellCopyBtn'), true);
  await t.frame.click('#nextStepBtn');
  await hoverCell(t);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '複製推播連結');
  const p = await cellPoint(t);
  const shade = await t.frame.evaluate(() => {
    const c = document.getElementById('canvas');
    return [...c.getContext('2d').getImageData(100, 100, 1, 1).data];
  });
  assert.ok(shade[0] < 200 && shade[0] > 170, '選取格以黑色10%反灰');
  await t.frame.click('#cellCopyBtn');
  assert.deepEqual(await t.frame.evaluate(() => window.__copied), ['https://news.tvbs.com.tw/life/1234567?utm_source=LineNewsPush&utm_medium=push']);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '已複製 ✓');
  await t.page.screenshot({ path: '/tmp/linepush-copy-hover.png', fullPage: false });
  await t.frame.click('.page-tab[data-page="1"]');
  assert.equal(await t.frame.isHidden('#cellCopyBtn'), true);
  await hoverCell(t);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '複製推播連結', '第二頁同index不可殘留已複製提示');
  await t.frame.click('#cellCopyBtn');
  assert.equal((await t.frame.evaluate(() => window.__copied))[1], 'https://news.tvbs.com.tw/world/7654321?utm_source=LineNewsPush&utm_medium=push');
  await hoverCell(t, 1);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '這格沒有連結');
  await t.frame.click('#cellCopyBtn');
  assert.equal((await t.frame.evaluate(() => window.__copied)).length, 2);
  assert.match(await t.frame.textContent('#statusToast'), /沒有連結/);
  await t.frame.click('#backStepBtn');
  assert.equal(await t.frame.isHidden('#cellCopyBtn'), true);
  await t.page.mouse.move(p.x, p.y);
  assert.equal(await t.frame.isHidden('#cellCopyBtn'), true);
  assert.deepEqual(t.errors, []);
});

test('複製推播連結：公司新聞與娛樂各用正確UTM，版面切換清掉舊狀態', async () => {
  const t = await open({ company: true });
  await useClipboard(t);
  await fillLink(t, 'https://news.tvbs.com.tw/life/1234567?old=1');
  await t.frame.click('#nextStepBtn');
  await hoverCell(t);
  await t.frame.click('#cellCopyBtn');
  await clickTab(t.frame, '娛樂');
  assert.equal(await t.frame.isHidden('#cellCopyBtn'), true);
  await fillLink(t, 'https://news.tvbs.com.tw/entertainment/7654321?old=1#x', '娛樂標題');
  await t.frame.click('#nextStepBtn');
  await hoverCell(t, 0, 2);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '複製推播連結');
  await t.frame.click('#cellCopyBtn');
  assert.deepEqual(await t.frame.evaluate(() => window.__copied), [
    'https://news.tvbs.com.tw/life/1234567?utm_source=LineNewsPush&utm_medium=push',
    'https://news.tvbs.com.tw/entertainment/7654321?utm_source=LineNewsPush&utm_medium=enewsline'
  ]);
  assert.deepEqual(t.errors, []);
});

test('複製推播連結：觸控第一次只選格子、第二次點按鈕才複製', async () => {
  const t = await open({ touch: true, viewport: { width: 400, height: 900 } });
  await useClipboard(t);
  await fillLink(t, 'https://news.tvbs.com.tw/life/1234567?old=1');
  await t.frame.click('#nextStepBtn');
  const p = await cellPoint(t);
  await t.page.touchscreen.tap(p.x, p.y);
  await t.frame.waitForSelector('#cellCopyBtn:not([hidden])');
  assert.deepEqual(await t.frame.evaluate(() => window.__copied), []);
  await t.frame.waitForFunction(() => getComputedStyle(document.getElementById('cellCopyBtn')).pointerEvents !== 'none');
  const button = await t.frame.locator('#cellCopyBtn').boundingBox();
  assert.ok(button.x >= 0 && button.x + button.width <= 400, '複製按鈕不超出窄版視窗');
  await t.frame.tap('#cellCopyBtn');
  assert.equal((await t.frame.evaluate(() => window.__copied)).length, 1);
  assert.deepEqual(t.errors, []);
});

test('複製推播連結：clipboard備援成功與全部拒絕時有正確回饋', async () => {
  const t = await open();
  await fillLink(t, 'https://news.tvbs.com.tw/life/1234567');
  await t.frame.click('#nextStepBtn');
  await useClipboard(t, { fail: true, fallback: true });
  await hoverCell(t);
  await t.frame.click('#cellCopyBtn');
  assert.equal((await t.frame.evaluate(() => window.__copied)).length, 1);
  await useClipboard(t, { fail: true });
  await t.frame.click('#cellCopyBtn');
  assert.match(await t.frame.textContent('#statusToast'), /無法複製/);
  assert.deepEqual(await t.frame.evaluate(() => window.__copied), []);
  assert.deepEqual(t.errors, []);
});

test('複製推播連結：反灰與複製按鈕不污染下載圖片', async () => {
  const t = await open();
  await useClipboard(t);
  await fillLink(t, 'https://news.tvbs.com.tw/life/1234567');
  for (let i = 0; i < 6; i++) { await putPhoto(t.frame, i); await setLine(t.frame, i, `標題${i}`, 0); await setLine(t.frame, i, '第二行', 1); }
  await t.frame.click('#nextStepBtn');
  await hoverCell(t);
  await t.page.screenshot({ path: '/tmp/linepush-copy-ready.png', fullPage: false });
  const [dl] = await Promise.all([t.page.waitForEvent('download'), t.frame.dispatchEvent('#downloadJpgBtn', 'click')]);
  const b64 = fs.readFileSync(await dl.path()).toString('base64');
  const px = await t.frame.evaluate(async b64 => {
    const image = new Image();
    await new Promise((r, j) => { image.onload = r; image.onerror = j; image.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const g = c.getContext('2d'); g.drawImage(image, 0, 0);
    return [...g.getImageData(100, 100, 1, 1).data];
  }, b64);
  assert.ok(near(px, [200, 30, 30]), '下載圖沒有選取反灰');
  assert.deepEqual(t.errors, []);
});

test('載入：字型與貼圖慢也先顯示介面，貼圖列先放骨架、載好換成貼圖', async () => {
  const delays = { 'font-taipei-sans-bold': 3000 };
  for (const k of ['smile', 'shock', 'cry', 'angry', 'kiss', 'laugh', 'meh']) delays['tbao-' + k] = 3000;
  const t = await openTool(browser, srv.url, 'linepush', { company: true, delays, viewport: { width: 1280, height: 860 } });
  const t0 = Date.now();
  await t.frame.waitForSelector('.mode-tab');
  await t.frame.waitForFunction(() => !document.body.classList.contains('is-loading'));
  assert.ok(Date.now() - t0 < 2000, '介面不該等字型與貼圖');
  assert.equal(await t.frame.locator('.sticker-sk').count(), 7);
  assert.equal(await t.frame.locator('.sticker-btn').count(), 0);
  assert.equal(await t.frame.locator('.sticker-sk').first().evaluate((el) => getComputedStyle(el).animationName), 'sk-shimmer');
  await clickTab(t.frame, '娛樂');
  assert.ok(await t.frame.locator('.mode-tab', { hasText: '娛樂' }).evaluate((b) => b.classList.contains('active')));
  await t.frame.waitForSelector('.sticker-btn', { timeout: 8000 });
  assert.equal(await t.frame.locator('.sticker-btn').count(), 7);
  assert.equal(await t.frame.locator('.sticker-sk').count(), 0);
  await t.page.close();
});

test('載入：套版還沒好時畫布、版面頁籤顯示骨架動畫，好了就拿掉', async () => {
  const t = await openTool(browser, srv.url, 'linepush', { company: true, delays: { 'line-header': 1500, 'line-grid4-ent': 1500 }, viewport: { width: 1280, height: 860 } });
  assert.ok(await t.frame.evaluate(() => document.body.classList.contains('is-loading')));
  assert.equal(await t.frame.evaluate(() => getComputedStyle(document.querySelector('canvas')).animationName), 'sk-shimmer');
  assert.equal(await t.frame.evaluate(() => getComputedStyle(document.querySelector('.mode-tabs'), '::before').animationName), 'sk-shimmer');
  await t.frame.waitForSelector('.mode-tab');
  await t.frame.waitForFunction(() => !document.body.classList.contains('is-loading'));
  assert.equal(await t.frame.evaluate(() => getComputedStyle(document.querySelector('canvas')).animationName), 'none');
  await t.page.close();
});

test('複製推播連結：按住時按鈕不跑位（按下縮小不能蓋掉置中定位），放開才算點到並複製', async () => {
  const t = await open();
  await useClipboard(t);
  await fillLink(t, 'https://news.tvbs.com.tw/life/1234567', '第一則標題\nhttps://news.tvbs.com.tw/life/1234567\n★第二則\n★第三則\n★第四則\n★第五則\n★第六則');
  await t.frame.click('#nextStepBtn');
  await hoverCell(t);
  const btn = t.frame.locator('#cellCopyBtn');
  const before = await btn.boundingBox();
  const cx = before.x + before.width / 2, cy = before.y + before.height / 2;
  await t.page.mouse.move(cx, cy);
  await t.page.mouse.down();
  await new Promise((r) => setTimeout(r, 250));   // 真人按住約 0.1～0.3 秒，等縮小動畫跑完
  const held = await btn.boundingBox();
  assert.ok(Math.abs((held.x + held.width / 2) - cx) < 2 && Math.abs((held.y + held.height / 2) - cy) < 2, `按住時中心不能偏移（${JSON.stringify(before)} → ${JSON.stringify(held)}）`);
  assert.ok(held.width < before.width, '按下仍有縮小效果');
  await t.page.mouse.up();
  await t.frame.waitForFunction(() => (window.__copied || []).length === 1);
  assert.equal(await t.frame.textContent('#cellCopyBtn'), '已複製 ✓');
  await t.page.close();
});

// 換頁：頁籤在預覽下方、電腦版預覽外側方向鈕、手機左右滑動
const activePg = (frame) => frame.evaluate(() => Number(document.querySelector('.page-tab.active').dataset.page));
async function swipeCanvas(frame, fx, fy, dx, dy = 0) {
  await frame.evaluate(({ fx, fy, dx, dy }) => {
    const cv = document.getElementById('canvas'), r = cv.getBoundingClientRect();
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    const mk = (cx, cy) => new Touch({ identifier: 1, target: cv, clientX: cx, clientY: cy });
    const fire = (type, t, list) => cv.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [t] }));
    const a = mk(x, y), m = mk(x + dx / 2, y + dy / 2), b = mk(x + dx, y + dy);
    fire('touchstart', a, [a]); fire('touchmove', m, [m]); fire('touchmove', b, [b]); fire('touchend', b, []);
  }, { fx, fy, dx, dy });
}

test('換頁：頁籤在預覽下方；方向鈕在預覽外、不被左側面板蓋住，第 1 頁只有 ›、第 2 頁只有 ‹', async () => {
  for (const viewport of [{ width: 1280, height: 860 }, { width: 1024, height: 768 }]) {
    const t = await open({ viewport });
    const f = t.frame;
    const box = (sel) => f.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }, sel);
    const cv = await box('#canvas'), tabs = await box('.page-tabs');
    assert.ok(tabs.t >= cv.b, `頁籤要在預覽下方（${viewport.width}）`);
    assert.equal(await f.isVisible('#pgNext'), true);
    assert.equal(await f.isVisible('#pgPrev'), false);
    const next = await box('#pgNext');
    assert.ok(next.l >= cv.r && next.r <= viewport.width, `› 在預覽右外側且在視窗內（${viewport.width}）`);
    await f.click('#pgNext');
    assert.equal(await activePg(f), 1);
    assert.equal(await f.isVisible('#pgNext'), false);
    const prev = await box('#pgPrev'), panel = await box('#quickfillBox');
    assert.ok(prev.r <= cv.l, '‹ 在預覽左外側');
    assert.ok(prev.l >= panel.r, `‹ 不被快速填入面板蓋住（${viewport.width}）`);
    // 確認點得到（不是被面板擋住）
    await f.click('#pgPrev');
    assert.equal(await activePg(f), 0);
    // 畫面檢查步驟也能換頁
    await putPhoto(f, 0);
    await f.click('#nextStepBtn');
    await f.click('#pgNext');
    assert.equal(await activePg(f), 1);
    assert.deepEqual(t.errors, []);
    await t.page.close();
  }
});

test('換頁（手機）：沒有方向鈕；空白處左右滑換頁；按在照片上拖曳不換頁', async () => {
  const t = await open({ touch: true, viewport: { width: 390, height: 844 } });
  const f = t.frame;
  assert.equal(await f.isVisible('#pgNext'), false);
  await swipeCanvas(f, 0.5, 0.5, -120);
  assert.equal(await activePg(f), 1, '往左滑到第 2 頁');
  assert.equal(await f.evaluate(() => document.querySelector('.page-tab[data-page="1"]').classList.contains('active')), true);
  await swipeCanvas(f, 0.5, 0.5, 30);
  assert.equal(await activePg(f), 1, '滑太短不換頁');
  await swipeCanvas(f, 0.5, 0.5, 40, 120);
  assert.equal(await activePg(f), 1, '主要是直向不換頁');
  await swipeCanvas(f, 0.5, 0.5, 120);
  assert.equal(await activePg(f), 0, '往右滑回第 1 頁');
  // 第 1 格放照片，按在照片上往左拖＝移動照片，不換頁
  await putPhoto(f, 0);
  await f.waitForSelector('#nextStepBtn:not(.is-disabled)');   // 照片載入完成
  await swipeCanvas(f, 0.15, 0.25, -120);
  assert.equal(await activePg(f), 0, '拖照片不換頁');
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('手機版不擁擠：標題列一列、預覽在最上且點格子後仍在畫面內、底部一列、貼圖按了才彈出', async () => {
  const t = await open({ touch: true, viewport: { width: 390, height: 664 } });
  const f = t.frame;
  const rect = (sel) => f.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { t: r.top, b: r.bottom, h: r.height }; }, sel);
  // 點第 1 格
  await f.evaluate(() => {
    const cv = document.getElementById('canvas'), r = cv.getBoundingClientRect();
    const o = { bubbles: true, clientX: r.left + r.width * 0.15, clientY: r.top + r.height * 0.25 };
    cv.dispatchEvent(new MouseEvent('mousedown', o)); window.dispatchEvent(new MouseEvent('mouseup', o));
  });
  await f.evaluate(() => window.scrollTo(0, 0));
  assert.ok((await rect('.topbar')).h <= 80, '標題列一列');
  const cv = await rect('#canvas'), dock = await rect('#dock'), stack = await rect('#floatStack');
  assert.ok(cv.b <= dock.t, '點格子後預覽整張在畫面內、不被底部工具列蓋住');
  assert.ok(stack.t >= cv.b, '編輯欄位在預覽下方');
  assert.ok(dock.h <= 80, '底部工具列一列');
  assert.equal(await f.isVisible('#stickerPalette'), false, '貼圖平常收起');
  assert.equal(await f.evaluate(() => !!document.querySelector('#pgRow #edgeSwitch')), true, '檢查照片邊緣在頁籤右邊');
  // 按「貼圖」彈出、加一張貼圖、Esc 收起
  await f.click('#stkBtn');
  assert.equal(await f.getAttribute('#stkBtn', 'aria-expanded'), 'true');
  await f.waitForSelector('#stickerPalette .sticker-btn', { state: 'visible' });
  assert.ok((await rect('#dockPop')).b <= dock.t, '貼圖列在底部工具列上方');
  await f.locator('#stickerPalette .sticker-btn').first().click();
  await f.waitForSelector('#nextStepBtn:not(.is-disabled)');   // 加了貼圖＝這頁有內容
  await f.press('body', 'Escape');
  assert.equal(await f.isVisible('#stickerPalette'), false, 'Esc 收起');
  // 點外面也收起
  await f.click('#stkBtn');
  await f.click('.pg-row .page-tab[data-page="0"]');
  assert.equal(await f.isVisible('#stickerPalette'), false, '點外面收起');
  // 畫面檢查步驟沒有貼圖鈕
  await f.click('#nextStepBtn');
  assert.equal(await f.isVisible('#stkBtn'), false);
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('手機版：四格模式「貼圖・顏色」彈出含底色；電腦版貼圖照舊在底部、沒有貼圖鈕', async () => {
  const t = await open({ touch: true, viewport: { width: 390, height: 664 } });
  const f = t.frame;
  await clickTab(f, '四格');
  assert.equal((await f.textContent('#stkBtn')).trim(), '貼圖・顏色 ▴');
  await f.click('#stkBtn');
  assert.equal(await f.isVisible('#g4Bg'), true);
  await t.page.close();
  const d = await open();
  assert.equal(await d.frame.isVisible('#stkBtn'), false);
  assert.equal(await d.frame.isVisible('#stickerPalette'), true);
  assert.equal(await d.frame.evaluate(() => !!document.querySelector('#dock #edgeSwitch')), true);
  await d.page.close();
});

// 格子最上方的文章網址：改了同步替換快速填入那則的網址，並重抓文章首圖
test('格子網址：修改後同步替換快速填入的網址，空白移除、格式錯誤還原', async () => {
  const t = await open();
  const f = t.frame;
  const fetched = [];
  await t.page.route('https://og-image-proxy.19jpz-3.workers.dev/**', (r) => {
    fetched.push(new URL(r.request().url()).searchParams.get('url'));
    return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: RED });
  });
  await f.fill('#quickfillText', '★第一則\nhttps://news.tvbs.com.tw/a/1\n★第二則 https://news.tvbs.com.tw/b/2\n★第三則');
  await f.click('#quickfillBtn');
  await f.waitForFunction(() => /圖片抓取完成/.test(document.getElementById('statusToast').textContent));
  const url = (i) => `#cellsList > div:not([hidden]) .cell-box:nth-child(${i + 1}) .cell-url`;
  assert.equal(await f.inputValue(url(0)), 'https://news.tvbs.com.tw/a/1');
  assert.equal(await f.inputValue(url(2)), '');
  const text = () => f.evaluate(() => document.getElementById('quickfillText').value);
  const before = fetched.length;
  // 點預覽上的格子，左側才會出現該格的編輯欄
  const edit = async (i, value) => {
    const pt = await cellPoint(t, i);
    await t.page.mouse.click(pt.x, pt.y);
    await f.fill(url(i), value);
    await f.press(url(i), 'Enter');
  };
  await edit(0, 'https://news.tvbs.com.tw/c/3');
  await edit(1, 'https://news.tvbs.com.tw/d/4');
  await edit(2, 'https://news.tvbs.com.tw/e/5');
  assert.equal(await text(), '★第一則\nhttps://news.tvbs.com.tw/c/3\n★第二則 https://news.tvbs.com.tw/d/4\n★第三則\nhttps://news.tvbs.com.tw/e/5');
  await f.waitForFunction(() => /圖片抓取完成/.test(document.getElementById('statusToast').textContent));
  assert.ok(fetched.slice(before).includes('https://news.tvbs.com.tw/c/3'), '換網址後重抓首圖');
  await edit(0, 'abc');
  assert.equal(await f.inputValue(url(0)), 'https://news.tvbs.com.tw/c/3');
  assert.match(await f.textContent('#statusToast'), /http/);
  await edit(0, '');
  assert.equal(await text(), '★第一則\n★第二則 https://news.tvbs.com.tw/d/4\n★第三則\nhttps://news.tvbs.com.tw/e/5');
  // 快速填入再按一次，網址照修改後的內容套用
  await f.click('#quickfillReopen');
  await f.click('#quickfillBtn');
  assert.equal(await f.inputValue(url(1)), 'https://news.tvbs.com.tw/d/4');
  assert.equal(await f.inputValue(url(0)), '');
  assert.deepEqual(t.errors, []);
});

test('Super8 側欄：寬螢幕在圖卡右側、1024 在圖卡下方、手機快速填入在最上方；早／晚帶入 YYMMDD', async () => {
  const box = (f, sel) => f.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }, sel);
  let t = await open({ viewport: { width: 1280, height: 860 } });
  let f = t.frame;
  assert.equal(await f.isVisible('#s8Panel'), true);
  const [cv, next, panel, stack] = [await box(f, '#canvas'), await box(f, '#pgNext'), await box(f, '#s8Panel'), await box(f, '#quickfillBox')];
  assert.ok(panel.l >= next.r && panel.r <= 1280, '側欄在 › 右邊且在視窗內');
  assert.ok(stack.r <= cv.l, '左側欄不蓋圖卡');
  assert.equal(await f.evaluate(() => document.getElementById('s8pFold').open), true);
  assert.equal(await f.evaluate(() => document.getElementById('s8pQrSec').disabled), true, '快速回覆待核對 Super8 欄位前停用');
  await f.click('.s8p-seg button[data-slot="晚"]');
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: '2-digit', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  assert.equal(await f.inputValue('#s8pName'), `${p.year}${p.month}${p.day}晚`);
  assert.equal(await f.textContent('#s8pNameCount'), '7/80');
  assert.match(await f.textContent('#s8pWhy'), /下一步：畫面檢查/);
  await f.click('.mode-tab:has-text("四格")');
  assert.equal(await f.isVisible('#s8Panel'), false, '四格沒有 Super8 草稿');
  assert.deepEqual(t.errors, []);
  await t.page.close();

  t = await open({ viewport: { width: 1024, height: 768 } });
  f = t.frame;
  const [tabs1024, panel1024] = [await box(f, '.page-tabs'), await box(f, '#s8Panel')];
  assert.ok(panel1024.t >= tabs1024.b, '1024 側欄在圖卡下方');
  await t.page.close();

  t = await open({ viewport: { width: 390, height: 844 } });
  f = t.frame;
  const [qf, cv390, panel390] = [await box(f, '#quickfillBox'), await box(f, '#canvas'), await box(f, '#s8Panel')];
  assert.ok(qf.b <= cv390.t, '手機快速填入在圖卡上方');
  assert.ok(panel390.t >= cv390.b, '手機側欄在圖卡下方');
  assert.equal(await f.evaluate(() => document.getElementById('s8pFold').open), false, '手機預設收合');
  assert.ok((await box(f, '#super8CreateBtn')).b - (await box(f, '#super8CreateBtn')).t >= 44);
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('Super8 側欄：兩頁齊全後帶名稱與目標網址送出雙頁草稿，網址記在本機', async () => {
  const t = await open();
  const f = t.frame;
  await f.evaluate(() => {
    window.__s8 = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.source !== 'tbx-web' || data.op !== 'linepush.super8_create_draft') return;
      window.__s8.push(data.payload);
      window.postMessage({ source: 'tbx-ext', nonce: data.nonce, ok: true, data: { saved: true } }, '*');
    });
  });
  const lines = Array.from({ length: 12 }, (_, i) => `★標題${i + 1} 第二行\nhttps://news.tvbs.com.tw/x/${i + 1}`).join('\n');
  await fillLink(t, 'https://news.tvbs.com.tw/x/99', lines.slice(1));
  await f.click('#nextStepBtn');
  await f.waitForFunction(() => document.getElementById('s8pWhy').hidden, null, { timeout: 5000 }).catch(async (e) => {
    throw new Error(await f.textContent('#s8pWhy'));
  });
  await f.click('#super8CreateBtn');
  assert.match(await f.textContent('#statusToast'), /群發訊息名稱/);
  assert.equal(await f.evaluate(() => window.__s8.length), 0);
  await f.click('.s8p-seg button[data-slot="早"]');
  await f.click('#super8CreateBtn');
  assert.equal(await f.evaluate(() => window.__s8.length), 0, '沒有目標網址不送出');
  await f.fill('#s8pTarget', 'https://console.no8.io/broadcast/mock-org');
  await f.click('#super8CreateBtn');
  await f.waitForFunction(() => /已儲存 Super8 草稿/.test(document.getElementById('statusToast').textContent));
  const sent = await f.evaluate(() => window.__s8.map(({ cards, ...rest }) => ({ ...rest, areas: cards.map((c) => c.areas.length) })));
  assert.equal(sent.length, 1);
  assert.match(sent[0].name, /^\d{6}早$/);
  assert.deepEqual([sent[0].target, sent[0].mode, sent[0].areas], ['https://console.no8.io/broadcast/mock-org', 'news', [6, 6]]);
  assert.equal(await f.evaluate(() => localStorage.getItem('tbx.linepush.s8.news')), 'https://console.no8.io/broadcast/mock-org');
  assert.deepEqual(t.errors, []);
});
