// 舊站搬家彈窗：用 route 把 github.io 網址導到本機檔案，驗證只在舊站跳、不可關閉（無 ✕／先繼續、Esc 與點背景都不關）、換頁與上一頁仍跳、連結換成新站同一頁、減少動態不播動畫
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const OLD = 'https://unnn3ing-oss.github.io/socialmediaeditor/';
let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser?.close(); });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 }, ...opts });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://unnn3ing-oss.github.io/**', (route) => {
    let p = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^\/socialmediaeditor\/?/, ''));
    if (!p || p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await page.route(/^https:\/\/(?!unnn3ing-oss\.github\.io)[^/]+\//, (route) => route.abort());   // 其他外部請求一律擋掉
  return { ctx, page, errors };
}

test('舊站首頁：跳彈窗、連結是新站、沒有任何關閉按鈕，Esc／點背景都關不掉', async () => {
  const { ctx, page, errors } = await newPage();
  await page.goto(OLD);
  const dlg = page.locator('dialog.mvn');
  await dlg.waitFor({ state: 'visible' });
  assert.match(await dlg.locator('h2').innerText(), /舊站已停用，請切換到新站/);
  assert.equal(await dlg.locator('[data-mvn-go]').getAttribute('href'), 'https://toolbox-site.19jpz-3.workers.dev/');
  assert.match(await dlg.innerText(), /最新版/);
  assert.match(await dlg.locator('.mvn-tip').innerText(), /^提醒/);
  assert.equal(await dlg.locator('.mvn-steps li').count(), 3, '三個步驟，被停用那件事放在「提醒」');
  assert.equal(await dlg.locator('.mvn-x, [data-mvn-close]').count(), 0, '沒有 ✕、沒有「先繼續使用舊站」');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);   // 點背景
  await page.waitForTimeout(300);
  assert.equal(await dlg.count(), 1, 'Esc、點背景都不關');
  assert.equal(await dlg.evaluate((d) => d.open), true);
  await page.reload();
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });   // 重整再跳
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('舊站工具頁：連結換成新站同一頁；站內換頁、上一頁仍會跳', async () => {
  const { ctx, page } = await newPage();
  await page.goto(OLD + 'tools/fbpost/');
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-mvn-go]').getAttribute('href'), 'https://toolbox-site.19jpz-3.workers.dev/tools/fbpost/');
  await page.goto(OLD + 'tools/fbreports/');   // 換頁
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });
  await page.goBack();   // 上一頁
  await page.waitForURL(/tools\/fbpost/);
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });
  await ctx.close();
});

test('不是舊站（本機網址）不跳；減少動態不播動畫、內容仍完整', async () => {
  const { ctx, page } = await newPage({ reducedMotion: 'reduce' });
  await page.goto(OLD);
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.mvn-cur').evaluate((e) => getComputedStyle(e).animationName), 'none');
  assert.equal(await page.locator('.mvn-steps li').count(), 3);
  await ctx.close();
  const local = await newPage();
  await local.page.route('http://localhost:9/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><script src="http://localhost:9/m.js"></script>' }));
  await local.page.route('http://localhost:9/m.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'ui/migrate-notice.js'), 'utf8') }));
  await local.page.goto('http://localhost:9/');
  await local.page.waitForTimeout(300);
  assert.equal(await local.page.locator('dialog.mvn').count(), 0);
  await local.ctx.close();
});

test('手機寬度：彈窗不橫向溢出，按鈕可按', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 360, height: 700 } });
  await page.goto(OLD);
  await page.locator('dialog.mvn').waitFor({ state: 'visible' });
  const w = await page.evaluate(() => { const d = document.querySelector('dialog.mvn'); return [d.scrollWidth, d.clientWidth, d.getBoundingClientRect().width]; });
  assert.ok(w[0] <= w[1] + 1, '彈窗內容不橫向溢出 ' + w);
  assert.ok(w[2] <= 360 - 31, '彈窗在視窗內');
  const b = await page.locator('[data-mvn-go]').boundingBox();
  assert.ok(b.height >= 44 - 0.5);
  await ctx.close();
});
