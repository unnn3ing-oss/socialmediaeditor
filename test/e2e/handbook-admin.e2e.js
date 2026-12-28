// 管理頁「工作手冊」分頁：畫面打到真正的後端程式（假 D1、虛構資料）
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
const saved = (page) => page.locator('#hbSaveState', { hasText: '已儲存草稿' }).waitFor();
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);

test('編輯新增文章 → 自動儲存 → 送審 → 審核者發布 → 讀者版本紀錄', async () => {
  const be = await backend();
  const ed = await open(be, be.ed);
  assert.equal(await ed.locator('#tab-hb').isVisible(), true);
  await click(ed, '＋ 新增文章');
  await ed.fill('#hbTitle', '示例直播流程');
  await ed.locator('[data-field="text"]').first().fill('先確認訊號來源');
  await saved(ed);
  assert.equal(await ed.locator('#hbRoot button', { hasText: /^發布$/ }).count(), 0, '編輯者沒有發布鈕');
  await shot(ed, 'hb-admin-editor');
  await click(ed, '送審');
  await ed.fill('dialog.hb-dlg textarea', '第一次建立');
  await ed.click('dialog.hb-dlg [data-ok]');
  await ed.locator('#hbRoot .tag', { hasText: '待審' }).first().waitFor();
  await ed.close();

  const pub = await open(be, be.pub);
  await shot(pub, 'hb-admin-list');
  await pub.locator('#hbRoot tbody tr', { hasText: '示例直播流程' }).getByRole('button', { name: '開啟' }).click();
  assert.equal(await pub.locator('#hbTitle').isDisabled(), true, '審核者沒有編輯權限');
  await click(pub, '發布');
  await pub.click('#tbxCfYes');
  await pub.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  await click(pub, '版本紀錄');
  await pub.selectOption('#hbVerArticle', { label: '示例直播流程' });
  const row = pub.locator('#hbRoot tbody tr', { hasText: '第一次建立' });
  assert.ok((await row.innerText()).includes('員ED1') && (await row.innerText()).includes('員PB1'));
  await pub.close();
});

test('改已發布的文章：差異比較、停用區塊要填原因、退回、回復舊版', async () => {
  const be = await backend();
  const root = await open(be, be.sys);
  await click(root, '＋ 新增文章');
  await root.fill('#hbTitle', '示例文章');
  await root.locator('[data-field="text"]').first().fill('第一版內容');
  await saved(root);
  await click(root, '發布');   // 系統管理者不用送審
  await root.click('#tbxCfYes');
  await root.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();

  const ed = await open(be, be.ed);
  await ed.getByRole('button', { name: '開啟' }).click();
  assert.equal(await ed.getByRole('button', { name: '刪除區塊' }).count(), 0, '已發布的區塊只能停用');
  await ed.locator('[data-field="text"]').first().fill('第二版內容');
  await click(ed, '停用');
  await ed.click('dialog.hb-dlg [data-ok]');
  assert.equal(await ed.locator('dialog.hb-dlg[open]').count(), 1, '原因沒填不能停用');
  await ed.fill('dialog.hb-dlg [name="reason"]', '示例停用');
  await ed.click('dialog.hb-dlg [data-ok]');
  await saved(ed);
  await click(ed, '差異比較');
  assert.ok((await ed.locator('dialog.hb-dlg').innerText()).includes('第二版內容'));
  await ed.click('dialog.hb-dlg [data-cancel]');
  await click(ed, '送審');
  await ed.click('dialog.hb-dlg [data-ok]');
  await ed.locator('#hbRoot .tag', { hasText: '待審' }).first().waitFor();

  const pub = await open(be, be.pub);
  await pub.getByRole('button', { name: '開啟' }).click();
  await click(pub, '退回');
  await pub.fill('dialog.hb-dlg textarea', '請補來源');
  await pub.click('dialog.hb-dlg [data-ok]');
  await pub.locator('#hbRoot tbody .tag', { hasText: '退回' }).waitFor();
  await ed.reload();
  await ed.getByRole('button', { name: '開啟' }).click();
  await ed.locator('#hbRoot .hb-note', { hasText: '請補來源' }).waitFor();

  await root.reload();
  await root.getByRole('button', { name: '開啟' }).click();
  await click(root, '發布');
  await root.click('#tbxCfYes');
  await root.locator('#hbRoot tbody tr', { hasText: '已發布' }).waitFor();
  await click(root, '版本紀錄');
  await root.selectOption('#hbVerArticle', { label: '示例文章' });
  await root.locator('#hbRoot tbody tr', { hasText: 'v1' }).getByRole('button', { name: '回復成這版' }).click();
  await root.click('#tbxCfYes');
  await root.locator('#hbRoot tbody tr', { hasText: '回復成 v1' }).waitFor();
  await Promise.all([ed.close(), pub.close(), root.close()]);
});

test('兩個視窗同時改：後存的那邊看到衝突提示，輸入內容還在', async () => {
  const be = await backend();
  const a = await open(be, be.ed), b = await open(be, be.ed);
  await click(a, '＋ 新增文章');
  await a.fill('#hbTitle', '衝突示例');
  await saved(a);
  await b.reload();
  await b.getByRole('button', { name: '開啟' }).click();
  await a.fill('#hbTitle', '甲改的');
  await saved(a);
  await b.fill('#hbTitle', '乙改的');
  await b.locator('#hbSaveState', { hasText: '其他人' }).waitFor();
  assert.equal(await b.inputValue('#hbTitle'), '乙改的');
  await a.close(); await b.close();
});

test('13 吋、窄版沒有整頁橫向捲動；登出後畫面清掉', async () => {
  const be = await backend();
  for (const viewport of [{ width: 1280, height: 700 }, { width: 390, height: 780 }]) {
    const page = await open(be, be.sys, viewport);
    const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(await over() <= 1, 'list ' + viewport.width);
    await click(page, '＋ 新增文章');
    await page.fill('#hbTitle', '版面示例' + viewport.width);
    await saved(page);
    assert.ok(await over() <= 1, 'editor ' + viewport.width);
    await shot(page, 'hb-admin-' + viewport.width);
    await page.evaluate(() => { localStorage.removeItem('tbx.company'); window.dispatchEvent(new StorageEvent('storage', { key: 'tbx.company' })); });
    await page.locator('#hbRoot', { hasText: '已登出' }).waitFor();
    assert.ok(!(await page.evaluate(() => document.getElementById('hbRoot').textContent)).includes('版面示例'));
    await page.close();
  }
  assert.deepEqual(errors, []);
});
