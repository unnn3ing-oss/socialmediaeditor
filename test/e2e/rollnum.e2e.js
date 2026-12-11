// 捲動數字：捲動中與捲完後，周圍文字與容器的位置、尺寸都不能變（只有數字自己在動）
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
let server, base, browser;
test.before(async () => {
  server = http.createServer((q, r) => {
    if (q.url === '/') { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><meta charset=utf-8><link rel=stylesheet href="/ui/tokens.css"><body>'); return; }
    const f = path.join(ROOT, q.url.split('?')[0]);
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.statusCode = 404; r.end(); return; }
    r.setHeader('content-type', f.endsWith('.css') ? 'text/css' : 'text/javascript'); r.end(fs.readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); server?.close(); });

const html = (n, u) => `<div id="card" class="box" style="width:360px;padding:16px;border:1px solid #ccc">
  <p id="now"><span id="lead">全站即時使用者</span> <b data-roll="u">${n}</b> <span id="tail">人</span></p>
  <div class="big" style="font-size:40px;font-weight:700"><span id="pv" data-roll="pv">${u}</span><small id="unit" style="font-size:14px"> PV／分</small></div>
  <p id="after">下面的文字</p></div>`;

test('捲動數字：不位移周圍文字、容器尺寸不變、textContent 一律是最新完整數字', async () => {
  const page = await browser.newPage({ viewport: { width: 500, height: 400 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/');
  await page.setContent(html('318', '1,240'));
  await page.addStyleTag({ url: base + '/ui/tokens.css' });
  await page.evaluate(async (b) => { window.R = await import(b + '/ui/rollnum.js'); window.R.resetRoll(); window.R.rollNumbers(document.body); }, base);
  const box = () => page.evaluate(() => {
    const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10]; };
    return { card: r('card'), lead: r('lead'), tail: r('tail'), unit: r('unit'), after: r('after'), pv: r('pv') };
  });
  const before = await box();
  // 同位數變動（1,240 → 1,272、318 → 322）
  await page.evaluate(() => { document.querySelector('[data-roll="u"]').textContent = '322'; document.getElementById('pv').textContent = '1,272'; return window.R.rollNumbers(document.body); });
  assert.ok(await page.locator('.rn').count() > 0, '有數字在捲動');
  await page.waitForTimeout(150);
  const mid = await box();
  assert.deepEqual(mid.card, before.card, '捲動中容器尺寸不變');
  assert.deepEqual(mid.lead, before.lead, '前面的文字不動');
  assert.deepEqual(mid.after, before.after, '下面的文字不動');
  assert.equal(mid.pv[3], before.pv[3], '數字高度不變');
  assert.equal(mid.unit[1], before.unit[1], '單位的垂直位置不變（基線沒被推動）');
  assert.equal(await page.textContent('#pv'), '1,272', '捲動中 textContent 已是最新完整數字');
  await page.waitForTimeout(900);
  const done = await box();
  assert.deepEqual(done.card, before.card, '捲完後容器尺寸不變');
  assert.deepEqual(done.unit, mid.unit, '捲完前後單位位置一致');
  assert.equal(await page.locator('.rn').count(), 0, '捲完後還原成純文字');
  assert.equal(await page.textContent('#pv'), '1,272');
  // 第一次出現、沒變都不動畫
  assert.equal(await page.evaluate(() => window.R.rollNumbers(document.body)), 0, '數字沒變不動畫');
  // 位數變多：新位數出現會讓該數字變寬，但只能是數字自己那一行的寬度，高度與下方文字不變
  await page.evaluate(() => { document.getElementById('pv').textContent = '10,001'; window.R.rollNumbers(document.body); });
  await page.waitForTimeout(150);
  const wide = await box();
  assert.equal(wide.card[3], before.card[3], '位數變多時容器高度不變');
  assert.equal(wide.after[1], before.after[1], '位數變多時下方文字不位移');
  assert.deepEqual(errors, []);
  await page.close();
});

test('捲動數字：減少動態時不產生動畫節點', async () => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.setContent(html('318', '1,240'));
  await page.evaluate(async (b) => { window.R = await import(b + '/ui/rollnum.js'); window.R.resetRoll(); window.R.rollNumbers(document.body); }, base);
  const n = await page.evaluate(() => { document.getElementById('pv').textContent = '1,300'; return window.R.rollNumbers(document.body); });
  assert.equal(n, 0);
  assert.equal(await page.locator('.rn').count(), 0);
  await ctx.close();
});
