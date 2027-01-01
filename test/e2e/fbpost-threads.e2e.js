// 排程發布 × Threads：膠囊列多「〇〇 Threads」、勾選送到 /fb/threads/post、超過 500 字擋送出、管理頁兩張卡片
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openNew, API_BASE, presetDuty, setTitle, sendAndWait } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 1, rd: 'news', noTextUtm: false }];
const SHOT = process.env.SHOT_DIR;

async function newPage(viewport = { width: 1280, height: 900 }, { threads = [{ id: '999', short: '新聞', username: 'tbxnews', rd: 'threads' }], side = false } = {}) {
  const page = await browser.newPage({ viewport });
  const errors = [], api = { fb: [], th: [], status: [], rd: [], log: [], edit: [], move: [] };
  page.on('pageerror', (e) => errors.push(String(e)));
  await presetDuty(page, []);
  const soon = Math.floor(Date.now() / 1000) + 7200;
  let thSched = [{ id: 'th-999-bbbbbbbbbbbb', message: '排錯時間的脆文', at: soon, picture: null, kind: 'text', aid: '4059358' }];
  if (side) await page.route('**/tools/fbpost/index.html', async (r) => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') }); });
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), p = new URL(req.url()).pathname;
    const json = (data, status = 200) => r.fulfill({ status, headers: CORS, json: status === 200 ? { ok: true, data } : data });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p === '/auth/status') return json({ company: true, exp: soon, admin: true });
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/fb/pages') return json(PAGES);
    if (p === '/fb/threads/accounts') return json(threads);
    if (p === '/fb/threads/post') { api.th.push(req.postData() || ''); return json({ ok: true, jobId: 'th-999-aaaaaaaaaaaa', scheduled: false }); }
    if (p === '/fb/threads/status') { api.status.push(1); return json({ 'th-999-aaaaaaaaaaaa': { ok: true, status: 'done', result: { postId: 'P1', replies: 1, permalink: 'https://www.threads.com/@tbxnews/post/ABC' } } }); }
    if (p === '/fb/postlog') { const b = JSON.parse(req.postData() || '{}'); api.log.push(b); return json({ results: b.rows.map((x, i) => ({ ok: true, serial: '工具箱-' + String(api.log.length * 10 + i).padStart(4, '0'), cell: '2026.12!A2' })) }); }
    if (p === '/fb/post') { api.fb.push(req.postData() || ''); const t = JSON.parse(/name="targets"\r\n\r\n([^\r]*)\r\n/.exec(req.postData())[1]); return json({ results: t.map((x) => ({ page: x.page, ok: true, postId: x.page + '_9', scheduled: false, comment: 'done' })) }); }
    if (p === '/rundown') { const b = JSON.parse(req.postData() || '{}'); api.rd.push(b); return json({ results: (b.entries || []).map((e) => ({ ok: true, page: e.page, time: e.time, cell: 'AE1370', how: '插入' })) }); }
    if (p === '/fb/scheduled') return json([]);
    if (p === '/fb/threads/scheduled') return json({ items: thSched });
    if (p === '/fb/threads/reschedule' || p === '/fb/threads/cancel') { const b = JSON.parse(req.postData()); api.edit.push({ p, ...b }); if (p.endsWith('cancel')) thSched = []; return json({ ok: true }); }
    if (p === '/rundown/move') { api.move.push(JSON.parse(req.postData())); return json({ result: { ok: true, page: 'threads', cell: 'AE1400' } }); }
    if (p === '/fb/drafts') return json({ items: [], next: null });
    if (p === '/fb/published') return json({ items: [], next: null });
    if (p === '/fb/presets') return json([]);
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  await page.addInitScript(() => { window.__tbxThreadsGap = 50; });
  return { page, errors, api };
}
async function openPost(page) {
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await openNew(page);
  await page.waitForSelector('#postDlg:not([hidden])');
  await page.waitForSelector('#pages .chip', { state: 'attached' });
}
const chip = (id) => `#pages .chip[data-page="${id}"]`;
const textMode = async (page, text, link = 'https://news.tvbs.com.tw/life/1') => {
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, text);
  await page.evaluate((l) => { document.getElementById('link').value = l; document.getElementById('link').dispatchEvent(new Event('input', { bubbles: true })); }, link);
};

test('Threads 膠囊：FB 粉專後面多出 Threads 帳號（icon＋後台簡稱），預設不勾，同一個立即／排程選單', async () => {
  const { page, errors } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.waitForSelector(chip('th:999'));
  const names = await page.$$eval('#pages .chip', (l) => l.map((x) => x.querySelector('.chip-l span:not(.box):not(.chip-done)').textContent.trim()));
  assert.deepEqual(names, ['新聞', '新聞']);   // 文字只有後台簡稱，Threads 帳號靠 icon 分辨
  assert.equal(await page.locator(chip('th:999') + ' [role=img][aria-label=Threads] svg').count(), 1);
  assert.equal(await page.locator(chip('111') + ' [aria-label=Threads]').count(), 0);
  assert.equal(await page.getAttribute(chip('th:999') + ' .chip-l', 'aria-pressed'), 'false');
  await page.click(chip('th:999') + ' .chip-l');
  assert.equal(await page.getAttribute(chip('th:999') + ' .chip-l', 'aria-pressed'), 'true');
  await page.click(chip('th:999') + ' .chip-r');
  await page.waitForSelector('#tpMenu:not([hidden])');
  assert.match(await page.textContent('#tpMenu'), /立即發布/);
  assert.match(await page.textContent('#tpMenu'), /排程發布/);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'threads-new-desktop.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

test('沒有 Threads 帳號時不出現膠囊', async () => {
  const { page } = await newPage(undefined, { threads: [] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#pages .chip').count(), 1);
  await page.close();
});

test('勾 Threads 送出：打 /fb/threads/post（帶文字、連結、帳號），不打 /fb/post；結果在清單', async () => {
  const { page, api, errors } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await textMode(page, '只有文字');
  await page.click(chip('th:999') + ' .chip-l');
  await sendAndWait(page);
  assert.equal(api.fb.length, 0);
  assert.equal(api.th.length, 1);
  const b = api.th[0];
  assert.match(b, /name="account"\r\n\r\n999\r\n/);
  assert.match(b, /name="text"\r\n\r\n只有文字\r\n/);
  assert.match(b, /name="link"\r\n\r\nhttps:\/\/news\.tvbs\.com\.tw\/life\/1\r\n/);
  assert.equal(api.status.length > 0, true);
  await page.click(await page.isVisible('#bgqBtn') ? '#bgqBtn' : '#liveState');
  assert.match(await page.textContent('#bgqList'), /新聞 Threads：發布成功/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('排入 RD：Threads 帳號 RD 區段＝新聞脆，與主粉各寫一筆（純文字寫「文字」）', async () => {
  const { page, api, errors } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await textMode(page, '巴菲特辭世', 'https://news.tvbs.com.tw/world/4059358');
  await page.click(chip('111') + ' .chip-l');
  await page.click(chip('th:999') + ' .chip-l');
  await page.evaluate(() => { const s = document.getElementById('rdOn'); if (!s.checked) s.click(); });
  await page.fill('#rdSlug', '巴菲特辭世');
  await sendAndWait(page);
  const entries = api.rd.flatMap((b) => b.entries || []);
  assert.deepEqual(entries.map((e) => e.page).sort(), ['news', 'threads']);
  for (const e of entries) assert.equal(e.text, '4059358/文字/巴菲特辭世');
  assert.deepEqual(errors, []);
  await page.close();
});

test('發文紀錄：FB 送出就寫；立即發布的 Threads 等結果出來（寫完 RD）再寫，帶 Threads 網址與工作 ID', async () => {
  const { page, api, errors } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await textMode(page, '巴菲特辭世', 'https://news.tvbs.com.tw/world/4059358');
  await page.click(chip('111') + ' .chip-l');
  await page.click(chip('th:999') + ' .chip-l');
  await page.evaluate(() => { const s = document.getElementById('rdOn'); if (!s.checked) s.click(); });
  await page.fill('#rdSlug', '巴菲特辭世');
  await sendAndWait(page);
  for (let i = 0; i < 100 && api.log.length < 2; i++) await page.waitForTimeout(100);
  assert.equal(api.log.length, 2);
  assert.deepEqual(api.log[0].rows.map((r) => [r.page, r.postUrl, r.jobId]), [['新聞', 'https://www.facebook.com/111_9', undefined]]);
  assert.deepEqual(api.log[1].rows.map((r) => [r.page, r.postUrl, r.rd, r.jobId, r.articleId]), [['新聞 Threads', 'https://www.threads.com/@tbxnews/post/ABC', 'AE1370', 'th-999-aaaaaaaaaaaa', '4059358']]);
  const rdAt = api.rd.findIndex((b) => (b.entries || []).some((e) => e.page === 'threads'));
  assert.ok(rdAt >= 0, 'Threads 的 RD 有寫');
  assert.deepEqual(errors, []);
  await page.close();
});

test('FB 與 Threads 一起勾：各打各的 API', async () => {
  const { page, api } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await textMode(page, '一起發');
  await page.click(chip('111') + ' .chip-l');
  await page.click(chip('th:999') + ' .chip-l');
  await sendAndWait(page);
  assert.equal(api.fb.length, 1); assert.equal(api.th.length, 1);
  assert.deepEqual(JSON.parse(/name="targets"\r\n\r\n([^\r]*)\r\n/.exec(api.fb[0])[1]), [{ page: '111', at: null }]);
  await page.close();
});

test('勾 Threads 且超過 500 字：送出鈕停用並提示，取消勾選就能送', async () => {
  const { page, api } = await newPage();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await textMode(page, '字'.repeat(501));
  await page.click(chip('111') + ' .chip-l');
  await page.click(chip('th:999') + ' .chip-l');
  await page.waitForFunction(() => document.getElementById('sendBtn').disabled);
  assert.match(await page.textContent('#sendErr'), /Threads 最多 500 字（目前 501 字/);
  await page.click(chip('th:999') + ' .chip-l');
  await page.waitForFunction(() => !document.getElementById('sendBtn').disabled);
  assert.equal(api.th.length, 0);
  await page.close();
});

test('外掛側邊欄（360px）：有 Threads 膠囊、不橫向捲動', async () => {
  const { page } = await newPage({ width: 360, height: 800 }, { side: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.waitForSelector(chip('th:999'));
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('is-side')));
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'threads-new-side.png') });
  await page.close();
});

for (const [label, viewport, side] of [['desktop', { width: 1280, height: 900 }, false], ['mobile', { width: 390, height: 844 }, false], ['side', { width: 420, height: 800 }, true]]) {
  test(`已排程（${label}）：粉專選單有「新聞 Threads」，可改時間（RD 跟著搬）、刪除`, async () => {
    const { page, api, errors } = await newPage(viewport, { side });
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#schedPage option[value="th:999"]', { state: 'attached' });
    assert.equal(await page.locator('#pubPage option[value="th:999"]').count(), 0);
    await page.selectOption('#schedPage', 'th:999', { force: true });
    const row = page.locator('#schedList li[data-id="th-999-bbbbbbbbbbbb"]');
    await row.waitFor();
    assert.deepEqual((await row.locator('.acts button').allTextContents()).map((t) => t.trim()), ['改時間', '刪除']);
    await row.locator('.act-time').click();
    const d = new Date(Date.now() + 86400000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await row.locator('.ed-date').fill(day);
    await row.locator('.ed-time').fill('15:30');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `threads-sched-${label}.png`) });
    await row.locator('.edit button.btn-primary').click();
    await page.waitForFunction(() => /RD 新聞 Threads 已搬到 15:30/.test(document.getElementById('schedHint').textContent));
    assert.equal(api.edit[0].p, '/fb/threads/reschedule'); assert.equal(api.edit[0].jobId, 'th-999-bbbbbbbbbbbb');
    assert.equal(new Date(api.edit[0].at * 1000).getHours(), 15);
    assert.equal(api.move[0].page, 'threads'); assert.equal(api.move[0].aid, '4059358');
    await row.locator('.btn-del').click();
    await page.getByRole('button', { name: '刪除', exact: true }).last().click();
    await row.waitFor({ state: 'detached' });
    assert.equal(api.edit[1].p, '/fb/threads/cancel');
    assert.deepEqual(errors, []);
    await page.close();
  });
}
