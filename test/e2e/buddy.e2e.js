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
  // 等外掛狀態出現再開始量：狀態文字長度改變會讓跑道變寬／變窄，量到一半位置會跳
  await page.waitForSelector('#status .pill', { state: 'attached', timeout: 5000 });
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
  assert.equal(await page.getAttribute('.bd-rig', 'data-state'), 'hop');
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
  assert.equal(await page.getAttribute('.bd-rig', 'data-state'), 'idle');
});

test('新動作：打字出現筆電、跑去喝水出現水杯、打瞌睡不出道具、點擊會中斷並收起道具', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForSelector('#buddy-lane .buddy');
  await page.evaluate(async () => {
    const { createBuddy } = await import('/ui/buddy.js');
    const old = document.getElementById('buddy-lane');
    const lane = document.createElement('div');
    lane.id = 'buddy-lane';
    old.replaceWith(lane);
    window.B = createBuddy(lane);
  });
  await page.waitForFunction(() => !B.paused);   // 跑道量到寬度後才會開始
  const vis = (sel) => page.$eval(sel, (e) => getComputedStyle(e).display !== 'none');
  const st = () => page.getAttribute('.bd-rig', 'data-state');

  await page.evaluate(() => B.force('type'));
  assert.equal(await st(), 'type');
  assert.equal(await vis('#buddy-lane .laptop'), true);
  assert.equal(await vis('#buddy-lane .cup'), false);

  await page.evaluate(() => B.force('drink'));
  assert.equal(await vis('#buddy-lane .laptop'), false);
  assert.equal(await vis('#buddy-lane .cup'), true);
  assert.ok(['run', 'drink'].includes(await st()));
  await page.waitForFunction(() => document.querySelector('.bd-rig').dataset.state === 'drink', null, { timeout: 15000 });
  const lane = await page.$eval('#buddy-lane', (e) => e.getBoundingClientRect().right);
  assert.ok((await page.$eval('.cup', (e) => e.getBoundingClientRect().right)) <= lane + 1, '水杯在跑道內');
  assert.match(await page.textContent('#buddy-lane .bubble'), /咕嚕/);

  await page.evaluate(() => B.force('doze'));
  assert.equal(await st(), 'doze');
  assert.equal(await vis('#buddy-lane .laptop'), false);
  assert.equal(await vis('#buddy-lane .cup'), false);

  await page.evaluate(() => B.force('type'));
  await page.click('.buddy', { force: true });
  assert.equal(await st(), 'hop');
  assert.equal(await vis('#buddy-lane .laptop'), false);
});

test('游標移過去：隨機反應、有冷卻、觸控不觸發；四種反應都能進入並自己結束', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForSelector('#buddy-lane .buddy');
  const st = () => page.getAttribute('.bd-rig', 'data-state');
  const REACT = ['wave', 'hop', 'dash', 'peek'];
  // 滑鼠移進去：一定有反應（並冒出一句話）
  const r = await page.$eval('.buddy', (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await page.mouse.move(5, 400);
  await page.mouse.move(r[0], r[1]);
  await page.waitForFunction(() => ['wave', 'hop', 'dash', 'peek'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 2000 });
  assert.ok((await page.textContent('#buddy-lane .bubble')).length > 0);
  // 冷卻：馬上移開再移進來，不會重新觸發（反應結束回到 idle 後仍維持 idle／散步）
  await page.waitForFunction(() => !['wave', 'hop', 'dash', 'peek'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 5000 });
  const b2 = await page.$eval('.buddy', (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await page.mouse.move(5, 400);
  await page.mouse.move(b2[0], b2[1]);
  await page.waitForTimeout(150);
  assert.ok(!REACT.includes(await st()), '冷卻中不重複觸發');

  // 四種反應各自能進入，並在幾秒內自己結束
  await page.evaluate(async () => {
    const { createBuddy } = await import('/ui/buddy.js');
    const old = document.getElementById('buddy-lane');
    const lane = document.createElement('div');
    lane.id = 'buddy-lane';
    old.replaceWith(lane);
    window.B = createBuddy(lane);
  });
  await page.waitForFunction(() => !B.paused);   // 跑道量到寬度後才會開始
  for (const [act, state] of [['wave', 'wave'], ['peek', 'peek'], ['startle', 'hop'], ['dodge', 'dash']]) {
    await page.evaluate((a) => B.force(a), act);
    const s = await st();
    // dodge 若剛好貼牆會改成嚇一跳（hop）
    assert.ok(s === state || (act === 'dodge' && s === 'hop'), act + ' → ' + s);
    await page.waitForFunction(() => ['idle', 'walk'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 6000 });
  }
});

test('觸控（pointerType 非 mouse）不觸發游標反應', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForSelector('#buddy-lane .buddy');
  await page.evaluate(() => {
    const b = document.querySelector('.buddy');
    b.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch', clientX: 0, clientY: 0 }));
  });
  assert.ok(!['wave', 'hop', 'dash', 'peek'].includes(await page.getAttribute('.bd-rig', 'data-state')));
});

test('使用者打字：陪著打字或戴眼鏡看，停手約 3 秒後收起；同源 iframe 裡打字也算', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForSelector('#buddy-lane .buddy');
  await page.waitForFunction(() => document.querySelector('.bd-rig'));
  const st = () => page.getAttribute('.bd-rig', 'data-state');
  const TYPING = ['type', 'watch'];
  // 外層打字
  await page.keyboard.press('a');
  await page.waitForFunction(() => ['type', 'watch'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 2000 });
  if ((await st()) === 'watch') assert.equal(await page.$eval('.gl-lens', (e) => getComputedStyle(e.closest('.glasses')).display), 'inline');
  // 持續打字不會收起；停手後收起
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(900); await page.keyboard.press('b'); }
  assert.ok(TYPING.includes(await st()), '還在打字時維持');
  await page.waitForFunction(() => !['type', 'watch'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 8000 });
  // 同源 iframe 裡的按鍵（模擬工具頁的輸入框）
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.id = 'tf'; f.srcdoc = '<input id="i">';
    document.body.appendChild(f);
  });
  await page.waitForFunction(() => document.getElementById('tf').contentDocument.getElementById('i'));
  await page.evaluate(async () => {
    const { createBuddy } = await import('/ui/buddy.js');
    const old = document.getElementById('buddy-lane');
    const lane = document.createElement('div');
    lane.id = 'buddy-lane';
    old.replaceWith(lane);
    window.B = createBuddy(lane);
    B.attachTyping(document.getElementById('tf').contentDocument);
  });
  await page.waitForFunction(() => !B.paused);
  await page.frameLocator('#tf').locator('#i').type('hi');
  await page.waitForFunction(() => ['type', 'watch'].includes(document.querySelector('.bd-rig').dataset.state), null, { timeout: 2000 });
});

test('暫停：分頁在背景時動畫與計時都停；跑道隱藏（寬度 0）也停', async () => {
  const page = await open({ viewport: { width: 1280, height: 820 } });
  await page.waitForFunction(() => document.querySelector('.bd-lane') && !document.querySelector('.bd-lane').classList.contains('bd-paused'));
  await page.setViewportSize({ width: 390, height: 800 });   // ≤820px：跑道 display:none → 寬度 0
  await page.waitForFunction(() => document.querySelector('.bd-lane').classList.contains('bd-paused'), null, { timeout: 2000 });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.waitForFunction(() => !document.querySelector('.bd-lane').classList.contains('bd-paused'), null, { timeout: 2000 });
});
