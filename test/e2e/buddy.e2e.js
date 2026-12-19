const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');

const ROOT = path.join(__dirname, '..', '..');
const CATALOG = { tools: [] };
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

async function open(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  await page.route('**/shell/catalog.json', (r) => r.fulfill({ json: CATALOG }));
  await page.goto(srv.url + 'index.html');
  return page;
}

test('桌面：小 Claude 在導覽與狀態之間走動，點擊會跳並冒話', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForSelector('#buddy-lane .buddy');
  const box = async (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width }; });
  const lane = await box('#buddy-lane');
  const nav = await box('#toolbar');
  const st = await box('#status');
  assert.ok(lane.l >= nav.r - 1 && lane.r <= st.l + 1, '跑道夾在導覽與狀態之間');
  assert.ok(lane.w > 100);
  const x0 = (await box('.buddy')).l;
  await page.waitForFunction((x) => Math.abs(document.querySelector('.buddy').getBoundingClientRect().left - x) > 4, x0, { timeout: 8000 });
  const b = await box('.buddy');
  assert.ok(b.l >= lane.l - 1 && b.r <= lane.r + 1, '不超出跑道');
  assert.equal(await page.getAttribute('#buddy-lane', 'aria-hidden'), 'true');
  // 跑道本身不擋點擊
  assert.equal(await page.$eval('#buddy-lane', (e) => getComputedStyle(e).pointerEvents), 'none');
  await page.click('.buddy', { force: true });
  assert.equal(await page.getAttribute('.buddy', 'data-state'), 'hop');
  assert.ok((await page.textContent('#buddy-lane .bubble')).length > 0);
});

test('手機 390：跑道隱藏、無橫向溢位', async () => {
  const page = await open({ viewport: { width: 390, height: 800 } });
  await page.waitForSelector('#buddy-lane', { state: 'attached' });
  assert.equal(await page.$eval('#buddy-lane', (e) => getComputedStyle(e).display), 'none');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('減少動態效果：不走動', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.route('**/shell/catalog.json', (r) => r.fulfill({ json: CATALOG }));
  await page.goto(srv.url + 'index.html');
  await page.waitForSelector('#buddy-lane .buddy');
  const x0 = await page.$eval('.buddy', (e) => e.getBoundingClientRect().left);
  await page.waitForTimeout(2500);
  assert.equal(await page.$eval('.buddy', (e) => e.getBoundingClientRect().left), x0);
  assert.equal(await page.getAttribute('.buddy', 'data-state'), 'idle');
});
