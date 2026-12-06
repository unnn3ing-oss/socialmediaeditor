// 臉書三工具：沒登入顯示「需要登入」＋登入鈕、連不上後端顯示「連不上伺服器」，都不顯示「功能停用」
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');

const ROOT = path.join(__dirname, '..', '..');
const API_BASE = 'https://toolbox-api.19jpz-3.workers.dev';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const TOOLS = { fbpost: '排程發布', fbvideo: '影片發布', fbreports: '數據報表' };
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

async function open(id, status) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route(API_BASE + '/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (new URL(r.request().url()).pathname !== '/auth/status') return r.fulfill({ status: 404, headers: CORS, json: { ok: false } });
    if (status === 'down') return r.abort('failed');
    if (status === 500) return r.fulfill({ status: 500, headers: CORS, body: 'oops' });
    return r.fulfill({ status: 401, headers: CORS, json: { ok: false, code: 'unauthorized', error: '請先登入' } });
  });
  await page.goto(srv.url + `tools/${id}/index.html`);
  await page.waitForSelector('#offMain:not([hidden])');
  return { page, errors };
}
const visibleBoxes = (page) => page.evaluate(() => [...document.querySelectorAll('#offMain .off-box')].filter((b) => !b.hidden).map((b) => b.id || 'off'));

for (const [id, name] of Object.entries(TOOLS)) {
  test(`${name}：沒登入顯示「需要登入」＋登入鈕，不顯示功能停用`, async () => {
    const { page, errors } = await open(id, 401);
    assert.deepEqual(await visibleBoxes(page), ['needLogin']);
    assert.equal((await page.textContent('#needLoginTitle')).trim(), `${name} 需要登入`);
    // 按登入＝通知外殼開登入框（單獨開啟沒外殼也不報錯）
    await page.click('#needLoginBtn');
    assert.deepEqual(errors, []);
    await page.close();
  });
  test(`${name}：連不上後端顯示「連不上伺服器」＋重新檢查`, async () => {
    for (const status of ['down', 500]) {
      const { page, errors } = await open(id, status);
      assert.deepEqual(await visibleBoxes(page), ['netFail'], String(status));
      assert.deepEqual(errors, []);
      await page.close();
    }
  });
}

test('沒登入時，外殼登入成功就自動重新整理工具（不用自己關掉再開）', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  let calls = 0;
  await page.route(API_BASE + '/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (new URL(r.request().url()).pathname === '/auth/status') calls++;
    return r.fulfill({ status: 401, headers: CORS, json: { ok: false, code: 'unauthorized', error: '請先登入' } });
  });
  // 同源的假外殼：提供 tbxShell.onCompany
  await page.route(srv.url + '__shell.html', (r) => r.fulfill({ contentType: 'text/html', body:
    '<script>window.__subs=[];window.tbxShell={onCompany(f){__subs.push(f);return()=>{}},company(){return{}}};</script>'
    + '<iframe src="tools/fbpost/index.html" style="width:360px;height:600px"></iframe>' }));
  await page.goto(srv.url + '__shell.html');
  const tool = page.frameLocator('iframe');
  await tool.locator('#needLogin').waitFor();
  assert.equal(calls, 1);
  await page.evaluate(() => window.__subs.forEach((f) => f({ unlocked: false })));
  await page.waitForTimeout(300);
  assert.equal(calls, 1, '還沒登入成功不重新整理');
  await page.evaluate(() => window.__subs.forEach((f) => f({ unlocked: true })));
  await page.waitForFunction(() => true);
  await tool.locator('#needLogin').waitFor();
  await page.waitForTimeout(300);
  assert.equal(calls, 2, '登入成功後工具重新整理、重新確認登入');
  await page.close();
});

test('排程發布側邊欄：登入後才收到舊的未登入回應，仍會重新確認登入', { timeout: 12000 }, async () => {
  const ctx = await browser.newContext();
  const site = await ctx.newPage();
  const panel = await ctx.newPage();
  let finish;
  const waitForLogin = new Promise((resolve) => { finish = resolve; });
  let sawGuest;
  const guestRequest = new Promise((resolve) => { sawGuest = resolve; });
  try {
    await ctx.route(API_BASE + '/**', async (route) => {
      const request = route.request();
      const entry = new URL(request.url()).pathname;
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (entry === '/auth/status') {
        if (request.headers().authorization === 'Bearer signed-in') {
          return route.fulfill({ headers: CORS, json: { ok: true, data: { company: true } } });
        }
        sawGuest();
        await waitForLogin;
        return route.fulfill({ status: 401, headers: CORS, json: { ok: false, code: 'unauthorized' } });
      }
      const reason = entry === '/fb/pages' ? '測試帳號未開通' : '';
      return route.fulfill({ status: 403, headers: CORS, json: { ok: false, code: 'fb_forbidden', detail: { reason } } });
    });
    await site.goto(srv.url + 'panel.html?tool=none');
    await panel.goto(srv.url + 'panel.html?tool=fbpost');
    await guestRequest;
    await site.evaluate(() => localStorage.setItem('tbx.company', JSON.stringify({
      token: 'signed-in', exp: Math.floor(Date.now() / 1000) + 600,
    })));
    await panel.waitForFunction(() => window.tbxShell.company().unlocked);
    finish();
    await panel.frameLocator('#panelHost iframe').locator('#offReason', { hasText: '測試帳號未開通' }).waitFor();
  } finally {
    finish();
    await ctx.close();
  }
});
