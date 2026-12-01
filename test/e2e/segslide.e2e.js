// 分段切換鈕的白色滑塊（ui/segslide.js）：排程發布、影片發布分頁、YT 下載的 radio。
// 點另一個選項後，滑塊最終位置／寬度要和選中按鈕一致、選中按鈕文字仍可見；減少動態效果下也一樣；
// 一般動態下點下去的瞬間滑塊還在途中（真的有滑）。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { API_BASE, presetDuty } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const SHOT = process.env.SHOT_DIR;
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 0 }, { id: '222', short: '娛樂', order: 1 }];

async function open(tool, { reduced = false, viewport = { width: 1280, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion: reduced ? 'reduce' : 'no-preference', deviceScaleFactor: SHOT ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await presetDuty(page);
  await page.addInitScript(() => { try { localStorage.setItem('tbx.company', JSON.stringify({ token: 't', exp: Math.floor(Date.now() / 1000) + 3600, admin: true })); } catch {} });
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), p = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    const json = (data) => r.fulfill({ headers: CORS, json: { ok: true, data } });
    if (p === '/auth/status') return json({ company: true, exp: 9e9, admin: true });
    if (p === '/fb/pages') return json(PAGES);
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/fb/me') return json({ admin: true });
    return json([]);
  });
  await page.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await page.route('https://fonts.gstatic.com/**', (r) => r.abort());
  if (tool === 'fbvideo') { await page.goto(srv.url + 'tools/fbvideo/index.html'); return { page, frame: page, ctx, errors }; }
  if (tool === 'ytdl') { await page.goto(srv.url + 'tools/ytdl/index.html'); await page.evaluate(() => { document.getElementById('work').hidden = false; document.getElementById('add-card').inert = false; }); return { page, frame: page, ctx, errors }; }
  await page.goto(srv.url + 'test/fixtures/company-host.html?tool=' + tool);
  const frame = await (await page.waitForSelector('iframe[name=tool]')).contentFrame();
  return { page, frame, ctx, errors };
}

// 容器 sel 內：滑塊矩形、選中項矩形（button 或含勾選 radio 的 label）、選中項文字顏色／可見度
const geo = (frame, sel) => frame.evaluate((s) => {
  const c = document.querySelector(s);
  const t = c.querySelector(':scope > .seg-slide-thumb');
  const a = Array.from(c.children).find((e) => e.matches('button.is-on, button.active, button[aria-pressed="true"], button[aria-selected="true"]') || (e.tagName === 'LABEL' && e.querySelector('input:checked')));
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const txt = a.tagName === 'LABEL' ? a.querySelector('span') : a;
  const tr = txt.getBoundingClientRect();
  const top = document.elementFromPoint(tr.x + tr.width / 2, tr.y + tr.height / 2);
  return { thumb: r(t), act: r(a), opacity: getComputedStyle(t).opacity, ready: c.classList.contains('seg-slide-ready'),
    textOnTop: !!top && (top === txt || txt.contains(top) || a.contains(top)), btnBg: getComputedStyle(txt).backgroundColor, thumbBg: getComputedStyle(t).backgroundColor };
}, sel);

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1, `${msg}：${a} vs ${b}`);
async function settle(frame, sel) { await new Promise((r) => setTimeout(r, 450)); return geo(frame, sel); }
function same(g, label) {
  near(g.thumb.x, g.act.x, label + ' x'); near(g.thumb.y, g.act.y, label + ' y');
  near(g.thumb.w, g.act.w, label + ' w'); near(g.thumb.h, g.act.h, label + ' h');
  assert.equal(g.opacity, '1', label + ' 滑塊可見');
  assert.ok(g.textOnTop, label + ' 文字在滑塊上層');
  assert.equal(g.btnBg, 'rgba(0, 0, 0, 0)', label + ' 選中按鈕自己不畫底');
  assert.notEqual(g.thumbBg, 'rgba(0, 0, 0, 0)', label + ' 滑塊有白底');
}

for (const reduced of [false, true]) {
  const tag = reduced ? '（減少動態）' : '';

  test('排程發布：已排程／已發佈 分頁滑塊' + tag, async () => {
    const { page, frame, ctx, errors } = await open('fbpost', { reduced });
    await frame.waitForSelector('#tabs.seg-slide-ready');
    same(await settle(frame, '#tabs'), '初始');
    const before = await geo(frame, '#tabs');
    await frame.click('#tabs button[data-tab=pub]');
    if (!reduced) {
      const mid = await frame.evaluate(() => { const t = document.querySelector('#tabs > .seg-slide-thumb'); return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(t.getBoundingClientRect().x)))); });
      const fin = await geo(frame, '#tabs');
      assert.ok(mid < fin.act.x - 1 && mid >= before.thumb.x, `動畫途中：${before.thumb.x} < ${mid} < ${fin.act.x}`);
      if (SHOT) { }
    }
    const g = await settle(frame, '#tabs');
    same(g, '切到已發佈');
    assert.ok(g.act.x > before.act.x);
    await frame.click('#tabs button[data-tab=sched]');
    same(await settle(frame, '#tabs'), '切回已排程');
    if (SHOT && !reduced) {
      await frame.click('#tabs button[data-tab=pub]');
      await new Promise((r) => setTimeout(r, 110));
      await frame.locator('#tabsRow').screenshot({ path: path.join(SHOT, 'segslide.png') });
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('影片發布：新增影片／送出紀錄 分頁滑塊' + tag, async () => {
    const { page, frame, ctx, errors } = await open('fbvideo', { reduced });
    await frame.waitForSelector('#tabs.seg-slide-ready');
    same(await settle(frame, '#tabs'), '初始');
    await frame.click('#tabs button[data-tab=log]');
    const g = await settle(frame, '#tabs');
    same(g, '切到送出紀錄');
    await frame.click('#tabs button[data-tab=new]');
    same(await settle(frame, '#tabs'), '切回新增影片');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('YT 下載：影片／音訊 radio 滑塊' + tag, async () => {
    const { page, frame, ctx } = await open('ytdl', { reduced });
    await frame.waitForSelector('#mode.seg-slide-ready');
    same(await settle(frame, '#mode'), '初始');
    await frame.click('#mode label:nth-child(2)');
    const g = await settle(frame, '#mode');
    same(g, '切到音訊');
    await frame.click('#mode label:nth-child(1)');
    same(await settle(frame, '#mode'), '切回影片');
    await ctx.close();
  });
}

test('隱藏的容器不放滑塊，顯示後才放', async () => {
  const { page, frame, ctx } = await open('ytdl');
  await frame.waitForSelector('#mode.seg-slide-ready');
  assert.equal(await frame.evaluate(() => document.querySelector('#audio-format').classList.contains('seg-slide-ready')), false);
  await frame.evaluate(() => { document.querySelector('#audio-format').hidden = false; });
  await frame.waitForFunction(() => document.querySelector('#audio-format').classList.contains('seg-slide-ready'));
  same(await settle(frame, '#audio-format'), '顯示後');
  await ctx.close();
});
