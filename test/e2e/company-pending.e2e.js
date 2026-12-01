// 外殼還在確認登入（/auth/status 慢）時開 LINE 推播：直接帶憑證拿公司素材（公司模板），不等 /site/vis 1.5 秒。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { fakeAsset } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

async function open({ statusMs = 5000, visMs = 5000, statusOk = true, cred = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const log = { assets: [], statusDone: 0 };
  if (cred) await page.addInitScript(() => { try { localStorage.setItem('tbx.company', JSON.stringify({ token: 'stf-A1', exp: Math.floor(Date.now() / 1000) + 3600 })); } catch {} });
  await page.route(/^https:\/\/toolbox-api\.19jpz-3\.workers\.dev\//, async (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    const p = new URL(req.url()).pathname;
    const auth = req.headers().authorization || '';
    if (p === '/site/vis') { await new Promise((s) => setTimeout(s, visMs)); return r.fulfill({ headers: CORS, json: { ok: true, data: { hide: [] } } }); }
    if (p === '/auth/status') {
      await new Promise((s) => setTimeout(s, statusMs));
      log.statusDone = Date.now();
      if (!statusOk) return r.fulfill({ status: 401, headers: CORS, json: { ok: false, code: 'unauthorized' } });
      return r.fulfill({ headers: CORS, json: { ok: true, data: { company: true, exp: Math.floor(Date.now() / 1000) + 3600, staff: { id: 'A1', name: '甲', group: '小編組', level: 'staff' } } } });
    }
    const m = /^\/assets\/([^/]+)$/.exec(p);
    if (m) {
      log.assets.push({ key: m[1], at: Date.now() });
      if (auth !== 'Bearer stf-A1' || !statusOk) return r.fulfill({ status: 401, headers: CORS, body: '' });
      return r.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: fakeAsset() });
    }
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  const t0 = Date.now();
  await page.goto(srv.url + 'index.html#linepush');
  return { page, ctx, log, t0 };
}
const toolFrame = async (page) => (await page.waitForSelector('.pane[data-tool=linepush] iframe')).contentFrame();
const tabs = (f) => f.$$eval('.mode-tab', (els) => els.map((e) => e.textContent));

test('有存憑證、確認登入還沒回來：LINE 推播仍用公司模板，而且不等確認', async () => {
  const { page, ctx, log, t0 } = await open();
  const f = await toolFrame(page);
  await f.waitForFunction(() => document.querySelectorAll('.mode-tab').length === 2);
  assert.deepEqual(await tabs(f), ['新聞', '娛樂']);
  const header = log.assets.find((a) => a.key === 'line-header');
  assert.ok(header, '有拿公司黃條');
  assert.ok(header.at - t0 < 4000, `素材請求不等 /auth/status 與 /site/vis（${header.at - t0}ms）`);
  assert.ok(!log.statusDone || header.at < log.statusDone, '在確認登入回來之前就拿素材');
  await ctx.close();
});

test('存的憑證其實已失效：退回通用模板，不出錯', async () => {
  const { page, ctx } = await open({ statusMs: 200, statusOk: false });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const f = await toolFrame(page);
  await f.waitForFunction(() => document.querySelectorAll('.mode-tab').length === 2);
  assert.deepEqual(await tabs(f), ['六宮格', '四格']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('沒有存憑證：通用模板，不帶憑證要公司素材', async () => {
  const { page, ctx, log } = await open({ cred: false, visMs: 100 });
  const f = await toolFrame(page);
  await f.waitForFunction(() => document.querySelectorAll('.mode-tab').length === 2);
  assert.deepEqual(await tabs(f), ['六宮格', '四格']);
  assert.ok(!log.assets.some((a) => a.key === 'line-header'), '未登入不要公司素材');
  await ctx.close();
});
