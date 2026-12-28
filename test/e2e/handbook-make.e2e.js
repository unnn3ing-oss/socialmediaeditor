// 教學製作（Phase 5）：不改程式建立教學、上傳截圖、框選、重排、試播、發布後讀者播放
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { mkEnv } = require('../helpers/fake-env.js');
const { openTool } = require('../helpers/tool-page.js');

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
const saved = (page) => page.locator('#hbSaveState', { hasText: '已儲存草稿' }).waitFor();
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);


// 產生一張虛構截圖（純色畫面＋一顆按鈕）
async function png(color) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await p.setContent(`<body style="margin:0;background:${color}"><button style="position:absolute;left:100px;top:100px;width:300px;height:80px">示例按鈕</button></body>`);
  const buf = await p.screenshot();
  await p.close();
  return buf;
}
const upload = async (page, selector, buf, name) => {
  await page.setInputFiles(selector, { name, mimeType: 'image/png', buffer: buf });
  await page.click('#tbxCfYes');   // 已遮蔽敏感資訊
};
const drag = async (page, from, to) => {
  const img = page.locator('.hb-draw img');
  await page.waitForFunction(() => document.querySelector('.hb-draw img')?.naturalWidth > 0);
  await img.scrollIntoViewIfNeeded();
  const r = await img.boundingBox();
  await page.mouse.move(r.x + r.width * from[0], r.y + r.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * to[0], r.y + r.height * to[1], { steps: 4 });
  await page.mouse.up();
};
const pct = (page, k) => page.inputValue(`[data-field="box-${k}"]`).then(Number);

test('從空白建立教學：上傳、框選、換圖待複核、重排、試播、發布，讀者播得出上傳的圖', async () => {
  const be = await backend();
  const root = await open(be, be.sys, { width: 1280, height: 700 });
  await click(root, '＋ 新增文章');
  await root.fill('#hbTitle', '第二篇示例教學');
  await root.locator('select[aria-label="區塊類型"]').selectOption('anim');
  await click(root, '＋ 新增區塊');
  await click(root, '編輯教學步驟');
  const a = await png('#dbe7ff'), b = await png('#ffe9cc');
  await upload(root, '#hbNewShot', a, 'first.png');
  await root.locator('.hb-draw img').waitFor();
  await drag(root, [0.08, 0.14], [0.31, 0.25]);
  assert.ok(Math.abs(await pct(root, 'x') - 8) < 2 && Math.abs(await pct(root, 'w') - 23) < 2, '框選換算成相對座標');
  await root.locator('[data-field="stitle"]').fill('按示例按鈕');
  await root.locator('[data-field="note"]').fill('按左上角的示例按鈕。');
  await click(root, '＋ 新增步驟');
  await root.locator('[data-field="stitle"]').fill('第二步');
  await root.locator('[data-field="note"]').fill('沿用同一張圖。');
  await drag(root, [0.5, 0.5], [0.7, 0.6]);
  await saved(root);
  assert.equal(await root.locator('.hb-stepstale').count(), 0);
  // 換第一步的圖：第一步與沿用它的第二步都要複核
  await root.locator('.hb-steprow button', { hasText: '按示例按鈕' }).click();
  await upload(root, '#hbSwapShot', b, 'second.png');
  await root.locator('.hb-stepstale').first().waitFor();
  assert.equal(await root.locator('.hb-stepstale').count(), 2);
  await saved(root);
  await click(root, '發布');
  await root.click('#tbxCfYes');
  await root.locator('#hbMsg', { hasText: '複核' }).waitFor();
  for (const name of ['按示例按鈕', '第二步']) {
    await root.locator('.hb-steprow button', { hasText: name }).click();
    await click(root, '位置正確，完成複核');
  }
  assert.equal(await root.locator('.hb-stepstale').count(), 0);
  // 重排：第二步移到第一，截圖跟著步驟走，不會變成待複核
  await root.locator('.hb-steprow', { hasText: '第二步' }).getByRole('button', { name: /上移/ }).click();
  assert.match(await root.locator('.hb-steprow').first().innerText(), /第二步/);
  assert.equal(await root.locator('.hb-stepstale').count(), 0);
  await click(root, '試播');
  await root.locator('dialog.hb-dlg .hb-player .hb-scene img').waitFor();
  assert.equal(await root.locator('dialog.hb-dlg [data-jump]').count(), 2);
  await shot(root, 'hb-steps-preview');
  await root.click('dialog.hb-dlg [data-cancel]');
  await shot(root, 'hb-steps-1280');
  assert.ok(await root.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  await saved(root);
  await click(root, '發布');
  await root.click('#tbxCfYes');
  await root.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  await click(root, '教學素材');
  await root.locator('#hbRoot tbody tr', { hasText: 'second.png' }).waitFor();
  assert.match(await root.locator('#hbRoot tbody tr', { hasText: 'second.png' }).innerText(), /第二篇示例教學/);
  await root.close();

  // 讀者端：圖片要帶憑證拿
  const reader = (await backendReader(be));
  const t = await openTool(browser, srv.url, 'handbook', {
    company: true, staff: 'RD9',
    api: (route) => { (async () => { const req = route.request(); const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: { ...req.headers(), authorization: 'Bearer ' + reader.token, origin: 'https://unnn3ing-oss.github.io' }, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} }); await route.fulfill({ status: res.status, headers: { 'content-type': res.headers.get('content-type'), 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await res.arrayBuffer()) }); })(); return true; },
  });
  t.page.on('pageerror', (e) => errors.push(String(e)));
  await t.frame.locator('.hb-result, tbody button', { hasText: '第二篇示例教學' }).first().click();
  await t.frame.waitForFunction(() => { const i = document.querySelector('.hb-scene img'); return i && i.src.startsWith('blob:') && i.naturalWidth > 0; });
  await t.page.evaluate(() => window.__setCompany({ unlocked: false, staff: null, hide: [] }));
  await t.frame.locator('#blocked:not([hidden])').waitFor();
  assert.equal(await t.frame.evaluate(() => document.querySelectorAll('img[src^="blob:"]').length), 0);
  await t.page.close();
  assert.deepEqual(errors, []);
});

async function backendReader(be) {
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(be.env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const send = async (p, body, tk = admin) => (await worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), be.env, { waitUntil() {} })).json();
  await send('/admin/staff-groups', { name: '讀者九', perms: ['hb_read'] });
  const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '讀者九').id;
  const code = (await send('/admin/staff', { id: 'RD9', name: '讀者', group })).data.setup.code;
  return { token: (await send('/auth', { staffId: 'RD9', code, newPassword: 'password-1' }, '')).data.token };
}
