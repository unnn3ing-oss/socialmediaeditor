// 編輯中查閱（手冊 Phase 7）：排程發布的「欄位說明」。手冊打到真正的後端程式（假 D1、虛構資料），/fb/* 用替身。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool, openNew, presetDuty, setTitle, fakeAsset, API_BASE } = require('../helpers/tool-page.js');
const { mkEnv } = require('../helpers/fake-env.js');

const ROOT = path.join(__dirname, '..', '..');
const SHOT = process.env.SHOT_DIR;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
let srv, browser, worker;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); worker = (await import('../../server/index.js')).default; });
test.after(async () => { await browser.close(); await srv.close(); });

async function backend() {
  const env = mkEnv({ FAIL_DELAY_MS: '0' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const send = async (p, body, token = admin) => (await worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  await send('/admin/staff-groups', { name: '讀者', perms: ['hb_read'] });
  const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '讀者').id;
  const code = (await send('/admin/staff', { id: 'R1', name: '讀者', group })).data.setup.code;
  return { env, token: (await send('/auth', { staffId: 'R1', code, newPassword: 'password-1' }, '')).data.token };
}

const errors = [];
async function open(be, { viewport = { width: 1280, height: 660 } } = {}) {
  const writes = [];
  const t = await openTool(browser, srv.url, 'fbpost', {
    company: true, staff: 'R1', viewport,
    api: (route) => {
      (async () => {
        const req = route.request(), u = new URL(req.url()), p = u.pathname;
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
        if (p.startsWith('/handbook/')) {
          const h = { ...req.headers(), authorization: 'Bearer ' + be.token, origin: 'https://unnn3ing-oss.github.io' };
          const res = await worker.fetch(new Request(req.url().replace(API_BASE, 'https://api.test'), { method: req.method(), headers: h, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} });
          return route.fulfill({ status: res.status, headers: { ...CORS, 'content-type': 'application/json' }, body: Buffer.from(await res.arrayBuffer()) });
        }
        if (p.startsWith('/fb/') && req.method() !== 'GET') writes.push(p);
        if (p === '/fb/me') return route.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
        const data = p === '/auth/status' ? { company: true, exp: Math.floor(Date.now() / 1000) + 3600, admin: true }
          : p === '/fb/pages' ? [{ id: '111', short: '示範粉專甲', order: 1, rd: '', noTextUtm: true }]
            : p === '/fb/published' ? { items: [], next: null } : p === '/fb/access' ? { mode: 'company' } : [];
        return route.fulfill({ status: 200, headers: CORS, json: { ok: true, data } });
      })();
      return true;
    },
  });
  t.page.on('pageerror', (e) => errors.push(String(e)));
  t.writes = writes;
  return t;
}
// 值班粉專先選好，免得必選視窗擋住
const start = async (opts) => {
  const be = await backend();
  const launchPage = browser.newPage.bind(browser);
  browser.newPage = async (o) => { const page = await launchPage(o); await presetDuty(page, ['111']); return page; };
  try { const t = await open(be, opts); await openNew(t.frame); return t; } finally { browser.newPage = launchPage; }
};
const help = (frame) => frame.frameLocator('#helpBody iframe');
const overflow = (frame) => frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('欄位說明：依正在編輯的欄位帶出手冊，關閉後草稿、附件、游標與焦點不變，不送任何寫入', async () => {
  const { page, frame, writes } = await start();
  await frame.locator('#photoFile').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: fakeAsset() });
  await setTitle(frame, '示範標題');
  await frame.fill('#lead', '示範留言');
  await frame.fill('#msg', '示範小編文\n第二行');
  await frame.locator('#msg').evaluate((e) => e.setSelectionRange(2, 4));
  const snap = () => frame.evaluate(() => ({
    title: document.getElementById('title').value, msg: document.getElementById('msg').value, lead: document.getElementById('lead').value,
    pages: document.getElementById('pages').innerHTML, noImg: document.getElementById('noImg').hidden, send: document.getElementById('sendBtn').textContent,
    cv: document.querySelector('#cvWrap canvas')?.toDataURL() || '',
  }));
  await page.waitForTimeout(600);
  const before = await snap();

  await frame.click('#helpBtn');
  await frame.locator('#helpDlg[open]').waitFor();
  assert.equal(await frame.locator('#helpSeg [aria-pressed="true"]').textContent(), '貼文內容');
  await help(frame).locator('#q').waitFor();
  assert.equal(await help(frame).locator('#q').inputValue(), '內文');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'help-1280-msg.png') });

  await frame.click('#helpSeg [data-help="title"]');
  await help(frame).locator('.hb-result').first().waitFor();
  assert.equal(await help(frame).locator('#q').inputValue(), '標題');
  await help(frame).locator('.hb-result').first().click();
  await help(frame).locator('article h1').waitFor();
  assert.ok((await help(frame).locator('#navBtn').boundingBox()).height >= 32, '窄版「目錄」鈕不可被擠扁');
  assert.equal(await help(frame).locator('button', { hasText: '開啟「' }).count(), 0);   // 查閱中不切工具
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'help-1280-article.png') });

  await help(frame).locator('article h1').press('Escape');   // 焦點在手冊裡按 Esc：只關說明
  await frame.locator('#helpDlg:not([open])').waitFor({ state: 'attached' });
  await frame.locator('#helpBody iframe').waitFor({ state: 'detached' });   // 關閉就丟掉手冊內容（close 事件是非同步的）
  assert.equal(await frame.locator('#postDlg').isHidden(), false);
  assert.deepEqual(await snap(), before);
  assert.deepEqual(await frame.locator('#msg').evaluate((e) => [document.activeElement === e, e.selectionStart, e.selectionEnd]), [true, 2, 4]);
  assert.deepEqual(writes, []);
  await page.close();
});

test('欄位說明：非寬版彈窗下 Esc／× 只關說明；撤權或登出立即關閉並收起按鈕', async () => {
  const { page, frame } = await start({ viewport: { width: 800, height: 660 } });
  await frame.click('#link');
  await frame.click('#helpBtn');
  assert.equal(await frame.locator('#helpSeg [aria-pressed="true"]').textContent(), '文章網址');
  await frame.locator('#helpClose').press('Escape');
  await frame.locator('#helpDlg:not([open])').waitFor({ state: 'attached' });
  await frame.locator('#helpBody iframe').waitFor({ state: 'detached' });
  assert.equal(await frame.locator('#postDlg').isHidden(), false);
  assert.equal(await frame.evaluate(() => document.activeElement.id), 'link');
  await frame.click('#helpBtn');
  await help(frame).locator('#q').waitFor();
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: ['handbook'] }));
  await frame.locator('#helpDlg:not([open])').waitFor({ state: 'attached' });
  await frame.locator('#helpBody iframe').waitFor({ state: 'detached' });   // 關閉就丟掉手冊內容（close 事件是非同步的）
  assert.equal(await frame.locator('#helpBtn').isHidden(), true);
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: [] }));
  await frame.locator('#helpBtn').waitFor();
  await frame.click('#helpBtn');
  await page.evaluate(() => window.__setCompany({ unlocked: false, staff: null, hide: [] }));
  await frame.locator('#helpDlg:not([open])').waitFor({ state: 'attached' });
  assert.equal(await frame.locator('#helpBtn').isHidden(), true);
  await page.close();
});

test('欄位說明：390 寬可用且無橫向溢位；側邊欄（panel.html）不顯示', async () => {
  const { page, frame } = await start({ viewport: { width: 390, height: 740 } });
  await frame.locator('#helpBtn').waitFor();
  const box = await frame.locator('#helpBtn').boundingBox();
  assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 390);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'help-390-compose.png') });
  await frame.click('#helpBtn');
  await help(frame).locator('#q').waitFor();
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'help-390-dialog.png') });
  assert.ok(await overflow(frame) <= 0);
  await page.close();

  const side = await browser.newPage({ viewport: { width: 420, height: 800 } });
  await side.route(API_BASE + '/**', (r) => r.fulfill(new URL(r.request().url()).pathname === '/fb/me' ? { status: 404, headers: CORS, json: { ok: false, code: 'not_found' } } : { status: r.request().method() === 'OPTIONS' ? 204 : 200, headers: CORS, json: { ok: true, data: new URL(r.request().url()).pathname === '/auth/status' ? { company: true, exp: Math.floor(Date.now() / 1000) + 3600, admin: true } : [] } }));
  await side.addInitScript(() => { try { localStorage.setItem('tbx.company', JSON.stringify({ token: 'test', exp: Math.floor(Date.now() / 1000) + 3600 })); } catch {} });
  await presetDuty(side, []);
  await side.goto(srv.url + 'panel.html?tool=fbpost');
  const inner = side.frameLocator('#panelHost iframe');
  await inner.locator('#newBtn').click();
  await inner.locator('#tab-new').waitFor();
  assert.equal(await inner.locator('#helpBtn').isHidden(), true);
  await side.close();
  assert.deepEqual(errors, []);
});
