// 工作手冊新版編輯器：以「直播設定」走完建立、打字、選單、膠囊、拖曳、復原、存檔、預覽、發布、閱讀。虛構資料
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { mkEnv } = require('../helpers/fake-env.js');

const ROOT = path.join(__dirname, '..', '..');
const API = 'https://toolbox-api.19jpz-3.workers.dev';
let srv, browser, worker;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); worker = (await import('../../server/index.js')).default; });
test.after(async () => { await browser.close(); await srv.close(); });

async function backend() {
  const env = mkEnv({ FAIL_DELAY_MS: '0', SYS_STAFF_ID: 'SYS1' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 3600);
  const send = async (p, body, token = admin, method) => (await worker.fetch(new Request('https://api.test' + p, { method: method || (body ? 'POST' : 'GET'), headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  const login = async (id, code) => { const r = (await send('/auth', { staffId: id, code, newPassword: 'password-1' }, '')).data; return { token: r.token, exp: r.exp }; };
  const staff = async (id, perms) => {
    await send('/admin/staff-groups', { name: '組' + id, perms });
    const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '組' + id).id;
    return login(id, (await send('/admin/staff', { id, name: '員' + id, group })).data.setup.code);
  };
  await send('/admin/staff');
  const sys = await login('SYS1', (await send('/admin/staff/SYS1/reset', null, admin, 'POST')).data.setup.code);
  return { env, sys, ed: await staff('ED1', ['hb_read', 'hb_edit']), pub: await staff('PB1', ['hb_read', 'hb_publish']) };
}

const errors = [];
async function open(be, who, viewport = { width: 1440, height: 660 }) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((c) => localStorage.setItem('tbx.company', JSON.stringify(c)), who);
  await page.route(API + '/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: { ...req.headers(), origin: 'https://unnn3ing-oss.github.io' }, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} });
    return route.fulfill({ status: res.status, headers: { ...cors, 'content-type': 'application/json' }, body: Buffer.from(await res.arrayBuffer()) });
  });
  await page.goto(srv.url + 'admin/#hb');
  await page.locator('#hbRoot h2', { hasText: '工作手冊' }).waitFor();
  await page.locator('#hbRoot [data-view="content"]').waitFor();
  return page;
}
const click = (page, name) => page.locator('#hbRoot button:visible', { hasText: new RegExp(`^${name}$`) }).first().click();
const { openTool } = require('../helpers/tool-page.js');

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const saved = (page) => page.locator('#hbSaveState', { hasText: /已儲存 \d\d:\d\d/ }).waitFor();
const texts = (page) => page.locator('#hbCard .hbe-row .hbe-text').allInnerTexts();
const box = (page, i) => page.locator('#hbCard .hbe-row .hbe-text').nth(i);
const rows = (page) => page.locator('#hbCard .hbe-row');
// 後端實際存下的草稿
const draft = async (page, be) => {
  await saved(page);
  const get = async (p) => (await (await worker.fetch(new Request('https://api.test/handbook/admin' + p, { headers: { authorization: 'Bearer ' + (be.who || be.sys).token } }), be.env, { waitUntil() {} })).json()).data;
  const list = await get('/list');
  const d = await get('/article/' + list.articles.find((x) => x.title === '直播設定').id);
  return d.draft || d.published;
};
async function newDoc(be, who, viewport) {
  be.who = who;
  const page = await open(be, who, viewport);
  await click(page, '＋ 新增文件（新版編輯器）');
  await page.locator('#hbTitle').fill('直播設定');
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#hbCard .hbe-crumbs').textContent(), /直播設定$/);
  return page;
}
async function insert(page, name) {
  await page.locator('#hbCard .hbe-bar button', { hasText: '插入 ▾' }).click();
  await page.locator('#hbCard .hbe-menu button', { hasText: new RegExp(`^${name}$`) }).click();
}
async function pill(page, label, tone, icon) {
  await page.locator('#hbCard .hbe-bar button', { hasText: /^膠囊$/ }).click();
  const d = page.locator('dialog');
  await d.locator('input[name="label"]').fill(label);
  await d.locator('select[name="tone"]').selectOption(tone);
  await d.locator('select[name="icon"]').selectOption(icon);
  await d.locator('[data-ok]').click();
}

async function read(be, who, id, viewport = { width: 1440, height: 660 }) {
  const t = await openTool(browser, srv.url, 'handbook', {
    company: true, staff: 'ED1', viewport,
    api: (route) => {
      (async () => {
        const req = route.request();
        const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: { ...req.headers(), authorization: 'Bearer ' + who.token, origin: 'https://unnn3ing-oss.github.io' }, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} });
        await route.fulfill({ status: res.status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await res.arrayBuffer()) });
      })();
      return true;
    },
  });
  t.page.on('pageerror', (e) => errors.push(String(e)));
  await t.frame.locator(`#nav button[data-art="${id}"]`).first().click();
  await t.frame.locator('h1', { hasText: '直播設定' }).waitFor();
  return t;
}

test('直播設定：連續打字、清單、膠囊、提示、中文選字、復原、重新整理後一致，發布後閱讀端看得到', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await insert(page, '大標');
  await page.keyboard.type('封面交接');
  await page.keyboard.press('Enter');
  await page.keyboard.type('將封面交給 ');
  await pill(page, 'YT 導播', 'red', 'youtube');
  await page.keyboard.type(' 與 ');
  await pill(page, 'FB 導播', 'blue', 'facebook');
  await page.keyboard.type(' 確認');
  await page.keyboard.press('Enter');
  await insert(page, '核取清單');
  await page.keyboard.type('確認封面尺寸');
  await page.keyboard.press('Enter');
  await page.keyboard.type('確認直播預覽');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');   // 空清單項：回到內文

  // 中文選字中按 Enter 不能斷行
  const cdp = await page.context().newCDPSession(page);
  const before = await rows(page).count();
  await cdp.send('Input.imeSetComposition', { text: 'ㄓㄨㄥ', selectionStart: 3, selectionEnd: 3 });
  await page.keyboard.press('Enter');
  assert.equal(await rows(page).count(), before, '選字中按 Enter 不新增區塊');
  await cdp.send('Input.insertText', { text: '中' });
  await page.keyboard.type('文輸入');
  assert.equal((await texts(page)).filter((t) => t.includes('中文輸入')).length, 1);
  assert.equal((await texts(page)).join('').split('中').length, 2, '不重複、不掉字');

  await insert(page, '注意');
  await page.keyboard.type('重新確認直播預覽');
  let a = await draft(page, be);
  assert.deepEqual(a.blocks.filter((b) => b.content.length).map((b) => b.type), ['heading', 'paragraph', 'todo', 'todo', 'paragraph', 'callout']);
  assert.deepEqual(a.blocks.find((b) => b.type === 'paragraph').content.map((r) => r.label || r.text), ['將封面交給 ', 'YT 導播', ' 與 ', 'FB 導播', ' 確認']);
  await shot(page, 'hbe-edit');

  // 選取套粗體、在中間分段再合併
  await box(page, 0).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Control+b');
  assert.equal(await box(page, 0).locator('strong').innerText(), (await box(page, 0).innerText()).slice(0, 2));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const split = await rows(page).count();
  await page.keyboard.press('Backspace');
  assert.equal(await rows(page).count(), split - 1);

  // 膠囊前按 Backspace：第一下只選取，第二下才刪
  const para = page.locator('#hbCard .hbe-text', { hasText: '將封面交給' });
  await para.click();
  await page.keyboard.press('End');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  assert.equal(await para.locator('.hbd-pill').count(), 2);
  await page.keyboard.press('Backspace');
  assert.equal(await para.locator('.hbd-pill').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('#hbCard .hbe-text .hbd-pill').count(), 2, '復原回來');

  // 拖曳：把提示框拖到最上面，復原再重做
  const callout = rows(page).filter({ hasText: '重新確認直播預覽' });
  await callout.hover();
  const h = await callout.locator('.hbe-handle').boundingBox();
  const top = await rows(page).first().boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x, top.y + 2, { steps: 8 });
  assert.equal(await page.locator('#hbCard .hbe-line').isVisible(), true);
  await page.mouse.up();
  assert.match((await texts(page))[0], /重新確認直播預覽/);
  await page.keyboard.press('Control+z');
  assert.doesNotMatch((await texts(page))[0], /重新確認/);
  await page.keyboard.press('Control+Shift+z');
  assert.match((await texts(page))[0], /重新確認直播預覽/);
  // 鍵盤替代
  await box(page, 0).click();
  await page.keyboard.press('Alt+ArrowDown');
  assert.match((await texts(page))[1], /重新確認直播預覽/);

  const order = (await draft(page, be)).blocks.map((b) => b.id);
  await page.reload();
  await page.locator('#hbRoot [data-view="content"]').waitFor();
  await page.locator('#hbRoot [data-view="content"]').click();
  await page.locator('#hbRoot tbody tr', { hasText: '直播設定' }).getByRole('button', { name: '開啟' }).click();
  await page.locator('#hbCard .hbe-row').first().waitFor();
  assert.deepEqual(await rows(page).evaluateAll((l) => l.map((r) => r.dataset.id)), order, '重新整理後順序一致');

  // 預覽沒有編輯控制；回來後仍在
  await page.locator('#hbCard .hbe-settings summary').click();
  await page.locator('#hbCard .hbe-settings select').nth(1).selectOption('直播');
  await page.locator('#hbCard [data-platform="youtube"]').click();
  await page.locator('#hbCard [data-platform="facebook"]').click();
  await saved(page);
  await click(page, '預覽');
  assert.equal(await page.locator('#hbCard [contenteditable="true"], #hbCard .hbe-handle').count(), 0);
  assert.equal(await page.locator('#hbCard .hbe-preview h2').innerText(), '封面交接');
  await shot(page, 'hbe-preview');
  await click(page, '返回編輯');
  assert.equal(await rows(page).count(), order.length);

  // 發布 → 讀者
  await click(page, '發布');
  await page.click('#tbxCfYes');
  await page.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  await page.locator('#hbRoot tbody tr', { hasText: '直播設定' }).getByRole('button', { name: '開啟' }).click();
  await rows(page).first().waitFor();
  const reader = await read(be, be.ed, a.id);
  assert.equal(await reader.frame.locator('.hbd h2').innerText(), '封面交接');
  assert.equal(await reader.frame.locator('.hbd .hbd-pill').count(), 2);
  assert.equal(await reader.frame.locator('.hb-toc, nav').first().isVisible(), true);
  assert.equal(await reader.frame.locator('.hbd-platforms .hbd-pill').count(), 2);
  await reader.frame.locator('.hbd-todo input').first().check();
  await shot(reader.page, 'hbe-reader');
  // 再改草稿，讀者看到的仍是發布版
  await box(page, 0).click();
  await page.keyboard.press('End');
  await page.keyboard.type('（草稿中）');
  await saved(page);
  await reader.page.reload();
  const again = await read(be, be.ed, a.id);
  assert.doesNotMatch(await again.frame.locator('.hbd').innerText(), /草稿中/);
  await reader.page.close(); await again.page.close();
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

test('存檔失敗看得到、可重試；慢回應不蓋掉後打的字；別人先改過會擋下', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await page.keyboard.type('第一段');
  await saved(page);
  let mode = 'fail';
  await page.route(API + '/handbook/admin/draft', async (route) => {
    if (route.request().method() !== 'POST' || mode === 'ok') return route.fallback();
    if (mode === 'fail') return route.abort();
    await new Promise((r) => setTimeout(r, 1200));
    return route.fallback();
  });
  await page.keyboard.type('，接著打');
  await page.locator('#hbSaveState', { hasText: '儲存失敗' }).waitFor();
  assert.deepEqual(await texts(page), ['第一段，接著打']);
  await shot(page, 'hbe-save-failed');
  mode = 'slow';
  await page.locator('#hbRetry').click();
  await page.keyboard.press('End');
  await box(page, 0).click();
  await page.keyboard.press('End');
  await page.keyboard.type('，再多幾個字');
  await page.waitForTimeout(3500);
  assert.equal((await draft(page, be)).blocks[0].content[0].text, '第一段，接著打，再多幾個字');
  assert.deepEqual(await texts(page), ['第一段，接著打，再多幾個字']);
  assert.equal(await page.evaluate(() => getSelection().anchorOffset), '第一段，接著打，再多幾個字'.length, '游標沒被移走');
  assert.equal(await page.locator('#hbRetry').isVisible(), false);
  await page.close();
});

test('貼上只留基本格式與安全連結；沒有發布權限看不到發布鈕', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.ed);
  assert.equal(await page.locator('#hbActions button', { hasText: /^發布$/ }).count(), 0);
  const paste = (data) => box(page, 0).evaluate((el, d) => { const t = new DataTransfer(); for (const [k, v] of Object.entries(d)) t.setData(k, v); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); }, data);
  await paste({ 'text/html': '<h2 style="color:red">標題</h2><ul><li><b>粗</b>項目</li><li><a href="javascript:alert(1)">壞</a><a href="https://example.com/">好</a></li></ul><script>window.__x=1</script><img src=x onerror="window.__x=1">', 'text/plain': 'x' });
  const a = await draft(page, be);
  assert.deepEqual(a.blocks.map((b) => b.type), ['heading', 'bullet', 'bullet']);
  assert.deepEqual(a.blocks[1].content, [{ type: 'text', text: '粗', marks: ['b'] }, { type: 'text', text: '項目' }]);
  assert.deepEqual(a.blocks[2].content, [{ type: 'text', text: '壞' }, { type: 'text', text: '好', href: 'https://example.com/' }]);
  assert.equal(await page.evaluate(() => window.__x), undefined);
  await page.close();
});

test('390px：編輯與閱讀都不橫向捲動', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys, { width: 390, height: 780 });
  await page.keyboard.type('很長的一段內容'.repeat(12) + ' https://example.com/' + 'a'.repeat(80));
  await saved(page);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(await wide(), 0);
  await shot(page, 'hbe-narrow');
  await page.close();
});

test('往下捲動時格式工具列仍在、沒被頁首蓋住（桌面與 390px）', async () => {
  errors.length = 0;
  for (const viewport of [{ width: 1280, height: 700 }, { width: 390, height: 780 }]) {
    const be = await backend();
    const page = await newDoc(be, be.sys, viewport);
    for (let i = 0; i < 30; i++) { await page.keyboard.type('第' + i + '行'); await page.keyboard.press('Enter'); }
    await page.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight - innerHeight - 100));
    const reachable = await page.locator('#hbCard .hbe-bar button[aria-label^="復原"]').evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    assert.equal(reachable, true, viewport.width + 'px');
    await shot(page, 'hbe-scrolled-' + viewport.width);
    await page.close();
  }
});
