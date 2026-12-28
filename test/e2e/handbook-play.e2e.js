// 工作手冊播放器與直播檢查表：畫面打到真正的後端程式（假 D1、虛構資料）
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool } = require('../helpers/tool-page.js');
const { mkEnv } = require('../helpers/fake-env.js');

const ROOT = path.join(__dirname, '..', '..');
const API = 'https://toolbox-api.19jpz-3.workers.dev';
let srv, browser, worker, token, env;
const errors = [];
test.before(async () => {
  srv = await serve(ROOT); browser = await launch();
  worker = (await import('../../server/index.js')).default;
  env = mkEnv({ FAIL_DELAY_MS: '0' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 3600);
  const send = async (p, body, t = admin) => (await worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  await send('/admin/staff-groups', { name: '讀者', perms: ['hb_read'] });
  const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '讀者').id;
  const code = (await send('/admin/staff', { id: 'R1', name: '讀者', group })).data.setup.code;
  token = (await send('/auth', { staffId: 'R1', code, newPassword: 'password-1' }, '')).data.token;
});
test.after(async () => { await browser.close(); await srv.close(); });

const posts = [];
async function open(viewport = { width: 1440, height: 600 }, extra = {}) {
  const t = await openTool(browser, srv.url, 'handbook', {
    company: true, staff: 'R1', viewport, ...extra,
    api: (route) => {
      (async () => {
        const req = route.request();
        if (req.method() === 'POST') posts.push({ url: req.url().replace(API, ''), body: req.postData() });
        const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: { ...req.headers(), authorization: 'Bearer ' + token, origin: 'https://unnn3ing-oss.github.io' }, body: req.postDataBuffer() || undefined }), env, { waitUntil() {} });
        await route.fulfill({ status: res.status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await res.arrayBuffer()) });
      })();
      return true;
    },
  });
  t.page.on('pageerror', (e) => errors.push(String(e)));
  await t.frame.locator('#nav button[data-art="sot"]').first().waitFor({ state: 'attached' });
  return t;
}
const article = async (frame, id, h1) => {
  await frame.locator(`#nav button[data-art="${id}"]`).first().click();
  await frame.locator('h1', { hasText: h1 }).waitFor();
};
// 畫面目前的樣子：第幾步、用哪張圖、模擬出來的內容
const snap = (frame) => frame.evaluate(() => {
  const p = document.querySelector('.hb-player');
  return { at: p.querySelector('.hb-cap b').textContent, img: p.querySelector('.hb-scene img').getAttribute('src').split('/').pop(), marks: [...p.querySelectorAll('.hb-mark')].map((m) => m.textContent), cursor: p.querySelectorAll('.hb-cursor').length, ripple: p.querySelectorAll('.hb-ripple').length };
});
const jump = (frame, n) => frame.locator(`.hb-player [data-jump="${n}"]`).click();
const ctl = (frame, c) => frame.locator(`.hb-player [data-c="${c}"]`).click();

test('每步可換截圖，沒指定沿用上一步；跳步與倒退結果一致', async () => {
  const { page, frame } = await open();
  await article(frame, 'sot', '主粉純影發布');
  assert.deepEqual([(await snap(frame)).at, (await snap(frame)).img], ['1／5', 'post-a.svg']);
  await jump(frame, 1);
  assert.equal((await snap(frame)).img, 'post-a.svg', '第 2 步沿用上一步');
  await jump(frame, 4);
  assert.equal((await snap(frame)).img, 'post-b.svg');
  await jump(frame, 3);
  const direct = await (async () => { await frame.waitForTimeout(100); return snap(frame); })();
  await jump(frame, 4);
  await ctl(frame, 'prev');
  await frame.waitForTimeout(100);
  assert.equal((await snap(frame)).at, direct.at);
  await jump(frame, 3);
  assert.equal((await snap(frame)).img, direct.img);
  await page.close();
});

test('播放到底、重播三次、播放中跳步不殘留舊動作', async () => {
  const { page, frame } = await open();
  await article(frame, 'sot', '主粉純影發布');
  await frame.locator('.hb-player [data-c="speed"]').selectOption('2');
  await ctl(frame, 'play');
  await frame.waitForFunction(() => document.querySelector('.hb-player .hb-cap b').textContent === '5／5' && document.querySelector('.hb-player [data-c="play"]').textContent.includes('播放'), null, { timeout: 30000 });
  const end = await snap(frame);
  assert.ok(end.marks.some((m) => m.includes('模擬完成')));
  for (let i = 0; i < 3; i++) await ctl(frame, 'replay');
  await frame.waitForFunction(() => document.querySelector('.hb-player [data-c="play"]').textContent.includes('播放'));
  await frame.waitForTimeout(2500);
  const again = await snap(frame);
  assert.deepEqual([again.at, again.marks], [end.at, end.marks]);
  assert.ok(again.cursor <= 1 && again.ripple <= 1);
  await jump(frame, 0);
  await ctl(frame, 'play');
  await frame.waitForTimeout(200);
  await jump(frame, 2);   // 跳步就停止播放
  await frame.waitForTimeout(2500);
  assert.equal((await snap(frame)).at, '3／5', '舊計時器沒有把畫面往下帶');
  await page.close();
});

test('跟著做要點對位置；靜態圖文列出全部；重開時可從上次步驟繼續', async () => {
  const { page, frame } = await open();
  await article(frame, 'sot', '主粉純影發布');
  await frame.locator('.hb-player [data-mode="follow"]').click();
  const scene = frame.locator('.hb-player .hb-scene');
  await scene.click({ position: { x: 3, y: 3 } });
  assert.equal((await snap(frame)).at, '1／5');
  await scene.locator('.hb-hl').click({ force: true });
  await frame.waitForFunction(() => document.querySelector('.hb-player .hb-cap b').textContent === '2／5');
  await frame.locator('.hb-player [data-mode="static"]').click();
  assert.equal(await frame.locator('.hb-player .hb-stat li').count(), 5);
  await frame.locator('.hb-player [data-mode="anim"]').click();
  await jump(frame, 3);
  await page.waitForTimeout(1200);
  await page.close();
  const again = await open();
  await article(again.frame, 'sot', '主粉純影發布');
  await again.frame.locator('.hb-player button', { hasText: '從第 4 步繼續' }).click();
  assert.equal((await snap(again.frame)).at, '4／5');
  await again.page.close();
});

test('減少動態時預設靜態圖文；圖片載入失敗仍讀得到文字', async () => {
  const { page, frame } = await open();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await article(frame, 'sot', '主粉純影發布');
  assert.equal(await frame.locator('.hb-player .hb-stat').isVisible(), true);
  await frame.locator('.hb-player [data-mode="anim"]').click();
  await frame.evaluate(() => { const i = document.querySelector('.hb-scene img'); i.src = 'demo/none.svg'; });
  await frame.locator('.hb-player .hb-broken').waitFor();
  assert.ok((await frame.locator('.hb-player .hb-cap').innerText()).length > 5);
  await page.close();
});

test('直播檢查表：漏填逐項提示，交接分開確認，不送出任何資料', async () => {
  const { page, frame } = await open();
  await article(frame, 'live', '直播作業');
  posts.length = 0;
  const inputs = frame.locator('.hb-drill input[type="text"]');
  assert.equal(await inputs.count(), 6);
  for (const i of [0, 1, 3, 4, 5]) await inputs.nth(i).fill('示例');
  await frame.locator('.hb-drill button', { hasText: '檢查完整性' }).click();
  assert.ok((await frame.locator('.hb-drill .hb-result-msg').innerText()).includes('缺 1 項：訊號來源'));
  assert.equal(await inputs.nth(2).getAttribute('aria-invalid'), 'true');
  await inputs.nth(2).fill('示例訊號');
  assert.ok((await frame.locator('.hb-drill .hb-result-msg').innerText()).includes('不代表已送達導播'));
  await frame.locator('.hb-drill [data-hand="2"]').check();
  assert.ok((await frame.locator('.hb-drill .hb-hand-msg').innerText()).includes('還沒記錄'));
  await frame.locator('.hb-drill [data-hand="1"]').check();
  await frame.locator('.hb-drill [data-hand="0"]').check();
  assert.ok((await frame.locator('.hb-drill .hb-hand-msg').innerText()).includes('演練完成'));
  assert.ok(!posts.some((p) => (p.body || '').includes('示例訊號')), '演練內容不送到後端');
  await frame.locator('#live-tool button').click();
  assert.deepEqual(await page.evaluate(() => window.__opened), ['livereq']);
  await page.close();
});

test('13 吋與窄版：播放器不超出畫面', async () => {
  for (const viewport of [{ width: 1440, height: 600 }, { width: 1280, height: 700 }, { width: 390, height: 780 }]) {
    const { page, frame } = await open(viewport);
    if (viewport.width < 860) await frame.click('#navBtn');
    await article(frame, 'sot', '主粉純影發布');
    await frame.locator('.hb-player').scrollIntoViewIfNeeded();
    await jump(frame, 1);
    assert.ok(await frame.evaluate(() => document.getElementById('main').scrollWidth - document.getElementById('main').clientWidth) <= 1, String(viewport.width));
    assert.ok(await frame.evaluate(() => document.querySelector('.hb-scene').getBoundingClientRect().height <= innerHeight));
    if (process.env.SHOTS) { await frame.locator('.hb-player').evaluate((e) => e.scrollIntoView()); await frame.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/play-${viewport.width}.png` }); }
    await page.close();
  }
  assert.deepEqual(errors, []);
});
