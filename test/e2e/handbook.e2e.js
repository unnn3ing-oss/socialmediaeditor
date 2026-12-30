// 工作手冊閱讀端：畫面打到真正的後端程式（假 D1、虛構資料）
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool } = require('../helpers/tool-page.js');
const { mkEnv } = require('../helpers/fake-env.js');

const ROOT = path.join(__dirname, '..', '..');
const API = 'https://toolbox-api.19jpz-3.workers.dev';
let srv, browser, worker, hb;
test.before(async () => {
  srv = await serve(ROOT); browser = await launch();
  worker = (await import('../../server/index.js')).default;
  hb = await import('../../server/core/handbook.js');
});
test.after(async () => { await browser.close(); await srv.close(); });

async function backend(perms = ['hb_read']) {
  const env = mkEnv({ FAIL_DELAY_MS: '0' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const send = async (p, body, token = admin) => (await worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  await send('/admin/staff-groups', { name: '讀者', perms });
  const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '讀者').id;
  const code = (await send('/admin/staff', { id: 'R1', name: '讀者', group })).data.setup.code;
  const token = (await send('/auth', { staffId: 'R1', code, newPassword: 'password-1' }, '')).data.token;
  return { env, token, setPerms: (p) => send('/admin/staff-groups', { id: group, name: '讀者', perms: p }) };
}

const errors = [];
async function open(be, { viewport = { width: 1440, height: 600 } } = {}) {
  const t = await openTool(browser, srv.url, 'handbook', {
    company: true, staff: 'R1', viewport,
    api: (route) => {
      (async () => {
        const req = route.request();
        const h = { ...req.headers(), authorization: 'Bearer ' + be.token, origin: 'https://unnn3ing-oss.github.io' };
        const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: h, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} });
        await route.fulfill({ status: res.status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await res.arrayBuffer()) });
      })();
      return true;
    },
  });
  t.page.on('pageerror', (e) => errors.push(String(e)));
  return t;
}
const bodyText = (f) => f.locator('body').innerText();
const ready = (f) => f.locator('#nav button[data-art="sot"]').first().waitFor();

test('首頁：分類、待補充、示例提示與快速入口', async () => {
  const be = await backend(); const { page, frame } = await open(be); await ready(frame);
  const t = await bodyText(frame);
  for (const s of ['工作手冊', '示例內容', '直播檢查', '最近異動']) assert.ok(t.includes(s), s);
  assert.ok((await frame.locator('#nav').innerText()).includes('待補充'));
  await page.close();
});

test('搜尋 → 進段落 → 返回保留查詢；停用項目預設不出現，勾選後展開定位', async () => {
  const be = await backend(); const { page, frame } = await open(be); await ready(frame);
  await frame.fill('#q', '純影');
  await frame.locator('.hb-result').first().click();
  await frame.locator('h1', { hasText: '主粉純影發布' }).waitFor();
  assert.equal(await frame.locator('#history').evaluate((e) => e.open), false);
  assert.equal(await frame.locator('article > .hb-block[id^="sot-old"]').count(), 0);   // 停用只在最底部的收合區
  assert.equal(await frame.locator('#history .hb-block').count(), 2);
  await frame.click('#back');
  assert.equal(await frame.inputValue('#q'), '純影');
  await frame.fill('#q', '手動在內文');
  await frame.locator('text=找不到').waitFor();
  await frame.check('#incOld');
  await frame.locator('.hb-result').first().click();
  await frame.locator('#history[open] #sot-old1').waitFor();
  assert.ok((await frame.locator('#sot-old1').innerText()).includes('已停用'));
  await page.close();
});

test('速查／完整切換保留勾選；收藏與最近閱讀存在帳號上，重開還在', async () => {
  const be = await backend(); const { page, frame } = await open(be); await ready(frame);
  await frame.locator('#nav button[data-art="sot"]').first().click();
  await frame.locator('#sot-steps input').first().check();
  assert.equal(await frame.locator('#sot-case').count(), 0);
  await frame.click('[data-mode="full"]');
  assert.equal(await frame.locator('#sot-case').count(), 1);
  assert.equal(await frame.locator('#sot-steps input').first().isChecked(), true);
  await frame.click('#fav');
  await frame.locator('#fav[aria-pressed="true"]').waitFor();
  await page.close();
  const again = await open(be); await ready(again.frame);
  assert.ok((await again.frame.locator('#nav [data-list="fav"]').innerText()).includes('主粉純影發布'));
  assert.ok((await again.frame.locator('#nav [data-list="recent"]').innerText()).includes('主粉純影發布'));
  await again.page.close();
});

test('讀過的文章有新版本時標「有更新」', async () => {
  const be = await backend();
  const { SEED } = await import('../../server/core/handbook-seed.js');
  await hb.publishVersion(be.env, { base: 0, data: SEED, by: 'T', note: '' });
  const a = await open(be); await ready(a.frame);
  await a.frame.locator('#nav button[data-art="sot"]').first().click();
  await a.frame.locator('h1', { hasText: '主粉純影發布' }).waitFor();
  await a.page.waitForTimeout(300);
  await a.page.close();
  const next = structuredClone(SEED);
  next.articles.find((x) => x.id === 'sot').blocks[0].text = '改過的內容';
  await hb.publishVersion(be.env, { base: 1, data: next, by: 'T', note: '' });
  const b = await open(be); await ready(b.frame);
  const row = b.frame.locator('tbody tr', { hasText: '主粉純影發布' });
  assert.ok((await row.innerText()).includes('有更新'));
  assert.ok(!(await bodyText(b.frame)).includes('示例內容'), '有正式發布版就不顯示示例提示');
  await b.page.close();
});

test('模板複製；剪貼簿失敗時選取文字；工具連結交給外殼', async () => {
  const be = await backend(); const { page, frame } = await open(be); await ready(frame);
  await frame.locator('.quick button', { hasText: '警語與模板' }).click();
  await frame.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await frame.locator('#warn-1 button').click();
  assert.ok((await frame.evaluate(() => getSelection().toString())).includes('示例警語'));
  await frame.locator('#nav button[data-art="live"]').first().click();
  assert.equal(await frame.locator('#nav details', { hasText: '直播' }).first().evaluate((d) => d.open), true);
  await frame.locator('#live-tool button').click();
  assert.deepEqual(await page.evaluate(() => window.__opened), ['livereq']);
  await page.close();
});

test('沒有權限：只顯示提示，不出現任何內容', async () => {
  const be = await backend(['view']); const { page, frame } = await open(be);
  await frame.locator('#blocked:not([hidden])').waitFor();
  const t = await bodyText(frame);
  assert.ok(t.includes('沒有使用權限'));
  assert.ok(!t.includes('主粉純影'));
  await page.close();
});

test('開著文章時被撤權、登出或換帳號：畫面上的內容清掉', async () => {
  const be = await backend(); const { page, frame } = await open(be); await ready(frame);
  const openSot = async () => { await frame.locator('#nav button[data-art="sot"]').first().click(); await frame.locator('h1', { hasText: '主粉純影發布' }).waitFor(); };
  const gone = async () => { await frame.locator('#blocked:not([hidden])').waitFor(); assert.ok(!(await frame.evaluate(() => document.body.textContent)).includes('只有影片、沒有對應文章')); };
  await openSot();
  await page.evaluate(() => window.__setCompany({ unlocked: false, staff: null, hide: [] }));
  await gone();
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: [] }));
  await ready(frame); await openSot();
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: ['handbook'] }));
  await gone();
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: [] }));
  await ready(frame); await openSot();
  await be.setPerms(['view']);   // 後端撤權，外殼還不知道：下一次操作就要清掉
  await frame.click('#fav');
  await gone();
  await page.close();
});

test('13 吋、窄版沒有橫向捲動；目錄可收合', async () => {
  const be = await backend();
  for (const viewport of [{ width: 1440, height: 600 }, { width: 1280, height: 700 }, { width: 390, height: 780 }]) {
    const { page, frame } = await open(be, { viewport });
    await frame.locator('#main h1', { hasText: '工作手冊' }).waitFor();
    const over = () => frame.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.getElementById('main').scrollWidth - document.getElementById('main').clientWidth));
    assert.ok(await over() <= 1, 'home ' + viewport.width);
    if (viewport.width < 860) await frame.click('#navBtn');
    await frame.locator('#nav button[data-art="sot"]').first().click();
    await frame.locator('h1', { hasText: '主粉純影發布' }).waitFor();
    assert.ok(await over() <= 1, 'article ' + viewport.width);
    assert.equal(await frame.locator('#toc').isVisible(), viewport.width > 1180);
    await frame.click('#tocBtn');
    assert.equal(await frame.locator('#toc').isVisible(), viewport.width <= 1180);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hb-${viewport.width}.png` });
    await page.close();
  }
  assert.deepEqual(errors, []);
});

test('工具深連結：開啟既有工具；這個人看不到的工具只顯示文字', async () => {
  const be = await backend();
  const link = (id, tool, text) => ({ id, type: 'link', title: text, tool, text, off: null, quick: true });
  const article = { id: 'links', cat: '工作流程', nav: 'LINE 推播', title: '示例工具入口', pub: '已發布', work: '現行', done: '已驗證', aliases: [], ver: 0,
    blocks: [link('l1', 'linepush', 'LINE 推播'), link('l2', 'fbvideo', '影片發布'), link('l3', 'ytdl', 'YT 批量下載'), link('l4', 'postlog', '發文紀錄')] };
  const made = await hb.publishVersion(be.env, { base: 0, by: 'test', data: { cats: [{ name: '工作流程', items: ['LINE 推播'] }], quick: [], rules: {}, articles: [article] } });
  assert.equal(made.ok, true);
  const { page, frame } = await open(be);
  await frame.locator('#nav button[data-art="links"]').first().click();
  for (const name of ['LINE 推播', '影片發布', 'YT 批量下載']) await frame.getByRole('button', { name: `開啟「${name}」` }).click();
  assert.deepEqual(await page.evaluate(() => window.__opened), ['linepush', 'fbvideo', 'ytdl']);
  assert.equal(await frame.getByRole('button', { name: '開啟「發文紀錄」' }).count(), 0);   // 不在清單內
  await page.evaluate(() => window.__setCompany({ unlocked: true, staff: { id: 'R1' }, hide: ['fbvideo'] }));
  await frame.locator('#nav button[data-art="links"]').first().click();
  await frame.getByRole('button', { name: '開啟「影片發布」' }).waitFor({ state: 'detached' });   // 等重畫完（舊畫面上「LINE 推播」本來就在）
  await frame.getByRole('button', { name: '開啟「LINE 推播」' }).waitFor();
  await page.close();
});
