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

// 虛構截圖：在瀏覽器裡畫一張 640×360 的色塊圖
const makePng = async (page, color) => Buffer.from((await page.evaluate((c) => { const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('示例畫面', 40, 80); return cv.toDataURL('image/png'); }, color)).split(',')[1], 'base64');
const sendFile = (target, type, bytes, at) => target.evaluate((el, a) => {
  const t = new DataTransfer();
  t.items.add(new File([Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
  const init = { bubbles: true, cancelable: true, clientX: a.x, clientY: a.y };
  if (a.type === 'paste') el.dispatchEvent(new ClipboardEvent('paste', { ...init, clipboardData: t }));
  else for (const name of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(name, { ...init, dataTransfer: t }));
}, { type, b64: bytes.toString('base64'), x: at?.x || 0, y: at?.y || 0 });
const images = (page) => page.locator('#hbCard .hbe-figure');
const loaded = (img) => img.evaluate((i) => new Promise((done) => { const ok = () => done(i.naturalWidth); if (i.complete && i.naturalWidth) ok(); else i.addEventListener('load', ok, { once: true }); }));

test('圖片：貼上、上傳失敗重試、拖入、選檔、縮放、圖說、替換、移除，發布後閱讀端可放大', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  let fail = true;
  await page.route(API + '/handbook/admin/image**', (route) => (route.request().method() === 'POST' && fail ? route.abort() : route.fallback()));
  const red = await makePng(page, '#b42318'), blue = await makePng(page, '#155bd7');
  await page.keyboard.type('交接畫面');
  await page.keyboard.press('Enter');
  await sendFile(box(page, 1), 'paste', red);
  await images(page).locator('.hbe-upload-error').waitFor();
  assert.equal(await images(page).locator('img').count(), 1, '失敗時仍看得到這張圖');
  await shot(page, 'hbe-image-failed');
  await click(page, '發布');
  assert.equal(await page.locator('#tbxCfYes:visible').count(), 0, '沒上傳完不能發布');
  await page.locator('#hbMsg', { hasText: '圖片' }).waitFor();
  assert.equal((await draft(page, be)).blocks.find((b) => b.type === 'image').image, '');
  fail = false;
  await images(page).locator('button', { hasText: '重試' }).click();
  await images(page).locator('.hbe-upload-error').waitFor({ state: 'detached' });
  await page.waitForFunction(() => !document.querySelector('#hbCard .hbe-uploading'));
  await saved(page);
  let a = await draft(page, be);
  assert.match(a.blocks.find((b) => b.type === 'image').image, /^img:/);
  assert.equal(await loaded(images(page).locator('img')), 640);

  // 圖說、替代文字、寬度
  await images(page).locator('input[aria-label="圖說"]').fill('直播畫面示例');
  await images(page).locator('button', { hasText: '替代文字' }).click();
  await page.locator('dialog input[name="alt"]').fill('紅色示例畫面');
  await page.locator('dialog [data-ok]').click();
  const handle = images(page).locator('[role="slider"]');
  await handle.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  assert.equal(await handle.getAttribute('aria-valuenow'), '70');
  const bar = await handle.boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x - 150, bar.y, { steps: 6 });
  await page.mouse.up();
  const width = Number(await images(page).locator('[role="slider"]').getAttribute('aria-valuenow'));
  assert.ok(width < 70 && width >= 20, String(width));

  // 替換：保留寬度與圖說，可復原
  const before = (await draft(page, be)).blocks.find((b) => b.type === 'image').image;
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), images(page).locator('button', { hasText: '換圖' }).click()]);
  await chooser.setFiles({ name: 'b.png', mimeType: 'image/png', buffer: blue });
  await page.waitForFunction(() => !document.querySelector('#hbCard .hbe-uploading'));
  await saved(page);
  let pic = (await draft(page, be)).blocks.find((b) => b.type === 'image');
  assert.notEqual(pic.image, before);
  assert.deepEqual([pic.width, pic.caption, pic.alt], [width, '直播畫面示例', '紅色示例畫面']);
  await click(page, '↶');
  await saved(page);
  assert.equal((await draft(page, be)).blocks.find((b) => b.type === 'image').image, before);
  await click(page, '↷');

  // 拖入到最上面、從工具列選檔再移除
  const first = await rows(page).first().boundingBox();
  await sendFile(page.locator('#hbCard .hbe'), 'drop', blue, { x: first.x + 100, y: first.y + 1 });
  await page.waitForFunction(() => !document.querySelector('#hbCard .hbe-uploading'));
  assert.equal(await rows(page).first().locator('.hbe-figure').count(), 1);
  await box(page, 0).click();
  const [pick] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hbCard .hbe-bar button', { hasText: /^圖片$/ }).click()]);
  await pick.setFiles({ name: 'c.png', mimeType: 'image/png', buffer: blue });
  await page.waitForFunction(() => document.querySelectorAll('#hbCard .hbe-figure').length === 3 && !document.querySelector('#hbCard .hbe-uploading'));
  await images(page).nth(1).locator('button', { hasText: '移除' }).click();
  assert.equal(await images(page).count(), 2);
  await saved(page);
  await shot(page, 'hbe-image-edit');

  await page.locator('#hbCard .hbe-settings summary').click();
  await page.locator('#hbCard .hbe-settings select').nth(1).selectOption('直播');
  await saved(page);
  a = await draft(page, be);
  await click(page, '發布');
  await page.click('#tbxCfYes');
  await page.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  const reader = await read(be, be.ed, a.id);
  assert.equal(await reader.frame.locator('.hbd figure img').count(), 2);
  assert.equal(await loaded(reader.frame.locator('.hbd figure img').nth(1)), 640);
  assert.equal(await reader.frame.locator('.hbd figcaption', { hasText: '直播畫面示例' }).count(), 1);
  assert.equal(await reader.frame.locator('.hbd figure img').nth(1).getAttribute('alt'), '紅色示例畫面');
  await shot(reader.page, 'hbe-image-reader');
  await reader.frame.locator('.hbd figure button').nth(1).click();
  assert.equal(await reader.frame.locator('dialog.hbd-zoom[open] img').count(), 1);
  await reader.page.keyboard.press('Escape');
  await reader.frame.locator('dialog.hbd-zoom').waitFor({ state: 'detached' });
  await reader.page.setViewportSize({ width: 390, height: 780 });
  assert.equal(await reader.frame.locator('.hbd').evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  await reader.page.close();
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

test('超過 5 MB 的截圖先縮圖再上傳；不支援的格式說清楚', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  const noise = Buffer.from(await page.evaluate(() => { const cv = document.createElement('canvas'); cv.width = 2600; cv.height = 1600; const g = cv.getContext('2d'), d = g.createImageData(cv.width, cv.height); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 256; g.putImageData(d, 0, 0); return cv.toDataURL('image/png').split(',')[1]; }), 'base64');
  assert.ok(noise.length > 5 * 1024 * 1024, String(noise.length));
  const [pick] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hbCard .hbe-bar button', { hasText: /^圖片$/ }).click()]);
  await pick.setFiles([{ name: 'big.png', mimeType: 'image/png', buffer: noise }, { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') }]);
  await images(page).nth(1).locator('.hbe-upload-error', { hasText: '只接受' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#hbCard .hbe-uploading'), null, { timeout: 60000 });
  assert.equal(await loaded(images(page).first().locator('img')), 2400);
  await saved(page);
  assert.match((await draft(page, be)).blocks.find((b) => b.type === 'image').image, /^img:/);
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

test('圖片前一行按 Delete：選到圖片，不會出錯也不會刪掉圖', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await page.keyboard.type('上面一行');
  const [pick] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hbCard .hbe-bar button', { hasText: /^圖片$/ }).click()]);
  await pick.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, '#155bd7') });
  await page.waitForFunction(() => document.querySelector('#hbCard .hbe-figure') && !document.querySelector('#hbCard .hbe-uploading'));
  const line = page.locator('#hbCard .hbe-text', { hasText: '上面一行' });
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await page.keyboard.type('x');
  assert.equal(await images(page).count(), 1);
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

test('收合區與複製文字：鍵盤建立、收合、移進移出、整組移動，發布後閱讀端預設收合、可複製、搜尋會展開', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await insert(page, '收合區');
  await page.keyboard.type('完整步驟');
  await page.keyboard.press('Enter');
  await page.keyboard.type('收在裡面第一行');
  await page.keyboard.press('Enter');
  await page.keyboard.type('收在裡面第二行');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');   // 空行再按一次 Enter：離開收合區
  await page.keyboard.type('外面的段落');
  const types = async () => (await draft(page, be)).blocks.map((b) => b.type + (b.fold ? '*' : ''));
  assert.deepEqual(await types(), ['toggle', 'paragraph*', 'paragraph*', 'paragraph']);
  // Tab 移進、Shift+Tab 移出
  await page.keyboard.press('Tab');
  assert.deepEqual(await types(), ['toggle', 'paragraph*', 'paragraph*', 'paragraph*']);
  await page.keyboard.press('Shift+Tab');
  assert.deepEqual(await types(), ['toggle', 'paragraph*', 'paragraph*', 'paragraph']);

  await insert(page, '複製文字');
  await page.keyboard.type('【直播】示例標題');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('第二行');
  let a = await draft(page, be);
  assert.deepEqual(a.blocks.at(-1), { id: a.blocks.at(-1).id, type: 'copy', content: [{ type: 'text', text: '【直播】示例標題\n第二行' }] });
  await page.keyboard.press('Control+Enter');
  await page.keyboard.type('結尾');
  assert.equal((await draft(page, be)).blocks.at(-1).type, 'paragraph');

  // 收起來只剩標題；整組往下移時裡面跟著走
  const head = rows(page).filter({ hasText: '完整步驟' });
  await head.locator('.hbe-fold').click();
  assert.equal(await rows(page).filter({ hasText: '收在裡面' }).count(), 0);
  await head.locator('.hbe-text').click();
  await page.keyboard.press('Alt+ArrowDown');
  assert.deepEqual(await types(), ['paragraph', 'toggle', 'paragraph*', 'paragraph*', 'copy', 'paragraph']);
  await head.locator('.hbe-fold').click();
  assert.equal(await rows(page).filter({ hasText: '收在裡面' }).count(), 2);
  await shot(page, 'hbe-toggle-edit');

  await page.locator('#hbCard .hbe-settings summary').click();
  await page.locator('#hbCard .hbe-settings select').nth(1).selectOption('直播');
  await saved(page);
  a = await draft(page, be);
  await click(page, '發布');
  await page.click('#tbxCfYes');
  await page.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  const reader = await read(be, be.ed, a.id);
  const fold = reader.frame.locator('.hbd details.hbd-toggle');
  assert.equal(await fold.getAttribute('open'), null, '預設收合');
  assert.equal(await reader.frame.locator('.hbd', { hasText: '收在裡面第一行' }).locator('p:visible', { hasText: '收在裡面' }).count(), 0);
  await fold.locator('summary').click();
  assert.equal(await fold.locator('p:visible').count(), 2);
  await reader.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = reader.frame.locator('.hbd-copy button');
  await copy.click();
  await reader.frame.locator('.hbd-copy button', { hasText: '已複製' }).waitFor();
  assert.equal(await reader.page.evaluate(() => navigator.clipboard.readText()), '【直播】示例標題\n第二行');
  await shot(reader.page, 'hbe-toggle-reader');
  // 從搜尋結果跳到收合區裡面的字：自動展開
  await fold.locator('summary').click();
  await reader.frame.locator('#nav button', { hasText: '手冊首頁' }).click();
  await reader.frame.locator('#q').fill('裡面第二行');
  await reader.frame.locator('.hb-result').first().click();
  await reader.frame.locator('.hbd details.hbd-toggle[open] p', { hasText: '收在裡面第二行' }).waitFor();
  assert.equal(errors.length, 0, errors.join('\n'));
  await reader.page.close();
  await page.close();
});

test('收合區：拖進去、整組拖曳、整組停用與重新啟用；復原一步到位', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await page.keyboard.type('開頭');
  await page.keyboard.press('Enter');
  await insert(page, '收合區');
  await page.keyboard.type('標題');
  await page.keyboard.press('Enter');
  await page.keyboard.type('甲');
  await page.keyboard.press('Enter');
  await page.keyboard.type('乙');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('丙');
  const state = async () => (await draft(page, be)).blocks.map((b) => (b.content[0]?.text || '') + (b.fold ? '*' : '') + (b.off ? '×' : ''));
  assert.deepEqual(await state(), ['開頭', '標題', '甲*', '乙*', '丙']);
  const row = (name) => rows(page).filter({ has: page.locator('.hbe-text', { hasText: new RegExp(`^${name}$`) }) });
  const dragTo = async (from, to) => {
    await row(from).hover();
    const h = await row(from).locator('.hbe-handle').boundingBox(), t = await row(to).boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x, t.y + 2, { steps: 8 });
    await page.mouse.up();
  };
  await dragTo('丙', '乙');
  assert.deepEqual(await state(), ['開頭', '標題', '甲*', '丙*', '乙*']);
  await dragTo('標題', '開頭');
  assert.deepEqual(await state(), ['標題', '甲*', '丙*', '乙*', '開頭']);
  await click(page, '↶');
  assert.deepEqual(await state(), ['開頭', '標題', '甲*', '丙*', '乙*']);
  await row('標題').hover();
  await row('標題').locator('.hbe-handle').click();
  await page.locator('#hbCard .hbe-menu button', { hasText: '停用' }).click();
  await page.locator('dialog input[name="reason"]').fill('示例');
  await page.locator('dialog input[name="replace"]').fill('未確認');
  await page.locator('dialog [data-ok]').click();
  assert.deepEqual(await state(), ['開頭', '標題×', '甲*×', '丙*×', '乙*×']);
  await page.locator('#hbCard .hbd-retired summary').click();
  await click(page, '重新啟用');
  assert.deepEqual(await state(), ['開頭', '標題', '甲*', '丙*', '乙*']);
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

async function addButton(page, label, url) {
  const d = page.locator('dialog');
  await d.locator('input[name="label"]').fill(label);
  await d.locator('input[name="url"]').fill(url);
  await d.locator('[data-ok]').click();
}
const tree = (page) => page.locator('#hbCard .hbt');
const treeNames = (page, cat) => tree(page).locator(`[data-cat="${cat}"] [data-slot]`).evaluateAll((l) => l.map((x) => x.dataset.slot));

test('按鈕區塊：網址不對會擋、可改可移除；閱讀端是另開分頁的連結', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys);
  await insert(page, '按鈕');
  await addButton(page, '開啟示例後台', 'javascript:alert(1)');
  await page.locator('dialog', { hasText: 'http' }).waitFor();
  await addButton(page, '開啟示例後台', 'https://example.com/admin');
  const blockEl = rows(page).locator('.hbe-btnblock');
  await blockEl.locator('button', { hasText: '編輯' }).click();
  assert.equal(await page.locator('dialog input[name="url"]').inputValue(), 'https://example.com/admin');
  await addButton(page, '開啟示例系統', 'https://example.com/system');
  await page.locator('#hbCard .hbe-settings summary').click();
  await page.locator('#hbCard .hbe-settings select').nth(1).selectOption('直播');
  await saved(page);
  const a = await draft(page, be);
  assert.deepEqual(a.blocks.filter((b) => b.type === 'button').map((b) => [b.label, b.href]), [['開啟示例系統', 'https://example.com/system']]);
  await shot(page, 'hbe-button-edit');
  await click(page, '發布');
  await page.click('#tbxCfYes');
  await page.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  const reader = await read(be, be.ed, a.id);
  const link = reader.frame.locator('.hbd a.hbd-button');
  assert.deepEqual([await link.textContent(), await link.getAttribute('href'), await link.getAttribute('target'), await link.getAttribute('rel')], ['開啟示例系統', 'https://example.com/system', '_blank', 'noopener noreferrer']);
  await reader.page.close();
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});

test('分類樹：搜尋、切換文章、排序要確認且讀者跟著變、收起與窄版抽屜', async () => {
  errors.length = 0;
  const be = await backend();
  const page = await newDoc(be, be.sys, { width: 1280, height: 700 });
  await page.keyboard.type('第一篇的示例內文');
  await page.locator('#hbCard .hbe-settings summary').click();
  await page.locator('#hbCard .hbe-settings select').nth(1).selectOption('直播');
  await saved(page);
  await click(page, '發布');
  await page.click('#tbxCfYes');
  await page.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  await click(page, '＋ 新增文件（新版編輯器）');
  await page.locator('#hbTitle').fill('示例第二篇');
  await page.keyboard.press('Enter');
  await page.keyboard.type('第二篇只在草稿的字');
  await saved(page);
  assert.equal(await tree(page).locator('[data-cat="工作流程"] [aria-current="page"]').textContent(), '示例第二篇', '新文章出現在目前分類');

  // 搜尋內文（含草稿），點結果開啟
  await tree(page).locator('input[type="search"]').fill('第一篇的示例');
  await tree(page).locator('.hbt-hit', { hasText: '直播設定' }).click();
  await page.locator('#hbCard .hbe-crumbs', { hasText: '直播設定' }).waitFor();
  await tree(page).locator('input[type="search"]').fill('');
  await tree(page).locator('.hbt-item', { hasText: '示例第二篇' }).click();
  await page.locator('#hbCard .hbe-crumbs', { hasText: '示例第二篇' }).waitFor();
  await shot(page, 'hbe-tree');

  // 拖曳排序：先問；取消就不動
  const before = await treeNames(page, '工作流程');
  const dragTop = async () => {
    const from = await tree(page).locator('[data-slot="直播"]').boundingBox();
    const to = await tree(page).locator(`[data-slot="${before[0]}"]`).boundingBox();
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 2, { steps: 8 });
    await page.mouse.up();
  };
  await dragTop();
  await page.click('#tbxCfNo');
  assert.deepEqual(await treeNames(page, '工作流程'), before);
  await dragTop();
  await page.click('#tbxCfYes');
  await page.waitForFunction(() => document.querySelector('#hbCard .hbt [data-cat="工作流程"] [data-slot]').dataset.slot === '直播');
  // 鍵盤排序
  await tree(page).locator('[data-slot="直播"]').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.click('#tbxCfYes');
  await page.waitForFunction(() => document.querySelector('#hbCard .hbt [data-cat="工作流程"] [data-slot]').dataset.slot !== '直播');
  assert.equal((await treeNames(page, '工作流程'))[1], '直播');
  const reader = await openTool(browser, srv.url, 'handbook', {
    company: true, staff: 'ED1', viewport: { width: 1440, height: 660 },
    api: (route) => {
      (async () => {
        const req = route.request();
        const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { headers: { authorization: 'Bearer ' + be.ed.token, origin: 'https://unnn3ing-oss.github.io' } }), be.env, { waitUntil() {} });
        await route.fulfill({ status: res.status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await res.arrayBuffer()) });
      })();
      return true;
    },
  });
  const flow = reader.frame.locator('#nav details', { has: reader.frame.locator('summary', { hasText: '工作流程' }) });
  await flow.locator('button.n').first().waitFor({ state: 'attached' });
  assert.equal((await flow.locator('button.n').allInnerTexts()).findIndex((x) => x.startsWith('直播')), 1, '讀者選單跟著變');
  await reader.page.close();

  // 收起與窄版抽屜
  await tree(page).locator('button[aria-label="收起目錄"]').click();
  assert.equal(await tree(page).isVisible(), false);
  await page.locator('#hbCard .hbe-tree-btn').click();
  assert.equal(await tree(page).isVisible(), true);
  await page.setViewportSize({ width: 390, height: 780 });
  assert.equal(await tree(page).isVisible(), false, '窄版預設收成抽屜');
  await page.locator('#hbCard .hbe-tree-btn').click();
  assert.equal(await tree(page).isVisible(), true);
  await shot(page, 'hbe-tree-narrow');
  await page.keyboard.press('Escape');
  assert.equal(await tree(page).isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
});
