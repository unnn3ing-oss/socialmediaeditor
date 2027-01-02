// 排程發布（測試版）：以 page.route 模擬後端，不打真的臉書。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { closeNew, openNew, fakeAsset, API_BASE, presetDuty, setTitle, sendAndWait } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 1, rd: 'news', noTextUtm: false }, { id: '222', short: '娛樂', order: 2, rd: 'ent', noTextUtm: true }, { id: '333', short: '國際', order: 3, rd: '', noTextUtm: true }];
const SHOT = process.env.SHOT_DIR;

// mode: 'admin' | 'company'（無 admin）| 'denied'（401）| 'tokenbad'（管理員，但 /fb/pages 回 fb_token）
async function newPage(mode, viewport = { width: 1280, height: 900 }, opts = {}) {
  const page = await browser.newPage({ viewport });
  const errors = [], fbCalls = [], api = { posts: [], reschedules: [], cancels: [], deletes: [], rundown: [], retries: [] };
  const soon = Math.floor(Date.now() / 1000) + 7200;
  page.on('pageerror', (e) => errors.push(String(e)));
  if (opts.duty !== false) await presetDuty(page, opts.duty || []);
  if (opts.noWide) await page.addInitScript(() => { try { sessionStorage.setItem('test.noWide', '1'); } catch {} });   // 測彈窗行為的測試：不進滿版三欄（寬版常駐沒有彈窗）
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), u = new URL(req.url()), p = u.pathname;
    const json = (data, status = 200) => r.fulfill({ status, headers: CORS, json: status === 200 ? { ok: true, data } : data });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p.startsWith('/fb/') && p !== '/fb/open') fbCalls.push(p);   // /fb/open＝首頁查開放狀態（不需登入）
    if (p === '/auth/status') {
      if (mode === 'denied') return json({ ok: false, code: 'unauthorized', error: '請先登入' }, 401);
      if (mode === 'needStaff') return json({ company: true, exp: soon });
      return json(mode === 'admin' || mode === 'tokenbad' ? { company: true, exp: soon, admin: true } : { company: true, exp: soon });   // closedReason／companyOpen＝一般公司帳號
    }
    if (mode === 'needStaff' && p.startsWith('/fb/')) return json({ ok: false, code: 'fb_need_staff', error: '排程發布需要用員工編號登入。' }, 403);
    if (p === '/fb/me' && opts.me) return json(opts.me);
    if (p === '/fb/trends/social-ticker' && opts.ticker) { api.tickCalls = (api.tickCalls || 0) + 1; const t = typeof opts.ticker === 'function' ? opts.ticker(api.tickCalls) : opts.ticker; return t.__fail ? json({ ok: false, code: 'ga4_error', error: 'x' }, 502) : json(t); }
    if (p === '/fb/video/geo-probe' && opts.geo) { api.geo = [...(api.geo || []), JSON.parse(req.postData() || '{}')]; return json(opts.geo); }
    // 開放範圍：company＝只開放管理員時的公司帳號（403）；companyOpen＝已開放給公司帳號
    if ((mode === 'company' || mode === 'closedReason') && p.startsWith('/fb/')) return json({ ok: false, code: 'fb_forbidden', error: '排程發布目前關閉。', detail: { reason: mode === 'closedReason' ? '臉書權杖更換中' : '' } }, 403);
    if (p === '/fb/access') return json({ mode: mode === 'companyOpen' ? 'company' : 'admin' });
    if (p === '/fb/threads/accounts' && opts.threads) return json(opts.threads);
    if (p === '/fb/pages') return mode === 'tokenbad' ? json({ ok: false, code: 'fb_token', error: '臉書 token 無效或過期。' }, 502) : json(PAGES);
    if (p === '/fb/post') {
      const body = req.postData() || '';
      api.posts.push(body);
      if (opts.postDelay) await new Promise((res) => setTimeout(res, opts.postDelay));
      const targets = JSON.parse(/name="targets"\r\n\r\n([^\r]*)\r\n/.exec(body)[1]);
      if (opts.post) return json(opts.post(targets, body));
      return json({ results: targets.map((t) => (t.page === '222'   // 替身後端：娛樂一定失敗
        ? { page: t.page, ok: false, scheduled: false, comment: 'none', error: '臉書拒絕' }
        : { page: t.page, ok: true, postId: t.page + '_9', scheduled: t.at != null, at: t.at ?? undefined, comment: t.at != null ? 'armed' : 'done' })) });
    }
    if (p === '/fb/scheduled') api.schedQs = [...(api.schedQs || []), u.search];
    if (p === '/fb/scheduled' && opts.schedFn) return json(opts.schedFn(u));
    if (p === '/fb/scheduled' && opts.sched) return json(opts.sched);
    if (p === '/fb/scheduled') return json([{ id: '111_7', message: '排好的貼文'.repeat(20), at: soon, picture: 'data:image/png;base64,' + fakeAsset().toString('base64'), comment: 'pending' }]);
    if (p === '/staff/me/notices' && opts.notices) { api.noticeCalls = (api.noticeCalls || 0) + 1; return json(typeof opts.notices === 'function' ? opts.notices() : opts.notices); }
    if (p === '/fb/comment/states' && opts.states) { api.stateQs = [...(api.stateQs || []), u.searchParams.get('ids')]; return json({ states: opts.states(api.stateQs.length) }); }
    if (p === '/fb/published') api.pubPages = [...(api.pubPages || []), u.searchParams.get('page')];
    if (p === '/fb/comment/retry') { api.retries.push(JSON.parse(req.postData() || '{}')); return opts.retryFail ? json({ ok: false, code: 'bad_request', error: '沒有失敗的留言' }, 400) : json({ ok: true }); }
    if (p === '/fb/published' && opts.pubFn) return json(opts.pubFn(u));
    if (p === '/fb/published' && opts.pub) return json({ items: opts.pub, next: null });
    if (p === '/fb/published') return json({ items: [{ id: '111_5', message: '已發的貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/5', comment: 'done' }], next: null });
    let ms = /^\/fb\/posts\/([^/]+)\/source$/.exec(p);
    if (ms) { api.sources = [...(api.sources || []), { id: decodeURIComponent(ms[1]), page: u.searchParams.get('page') }]; return opts.source ? (typeof opts.source === 'function' ? opts.source() : json(opts.source)) : json({ message: '', link: '', images: [], imageFailed: false }); }
    if (p === '/fb/presets') return json([{ name: '雙11抽獎', body: '留言＋分享抽 AirPods！\nhttps://example.com/a' }, { name: '訂閱', body: '記得訂閱 YouTube' }]);
    if (p === '/fb/postlog') {
      const b = JSON.parse(req.postData() || '{}');
      api.postlog = [...(api.postlog || []), b];
      if (!opts.postlog) return json({ ok: false, code: 'postlog_off', error: '' }, 503);
      if (opts.postlog === 'fail') return json({ ok: false, code: 'postlog_failed', error: '發文紀錄：金鑰不符' }, 502);
      api.serial = api.serial || 0;
      return json({ results: b.rows.map(() => ({ ok: true, serial: '工具箱-' + String(++api.serial).padStart(4, '0'), cell: '2026.12!A2' })) });
    }
    if (p === '/rundown/day' && opts.rdDay) { const b = JSON.parse(req.postData() || '{}'); api.rdDays = [...(api.rdDays || []), b]; const d = opts.rdDay(b); return d && d.__err ? json({ ok: false, code: d.__err, error: 'x' }, 400) : json(d); }
    if (p === '/rundown/move') {
      const b = JSON.parse(req.postData() || '{}');
      api.rdMoves = [...(api.rdMoves || []), b];
      return json({ result: opts.rdMove || { ok: true, page: b.page, from: '2026/12!B10', cell: '2026/12!C20', time: b.to.time, status: 'insert', addedRow: false } });
    }
    if (p === '/rundown/reserve') { const b = JSON.parse(req.postData() || '{}'); api.reserves = [...(api.reserves || []), b]; return json({ results: b.pages.map((pg) => ({ page: pg, ok: true, filled: 58, exists: 2, full: 0, blocked: 0 })) }); }
    if (p === '/rundown') {
      const b = JSON.parse(req.postData() || '{}');
      api.rundown.push(b);
      if (opts.rdFail) return json({ results: b.entries.map((e) => ({ ok: false, page: e.page, time: e.time, error: '找不到時段' })) });
      return json({ results: b.entries.map((e) => ({ ok: true, page: e.page, status: 'insert', cell: '2026/11!AE255', time: e.time })) });
    }
    let m = /^\/fb\/posts\/([^/]+)\/(reschedule|cancel|delete)$/.exec(p);
    if (m) {
      const b = JSON.parse(req.postData() || '{}');
      (m[2] === 'reschedule' ? api.reschedules : m[2] === 'cancel' ? api.cancels : api.deletes).push(b);
      return json({ ok: true });
    }
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  return { page, errors, fbCalls, api };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const mode of ['company']) {
  test(`關閉時，公司帳號（${mode}）只顯示功能停用`, async () => {
    const { page, errors, fbCalls } = await newPage(mode, { width: 390, height: 700 });
    await page.goto(srv.url + 'tools/fbpost/index.html');
    const box = page.locator('#fbpostOff');
    await box.waitFor();
    assert.match(await box.textContent(), /排程發布 功能停用/);
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#fbpostApp').isVisible(), false);
    assert.deepEqual(fbCalls, mode === 'company' ? ['/fb/pages'] : [], '公司帳號只問一次 /fb/pages（403），沒登入不問');
    assert.equal(await page.isHidden('#offReason'), true, '沒填關閉原因不顯示');
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('關閉且有填原因：公司帳號的停用頁顯示原因', async () => {
  const { page, errors } = await newPage('closedReason');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#offReason:not([hidden])');
  assert.equal(await page.textContent('#offReason'), '原因：臉書權杖更換中');
  assert.equal(await page.locator('#fbpostApp').isVisible(), false);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-closed.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

test('已開放給公司帳號：公司帳號可以用，不顯示「測試模式」標籤；管理員在只開放管理員時有標籤', async () => {
  const { page, errors } = await newPage('companyOpen');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForFunction(() => [...document.querySelectorAll('.test-pill')].every((e) => e.hidden));
  await openNew(page);
  assert.equal(await page.locator('.test-pill:visible').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
  const a = await newPage('admin');
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#fbpostApp:not([hidden])');
  await a.page.waitForTimeout(200);
  // 測試模式併入「已連線」小視窗（不另外放一顆膠囊）
  assert.equal(await a.page.locator('.fp-head > .test-pill, .fp-head > .pill.warn').count(), 0, '標題列沒有獨立的測試模式膠囊');
  assert.equal(await a.page.locator('#connTip .test-pill').evaluate((e) => e.hidden), false);
  await a.page.hover('#connPill');
  await a.page.waitForSelector('#connTip .test-pill:visible');
  await a.page.close();
});

test('純文字貼文：勾到沒設定文字 UTM 的粉專會先提醒，返回不送、確定才送', async () => {
  const { page, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '只有文字');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(333) + ' .chip-l');
  await page.click('#sendBtn');
  await page.waitForSelector('#tbxConfirm[open]');
  assert.match(await page.textContent('#tbxCfMsg'), /^國際 沒有設定純文字貼文的 UTM/);
  await page.click('#tbxCfNo');
  await page.waitForTimeout(200);
  assert.equal(api.posts.length, 0);
  await page.click('#sendBtn');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfYes');
  await page.waitForSelector('#bgqBtn.is-ok', { state: 'attached' });
  assert.equal(api.posts.length, 1);
  await page.close();
});

test('背景送出：按送出立刻清空，頁首膠囊轉圈顯示送出中，完成後清單有 ×', async () => {
  const { page, api } = await newPage('admin', undefined, { postDelay: 600, noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '只有文字');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  await page.waitForSelector('#bgqBtn.is-run', { state: 'attached' });
  assert.match(await page.textContent('#bgqBtn'), /背景送出中 1 則/);
  assert.equal(await page.inputValue('#title'), '', '按送出就清空');
  assert.equal(await page.inputValue('#link'), '');
  // 彈窗版面（窄版）：膠囊在右側、與關閉鈕留距離
  const pill = await page.locator('#bgqBtn').boundingBox(), x = await page.locator('#dlgClose').boundingBox();
  assert.ok(x.x - (pill.x + pill.width) >= 14, `膠囊與 × 距離 ${x.x - (pill.x + pill.width)}`);
  await toggleBgq(page);
  await page.waitForSelector('#bgqList li.is-run');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-bgq-running.png') });
  await page.waitForSelector('#bgqList li.is-ok');
  assert.match(await page.textContent('#bgqList'), /只有文字/);
  assert.match(await page.textContent('#bgqBtn'), /已送出 1 則/);
  assert.equal(api.posts.length, 1);
  await page.click('#bgqList li.is-ok .bgq-x');
  await page.waitForSelector('#bgqWrap', { state: 'hidden' });
  await page.close();
});

test('背景送出（網頁寬版）：併進右上角「即時狀態」，新增發文標題列不放膠囊', async () => {
  const { page, errors } = await newPage('admin', undefined, { postDelay: 600 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '寬版送出');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  await page.waitForFunction(() => /送出中 1/.test(document.getElementById('liveText').textContent));
  assert.equal(await page.isVisible('#bgqBtn'), false);
  await page.waitForFunction(() => document.getElementById('liveText').textContent === '即時狀態・已送出 1', null, { timeout: 10000 });
  assert.equal(await page.isVisible('#bgqBtn'), false);
  await page.click('#liveState');
  await page.waitForSelector('#bgqList li.is-ok');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-bgq-wide.png') });
  await page.click('#bgqList li.is-ok .bgq-x');
  await page.waitForFunction(() => document.getElementById('liveText').textContent === '即時狀態');
  assert.deepEqual(errors, []);
  await page.close();
});

test('有圖貼文不提醒文字 UTM', async () => {
  const { page, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await pasteImage(page, fakeAsset());
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  await page.fill('#msg', 'm');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await page.click(chip(333) + ' .chip-l');
  await sendAndWait(page);
  assert.equal(api.posts.length, 1);
  await page.close();
});

test('網站首頁不用登入就看得到排程發布卡片，點進去顯示需要登入（不是功能停用）', async () => {
  const { page, errors, fbCalls } = await newPage('denied', { width: 1280, height: 800 });
  await page.goto(srv.url + 'index.html');
  const card = page.locator('#showcase .card[data-tool=fbpost]');
  await card.waitFor();
  await card.click();
  const tool = page.frameLocator('.pane[data-tool=fbpost] iframe');
  await tool.locator('#needLogin', { hasText: '排程發布 需要登入' }).waitFor();
  assert.equal(await tool.locator('#fbpostOff').isVisible(), false, '不顯示功能停用');
  assert.deepEqual(fbCalls, []);
  assert.deepEqual(errors, []);
  await page.close();
});

const p2 = (n) => String(n).padStart(2, '0');
const hm = (ms) => { const d = new Date(ms); return p2(d.getHours()) + p2(d.getMinutes()); };
// 選套版沒照片不能送出：送出前若還在選套版又沒照片，貼一張假圖
async function withPhoto(page) {
  const img = await page.getAttribute('#modeSeg [data-mode=image]', 'aria-pressed');
  if (img !== 'true' || await page.isHidden('#cvEmpty')) return;
  await pasteImage(page, fakeAsset());
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
}
async function openPost(page) {
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await openNew(page);   // 第一次開啟才載入做圖模組，按鈕先顯示「載入中…」
  await page.waitForSelector('#postDlg:not([hidden])');
  await page.waitForSelector('#pages .chip', { state: 'attached' });
}
const chip = (id) => `#pages .chip[data-page="${id}"]`;
// 打開／關閉背景送出清單：網頁寬版按右上角「即時狀態」，窄版按新增發文標題列的膠囊
const toggleBgq = async (page) => page.click(await page.isVisible('#bgqBtn') ? '#bgqBtn' : '#liveState');
// 背景送出清單：打開並回傳文字
async function queueText(page) {
  if (await page.isHidden('#bgqPop')) await toggleBgq(page);
  await page.waitForSelector('#bgqList li');
  const t = await page.textContent('#bgqList');
  await toggleBgq(page);   // 關掉，避免蓋住下面的欄位
  return t;
}
// 模擬在新增發文視窗按 Ctrl+V 貼上圖片
const pasteImage = (target, buf) => target.evaluate((b64) => {
  const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([u8], 'p.png', { type: 'image/png' }));
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
}, buf.toString('base64'));

test('管理員：進入是已排程／已發佈；新增發文彈出、膠囊、排程時間小視窗、送出、改時間、取消、刪除', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  assert.equal(await page.locator('#fbpostOff').isVisible(), false);
  assert.match(await page.textContent('#connTip'), /測試模式（僅管理員可用）/);
  assert.deepEqual(await page.locator('#tabs [data-tab]').allTextContents(), ['已排程', '已發佈']);
  assert.equal(await page.isVisible('#tab-sched'), true, '預設是已排程');
  assert.equal(await page.isHidden('#postDlg'), true);

  await openPost(page);
  assert.equal(await page.locator('#sendBtn').isDisabled(), true);
  // 膠囊：點左半勾選；右半顯示立即
  await page.click(chip(111) + ' .chip-l');
  assert.match(await page.getAttribute(chip(111), 'class'), /\bon\b/);
  assert.equal((await page.textContent(chip(111) + ' .chip-r')).trim(), '立即 ▾');
  await page.click(chip(222) + ' .chip-l');
  assert.equal(await page.textContent('#sendBtn'), '全部送出（2 個粉專）');
  // 送出文字在按鈕裡上下左右置中
  const off = await page.$eval('#sendBtn', (b) => {
    const r = document.createRange(); r.selectNodeContents(b);
    const t = r.getBoundingClientRect(), o = b.getBoundingClientRect();
    return [Math.abs((t.left + t.right) / 2 - (o.left + o.right) / 2), Math.abs((t.top + t.bottom) / 2 - (o.top + o.bottom) / 2)];
  });
  assert.ok(off[0] <= 1 && off[1] <= 1, '置中偏差 ' + off);

  // 右半先跳小選單（立即發布／排程發布…），目前是立即 → 「立即發布」標示
  await page.click(chip(222) + ' .chip-r');
  await page.waitForSelector('#tpMenu:not([hidden])');
  assert.equal(await page.isHidden('#timePop'), true, '先跳選單，不直接開時間視窗');
  assert.deepEqual(await page.locator('#tpMenu [data-tp]').allTextContents(), ['立即發布', '排程發布…']);
  assert.equal(await page.getAttribute('#tpMenu [data-tp=now]', 'aria-checked'), 'true');
  assert.equal(await page.$eval('#tpMenu [data-tp=now]', (b) => b === document.activeElement), true, '焦點在目前選項');
  const mw = (await page.locator('#tpMenu').boundingBox()).width;
  assert.ok(mw < 160, '選單貼合文字寬度 ' + mw);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#tpMenu', { state: 'hidden' });
  assert.equal(await page.isVisible('#postDlg'), true, 'Esc 只關選單');
  // 排程發布… → 排程時間小視窗（沒有立即／排程切換）：打 4 碼 → ↑ 加 10 分
  await page.click(chip(222) + ' .chip-r');
  await page.click('#tpMenu [data-tp=sched]');
  await page.waitForSelector('#timePop:not([hidden])');
  assert.equal(await page.isHidden('#tpMenu'), true);
  assert.equal(await page.locator('#timePop [data-tp]').count(), 0, '視窗內沒有立即／排程切換');
  const want = Math.ceil((Date.now() + 3 * 3600000) / 600000) * 600000;
  if (new Date(want).getDate() !== new Date().getDate()) await page.fill('#tpDate', `${new Date(want).getFullYear()}-${p2(new Date(want).getMonth() + 1)}-${p2(new Date(want).getDate())}`);
  await page.fill('#tpTime', '');
  await page.type('#tpTime', hm(want));
  assert.equal(await page.inputValue('#tpTime'), hm(want).slice(0, 2) + ':' + hm(want).slice(2), '4 碼自動補冒號');
  assert.match(await page.textContent(chip(222) + ' .chip-r'), new RegExp('排程 ' + hm(want).slice(0, 2) + ':' + hm(want).slice(2)));
  await page.press('#tpTime', 'ArrowUp');
  assert.match(await page.textContent(chip(222) + ' .chip-r'), new RegExp('排程 ' + hm(want + 600000).slice(0, 2) + ':' + hm(want + 600000).slice(2)));
  assert.match(await page.getAttribute('#tpHint', 'class'), /\bok\b/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#timePop', { state: 'hidden' });
  assert.equal(await page.isVisible('#postDlg'), true, 'Esc 先關小視窗，不關彈出視窗');
  // 已排程再點右半：選單標示「排程發布…」；選「立即發布」切回立即
  await page.click(chip(222) + ' .chip-r');
  await page.waitForSelector('#tpMenu:not([hidden])');
  assert.equal(await page.getAttribute('#tpMenu [data-tp=sched]', 'aria-checked'), 'true');
  await page.click('#tpMenu [data-tp=now]');
  await page.waitForSelector('#tpMenu', { state: 'hidden' });
  assert.equal((await page.textContent(chip(222) + ' .chip-r')).trim(), '立即 ▾');
  await page.click(chip(222) + ' .chip-r');
  await page.click('#tpMenu [data-tp=sched]');
  await page.keyboard.press('Escape');

  await pasteImage(page, fakeAsset());
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  await page.fill('#msg', '測試貼文');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-new-desktop.png') });
  await page.click('#sendBtn');
  await page.waitForSelector('#bgqBtn.is-bad', { state: 'attached' });
  assert.equal(await page.inputValue('#msg'), '', '按送出就清空，可以接著寫下一則');
  assert.equal(api.posts.length, 1);
  const body = api.posts[0];
  const targets = JSON.parse(/name="targets"\r\n\r\n([^\r]*)\r\n/.exec(body)[1]);
  assert.deepEqual(targets[0], { page: '111', at: null });
  assert.equal(targets[1].page, '222');
  assert.equal(targets[1].at, Math.floor((want + 600000) / 1000));
  assert.match(body, /name="message"\r\n\r\n測試貼文/);
  assert.match(body, /name="image"; filename="fbpost\.png"/);
  const rows = await queueText(page);
  assert.match(rows, /新聞：發布成功；已留言/);
  assert.match(rows, /娛樂：貼文失敗（臉書拒絕）/);
  assert.equal(api.rundown.length, 0, 'RD 預設關');
  // 重新編輯：整則回到送出當下、新聞（已成功）鎖住、娛樂勾著、黃色提示一行、按鈕「再試一次」
  await toggleBgq(page);
  await page.click('#bgqList .bgq-acts .btn-secondary');
  await page.waitForSelector('#restoreBar:not([hidden])');
  assert.equal(await page.inputValue('#msg'), '測試貼文');
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/life/1');
  assert.equal(await page.isHidden('#cvEmpty'), true, '照片也帶回');
  assert.equal(await page.textContent('#restoreMsg'), '娛樂粉專發布失敗（臉書拒絕），按送出只重送娛樂・新聞已成功');
  assert.match(await page.getAttribute(chip(111), 'class'), /\bdone\b/);
  assert.equal(await page.isDisabled(chip(111) + ' .chip-l'), true);
  assert.match(await page.getAttribute(chip(222), 'class'), /\bon\b/);
  assert.match(await page.textContent('#sendBtn'), /再試一次（1 個粉專）/);
  // 清單那則保留（編輯中），送出成功才清掉
  assert.match(await queueText(page), /編輯中/);
  assert.equal(await page.locator('#bgqList .bgq-acts').count(), 0, '編輯中不能再試一次或重新編輯');

  // 關閉後內容保留
  await page.keyboard.press('Escape');
  await page.waitForSelector('#postDlg', { state: 'hidden' });
  await openNew(page);
  assert.equal(await page.inputValue('#msg'), '測試貼文');
  await closeNew(page);

  // 已排程
  await page.click('#schedReload');
  await page.waitForSelector('#schedList li img.thumb[src]');
  // 列表一列：內容一行截斷、相片．粉專．留言、編輯（即將推出）／改時間／刪除、時間欄
  assert.equal(await page.$eval('#schedList .msg', (e) => getComputedStyle(e).whiteSpace), 'nowrap');
  assert.match(await page.$eval('#schedList .meta', (m) => m.querySelector('.kind').textContent + m.querySelector('.cm').textContent), /^相片．新聞．留言：/);
  assert.deepEqual(await page.$$eval('#schedList li:first-child .acts button', (b) => b.map((x) => [x.textContent, x.disabled])), [['編輯', true], ['重發', true], ['改時間', false], ['刪除', false]]);
  assert.match(await page.textContent('#schedList .when'), /^\d+月\d+日 \d\d:\d\d$/);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-sched-desktop.png') });
  await page.click('#schedList li >> text=改時間');
  const at = Math.floor(Date.now() / 1000) + 3 * 3600;
  const d = new Date(at * 1000);
  await page.fill('#schedList .edit .ed-date', `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`);
  await page.fill('#schedList .edit .ed-time', `${p2(d.getHours())}${p2(d.getMinutes())}`);   // 4 碼自動補冒號
  assert.equal(await page.inputValue('#schedList .edit .ed-time'), `${p2(d.getHours())}:${p2(d.getMinutes())}`);
  await page.click('#schedList >> text=確認改時間');
  await page.waitForFunction(() => document.getElementById('schedHint').textContent.includes('共'));
  assert.equal(api.reschedules.length, 1);
  assert.ok(Math.abs(api.reschedules[0].at - at) <= 60);
  await page.click('#schedList li .acts >> text=刪除');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfNo');
  assert.equal(api.cancels.length, 0);
  await page.click('#schedList li .acts >> text=刪除');
  await page.waitForSelector('#tbxConfirm[open]');
  const liBefore = await page.locator('#schedList li').count();
  await page.click('#tbxCfYes');
  await page.waitForFunction((n) => document.querySelectorAll('#schedList li').length === n, liBefore - 1);
  assert.deepEqual(api.cancels, [{ page: '111' }]);

  // 已發佈
  await page.click('#tabs [data-tab=pub]');
  await page.click('#pubReload');
  await page.waitForSelector('#pubList li');
  assert.match(await page.textContent('#pubList .noimg'), /無圖/);
  assert.equal(await page.getAttribute('#pubList a', 'target'), '_blank');
  // 預覽：點一下轉半透明並出現開新分頁圖示，按圖示才打開；已發佈沒有改時間
  assert.equal(await page.isVisible('#pubList .pv-open'), false);
  await page.click('#pubList .pv-arm');
  assert.equal(await page.isVisible('#pubList .pv-open'), true);
  assert.equal(await page.getAttribute('#pubList .pv-arm', 'aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#pubList .pv-open'), false);
  assert.deepEqual(await page.$$eval('#pubList li:first-child .acts button', (b) => b.map((x) => x.textContent)), ['編輯', '重發', '幫直出', '刪除']);
  await page.click('#pubList li >> text=刪除');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfYes');
  await page.waitForFunction(() => !document.querySelector('#pubList li'));
  assert.deepEqual(api.deletes, [{ page: '111' }]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('管理員：排程時間超出範圍顯示紅字、不送出', async () => {
  const { page, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#msg', 'x');
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(111) + ' .chip-r');
  await page.click('#tpMenu [data-tp=sched]');
  await page.fill('#tpDate', '2020-01-01');
  await page.dispatchEvent('#tpDate', 'change');
  assert.match(await page.textContent('#tpHint'), /至少要晚 10 分鐘/);
  assert.match(await page.getAttribute(chip(111) + ' .chip-r', 'class'), /\bbad\b/);
  await page.keyboard.press('Escape');
  await withPhoto(page);
  await page.click('#sendBtn');
  assert.match(await page.textContent('#sendErr'), /新聞：排程至少要晚 10 分鐘/);
  assert.equal(api.posts.length, 0);
  await page.close();
});

test('排程時間快捷：+30 分、+1 小時、明天', async () => {
  const { page } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(111) + ' .chip-r');
  await page.click('#tpMenu [data-tp=sched]');
  const read = () => page.evaluate(() => new Date(document.getElementById('tpDate').value + 'T' + document.getElementById('tpTime').value).getTime());
  const t0 = await read();
  await page.click('#timePop [data-q="30"]');
  assert.equal(await read(), t0 + 30 * 60000);
  await page.click('#timePop [data-q="60"]');
  assert.equal(await read(), t0 + 90 * 60000);
  await page.click('#timePop [data-q=tomorrow]');
  const t1 = new Date(t0 + 90 * 60000); t1.setDate(t1.getDate() + 1);
  assert.equal(await read(), t1.getTime());
  await page.close();
});

test('排入 RD：開關記住、SLUG 留空取標題（斜線後前 4 字）、只寫有 RD 區段的粉專', async () => {
  const { page, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  assert.equal(await page.isChecked('#rdOn'), false);
  assert.equal(await page.isDisabled('#rdSlug'), true);
  const lbl = await page.locator('.rd-lbl').boundingBox(), slugBox = await page.locator('#rdSlug').boundingBox();
  assert.ok(lbl.x + lbl.width <= slugBox.x, `「排入 RD」與 SLUG 框不能重疊：${lbl.x + lbl.width} > ${slugBox.x}`);
  assert.ok(slugBox.height >= 36, 'SLUG 框有輸入框樣式（高度）');
  await page.click('.rd-switch');
  assert.equal(await page.isChecked('#rdOn'), true);
  await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await setTitle(page, '快訊／蔣萬安激戰沈伯洋\nTVBS封關民調出爐！');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(333) + ' .chip-l');
  const before = Date.now();
  await withPhoto(page);
  await sendAndWait(page);   // 有附圖 → 用圖文 UTM，不提醒文字 UTM
  const q1 = await queueText(page);
  assert.match(q1, /RD 新聞 \d\d:\d\d → AE255（插入）/);
  assert.equal(await page.locator('#bgqList .bgq-rd').count(), 0, 'RD 寫入成功不顯示提醒');
  assert.equal(api.rundown.length, 1);
  const [e] = api.rundown[0].entries;
  assert.equal(api.rundown[0].entries.length, 1, '國際沒有 RD 區段、娛樂沒勾，只寫新聞');
  assert.equal(e.page, 'news');
  assert.equal(e.text, '4051394/圖文/蔣萬安激');
  const d = new Date(before);
  assert.equal(e.date, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`);
  // 再發一則：手填 SLUG 只留文字數字
  await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await page.fill('#rdSlug', '秋冬 衣櫃！');
  await withPhoto(page);
  await page.click('#sendBtn');
  for (let i = 0; i < 50 && api.rundown.length < 2; i++) await page.waitForTimeout(100);
  assert.equal(api.rundown[1].entries[0].text, '4051394/圖文/秋冬衣櫃');
  // 純文字：寫「文字」
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0');
  await page.click('#modeSeg [data-mode=text]');
  await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await setTitle(page, '純文字貼文');
  await page.click(chip(111) + ' .chip-l');
  await page.fill('#rdSlug', '純文字');
  await withPhoto(page);
  await page.click('#sendBtn');
  for (let i = 0; i < 50 && api.rundown.length < 3; i++) await page.waitForTimeout(100);
  assert.equal(api.rundown[2].entries[0].text, '4051394/文字/純文字');
  // 發文類型：預設 → 熱文 → 業配 → 預設；熱文不需要文章 ID、帶 style hot；業配帶 style ad；送出後回到預設
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0');
  assert.equal(await page.textContent('#rdKind'), '預設');
  await page.click('#modeSeg [data-mode=image]').catch(() => {});
  await page.click('#rdKind');
  assert.equal(await page.textContent('#rdKind'), '熱文');
  assert.equal(await page.$eval('#rdKind', (e) => { const c = getComputedStyle(e); return [c.color, c.fontWeight, c.fontFamily.split(',')[0].replace(/"/g, '')].join('|'); }), 'rgb(0, 0, 0)|700|Arial');
  await page.fill('#link', 'https://news.tvbs.com.tw/entertainment/variety/4062309');   // 第 1 則留言仍要網址；RD 文字不帶 ID
  await setTitle(page, '熱文測試');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await page.fill('#rdSlug', '熱文');
  await withPhoto(page);
  await page.click('#sendBtn');
  for (let i = 0; i < 50 && api.rundown.length < 4; i++) await page.waitForTimeout(100);
  assert.ok(api.rundown[3], '熱文寫入 RD');
  assert.equal(api.rundown[3].entries[0].style, 'hot');
  assert.equal(api.rundown[3].entries[0].text, '熱文/熱文', '熱文寫「熱文/SLUG」，不分圖文、不帶文章 ID');
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0');
  assert.equal(await page.textContent('#rdKind'), '預設', '送出後回到預設');
  await page.click('#rdKind'); await page.click('#rdKind');
  assert.equal(await page.textContent('#rdKind'), '業配');
  assert.equal(await page.$eval('#rdKind', (e) => getComputedStyle(e).color), 'rgb(255, 0, 255)');
  assert.match(await page.getAttribute('#rdSlug', 'placeholder'), /^業配名稱/);
  await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await setTitle(page, '業配測試');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await page.fill('#rdSlug', '某品牌');
  await withPhoto(page);
  await page.click('#sendBtn');
  for (let i = 0; i < 50 && api.rundown.length < 5; i++) await page.waitForTimeout(100);
  assert.equal(api.rundown[4].entries[0].style, 'ad');
  assert.equal(api.rundown[4].entries[0].text, '業配/某品牌', '業配寫「業配/業配名稱」，不帶文章 ID');
  await page.click('#rdKind'); await page.click('#rdKind'); await page.click('#rdKind');
  assert.equal(await page.textContent('#rdKind'), '預設', '再按回到預設');
  // 重新整理後開關還記得
  await page.reload();
  await openPost(page);
  assert.equal(await page.isChecked('#rdOn'), true);
  await page.close();
});

test('清空：確認後清掉內容與勾選，留言內容清空', async () => {
  const { page } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#msg', '要清掉');
  await page.fill('#lead', '自訂');
  await page.click(chip(111) + ' .chip-l');
  await page.click('#clearBtn');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfYes');
  assert.equal(await page.inputValue('#msg'), '');
  assert.equal(await page.inputValue('#lead'), '', '留言內容清空（沒輸入＝預設文字）');
  assert.doesNotMatch(await page.getAttribute(chip(111), 'class'), /\bon\b/);
  assert.equal(await page.textContent('#sendBtn'), '全部送出（0 個粉專）');
  await page.close();
});

test('管理員手機 390px 無橫向捲動', async () => {
  const { page, errors } = await newPage('admin', { width: 390, height: 800 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('#lbReload');
  await page.waitForSelector('#schedList li');
  assert.ok((await overflow(page)) <= 0, '已排程：' + (await overflow(page)));
  await openPost(page);
  await page.fill('#msg', '手機'.repeat(40));
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1234567890123456789');
  assert.ok((await overflow(page)) <= 0, '新增發文 ①：' + (await overflow(page)));
  await page.click('#mNext');   // 手機兩步驟：粉專在 ②
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(111) + ' .chip-r');
  await page.click('#tpMenu [data-tp=sched]');
  assert.ok((await overflow(page)) <= 0, '新增發文 ②：' + (await overflow(page)));
  const box = await page.locator('#timePop').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, '小視窗不超出畫面');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-new-mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await page.close();
});

test('管理員手機 320px 無橫向捲動，粉專膠囊與送出鈕可按（≥44px）', async () => {
  const { page, errors } = await newPage('admin', { width: 320, height: 700 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('#lbReload');
  await page.waitForSelector('#schedList li');
  assert.ok((await overflow(page)) <= 0, '已排程：' + (await overflow(page)));
  await openPost(page);
  await page.fill('#msg', '手機'.repeat(40));
  assert.ok((await overflow(page)) <= 0, '新增發文 ①：' + (await overflow(page)));
  await page.click('#mNext');
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(111) + ' .chip-r');
  await page.keyboard.press('Escape');
  assert.ok((await overflow(page)) <= 0, '新增發文 ②：' + (await overflow(page)));
  const send = await page.locator('#sendBtn').boundingBox();
  assert.ok(send.height >= 44, '送出鈕高度 ' + send.height);
  const chipBox = await page.locator(chip(111)).boundingBox();
  assert.ok(chipBox.height >= 44, '粉專膠囊高度 ' + chipBox.height);
  assert.deepEqual(errors, []);
  await page.close();
});

test('管理員但臉書 token 有問題：停用頁顯示原因', async () => {
  const { page, errors } = await newPage('tokenbad', { width: 390, height: 700 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.locator('#offReason').waitFor({ state: 'visible' });
  assert.match(await page.textContent('#offReason'), /token 無效或過期/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('已排程列表的留言狀態顯示中文', async () => {
  const { page } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.locator('#fbpostApp').waitFor({ state: 'visible' });
  await page.click('#schedReload');
  await page.waitForSelector('img[src^="data:"]');
  const txt = await page.locator('#fbpostApp').textContent();
  assert.match(txt, /留言：等待補留言/);
  assert.doesNotMatch(txt, /pending/);
  await page.close();
});

test('已發佈列表：留言狀態自己更新（等待 → 第 1 則已留 → 已留言），不重讀列表', async () => {
  const now = Date.now();
  const row = (n, msg, comment) => ({ id: '111_' + n, message: msg, time: new Date(now - n * 60000).toISOString(), picture: 'data:image/png;base64,' + fakeAsset().toString('base64'), url: 'https://www.facebook.com/111/posts/' + n, kind: 'photo', comment });
  const pub = [row(1, '【範例貼文】剛發出、只有一則留言', 'pending'), row(2, '【範例貼文】第 2 則設定 30 分鐘後', 'pending'), row(3, '【範例貼文】留言都完成', 'done')];
  const { page, errors, api } = await newPage('admin', undefined, { pub, states: (n) => ({ '111_1': n < 2 ? 'pending' : 'done', '111_2': { status: 'pending', first: true } }) });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.locator('#fbpostApp').waitFor({ state: 'visible' });
  await page.click('[data-tab="pub"]');
  const cm = (n) => page.locator(`#pubList li[data-id="111_${n}"] .cm`);
  await cm(1).waitFor();
  assert.equal(await cm(1).textContent(), '．留言：等待補留言');
  const lists = api.pubPages.length;
  await page.waitForFunction(() => document.querySelector('#pubList li[data-id="111_2"] .cm').textContent.includes('第 1 則已留'), null, { timeout: 9000 });
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'comment-state-1.png') });
  await page.waitForFunction(() => document.querySelector('#pubList li[data-id="111_1"] .cm').textContent.includes('已留言'), null, { timeout: 9000 });
  assert.equal(await cm(2).textContent(), '．留言：第 1 則已留');
  assert.equal(api.stateQs[0], '111_1,111_2', '只問還在等的');
  assert.equal(api.pubPages.length, lists, '不重讀列表');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'comment-state-2.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

// 留言狀態每一種都要排在同一行（2027-01-02 使用者指定）
const REASONS = ['前一則失敗，未留', '找不到粉專權杖', '貼文遲遲未發布', '貼文尚未發布，發布後會補留言', '找不到貼文（可能已刪除）', '可能已留上，請到臉書確認', '臉書限流', '權杖失效', '權限不足', '找不到貼文或欄位', '臉書暫時無法服務', '留言沒有成功'];
const STATES = [
  ...['done', 'queued', 'armed', 'retry', 'pending', 'failed', 'canceled'],
  { status: 'pending', first: true }, { status: 'pending', first: true, preview: 'failed' }, { status: 'done', preview: 'tried' },
  ...REASONS.map((error) => ({ status: 'failed', alert: true, failed: true, seq: 1, error })),
  ...REASONS.map((error) => ({ status: 'pending', alert: true, failed: false, seq: 2, error }))
];
for (const [name, viewport] of [['桌機', { width: 1280, height: 900 }], ['寬 1100', { width: 1100, height: 900 }], ['手機 360', { width: 360, height: 780 }], ['窄 320', { width: 320, height: 700 }]]) {
  test(`留言狀態不換行（${name}）`, async () => {
    const pub = STATES.map((comment, i) => ({ id: '111_' + (i + 1), message: '貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/1', kind: 'photo', comment }));
    const { page, errors } = await newPage('admin', viewport, { pub, states: () => ({}) });
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.locator('#fbpostApp').waitFor({ state: 'visible' });
    await page.click('[data-tab="pub"]');
    await page.locator('#pubList li .cm').first().waitFor();
    const bad = await page.$$eval('#pubList li .cm', (els) => els.map((el) => {
      const box = el.closest('.meta').getBoundingClientRect(), r = el.getBoundingClientRect();
      return { text: el.textContent, lines: el.getClientRects().length, tall: r.height > 30, over: Math.round(r.right - box.right) };
    }).filter((x) => x.lines > 1 || x.tall || x.over > 0));
    assert.deepEqual(bad, []);
    if (SHOT) await page.locator('#pubList').screenshot({ path: path.join(SHOT, 'one-line-' + viewport.width + '.png') });
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('第 2、3 則留言：新增、選活動留言帶入可改、距上一則、最多 3 則、刪除重新編號、送出', async () => {
  const { page, api } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#msg', 'm');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await page.click(chip(111) + ' .chip-l');
  await page.click('#addComment');
  const b1 = '#extras .extra:nth-child(1)';
  assert.match(await page.textContent(b1 + ' .extra-title'), /第 2 則留言/);
  assert.equal(await page.inputValue(b1 + ' select.preset'), '', '預設自行輸入');
  assert.equal(await page.inputValue(b1 + ' select.delay'), '5', '預設距上一則 5 分鐘');
  await page.selectOption(b1 + ' select.preset', { label: '活動：雙11抽獎' });
  assert.equal(await page.inputValue(b1 + ' textarea'), '留言＋分享抽 AirPods！\nhttps://example.com/a');
  await page.fill(b1 + ' textarea', '留言＋分享抽 AirPods！（改過）');
  await page.click('#addComment');
  assert.equal(await page.isDisabled('#addComment'), true, '最多 3 則');
  const b2 = '#extras .extra:nth-child(2)';
  assert.match(await page.textContent(b2 + ' .extra-title'), /第 3 則留言/);
  await page.selectOption(b2 + ' select.delay', '10');
  // 空白不能送
  await withPhoto(page);
  await page.click('#sendBtn');
  assert.match(await page.textContent('#sendErr'), /第 3 則留言沒有內容/);
  assert.equal(api.posts.length, 0);
  // 刪掉第 2 則 → 原本第 3 則變第 2 則
  await page.fill(b2 + ' textarea', '第三則內容');
  await page.click(b1 + ' .extra-del');
  assert.equal(await page.locator('#extras .extra').count(), 1);
  assert.match(await page.textContent(b1 + ' .extra-title'), /第 2 則留言/);
  assert.equal(await page.isDisabled('#addComment'), false);
  await withPhoto(page);
  await sendAndWait(page);
  const body = api.posts[0];
  assert.deepEqual(JSON.parse(/name="comments"\r\n\r\n([^\r]*)\r\n/.exec(body)[1]), [{ message: '第三則內容', delay: 10 }]);
  await page.close();
});

test('警語留言：選單多選（打勾）、再點拿掉、Esc 關閉；警語框可改；送出帶 warn；清空後消失', async () => {
  const { page, api } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#msg', 'm');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await page.click(chip(111) + ' .chip-l');
  assert.equal(await page.isHidden('#warnBox'), true, '沒選警語不顯示警語框');
  await page.click('#warnBtn');
  assert.equal(await page.getAttribute('#warnBtn', 'aria-expanded'), 'true');
  const opt = (w) => `.warn-opt[data-w="${w}"]`;
  await page.click(opt('💬珍愛生命請撥打1925'));
  await page.click(opt('▲危險動作，請勿模仿'));
  assert.equal(await page.getAttribute(opt('💬珍愛生命請撥打1925'), 'aria-checked'), 'true');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-warn-menu.png') });
  assert.equal(await page.inputValue('#warnText'), '💬珍愛生命請撥打1925\n▲危險動作，請勿模仿');
  assert.equal(await page.isVisible('#warnBox'), true);
  await page.click(opt('▲危險動作，請勿模仿'));
  assert.equal(await page.inputValue('#warnText'), '💬珍愛生命請撥打1925', '再點一次拿掉');
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('.warn-menu'), true, 'Esc 關閉選單');
  assert.equal(await page.isVisible('#postDlg'), true, 'Esc 只關選單，不關新增發文');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'warnBtn', '焦點回按鈕');
  assert.equal(await page.inputValue('#msg'), 'm', '警語不放進貼文內容');
  if (SHOT) await page.locator('#warnBox').scrollIntoViewIfNeeded().then(() => page.screenshot({ path: path.join(SHOT, 'fbpost-warn-box.png') }));
  await withPhoto(page);
  await sendAndWait(page);
  assert.equal(/name="warn"\r\n\r\n([^\r]*)\r\n/.exec(api.posts[0])[1], '💬珍愛生命請撥打1925');
  await page.close();
});

test('背景送出全部成功：不跳視窗、留在新增發文可接著寫；關閉回已排程、不自動查詢', async () => {
  const { page, api, fbCalls, errors } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('#tabs [data-tab=pub]');
  await openPost(page);
  const fill = async (msg) => {
    await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
    await page.fill('#msg', msg);
    await page.click(chip(111) + ' .chip-l');
  };
  await fill('第一則');
  await withPhoto(page);
  await sendAndWait(page);
  assert.match(await queueText(page), /新聞：發布成功；已留言/);
  assert.equal(await page.locator('#bgqList .bgq-rd').count(), 0, '沒開 RD 不顯示提醒');
  assert.equal(await page.isVisible('#postDlg'), true, '留在新增發文');
  // 頁面已清空
  assert.equal(await page.inputValue('#msg'), '');
  assert.equal(await page.inputValue('#link'), '');
  assert.doesNotMatch(await page.getAttribute(chip(111), 'class'), /\bon\b/);
  await fill('第二則');
  await withPhoto(page);
  await sendAndWait(page);
  assert.equal(api.posts.length, 2);
  assert.match(await page.textContent('#bgqBtn'), /已送出 2 則/);
  const before = fbCalls.filter((p) => p === '/fb/scheduled').length;
  await page.click('#dlgClose');
  await page.waitForSelector('#postDlg', { state: 'hidden' });
  await page.waitForTimeout(200);
  assert.equal(fbCalls.filter((p) => p === '/fb/scheduled').length, before, '不自動查詢');
  // 再打開新增發文是空的
  await openNew(page);
  assert.equal(await page.inputValue('#msg'), '');
  assert.deepEqual(errors, []);
  await page.close();
});

test('發文紀錄：送出成功就寫試算表（每個成功粉專一列、RD 位置、原文連結去參數）', async () => {
  const { page, api, errors } = await newPage('admin', undefined, { postlog: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('.rd-switch');
  await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394?utm_source=x');
  await setTitle(page, '快訊／蔣萬安激戰沈伯洋\nTVBS封關民調出爐！');
  await page.fill('#msg', '小編文\n【標題】\n#tag');
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(222) + ' .chip-l');   // 替身後端：娛樂一定失敗 → 不記
  await page.click(chip(333) + ' .chip-l');
  const before = Math.floor(Date.now() / 1000);
  await withPhoto(page);
  await sendAndWait(page);
  assert.equal(api.postlog.length, 1);
  const rows = api.postlog[0].rows;
  assert.deepEqual(rows.map((r) => [r.page, r.articleId, r.postUrl, r.rd, r.link]), [
    ['新聞', '4051394', 'https://www.facebook.com/111_9', '2026/11!AE255', 'https://news.tvbs.com.tw/sports/4051394'],
    ['國際', '4051394', 'https://www.facebook.com/333_9', '', 'https://news.tvbs.com.tw/sports/4051394'],
  ]);
  assert.equal(rows[0].title, '快訊／蔣萬安激戰沈伯洋 TVBS封關民調出爐！', '標題換行改空格');
  assert.match(rows[0].message, /^小編文\n【標題】\n#tag/);
  assert.ok(rows[0].at >= before - 1 && rows[0].at <= before + 60, '立即發布用送出時間');
  assert.match(await queueText(page), /發文紀錄：工具箱-0001、工具箱-0002/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('發文紀錄：寫入失敗只提醒；後端沒設定不顯示', async () => {
  for (const [mode, want] of [['fail', /發文紀錄：寫入失敗（發文紀錄：金鑰不符）/], [false, null]]) {
    const { page, api } = await newPage('admin', undefined, { postlog: mode });
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await openPost(page);
    await page.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
    await setTitle(page, '標題');
    await page.fill('#msg', 'm');
    await page.click(chip(111) + ' .chip-l');
    await withPhoto(page);
    await sendAndWait(page);
    assert.equal(api.postlog.length, 1);
    const q = await queueText(page);
    if (want) assert.match(q, want); else assert.doesNotMatch(q, /發文紀錄/);
    assert.doesNotMatch(q, /送出失敗/);
    await page.close();
  }
});

test('RD 寫入失敗：仍算送出成功，清單提醒並可一鍵複製 RD 格式', async () => {
  const { page, errors } = await newPage('admin', undefined, { rdFail: true });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: srv.url });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('.rd-switch');
  await page.fill('#rdSlug', '我是測試');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/4320000');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await withPhoto(page);
  await sendAndWait(page);
  assert.match(await page.textContent('#bgqBtn'), /已送出 1 則/, 'RD 失敗仍算送出成功');
  await toggleBgq(page);
  await page.waitForSelector('#bgqList .bgq-rd');
  assert.match(await page.textContent('#bgqList .bgq-rd'), /RD 沒寫進去，請手動貼上：4320000\/圖文\/我是測試（新聞 \d\d:\d\d）/);
  assert.match(await page.textContent('#bgqList'), /RD 新聞：失敗（找不到時段）/);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-done-rdfail.png') });
  await page.click('#bgqList .bgq-rd button');
  await page.waitForFunction(() => document.querySelector('#bgqList .bgq-rd button').textContent === '已複製');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '4320000/圖文/我是測試');
  assert.deepEqual(errors, []);
  await page.close();
});

test('RD 沒有文章 ID：清單只顯示原因、沒有複製按鈕', async () => {
  const { page } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('.rd-switch');
  await page.fill('#link', 'https://example.com/abc');
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await withPhoto(page);
  await sendAndWait(page);
  assert.match(await queueText(page), /沒有文章 ID/);
  assert.equal(await page.locator('#bgqList .bgq-rd').count(), 0, '沒有複製按鈕');
  await page.close();
});

test('文章網址必填：沒填按送出會提示、不送出', async () => {
  const { page, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  assert.match(await page.textContent('label[for=link]'), /必填/);
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await withPhoto(page);
  await page.click('#sendBtn');
  assert.match(await page.textContent('#sendErr'), /請貼上文章網址/);
  assert.equal(api.posts.length, 0);
  await page.close();
});

test('粉專膠囊一列左右滑：不換行、滾輪左右捲、右邊淡出提示還有', async () => {
  const { page } = await newPage('admin', { width: 1280, height: 760 });   // 手機網頁改成兩步驟直排；一列左右滑是電腦版與側邊欄
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.$eval('#pages', (el) => { el.style.maxWidth = '160px'; });   // 測試只有 3 個粉專，縮窄才放不下
  const r = await page.$eval('#pages', (el) => ({ rows: new Set([...el.children].map((c) => c.offsetTop)).size, over: el.scrollWidth > el.clientWidth, wrap: getComputedStyle(el).flexWrap }));
  assert.equal(r.rows, 1, '只有一排');
  assert.equal(r.wrap, 'nowrap');
  assert.ok(r.over, '放不下時可以左右滑');
  await page.waitForFunction(() => document.getElementById('pages').classList.contains('fade-r'));
  await page.hover('#pages');
  await page.mouse.wheel(0, 300);
  await page.waitForFunction(() => { const el = document.getElementById('pages'); return el.scrollLeft > 20 && el.classList.contains('fade-l'); });
  await page.close();
});

test('舊版版面：1280×800 與窄寬度下，新增發文底列（粉專、送出）都在畫面內', async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 400, height: 760 }]) {
    const { page } = await newPage('admin', viewport);
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await openPost(page);
    const narrow = viewport.width <= 820;
    if (narrow) {
      for (const sel of ['#mCancel', '#mNext']) { const b = await page.locator(sel).boundingBox(); assert.ok(b && b.y + b.height <= viewport.height + 0.5, sel + ' 在畫面內'); }
      await page.click('#mNext');   // 手機：粉專、RD、送出在 ②
    }
    for (const sel of narrow ? ['#pages .chip', '#sendBtn', '#mBack', '#rdOn + .track'] : ['#pages .chip', '#sendBtn', '#clearBtn', '#rdOn + .track']) {
      const box = await page.locator(sel).first().boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= viewport.height + 0.5, `${viewport.width}px：${sel} 在畫面內`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '沒有橫向捲動');
    await page.close();
  }
});

test('U6：開視窗焦點在文章網址、背景 inert（Tab 不跑到背景）、關閉後還原；開頁不載做圖模組', async () => {
  const { page, errors } = await newPage('admin', undefined, { noWide: true });
  const reqs = [];
  page.on('request', (r) => reqs.push(r.url()));
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForTimeout(300);
  assert.equal(reqs.some((u) => /ui\/compose\/(render|fx|assets)\.js|titleedit\.js|news-article\.js/.test(u)), false, '開頁不載做圖模組');
  await openPost(page);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'link');
  assert.equal(await page.$eval('#fbpostApp', (e) => e.inert), true);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#postDlg')), true, 'Tab 沒跑到背景');
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#postDlg'), true);
  assert.equal(await page.$eval('#fbpostApp', (e) => e.inert), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('改時間：日期＋時間兩格；預設帶目前排程時間、4 碼自動補冒號、↑↓ 調 10 分、格式不對不送出、Enter 送出', async () => {
  const { page, api, errors } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li .act-time');
  const at0 = await page.$eval('#schedList li', (li) => Number(li.dataset.at));
  await page.click('#schedList li .act-time');
  const z = (n) => String(n).padStart(2, '0'), d0 = new Date(at0 * 1000);
  assert.equal(await page.inputValue('#schedList li .ed-date'), `${d0.getFullYear()}-${z(d0.getMonth() + 1)}-${z(d0.getDate())}`);
  assert.equal(await page.inputValue('#schedList li .ed-time'), `${z(d0.getHours())}:${z(d0.getMinutes())}`);
  assert.equal(await page.$eval('#schedList li .ed-time', (e) => e === document.activeElement), true, '展開後聚焦時間欄');
  assert.equal(await page.locator('#schedList li input[type=datetime-local]').count(), 0);
  // ↑ 一次＝晚 10 分
  await page.press('#schedList li .ed-time', 'ArrowUp');
  const d1 = new Date(at0 * 1000 + 600000);
  assert.equal(await page.inputValue('#schedList li .ed-time'), `${z(d1.getHours())}:${z(d1.getMinutes())}`);
  // 格式不對：不送出
  await page.fill('#schedList li .ed-time', '99');
  await page.click('#schedList li >> text=確認改時間');
  await page.waitForFunction(() => document.getElementById('schedHint').textContent.includes('時間格式不對'));
  assert.equal(api.reschedules.length, 0);
  assert.equal(await page.inputValue('#schedList li .ed-time'), '99', '打錯的字保留，不偷偷換回');
  assert.equal(await page.$eval('#schedList li .ed-time', (e) => e.hasAttribute('aria-invalid')), true, '標紅');
  // 明天 0930，Enter 送出
  const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 30, 0, 0);
  await page.fill('#schedList li .ed-date', `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`);
  await page.press('#schedList li .ed-date', 'Tab');   // 日期是文字欄：離開欄位才算改好（跟真人操作一樣先離開日期再打時間）
  await page.fill('#schedList li .ed-time', '0930');
  assert.equal(await page.inputValue('#schedList li .ed-time'), '09:30');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-resched-desktop.png'), clip: { x: 0, y: 0, width: 1280, height: 420 } });
  await page.press('#schedList li .ed-time', 'Enter');
  await page.waitForFunction(() => document.getElementById('schedHint').textContent.includes('已改時間'));
  assert.equal(api.reschedules.length, 1);
  assert.equal(api.reschedules[0].at, Math.floor(t.getTime() / 1000));
  assert.deepEqual(errors, []);
  await page.close();
});

test('改時間：有文章 ID 且粉專有 RD 區段 → RD 跟著搬；RD 沒有這篇／失敗只提示；沒文章 ID 不搬', async () => {
  const z = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`, hm = (d) => `${z(d.getHours())}:${z(d.getMinutes())}`;
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const run = async (opts, expectHint, bad) => {
    const { page, api, errors } = await newPage('admin', { width: 1280, height: 900 }, opts);
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#schedList li .act-time');
    await page.click('#schedList li .act-time');
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 30, 0, 0);
    await page.fill('#schedList li .ed-date', ymd(t));
    await page.fill('#schedList li .ed-time', '0930');
    await page.press('#schedList li .ed-time', 'Enter');
    await page.waitForFunction((x) => document.getElementById('schedHint').textContent.includes(x), expectHint);
    assert.equal(await page.$eval('#schedHint', (e) => e.classList.contains('bad')), !!bad);
    assert.deepEqual(errors, []);
    await page.close();
    return { api, t };
  };
  // 新聞（111，rd: news）
  const sched = [{ id: '111_7', message: '有 ID', at: soon, picture: null, comment: 'pending', aid: '4050001' }];
  const a = await run({ sched }, 'RD 新聞 已搬到 09:30 → C20');
  const f = new Date(soon * 1000);
  assert.deepEqual(a.api.rdMoves, [{ page: 'news', aid: '4050001', from: { date: ymd(f), time: hm(f) }, to: { date: ymd(a.t), time: '09:30' } }]);
  assert.equal(a.api.reschedules.length, 1, '先改臉書');
  await run({ sched, rdMove: { ok: false, page: 'news', notFound: true, error: 'RD 這天沒有這篇' } }, 'RD 新聞 這天沒有這篇，未搬移');
  await run({ sched, rdMove: { ok: false, page: 'news', error: '寫入新時間失敗，已還原：區塊滿了' } }, 'RD 搬移失敗（寫入新時間失敗，已還原：區塊滿了），請手動調整', true);
  // 沒文章 ID → 不搬
  const b = await run({ sched: [{ ...sched[0], aid: undefined }] }, '已改時間');
  assert.equal(b.api.rdMoves, undefined);
});

// 改時間列在各種窄欄都要一行：手機、外掛側邊欄、桌面寬版右欄（預設寬與拖到最窄 280px）、桌面彈窗版的橫條與卡片
for (const v of [
  { name: '360', width: 360 }, { name: '390', width: 390 }, { name: '360-side', width: 360, side: true }, { name: '330-side', width: 330, side: true },
  { name: '1440-wide', width: 1440 }, { name: '1920-wide', width: 1920 }, { name: '1440-wide-min', width: 1440, colR: 280 },
  { name: '1280-list', width: 1280, noWide: true }, { name: '1280-card', width: 1280, noWide: true, card: true }, { name: '900-card', width: 900, noWide: true, card: true },
]) test(`改時間 ${v.name}：日期、時間與確認鈕同一列，送出中也不跳行`, async () => {
  const { page, errors } = await newPage('admin', { width: v.width, height: 900 }, { noWide: v.noWide });
  if (v.side) await page.route('**/tools/fbpost/index.html', async (r) => {
    const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
  });
  if (v.colR) await page.addInitScript((r) => localStorage.setItem('tbx.fbpost.colw', JSON.stringify({ r })), v.colR);
  let release; const held = new Promise((ok) => { release = ok; });
  await page.route(API_BASE + '/fb/posts/*/reschedule', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    await held; return r.fulfill({ headers: CORS, json: { ok: true, data: {} } });
  });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li .act-time');
  if (v.card) await page.evaluate(() => { document.getElementById('listCard').dataset.view = 'card'; });
  await page.click('#schedList li .act-time');
  await page.evaluate(() => document.fonts.ready);   // 網頁字型換上前後字寬不同，等定案再量
  const measure = () => page.$eval('#schedList li .edit:not([hidden])', (ed) => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { mid: r.top + r.height / 2, h: r.height, l: r.left, r: r.right, w: r.width }; };
    const [d, t, b] = ed.querySelectorAll('.ed-date, .ed-time, .btn');
    const fits = (i) => { const c = document.createElement('canvas').getContext('2d'), s = getComputedStyle(i); c.font = `${s.fontSize} ${s.fontFamily}`; return i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - c.measureText(i.value).width; };
    return { d: box(d), t: box(t), b: box(b), edit: box(ed), spareD: fits(d), spareT: fits(t), btnCut: b.scrollWidth - b.clientWidth, li: box(ed.closest('li')) };
  });
  const oneLine = (m, label) => {
    const info = `${label} ${JSON.stringify(m)}`;
    assert.ok(Math.abs(m.d.mid - m.t.mid) <= 3 && Math.abs(m.b.mid - m.t.mid) <= 3 && m.b.l >= m.t.r - 1, '三者同一列：' + info);
    assert.ok(m.b.r <= m.li.r + 0.5, '不超出卡片：' + info);
    assert.ok(m.spareD >= 0 && m.spareT >= 0 && m.btnCut <= 0, '文字完整不被切：' + info);
    assert.ok(Math.abs(m.d.h - m.t.h) <= 1, '日期與時間同高：' + info);
  };
  const shot = async (state) => { if (SHOT) await page.locator('#schedList li').first().screenshot({ path: path.join(SHOT, `fbpost-resched-${v.name}-${state}.png`) }); };
  const before = await measure(); await shot('open'); oneLine(before, '展開');
  await page.click('#schedList li >> text=確認改時間');
  await page.waitForSelector('#schedList li .edit .btn.fx-busy');
  const busy = await measure(); await shot('busy'); oneLine(busy, '送出中');
  assert.ok(Math.abs(busy.d.mid - before.d.mid) <= 1 && Math.abs(busy.d.w - before.d.w) <= 1 && Math.abs(busy.edit.h - before.edit.h) <= 1, '切換時不跳動：' + JSON.stringify([before, busy]));
  release();
  assert.deepEqual(errors, []);
  await page.close();
});
test('U7：換粉專自動讀一次、切回不重查；改時間、取消成功只更新該列、不重查', async () => {
  const { page, errors, fbCalls, api } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForSelector('#schedList li');   // 進入自動讀第一個粉專
  const n0 = fbCalls.filter((c) => c === '/fb/scheduled').length;
  assert.equal(n0, 1, '進入自動讀一次');
  await page.selectOption('#schedPage', '222');
  await page.waitForSelector('#schedList li');
  assert.equal(fbCalls.filter((c) => c === '/fb/scheduled').length, n0 + 1, '換粉專自動讀一次');
  await page.selectOption('#schedPage', '111');
  await page.waitForSelector('#schedList li');
  await page.selectOption('#schedPage', '222');
  await page.waitForTimeout(200);
  assert.equal(fbCalls.filter((c) => c === '/fb/scheduled').length, n0 + 1, '切回讀過的粉專不重查');
  await page.click('#schedReload');
  await page.waitForTimeout(300);
  assert.equal(fbCalls.filter((c) => c === '/fb/scheduled').length, n0 + 2, '按刷新才重查');
  const n1 = fbCalls.filter((c) => c === '/fb/scheduled').length;
  const before = await page.getAttribute('#schedList li', 'data-at');
  await page.click('#schedList li >> text=改時間');
  const later = new Date(Date.now() + 5 * 3600 * 1000), z = (x) => String(x).padStart(2, '0');
  await page.fill('#schedList li .ed-date', `${later.getFullYear()}-${z(later.getMonth() + 1)}-${z(later.getDate())}`);
  await page.fill('#schedList li .ed-time', `${z(later.getHours())}:${z(later.getMinutes())}`);
  await page.click('#schedList li >> text=確認改時間');
  await page.waitForFunction((b) => document.querySelector('#schedList li').dataset.at !== b, before);
  assert.equal(api.reschedules.length, 1);
  assert.equal(fbCalls.filter((c) => c === '/fb/scheduled').length, n1, '改時間不重查');
  page.once('dialog', (d) => d.accept());
  await page.click('#schedList li .acts >> text=刪除');
  await page.click('#tbxCfYes');
  await page.waitForFunction(() => !document.querySelector('#schedList li'));
  assert.equal(fbCalls.filter((c) => c === '/fb/scheduled').length, n1, '取消不重查');
  assert.deepEqual(errors, []);
  await page.close();
});

test('U8：1280×720 預覽、貼圖按鈕、底列都在視窗內', async () => {
  const { page } = await newPage('admin', { width: 1280, height: 720 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  for (const sel of ['#cv', '#fxBtn', '#pages .chip', '#clearBtn', '#sendBtn']) {
    const box = await page.locator(sel).first().boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 720.5, sel + ' 在畫面內');
  }
  await page.close();
});

test('送出提示不佔位：平常隱藏，游標移到送出鈕才浮出；被擋原因同樣只在游標移上時顯示', async () => {
  const { page, errors } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  const foot = async () => (await page.locator('.post-foot').boundingBox()).height;
  const h0 = await foot();
  assert.match(await page.textContent('#sendErr'), /請先勾選要發的粉專/);
  assert.equal(await page.locator('#sendErr').evaluate((e) => getComputedStyle(e).visibility), 'hidden', '平常隱藏');
  await page.hover('#sendWrap');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#sendErr').evaluate((e) => getComputedStyle(e).visibility), 'visible', '游標移上顯示');
  assert.equal(await page.locator('#sendErr').evaluate((e) => getComputedStyle(e).position), 'absolute');
  await page.mouse.move(5, 5);
  await page.fill('#msg', 'm');
  await page.click(chip(111) + ' .chip-l');
  await withPhoto(page);
  await page.click('#sendBtn');
  assert.match(await page.textContent('#sendErr'), /請貼上文章網址/);
  assert.equal(await foot(), h0, '提示不撐高底列');
  await page.mouse.move(5, 5); await page.waitForTimeout(200);
  assert.equal(await page.locator('#sendErr').evaluate((e) => getComputedStyle(e).visibility), 'hidden');
  assert.deepEqual(errors, []);
  await page.close();
});

test('電腦版新增發文：左邊預覽固定，只有右邊捲動', async () => {
  const { page, errors } = await newPage('admin', { width: 1280, height: 720 }, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#msg', Array.from({ length: 40 }, (_, i) => '第 ' + i + ' 行').join('\n'));   // 標題框拿掉後右邊變短，用長內文撐出捲動
  const st = await page.evaluate(() => {
    const body = document.querySelector('.post-body'), left = document.querySelector('.compose > .left'), right = document.querySelector('.compose > .right');
    return { body: getComputedStyle(body).overflowY, left: getComputedStyle(left).overflowY, right: getComputedStyle(right).overflowY, rScroll: right.scrollHeight > right.clientHeight };
  });
  assert.equal(st.body, 'hidden');
  assert.equal(st.right, 'auto');
  assert.ok(st.rScroll, '右邊內容超出可捲');
  const y0 = (await page.locator('#cvWrap').boundingBox()).y;
  await page.locator('.compose > .right').evaluate((e) => { e.scrollTop = 400; });
  assert.equal((await page.locator('#cvWrap').boundingBox()).y, y0, '右邊捲動時預覽不動');
  assert.deepEqual(errors, []);
  await page.close();
});

test('已排程查詢中顯示 3 列骨架，讀完換成結果', async () => {
  const { page, errors } = await newPage('admin');
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route(API_BASE + '/fb/scheduled**', async (r) => { await gate; await r.fallback(); });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedReload');
  await page.click('#schedReload');
  await page.waitForSelector('#schedList li.sk-row');
  assert.equal(await page.locator('#schedList li.sk-row').count(), 3);
  release();
  await page.waitForSelector('#schedList li:not(.sk-row)');
  assert.equal(await page.locator('#schedList li.sk-row').count(), 0);
  assert.equal(await page.locator('#schedList li').count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('公司密碼登入（fb_need_staff）：顯示請用員工編號登入與按鈕，按下通知外殼', async () => {
  const { page, errors } = await newPage('needStaff', { width: 1280, height: 700 });
  await page.addInitScript(() => { window.__logins = 0; });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#needStaff:not([hidden])');
  assert.match(await page.textContent('#needStaff'), /排程發布需要用員工編號登入/);
  assert.equal(await page.locator('#fbpostApp').isVisible(), false);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-need-staff.png') });
  assert.equal(await page.textContent('#needStaffBtn'), '用員工編號登入');
  assert.deepEqual(errors, []);
  await page.close();
});

test('只有 view 權限：看不到新增發文、改時間、刪除；標題列顯示姓名與權限組', async () => {
  const t = await newPage('companyOpen', { width: 1280, height: 700 }, { me: { admin: false, id: 'A1', name: '王小明', group: '唯讀組', perms: ['view'], mode: 'company' } });
  await t.page.goto(srv.url + 'tools/fbpost/index.html');
  await t.page.waitForSelector('#fbpostApp:not([hidden])');
  await t.page.waitForFunction(() => document.getElementById('whoAmI') && !document.getElementById('whoAmI').hidden);
  assert.equal(await t.page.textContent('#whoAmI'), '王小明．唯讀組');   // 在「● 已連線」小視窗裡
  assert.equal(await t.page.isVisible('#newBtn'), false);
  await t.page.click('#schedReload');
  await t.page.waitForSelector('#schedList li');
  assert.equal(await t.page.locator('#schedList li .act-time:visible').count(), 0);
  assert.equal(await t.page.locator('#schedList li .btn-del:visible').count(), 0);
  await t.page.click('#tabs [data-tab=pub]');
  await t.page.click('#pubReload');
  await t.page.waitForSelector('#pubList li');
  assert.equal(await t.page.locator('#pubList li .btn-del:visible').count(), 0);
  await t.page.click('#tabs [data-tab=sched]');
  if (SHOT) await t.page.screenshot({ path: path.join(SHOT, 'fbpost-view-only.png') });
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('沒有 view 權限：列表區隱藏並提示；讀不到 /fb/me 視為全權限', async () => {
  const a = await newPage('companyOpen', { width: 1280, height: 700 }, { me: { admin: false, id: 'A2', name: '乙', group: '只發文', perms: ['post'], mode: 'company' } });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#noView:not([hidden])');
  assert.equal(await a.page.isVisible('#listCard'), false);
  // 沒有列表權限但有發文權限：彈窗版看得到「＋ 新增發文」；寬版新增發文常駐中欄
  assert.equal(await a.page.isVisible(await a.page.evaluate(() => document.documentElement.classList.contains('wide')) ? '#postDlg' : '#newBtn'), true);
  await a.page.close();
  const b = await newPage('companyOpen', { width: 1280, height: 700 });   // /fb/me 404
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.waitForSelector('#fbpostApp:not([hidden])');
  await b.page.waitForTimeout(300);
  // 寬版（滿版三欄）新增發文常駐，沒有「＋ 新增發文」按鈕
  assert.equal(await b.page.isVisible(await b.page.evaluate(() => document.documentElement.classList.contains('wide')) ? '#postDlg' : '#newBtn'), true);
  assert.equal(await b.page.isVisible('#listCard'), true);
  await b.page.close();
});

test('管理員：臉書權杖快到期／失效時頂端顯示提醒；沒有提醒時不顯示', async () => {
  const a = await newPage('admin', { width: 1280, height: 700 }, { me: { admin: true, perms: [], mode: 'admin', tokenWarn: { level: 'bad', text: '發文時遇到臉書權杖失效，請到管理頁「臉書連線」檢查並換新權杖。' } } });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#tokWarn:not([hidden])');
  assert.match(await a.page.textContent('#tokWarn'), /權杖失效/);
  assert.equal(await a.page.getAttribute('#tokWarn', 'class'), 'tok-warn bad');
  if (SHOT) await a.page.screenshot({ path: SHOT + '/fbpost-tokwarn.png' });
  await a.page.close();
  const b = await newPage('admin', { width: 1280, height: 700 }, { me: { admin: true, perms: [], mode: 'admin', tokenWarn: null } });
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.waitForSelector('#fbpostApp:not([hidden])');
  await b.page.waitForTimeout(300);
  assert.equal(await b.page.isVisible('#tokWarn'), false);
  await b.page.close();
});

test('防重複：同一則再送沿用 sendId；結果不明先確認，確定才帶 retry；換網址換新 sendId', async () => {
  const field = (body, k) => { const m = new RegExp('name="' + k + '"\\r\\n\\r\\n([^\\r]*)\\r\\n').exec(body); return m ? m[1] : null; };
  let n = 0;
  const { page, api } = await newPage('admin', undefined, { post: (targets) => {
    n++;
    return { results: targets.map((t) => (t.page === '111'
      ? (n === 1 ? { page: '111', ok: true, postId: '111_9', scheduled: false, comment: 'done' } : { page: '111', ok: true, dup: true, postId: '111_9', scheduled: false, comment: 'none' })
      : (n < 3 ? { page: t.page, ok: false, unknown: true, scheduled: false, comment: 'none', error: '連不上臉書' } : { page: t.page, ok: true, postId: t.page + '_1', scheduled: false, comment: 'done' }))) };
  } });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await pasteImage(page, fakeAsset());
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  await page.fill('#msg', 'm');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(333) + ' .chip-l');
  await sendAndWait(page);
  assert.match(await queueText(page), /國際：待確認（連不上臉書）：可能已經發出/);
  const sid = field(api.posts[0], 'sendId');
  assert.match(sid, /^[A-Za-z0-9-]{8,64}$/);
  assert.equal(field(api.posts[0], 'retry'), null);
  // 重新編輯：沿用 sendId；再送先問，返回＝不送
  await toggleBgq(page);
  await page.click('#bgqList .bgq-acts .btn-secondary');
  await page.waitForSelector('#restoreBar:not([hidden])');
  assert.equal(await page.textContent('#restoreMsg'), '國際粉專發布失敗（結果不明），按送出只重送國際・新聞已成功');
  await page.click('#sendBtn');
  await page.waitForSelector('#tbxConfirm[open]');
  assert.match(await page.textContent('#tbxCfMsg'), /^國際 上次送出時沒有收到臉書的結果/);
  await page.click('#tbxCfNo');
  await page.waitForTimeout(200);
  assert.equal(api.posts.length, 1);
  // 確定＝同 sendId＋retry，只送失敗的國際
  await page.click('#sendBtn');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfYes');
  for (let i = 0; i < 100 && api.posts.length < 2; i++) await page.waitForTimeout(50);
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0');
  assert.equal(await page.locator('#bgqList li, #bgqBtn').count() >= 1, true);
  assert.equal((await queueText(page)).match(/國際：待確認/g).length, 1, '重新編輯後送出取代原本那則，不會多一筆');
  assert.equal(field(api.posts[1], 'sendId'), sid);
  assert.equal(field(api.posts[1], 'retry'), '["333"]');
  assert.deepEqual(JSON.parse(field(api.posts[1], 'targets')).map((t) => t.page), ['333']);
  // 還是待確認：清單「再試一次」也先問，確定才送（同 sendId）
  await toggleBgq(page);
  await page.click('#bgqList .bgq-acts .btn-primary');
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfYes');
  await page.waitForFunction(() => document.getElementById('bgqBtn').classList.contains('is-ok'));
  assert.equal(field(api.posts[2], 'sendId'), sid);
  assert.equal(field(api.posts[2], 'retry'), '["333"]');
  assert.match(await page.textContent('#bgqList'), /新聞：發布成功/, '先前成功的結果保留');
  await toggleBgq(page);
  await page.waitForFunction(() => !document.getElementById('sendBtn').classList.contains('fx-ok'), null, { timeout: 3000 });
  // 新的一則：換 sendId、不再問待確認
  await pasteImage(page, fakeAsset());
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  await page.fill('#msg', 'm');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/2');
  await page.click(chip(333) + ' .chip-l');
  await sendAndWait(page);
  assert.equal(api.posts.length, 4);
  assert.notEqual(field(api.posts[3], 'sendId'), sid);
  assert.equal(field(api.posts[3], 'retry'), null);
  await page.close();
});

test('外掛側邊欄（is-side，360px）：按鈕縮小、RD 開關與 SLUG 同列、文章網址在預覽上面且聚焦', async () => {
  const { page, errors } = await newPage('admin', { width: 360, height: 760 });
  // 真的側邊欄在頁面載入時就由 ancestorOrigins 標成 is-side；載入後才加會跟模組初始化搶先後，模式列偶爾沒搬走
  await page.addInitScript(() => document.addEventListener('readystatechange', () => document.documentElement.classList.add('is-side'), { once: true }));
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  const h = (sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().height));
  assert.equal(await h('#dlgClose'), 32);
  assert.equal(await h('#modeSeg button'), 32);
  assert.equal(await h('#fxBtn'), 32);
  assert.equal(await h('#link'), 40);
  assert.equal(await h('#pages .chip'), 36);
  assert.equal(await h('#rdSlug'), 36);
  assert.equal(await h('#sendBtn'), 40);
  assert.equal(await h('#clearBtn'), 40);
  const sw = await page.$eval('.rd-switch .track', (e) => e.getBoundingClientRect());
  const slug = await page.$eval('#rdSlug', (e) => e.getBoundingClientRect());
  assert.ok(Math.abs((sw.top + sw.height / 2) - (slug.top + slug.height / 2)) < 4 && slug.left > sw.right, 'RD 開關在左、SLUG 在右同一列');
  assert.equal(await page.$eval('.link-box', (e) => { const c = document.querySelector('.compose'); return e.parentElement === c.parentElement && !!(e.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); }), true, '網址在預覽上面（中間可有圖片／套版切換列）');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'link');
  assert.equal(await overflow(page), 0);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'side-360.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

test('網頁版：窄版網址是底部輸入卡片（在 .post 底下、不在漸層遮罩欄位），電腦版回右欄最上面；按鈕維持原尺寸', async () => {
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  assert.equal(await page.$eval('.link-box', (e) => e.parentElement.classList.contains('right') && !e.previousElementSibling), true);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(() => document.querySelector('.link-box').parentElement.id === 'tab-new');
  await page.click('#mNext');
  assert.ok(await page.$eval('#pages .chip', (e) => Math.round(e.getBoundingClientRect().height)) >= 44, '網頁版手機膠囊 ≥44');
  await page.click('#mBack');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(() => document.querySelector('.link-box').parentElement.classList.contains('right'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄：「＋ 新增發文」在已排程／已發佈右邊同一列；不能檢視時放回標題列；網頁版不搬', async () => {
  const side = async (me) => {
    const t = await newPage(me ? 'companyOpen' : 'admin', { width: 360, height: 760 }, me ? { me } : {});
    await t.page.route('**/tools/fbpost/index.html', async (r) => {   // 模擬被外掛嵌入：一開始就是 is-side
      const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
    });
    await t.page.goto(srv.url + 'tools/fbpost/index.html');
    await t.page.waitForSelector('#fbpostApp:not([hidden])');
    return t;
  };
  const a = await side();
  await a.page.waitForTimeout(300);
  assert.equal(await a.page.$eval('#newBtn', (e) => e.parentElement.id), 'tabsRow');
  const tabs = await a.page.$eval('#tabs', (e) => e.getBoundingClientRect()), nb = await a.page.$eval('#newBtn', (e) => e.getBoundingClientRect());
  assert.ok(nb.left > tabs.right && Math.abs((nb.top + nb.height / 2) - (tabs.top + tabs.height / 2)) < 4, '在分頁右邊同一列');
  assert.equal(Math.round(nb.height), Math.round(tabs.height), '和分頁外框同高');
  assert.equal(await overflow(a.page), 0);
  if (SHOT) await a.page.screenshot({ path: path.join(SHOT, 'side-list.png') });
  await openNew(a.page);
  await a.page.waitForSelector('#postDlg:not([hidden])');
  assert.deepEqual(a.errors, []);
  await a.page.close();
  const b = await side({ admin: false, id: 'A2', name: '乙', group: '只發文', perms: ['post'], mode: 'company' });
  await b.page.waitForFunction(() => document.getElementById('fbpostApp').classList.contains('no-view'));
  await b.page.waitForFunction(() => document.getElementById('newBtn').parentElement.classList.contains('fp-head'));
  assert.equal(await b.page.isVisible('#newBtn'), true, '不能檢視時新增發文仍看得到');
  await b.page.close();
  const c = await newPage('admin');
  await c.page.goto(srv.url + 'tools/fbpost/index.html');
  await c.page.waitForSelector('#fbpostApp:not([hidden])');
  assert.equal(await c.page.$eval('#newBtn', (e) => e.parentElement.classList.contains('fp-head')), true, '網頁版不搬');
  await c.page.close();
});

test('開啟時先顯示骨架、不閃「功能停用」；能用換成內容，不能用才顯示停用（fbpost）', async () => {
  for (const mode of ['admin', 'denied']) {
    const { page, errors } = await newPage(mode);
    let release; const gate = new Promise((r) => { release = r; });
    await page.route(API_BASE + '/auth/status', async (r) => { await gate; return r.fallback(); });   // 後端慢：先擋住
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#bootSk .sk');
    await page.waitForTimeout(300);
    assert.equal(await page.isVisible('#bootSk'), true, '先看到骨架');
    assert.equal(await page.isVisible('#offMain'), false, '不閃停用畫面');
    assert.equal(await page.isVisible('#fbpostApp'), false);
    if (mode === 'admin' && SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-boot.png') });
    release();
    if (mode === 'admin') await page.waitForSelector('#fbpostApp:not([hidden])');
    else await page.waitForSelector('#offMain:not([hidden])');
    assert.equal(await page.isVisible('#bootSk'), false, '載完收掉骨架');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('值班粉專：班段第一次開啟要先選（不能略過），選好的在新增發文、清空後自動勾選', async () => {
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 }, { duty: false });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#dutyDlg[open]');
  assert.equal(await page.isHidden('#dutyCancel'), true, '第一次不能取消');
  assert.match(await page.textContent('#dutyShift'), /^(早班|晚班)/);
  assert.equal(await page.isDisabled('#dutyOk'), true, '至少選 1 個');
  if (SHOT) { await page.check('#dutyList input[value="111"]'); await page.screenshot({ path: path.join(SHOT, 'fbpost-duty.png') }); await page.uncheck('#dutyList input[value="111"]'); }
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#dutyDlg'), true, 'Esc 關不掉');
  await page.check('#dutyList input[value="111"]');
  await page.check('#dutyList input[value="333"]');
  await page.click('#dutyOk');
  assert.equal(await page.isVisible('#dutyDlg'), false);
  assert.equal(await page.textContent('#dutyBtn'), '值班：新聞、國際');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tbx.fbpost.duty')));
  assert.deepEqual(saved.pages, ['111', '333']);
  await openPost(page);
  const on = () => page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page));
  assert.deepEqual(await on(), ['111', '333']);
  // 手動改勾選後清空：回到值班粉專
  await page.click(chip(111) + ' .chip-l');
  await page.click(chip(222) + ' .chip-l');
  await page.click('#clearBtn');
  await page.click('#tbxCfYes');
  assert.deepEqual(await on(), ['111', '333']);
  // 從按鈕改值班（可以取消）；已有勾選時不蓋掉
  await closeNew(page);
  await page.click('#dutyBtn');
  assert.equal(await page.isVisible('#dutyCancel'), true);
  await page.uncheck('#dutyList input[value="333"]');
  await page.click('#dutyOk');
  assert.equal(await page.textContent('#dutyBtn'), '值班：新聞');
  await openNew(page);
  assert.deepEqual(await on(), ['111', '333'], '正在編輯的勾選不被改掉');
  await page.click('#clearBtn'); await page.click('#tbxCfYes');
  assert.deepEqual(await on(), ['111']);
  // 重新整理：同班段不再問
  await page.reload();
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#dutyDlg'), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('值班粉專：Threads 帳號可單獨選（不選臉書粉專也能確定），新增發文只勾 Threads；可和粉專一起選', async () => {
  const threads = [{ id: 't1', short: '新聞脆' }, { id: 't2', short: '娛樂脆' }];
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 }, { duty: false, noWide: true, threads });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#dutyDlg[open]');
  assert.deepEqual(await page.$$eval('#dutyList .duty-item', (els) => els.map((e) => e.textContent.trim())), ['新聞', '娛樂', '國際', '新聞脆', '娛樂脆']);
  assert.equal(await page.isDisabled('#dutyOk'), true, '都沒選不能確定');
  await page.check('#dutyList input[value="th:t1"]');
  assert.equal(await page.isDisabled('#dutyOk'), false, '只選 Threads 就能確定');
  await page.click('#dutyOk');
  assert.equal(await page.textContent('#dutyBtn'), '值班：新聞脆 Threads');
  assert.deepEqual((await page.evaluate(() => JSON.parse(localStorage.getItem('tbx.fbpost.duty')))).pages, ['th:t1']);
  await openPost(page);
  const on = () => page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page));
  await page.waitForSelector('#pages .chip[data-page="th:t2"]');
  assert.deepEqual(await on(), ['th:t1'], '只勾值班的 Threads');
  // 和粉專一起選
  await closeNew(page);
  await page.click('#dutyBtn');
  await page.check('#dutyList input[value="111"]');
  await page.click('#dutyOk');
  assert.equal(await page.textContent('#dutyBtn'), '值班：新聞、新聞脆 Threads');
  await openNew(page);
  await page.click('#clearBtn'); await page.click('#tbxCfYes');
  assert.deepEqual((await on()).sort(), ['111', 'th:t1']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('值班粉專：膠囊列值班排前面，改值班即時重排、勾選不變', async () => {
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['333'] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  const order = () => page.$$eval('#pages .chip', (els) => els.map((e) => e.dataset.page));
  const on = () => page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page));
  assert.deepEqual(await order(), ['333', '111', '222']);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-duty-order.png'), clip: await page.locator('#pages').boundingBox().then((b) => ({ x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16 })) });
  await page.click(chip(222) + ' .chip-l');
  await closeNew(page);
  await page.click('#dutyBtn');
  await page.check('#dutyList input[value="222"]');
  await page.uncheck('#dutyList input[value="333"]');
  await page.click('#dutyOk');
  await openNew(page);
  assert.deepEqual(await order(), ['222', '111', '333'], '值班改成娛樂：娛樂排第一，其他照原順序');
  assert.deepEqual((await on()).sort(), ['222', '333'], '正在編輯的勾選不變');
  assert.deepEqual(errors, []);
  await page.close();
});

test('值班粉專：沒有發文權限不問、不顯示按鈕', async () => {
  const { page } = await newPage('admin', { width: 1280, height: 900 }, { duty: false, me: { admin: false, perms: ['view'], name: '小明' } });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForTimeout(400);
  assert.equal(await page.isVisible('#dutyDlg'), false);
  assert.equal(await page.isHidden('#dutyBtn'), true);
  await page.close();
});

test('再發一次：送出記錄帶回網址、照片、發出時的標題與模式；沒記錄的停用；有內容先問', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const sched = [{ id: '111_9', message: '【改過的標題】', at: soon, picture: null, comment: 'none' }, { id: '111_7', message: '別人發的', at: soon + 60, picture: null, comment: 'none' }];
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  assert.deepEqual(await page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page)), ['111'], '值班粉專預勾');
  await pasteImage(page, fakeAsset([200, 30, 30]));
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await setTitle(page, '改過的標題');
  await page.fill('#msg', '貼文內容不帶回');
  await sendAndWait(page);
  await closeNew(page);
  await page.click('#schedReload');
  await page.waitForSelector('#schedList li[data-id="111_7"]');
  const r7 = '#schedList li[data-id="111_7"] .act-resend', r9 = '#schedList li[data-id="111_9"] .act-resend';
  assert.equal(await page.isDisabled(r7), true, '沒記錄的停用');
  assert.match(await page.getAttribute(r7, 'title'), /只有這台電腦/);
  assert.equal(await page.isDisabled(r9), false);
  if (SHOT) await page.locator('#listCard').screenshot({ path: path.join(SHOT, 'fbpost-resend-list.png') });
  await page.click(r9);
  await page.waitForSelector('#postDlg:not([hidden])');
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/life/1');
  assert.equal(await page.inputValue('#title'), '改過的標題');
  assert.equal(await page.inputValue('#msg'), '', '貼文內容不帶回');
  await page.waitForSelector('#cvEmpty', { state: 'hidden' });
  const px = await page.evaluate(() => Array.from(document.getElementById('cv').getContext('2d').getImageData(540, 300, 1, 1).data));
  assert.ok(px[0] > 150 && px[1] < 90, '照片帶回：' + px);
  assert.deepEqual(await page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page)), ['111']);
  assert.match(await page.textContent('#pullHint'), /已帶回上次送出的網址、標題、照片/);
  // 已有內容：先問，按返回不動
  await setTitle(page, '正在編輯');
  await closeNew(page);
  await page.click(r9);
  await page.waitForSelector('#tbxConfirm[open]');
  await page.click('#tbxCfNo');
  assert.equal(await page.inputValue('#title'), '正在編輯');
  // 再送一次是新的一則（不同 sendId）
  await page.click(r9); await page.waitForSelector('#tbxConfirm[open]'); await page.click('#tbxCfYes');
  await page.waitForSelector('#postDlg:not([hidden])');
  await page.fill('#msg', '第二次');
  await sendAndWait(page);
  const sid = (b) => /name="sendId"\r\n\r\n([^\r]*)\r\n/.exec(b)[1];
  assert.notEqual(sid(api.posts[0]), sid(api.posts[1]));
  assert.deepEqual(errors, []);
  await page.close();
});

test('列表類型：後端 kind＝video 顯示影片（有縮圖也不算相片）；沒有 kind 照舊看縮圖', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200, pic = 'data:image/png;base64,' + fakeAsset().toString('base64');
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched: [
    { id: '111_1', message: '影片', at: soon, picture: pic, kind: 'video', comment: 'none' },
    { id: '111_2', message: '相片', at: soon + 60, picture: pic, kind: 'photo', comment: 'none' },
    { id: '111_3', message: '文字', at: soon + 120, picture: null, kind: 'text', comment: 'none' },
    { id: '111_4', message: '舊後端', at: soon + 180, picture: pic, comment: 'none' }
  ] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => document.querySelectorAll('#schedList li .kind').length === 4);
  const k = await page.$$eval('#schedList li .kind', (els) => els.map((e) => e.textContent.split('．')[0]));
  assert.deepEqual(k, ['影片', '相片', '文字', '相片']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('列表類型篩選：全部／文字／相片／影片／Reels，只篩不重查、記住選擇；Reels 標籤', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const { page, errors, fbCalls } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched: [
    { id: '111_1', message: '影片', at: soon, picture: null, kind: 'video', comment: 'none' },
    { id: '111_2', message: 'Reels', at: soon + 60, picture: null, kind: 'reel', comment: 'none' },
    { id: '111_3', message: '文字', at: soon + 120, picture: null, kind: 'text', comment: 'none' },
    { id: '111_4', message: '相片', at: soon + 180, picture: null, kind: 'photo', comment: 'none' }
  ] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => document.querySelectorAll('#schedList li .kind').length === 4);
  assert.equal(await page.textContent('#schedList li[data-id="111_2"] .kind').then((t) => t.split('．')[0]), 'Reels');
  const nList = () => fbCalls.filter((x) => x === '/fb/scheduled' || x === '/fb/published').length;
  const calls = nList();
  const ids = () => page.$$eval('#schedList li[data-id]', (els) => els.map((e) => e.dataset.id));
  await page.selectOption('#schedKind', 'reel');
  assert.deepEqual(await ids(), ['111_2']);
  await page.selectOption('#schedKind', 'video');
  assert.deepEqual(await ids(), ['111_1']);
  assert.equal(nList(), calls);   // 不重查
  await page.click('#tabs [data-tab=pub]');   // 已發佈切過來才讀
  await page.waitForSelector('#pubList li[data-id]');
  const callsPub = nList();
  await page.selectOption('#pubKind', 'photo');
  assert.match(await page.textContent('#pubHint'), /沒有這個類型/);
  assert.equal(nList(), callsPub);   // 不重查
  await page.reload();
  await page.waitForSelector('#schedList li[data-id]');
  assert.equal(await page.inputValue('#schedKind'), 'video');
  assert.deepEqual(await ids(), ['111_1']);
  assert.equal(await page.inputValue('#pubKind'), 'photo');
  assert.deepEqual(errors, []);
  await page.close();
});

test('探測限台灣：只有系統管理者在影片／Reels 列看得到；確認後送出並顯示結果', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const sched = [
    { id: '111_1', message: '影片', at: soon, picture: null, kind: 'video', comment: 'none' },
    { id: '111_2', message: 'Reels', at: soon + 60, picture: null, kind: 'reel', comment: 'none' },
    { id: '111_3', message: '文字', at: soon + 120, picture: null, kind: 'text', comment: 'none' }
  ];
  const geo = { videoId: '777', steps: { find: { ok: true, data: {} }, before: { ok: true, data: { id: '777' } }, set: { ok: false, error: { code: 100, message: '參數不正確' } }, after: { ok: true, data: { id: '777' } } } };
  const a = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched, geo, me: { admin: true, perms: [], name: '管理員' } });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#schedList li[data-id="111_1"] .act-geo');
  assert.equal(await a.page.$$eval('#schedList .act-geo', (els) => els.length), 2);
  await a.page.click('#schedList li[data-id="111_2"] .act-geo');
  await a.page.waitForSelector('#tbxConfirm[open]');
  await a.page.click('#tbxCfYes');
  await a.page.waitForFunction(() => /探測結果/.test(document.querySelector('#tbxCfTitle').textContent) && document.querySelector('#tbxConfirm').open);
  assert.match(await a.page.textContent('#tbxCfMsg'), /臉書不接受[\s\S]*臉書碼 100/);
  assert.deepEqual(a.api.geo, [{ page: '111', postId: '111_2' }]);
  await a.page.click('#tbxCfNo');
  assert.deepEqual(a.errors, []);
  await a.page.close();
  const b = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched, me: { admin: false, perms: ['view', 'post', 'edit', 'delete'], name: '乙' } });
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.waitForSelector('#schedList li[data-id="111_1"] .acts');
  assert.equal(await b.page.$$eval('#schedList .act-geo', (els) => els.length), 0);
  await b.page.close();
});

test('再發一次：純文字帶回模式與標題框', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const { page } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched: [{ id: '111_9', message: 'x', at: soon, picture: null, comment: 'none' }] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await setTitle(page, '純文字標題');
  await sendAndWait(page);
  await page.click('#modeSeg [data-mode=image]');
  await closeNew(page);
  await page.click('#schedReload');
  await page.click('#schedList li[data-id="111_9"] .act-resend');
  await page.waitForSelector('#postDlg:not([hidden])');
  assert.equal(await page.getAttribute('#modeSeg [data-mode=text]', 'aria-pressed'), 'true');
  assert.equal(await page.isHidden('#msg'), true);
  assert.equal(await page.inputValue('#title'), '純文字標題');
  if (SHOT) await page.locator('.post-body, #postDlg .dlg-box, #postDlg').first().screenshot({ path: path.join(SHOT, 'fbpost-text-mode.png') });
  await page.close();
});

test('再發一次：純色底色帶回時色塊亮起；值班視窗開著按 Esc 不會關掉新增發文', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const { page } = await newPage('admin', { width: 1280, height: 900 }, { duty: ['111'], sched: [{ id: '111_9', message: 'x', at: soon, picture: null, comment: 'none' }] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=color]');
  const colors = await page.$$eval('#swatches [data-color]', (b) => b.map((x) => x.dataset.color));
  const pick = colors[colors.length - 1];
  await page.click(`#swatches [data-color="${pick}"]`);
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await setTitle(page, '純色標題');
  await sendAndWait(page);
  await page.click('#modeSeg [data-mode=image]');
  await closeNew(page);
  await page.click('#schedReload');
  await page.click('#schedList li[data-id="111_9"] .act-resend');
  await page.waitForSelector('#postDlg:not([hidden])');
  assert.equal(await page.getAttribute(`#swatches [data-color="${pick}"]`, 'aria-pressed'), 'true');
  // 值班視窗（手動開）開著按 Esc：只關值班視窗，新增發文留著
  await page.evaluate(() => document.getElementById('dutyDlg').showModal());
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#postDlg'), true);
  await page.close();
});

test('已排程只顯示晚於現在的貼文：已過時間的不列，沒有時間的照列', async () => {
  const now = Math.floor(Date.now() / 1000);
  const { page, errors } = await newPage('admin', undefined, { sched: [
    { id: '111_1', message: '過去', at: now - 600, comment: 'none' },
    { id: '111_2', message: '未來', at: now + 7200, comment: 'none' },
    { id: '111_3', message: '沒時間', comment: 'none' },
  ] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.click('#schedReload');
  await page.waitForFunction(() => /共 2 則/.test(document.getElementById('schedHint').textContent));
  const txt = await page.textContent('#schedList');
  assert.ok(!txt.includes('過去'), '過去的排程不顯示');
  assert.ok(txt.includes('未來') && txt.includes('沒時間'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('選套版沒照片：送出鈕停用並說明原因；改純文字就能送', async () => {
  const { page } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await setTitle(page, '標題');
  await page.click(chip(111) + ' .chip-l');
  assert.equal(await page.locator('#sendBtn').isDisabled(), true);
  assert.equal(await page.textContent('#sendErr'), '照片套圖需要照片，請貼上或選一張照片，或改用純文字');
  await page.click('#modeSeg [data-mode=text]');
  assert.equal(await page.locator('#sendBtn').isDisabled(), false);
  assert.equal(await page.textContent('#sendErr'), '');
  await page.click('#modeSeg [data-mode=image]');
  await withPhoto(page);
  assert.equal(await page.locator('#sendBtn').isDisabled(), false, '有照片就能送');
  await page.close();
});

// ===== 留言失敗提醒（2026-11-22）=====
const ALERT_PUB = [
  { id: '111_5', message: '留言失敗的貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/5', comment: { status: 'failed', alert: true, failed: true, seq: 1, error: '(#32) page rate limit' } },
  { id: '111_6', message: '重試中的貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/6', comment: { status: 'pending', alert: true, failed: false, seq: 2, error: 'temporary' } },
  { id: '111_8', message: '正常的貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/8', comment: 'done' }
];
test('留言失敗：紅字＋「重新留言」；按下送出 postId／page，改成重新留言中、按鈕消失；正常的沒有按鈕', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { pub: ALERT_PUB });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.click('[data-tab=pub]');
  await page.click('#pubReload');
  await page.waitForFunction(() => /共 3 則/.test(document.getElementById('pubHint').textContent));
  const rows = page.locator('#pubList > li');
  assert.match(await rows.nth(0).locator('.cm').textContent(), /^第 1 則失敗：\(#32\) page rate limit$/);
  assert.match(await rows.nth(1).locator('.cm').textContent(), /^第 2 則重試：temporary$/);
  const red = await rows.nth(0).locator('.cm').evaluate((el) => getComputedStyle(el).color);
  assert.equal(red, 'rgb(217, 45, 32)');
  assert.equal(await rows.nth(0).locator('.act-retry').count(), 1);
  assert.equal(await rows.nth(1).locator('.act-retry').count(), 1);
  assert.equal(await rows.nth(2).locator('.act-retry').count(), 0);
  assert.doesNotMatch(await rows.nth(2).locator('.cm').evaluate((el) => el.className), /cm-bad/);
  await rows.nth(0).locator('.act-retry').click();
  await page.waitForFunction(() => /重新留言中/.test(document.querySelector('#pubList > li .cm').textContent));
  assert.deepEqual(api.retries, [{ postId: '111_5', page: '111' }]);
  assert.equal(await rows.nth(0).locator('.act-retry').count(), 0);
  assert.doesNotMatch(await rows.nth(0).locator('.cm').evaluate((el) => el.className), /cm-bad/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('留言失敗：重新留言失敗顯示原因、按鈕可再按；沒有發文權限看不到按鈕', async () => {
  const a = await newPage('admin', undefined, { pub: ALERT_PUB, retryFail: true });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#fbpostApp:not([hidden])');
  await a.page.click('[data-tab=pub]'); await a.page.click('#pubReload');
  await a.page.waitForFunction(() => /共 3 則/.test(document.getElementById('pubHint').textContent));
  await a.page.locator('#pubList > li').nth(0).locator('.act-retry').click();
  await a.page.waitForFunction(() => /沒有失敗的留言/.test(document.getElementById('pubHint').textContent));
  assert.equal(await a.page.locator('#pubList > li').nth(0).locator('.act-retry').isEnabled(), true);
  await a.page.close();
  const b = await newPage('admin', undefined, { pub: ALERT_PUB, me: { admin: false, perms: ['view'], name: '小明', group: '檢視' } });
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.waitForSelector('#fbpostApp:not([hidden])');
  await b.page.waitForSelector('#fbpostApp.no-post');
  await b.page.click('[data-tab=pub]'); await b.page.click('#pubReload');
  await b.page.waitForFunction(() => /共 3 則/.test(document.getElementById('pubHint').textContent));
  assert.equal(await b.page.locator('#pubList .act-retry').first().isVisible(), false);
  await b.page.close();
});

test('已排程、已發佈每 10 分鐘自動刷新；不到 10 分鐘不查；分頁在背景時不查', async () => {
  const { page, fbCalls } = await newPage('admin');
  await page.clock.install();
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  const n = () => fbCalls.filter((p) => p === '/fb/scheduled').length;
  const m = () => fbCalls.filter((p) => p === '/fb/published').length;
  await page.waitForFunction(() => /共 1 則/.test(document.getElementById('schedHint').textContent));
  assert.equal(m(), 0, '已發佈沒切過去不讀');
  await page.click('#tabs [data-tab=pub]');
  await page.waitForFunction(() => /共 \d+ 則/.test(document.getElementById('pubHint').textContent));
  await page.click('#tabs [data-tab=sched]');
  assert.equal(n(), 1, '開頁自動讀一次');
  const p0 = m();
  await page.clock.fastForward('09:00');
  assert.equal(n(), 1); assert.equal(m(), p0);
  await page.clock.fastForward('02:00');
  await page.waitForFunction(() => /共 1 則/.test(document.getElementById('schedHint').textContent));
  await page.waitForTimeout(50);
  assert.equal(n(), 2); assert.equal(m(), p0 + 1, '已發佈也自動刷新');
  await page.clock.fastForward('05:00');
  assert.equal(n(), 2, '剛查過不再查');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); });
  await page.clock.fastForward('20:00');
  assert.equal(n(), 2, '背景不查');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => document.getElementById('schedList').getAttribute('aria-busy') === 'false');
  await page.waitForTimeout(50);
  assert.equal(n(), 3, '切回來超過 10 分鐘補查');
  await page.close();
});

// ===== 即時狀態（外掛側邊欄）與回列表切到已發佈（2026-11-22）=====
const FAIL_NOTE = { enabled: true, items: [{ postId: '222_5', page: '222', pageName: '娛樂', kind: 'post', seq: 1, error: '(#32) page rate limit', failed: true, at: Date.now(), canRetry: true }] };
const sidePage = async (opts) => {
  return newPage('admin', { width: 360, height: 760 }, opts);
};
test('即時狀態（側邊欄）：沒問題綠燈；權限組沒開通知就不顯示；網頁版在列表頁頂端', async () => {
  const a = await sidePage({ notices: { enabled: true, items: [] } });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.evaluate(() => document.documentElement.classList.add('is-side'));
  await openPost(a.page);
  await a.page.waitForSelector('#liveState:not([hidden])');
  assert.equal(await a.page.$eval('#liveState', (e) => e.classList.contains('is-bad')), false);
  assert.match(await a.page.textContent('#liveState'), /即時狀態/);
  assert.equal(await a.page.$eval('#liveState i', (e) => getComputedStyle(e).backgroundColor), 'rgb(23, 178, 106)');
  await a.page.close();
  const b = await sidePage({ notices: { enabled: false, items: [] } });
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.evaluate(() => document.documentElement.classList.add('is-side'));
  await openPost(b.page);
  await b.page.waitForTimeout(300);
  assert.equal(await b.page.isVisible('#liveState'), false);
  await b.page.close();
  const c = await newPage('admin', undefined, { noWide: true, notices: { enabled: true, items: [] } });   // 測標題列順序（含「＋ 新增發文」）：寬版沒有這顆
  await c.page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(c.page);
  await closeNew(c.page);
  // 網頁版：列表頁頂端右側「● 已連線」→「即時狀態」→「＋ 新增發文」
  await c.page.waitForSelector('#liveState:not([hidden])');
  const order = await c.page.$eval('.fp-head', (h) => [...h.children].filter((e) => e.offsetParent).map((e) => e.id || e.className));
  const iConn = order.indexOf('conn-wrap'), iLive = order.indexOf('live-wrap'), iNew = order.indexOf('newBtn');
  assert.ok(order.indexOf('grow') < iConn && iConn < iLive && iLive < iNew, order.join(','));
  await c.page.close();
});

test('即時狀態（側邊欄）：留言失敗紅燈閃爍；點一下關新增發文、切到已發佈並讀該粉專', async () => {
  const { page, errors, api } = await sidePage({ notices: FAIL_NOTE, pub: ALERT_PUB });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.evaluate(() => document.documentElement.classList.add('is-side'));
  await openPost(page);
  await page.waitForSelector('#liveState.is-bad');
  assert.notEqual(await page.$eval('#liveState', (e) => getComputedStyle(e).animationName), 'none');
  assert.match(await page.getAttribute('#liveState', 'aria-label'), /留言失敗 1 則（娛樂）/);
  assert.equal(await page.isVisible('#liveTip'), false, '沒移上去不顯示小視窗');
  await page.hover('#liveState');
  await page.waitForSelector('#liveTip:not([hidden])');
  assert.match(await page.textContent('#liveTip'), /娛樂｜第 \d 則留言/);
  assert.equal(await page.isVisible('#postDlg'), true, '只移上去不跳列表');
  await page.mouse.move(0, 0);
  await page.waitForSelector('#liveTip', { state: 'hidden' });
  await page.click('#liveState');
  await page.waitForSelector('#postDlg', { state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('pubPage').value === '222' && !document.getElementById('tab-pub').hidden && /共 3 則/.test(document.getElementById('pubHint').textContent));
  assert.equal(await page.isVisible('#tab-pub'), true);
  assert.equal(await page.$eval('#pubPage', (e) => e.value), '222');
  assert.equal(api.pubPages.at(-1), '222');
  assert.equal(await page.locator('#pubList .cm-bad').count(), 2);
  assert.deepEqual(errors, []);
  await page.close();
});

test('網頁版：留言失敗時關閉新增發文回列表，直接切到已發佈並顯示錯誤；沒有失敗維持原分頁', async () => {
  let fail = false;
  const { page, api } = await newPage('admin', undefined, { noWide: true, notices: () => (fail ? FAIL_NOTE : { enabled: true, items: [] }), pub: ALERT_PUB });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await closeNew(page);
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#tab-sched'), true, '沒有失敗留在已排程');
  assert.deepEqual(api.pubPages || [], [], '已發佈沒切過去不讀');
  fail = true;
  await openNew(page); await page.waitForSelector('#postDlg:not([hidden])');
  await closeNew(page);
  await page.waitForFunction(() => document.getElementById('pubPage').value === '222' && !document.getElementById('tab-pub').hidden && /共 3 則/.test(document.getElementById('pubHint').textContent));
  assert.equal(await page.isVisible('#tab-pub'), true);
  assert.deepEqual(api.pubPages, ['222']);
  await page.close();
});

// ===== 列表改版（2026-11-25）：自動讀、值班粉專預設、換粉專、分頁、卡片 =====
const mkSched = (n, from, soon) => Array.from({ length: n }, (_, i) => ({ id: '111_' + (from + i), message: '排程 ' + (from + i), at: soon + (from + i) * 60, picture: null, comment: 'none' }));
const mkPub = (n, from) => Array.from({ length: n }, (_, i) => ({ id: '111_p' + (from + i), message: '已發 ' + (from + i), time: new Date(Date.now() - (from + i) * 60000).toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/' + (from + i), comment: 'done' }));

test('進入先讀一批（25）就顯示；其餘背景每隔一下讀一批到 100 則為止；分頁器與讀取更多', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const nextOf = { '': 'C2', C2: 'C3', C3: 'C4', C4: 'C5', C5: null };
  const fromOf = { '': 0, C2: 25, C3: 50, C4: 75, C5: 100 };
  const { page, errors, fbCalls, api } = await newPage('admin', undefined, {
    schedFn: (u) => { const a = u.searchParams.get('after') || ''; return { items: mkSched(25, fromOf[a], soon), next: nextOf[a] }; },
    pubFn: (u) => (u.searchParams.get('after') ? { items: mkPub(5, 25), next: null } : { items: mkPub(25, 0), next: 'P2' })
  });
  const sc = () => fbCalls.filter((c) => c === '/fb/scheduled').length;
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => /共 25 則/.test(document.getElementById('schedHint').textContent));
  assert.equal(sc(), 1, '先只讀一批');
  assert.match(await page.textContent('#schedHint'), /背景讀取中/);
  assert.equal(await page.isVisible('#schedMore'), false, '背景讀取中不顯示讀取更多');
  assert.equal(fbCalls.filter((c) => c === '/fb/published').length, 0, '已發佈沒切過去不讀');
  await page.waitForTimeout(700);
  assert.equal(sc(), 1, '背景不是馬上連讀');
  await page.waitForFunction(() => /共 100 則（還有更多）/.test(document.getElementById('schedHint').textContent), null, { timeout: 15000 });
  assert.equal(sc(), 4, '背景讀到 4 批就停');
  assert.match(api.schedQs[1], /after=C2/); assert.match(api.schedQs[3], /after=C4/);
  assert.equal(await page.locator('#schedList li').count(), 50, '每頁 50 則');
  assert.match(await page.textContent('#schedNo'), /第 1／2 頁/);
  await page.click('#schedNext');
  assert.equal(await page.isVisible('#schedMore'), true, '最後一頁出現讀取更多');
  // 已發佈：切過去才讀，背景讀第 2 批後沒有 next
  await page.click('[data-tab=pub]');
  await page.waitForFunction(() => /共 30 則$/.test(document.getElementById('pubHint').textContent), null, { timeout: 10000 });
  assert.equal(fbCalls.filter((c) => c === '/fb/published').length, 2);
  assert.equal(await page.isVisible('#pubMore'), false);
  // 讀取更多：已排程再讀一批接在後面
  await page.click('[data-tab=sched]');
  await page.click('#schedMore');
  await page.waitForFunction(() => /共 125 則/.test(document.getElementById('schedHint').textContent));
  assert.equal(sc(), 5);
  assert.deepEqual(errors, []);
  await page.close();
});

test('背景讀取：切到別的分頁就暫停，切回來接著讀', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const nextOf = { '': 'C2', C2: 'C3', C3: null };
  const fromOf = { '': 0, C2: 25, C3: 50 };
  const { page, errors, fbCalls } = await newPage('admin', undefined, {
    schedFn: (u) => { const a = u.searchParams.get('after') || ''; return { items: mkSched(25, fromOf[a], soon), next: nextOf[a] }; }
  });
  const sc = () => fbCalls.filter((c) => c === '/fb/scheduled').length;
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => /共 25 則/.test(document.getElementById('schedHint').textContent));
  await page.click('[data-tab=pub]');
  await page.waitForTimeout(2500);
  assert.equal(sc(), 1, '已排程不在畫面上不讀');
  await page.click('[data-tab=sched]');
  await page.waitForFunction(() => /共 75 則$/.test(document.getElementById('schedHint').textContent), null, { timeout: 10000 });
  assert.equal(sc(), 3);
  assert.deepEqual(errors, []);
  await page.close();
});

test('列表每列「開啟貼文 ↗」：已發佈用 permalink、已排程用 /粉專/posts/貼文、另開分頁', async () => {
  const { page, errors } = await newPage('admin');
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li .act-open');
  assert.equal(await page.getAttribute('#schedList li .act-open', 'href'), 'https://www.facebook.com/111/posts/7');
  assert.equal(await page.getAttribute('#schedList li .act-open', 'target'), '_blank');
  await page.click('[data-tab=pub]');
  await page.waitForSelector('#pubList li .act-open');
  assert.equal(await page.getAttribute('#pubList li .act-open', 'href'), 'https://www.facebook.com/111/posts/5');
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-open-btn.png' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('幫直出（多圖）：照片套版＋「照片」框、帶入照片與文字，預設沿用原圖且粉專全不勾', async () => {
  const png = fakeAsset().toString('base64');
  const { page, errors, api } = await newPage('admin', undefined, { duty: ['111'], noWide: true, source: { message: '\n小編文\n【大新聞 標題】\n#tag', link: 'https://news.tvbs.com.tw/politics/3000000', images: [{ type: 'image/png', data: png }, { type: 'image/png', data: png }], imageFailed: false } });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('[data-tab=pub]');
  await page.waitForSelector('#pubList li .act-direct');
  await page.click('#pubList li .act-direct');
  await page.waitForSelector('#postDlg:not([hidden])');
  await page.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 2);
  assert.deepEqual(api.sources, [{ id: '111_5', page: '111' }]);
  assert.equal(await page.getAttribute('#sideRawMode', 'aria-pressed'), 'true', '照片框＝上方「純照片」亮');
  assert.equal((await page.textContent('#modeSeg [data-mode=image]')).trim(), '照片套版');
  assert.equal(await page.locator('#modeSeg [data-mode]').count(), 3, '模式只有三個');
  assert.equal(await page.getAttribute('#frameRow [data-frame=photo]', 'aria-pressed'), 'true', '「照片」框');
  assert.equal(await page.isChecked('#sideWatermark'), false);
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/politics/3000000');
  assert.equal(await page.inputValue('#msg'), '\n小編文\n【大新聞 標題】\n#tag');
  assert.equal(await page.inputValue('#title'), '大新聞 標題');
  assert.equal(await page.locator('#pages .chip.on').count(), 0, '粉專全部不勾（不套值班）');
  assert.match(await page.textContent('#pullHint'), /2 張圖片/);
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-direct.png' });
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  for (let i = 0; !api.posts.length && i < 100; i++) await page.waitForTimeout(30);
  const body = api.posts[0];
  assert.match(body, /name="kind"\r\n\r\nphoto\r\n/);
  assert.deepEqual([...body.matchAll(/name="image"; filename="([^"]+)"/g)].map((m) => m[1]), ['photo1.png', 'photo2.png']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('幫直出（純文字、沒有連結）：純文字模式、文字放標題框、提示自己貼連結', async () => {
  const { page, errors } = await newPage('admin', undefined, { source: { message: '只有文字的貼文', link: '', images: [], imageFailed: false } });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('[data-tab=pub]');
  await page.click('#pubList li .act-direct');
  await page.waitForSelector('#postDlg:not([hidden])');
  await page.waitForFunction(() => document.getElementById('title').value === '只有文字的貼文');
  assert.equal(await page.getAttribute('#modeSeg [data-mode=text]', 'aria-pressed'), 'true');
  assert.equal(await page.inputValue('#link'), '');
  assert.match(await page.textContent('#pullHint'), /找不到文章連結/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('「照片」框：加多張、縮圖調順序／移除、不套框不加貼圖；切回套版只送第 1 張（其他保留）；刪除在側邊欄是垃圾桶', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li .btn-del');
  assert.equal(await page.$eval('#schedList li .btn-del', (b) => getComputedStyle(b).fontSize !== '0px'), true, '電腦版顯示文字');
  await page.evaluate(() => document.documentElement.classList.add('is-side'));
  const d = await page.$eval('#schedList li .btn-del', (b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, fs: getComputedStyle(b).fontSize, ic: getComputedStyle(b, '::before').content, name: b.textContent.trim() }; });
  assert.equal(d.fs, '0px'); assert.equal(d.w, d.h, '正方形'); assert.notEqual(d.ic, 'none'); assert.equal(d.name, '刪除');
  if (SHOT) { await page.setViewportSize({ width: 360, height: 500 }); await page.click('[data-tab=pub]'); await page.waitForSelector('#pubList li .act-direct'); await page.screenshot({ path: SHOT + '/fbpost-side-pub.png' }); await page.click('[data-tab=sched]'); await page.setViewportSize({ width: 1280, height: 900 }); }
  await page.evaluate(() => document.documentElement.classList.remove('is-side'));
  await openPost(page);
  assert.deepEqual(await page.locator('#frameRow [data-frame]:visible').allTextContents(), ['套版', '圖片'], '測試環境沒有公司素材：套版｜圖片');
  assert.equal(await page.isHidden('#photoStrip'), true);
  await page.click('#frameRow [data-frame=photo]');
  assert.equal(await page.isVisible('#photoStrip'), true);
  for (let k = 0; k < 3; k++) await pasteImage(page, fakeAsset());
  await page.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 3);
  assert.equal(await page.getAttribute('#sideRawMode', 'aria-pressed'), 'true', '照片框＝上方「純照片」亮');
  assert.equal(await page.getAttribute('#frameRow [data-frame=photo]', 'aria-pressed'), 'true', '貼照片＝加一張，框不變');
  assert.equal(await page.isHidden('#fxBtn'), true, '照片框不加貼圖');
  assert.match(await page.textContent('#psCount'), /共 3 張/);
  await page.click('#psList .ps-item:nth-child(2) [aria-label^="移除"]');
  await page.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 2);
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-photo-frame.png' });
  await page.click('#psList .ps-item:nth-child(2) [aria-label$="往前"]');
  // 切回套版：只送第 1 張（套版 PNG），其他保留
  await page.click('#modeSeg [data-mode=image]');
  assert.match(await page.textContent('#pullHint'), /套版只會用第 1 張/);
  assert.equal(await page.isHidden('#photoStrip'), true);
  await page.click('#frameRow [data-frame=photo]');
  assert.equal(await page.locator('#psList .ps-thumb').count(), 2, '切回照片：其他張還在');
  await page.click('#modeSeg [data-mode=image]');
  await page.fill('#link', 'https://example.com/a');
  await setTitle(page, '標題');
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  for (let i = 0; !api.posts.length && i < 100; i++) await page.waitForTimeout(30);
  assert.equal([...api.posts[0].matchAll(/name="image"/g)].length, 1, '套版只送一張');
  assert.match(api.posts[0], /name="kind"\r\n\r\ntemplate\r\n/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄窄版：已排程列的按鈕（含垃圾桶）同一列不換行', async () => {
  for (const width of [320, 349]) {
    const { page, errors } = await newPage('admin', { width, height: 700 });
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#schedList li .btn-del');
    await page.evaluate(() => document.documentElement.classList.add('is-side'));
    const r = await page.$eval('#schedList li .acts', (el) => [...el.children].filter((c) => c.offsetParent).map((c) => { const b = c.getBoundingClientRect(); return { t: Math.round(b.top), txt: c.textContent.trim(), clip: c.scrollWidth > c.clientWidth + 1, out: b.right > el.getBoundingClientRect().right + 1 }; }));
    assert.ok(r.length >= 4, JSON.stringify(r));
    assert.equal(new Set(r.map((x) => x.t)).size, 1, width + 'px 按鈕換行：' + JSON.stringify(r));
    assert.ok(r.every((x) => !x.clip && !x.out), width + 'px 文字被切或超出：' + JSON.stringify(r));
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('多圖發多個粉專：一個粉專送一次請求（避免單次請求對外呼叫過多），結果合在一起', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { noWide: true });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#frameRow [data-frame=photo]');
  await pasteImage(page, fakeAsset()); await pasteImage(page, fakeAsset());
  await page.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 2);
  await page.waitForSelector('#sideWatermarkError:not([hidden])');   // 此測試沒有公司素材，使用原圖送出
  await page.uncheck('#sideWatermark');
  await page.fill('#link', 'https://example.com/a');
  await page.click(chip(111) + ' .chip-l'); await page.click(chip(333) + ' .chip-l');
  await page.click('#sendBtn');
  for (let i = 0; api.posts.length < 2 && i < 200; i++) await page.waitForTimeout(30);
  assert.equal(api.posts.length, 2);
  const tg = api.posts.map((b) => JSON.parse(/name="targets"\r\n\r\n([^\r]*)\r\n/.exec(b)[1]).map((t) => t.page));
  assert.deepEqual(tg, [['111'], ['333']]);
  assert.ok(api.posts.every((b) => [...b.matchAll(/name="image"/g)].length === 2));
  assert.ok(api.posts.every((b) => /name="sendId"\r\n\r\n([^\r]+)\r\n/.exec(b)[1] === /name="sendId"\r\n\r\n([^\r]+)\r\n/.exec(api.posts[0])[1]), '同一則（同 sendId）');
  assert.deepEqual(errors, []);
  await page.close();
});

test('手機兩步驟：① 底部只有取消發文／下一步 → ② 摘要、RD、粉專貼底、上一步／送出貼文；空白直接取消、有內容先問', async () => {
  const { page, errors, api } = await newPage('admin', { width: 390, height: 800 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  const vis = (sel) => page.isVisible(sel);
  assert.equal(await vis('#mCancel'), true); assert.equal(await vis('#mNext'), true);
  for (const sel of ['#pages', '#rdOn', '#clearBtn', '#sendBtn', '#mBack']) assert.equal(await vis(sel), false, sel + ' 在 ① 隱藏');
  // 空白：直接回列表，不跳提醒
  await page.click('#mCancel');
  assert.equal(await page.isHidden('#postDlg'), true);
  assert.equal(await page.evaluate(() => !!document.getElementById('tbxConfirm')?.open), false);
  // 有內容：先問；繼續編輯＝留著
  await openNew(page); await page.waitForSelector('#postDlg:not([hidden])');
  await page.fill('#link', 'https://example.com/a'); await setTitle(page, '測試標題');
  await page.click('#mCancel');
  await page.waitForFunction(() => !!document.getElementById('tbxConfirm')?.open);
  assert.equal(await page.textContent('#tbxCfYes'), '取消發文'); assert.equal(await page.textContent('#tbxCfNo'), '繼續編輯');
  const box = await page.$eval('#tbxConfirm', (d) => { const r = d.getBoundingClientRect(); return [r.left, r.right, innerWidth]; });
  assert.ok(box[0] >= 0 && box[1] <= box[2], '提醒不超出畫面 ' + box);
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-m-cancel.png' });
  await page.click('#tbxCfNo');
  assert.equal(await page.inputValue('#title'), '測試標題');
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-m-step1.png' });
  // ② 下一步
  await page.click('#mNext');
  assert.equal(await page.textContent('#postTitle'), '選擇發布粉專');
  for (const sel of ['#pages', '.rd', '#sendBtn', '#mBack', '#mSum']) assert.equal(await vis(sel), true, sel + ' 在 ② 顯示');
  assert.equal(await vis('#link'), false); assert.equal(await vis('#mNext'), false); assert.equal(await vis('#clearBtn'), false);
  assert.match(await page.textContent('#mSum'), /純文字圖|照片套圖|純文字/);
  const chips = await page.$$eval('#pages .chip', (cs) => cs.map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.page, Math.round(r.top), Math.round(r.width)]; }));
  assert.ok(chips.every((c, i) => i === 0 || c[1] > chips[i - 1][1]), '一列一個、由上往下照原順序');
  const last = chips[chips.length - 1], back = await page.$eval('#mBack', (b) => b.getBoundingClientRect().top);
  assert.ok(back - (last[1] + 48) < 40, '粉專清單貼著底部按鈕');
  assert.match(await page.textContent('#sendBtn'), /^送出貼文（\d+ 個粉專）$/);
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-m-step2.png' });
  // 上一步：內容還在
  await page.click('#mBack');
  assert.equal(await vis('#mUrlChip'), true, '回 ① 網址已填：卡片收起，頂部留網址膠囊'); assert.equal(await page.inputValue('#title'), '測試標題');
  // 有內容取消：確定＝清空回列表
  await page.click('#mCancel'); await page.waitForFunction(() => !!document.getElementById('tbxConfirm')?.open);
  await page.click('#tbxCfYes');
  assert.equal(await page.isHidden('#postDlg'), true);
  await openNew(page); await page.waitForSelector('#postDlg:not([hidden])');
  assert.equal(await page.inputValue('#title'), '', '已清空');
  assert.equal(api.posts.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄與電腦版不分步：底列照舊；頂端「● 已連線」游標移上／點一下才顯示粉專數與身分；沒有重新整理粉專；圖片按鈕與新聞娛樂同高', async () => {
  for (const [vp, side] of [[{ width: 1280, height: 900 }, false], [{ width: 360, height: 760 }, true]]) {
    const { page, errors } = await newPage('admin', vp, { me: { admin: true }, noWide: true });
    if (side) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('is-side')));
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#fbpostApp:not([hidden])');
    assert.equal(await page.$('#pagesRefresh'), null, '沒有重新整理粉專');
    assert.equal((await page.textContent('#connLbl')).trim(), '已連線');
    assert.equal(await page.isHidden('#connTip'), true);
    await page.waitForFunction(() => !document.getElementById('whoAmI').hidden);
    await page.hover('#connPill');
    assert.equal(await page.isVisible('#connTip'), true);
    if (SHOT) await page.screenshot({ path: SHOT + `/fbpost-conn-${side ? 'side' : 'web'}.png` });
    assert.match(await page.textContent('#connTip'), /已連線 3 個粉專/);
    assert.match(await page.textContent('#connTip'), /管理員/);
    await openPost(page);
    assert.equal(await page.isVisible('#mNext'), false); assert.equal(await page.isVisible('#sendBtn'), true);
    if (side) assert.equal(await page.isHidden('#frameRow .raw-btn'), true, '側邊欄的圖片按鈕改放預覽標題列');
    else {
      const h = await page.$eval('#frameRow', (r) => [r.querySelector('.seg').getBoundingClientRect().height, r.querySelector('.raw-btn').getBoundingClientRect().height]);
      assert.equal(h[0], h[1], '圖片按鈕同高 ' + h);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('手機（390px）：刪除是 44px 垃圾桶', async () => {
  const { page } = await newPage('admin', { width: 390, height: 800 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li .btn-del');
  const d = await page.$eval('#schedList li .btn-del', (b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  assert.deepEqual(d, [44, 44]);
  if (SHOT) await page.screenshot({ path: SHOT + '/fbpost-phone-trash.png' });
  await page.close();
});

test('外掛側邊欄：不分頁，先 20 則、載入更多 +20 不重查；剩不到 20 則才背景先讀一批、一次一批；讀完顯示已經到底了', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  const { page, errors, fbCalls, api } = await newPage('admin', { width: 360, height: 760 }, {
    schedFn: (u) => { const a = u.searchParams.get('after'); return a === 'C3' ? { items: mkSched(10, 150, soon), next: null } : a === 'C2' ? { items: mkSched(50, 100 - 50, soon).map((x, i) => ({ ...x, id: '111_' + (50 + i), message: '排程 ' + (50 + i) })), next: 'C3' } : a ? { items: [], next: null } : { items: mkSched(50, 0, soon), next: 'C2' }; },
  });
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('is-side')));
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => /共 50 則/.test(document.getElementById('schedHint').textContent));
  const calls = () => fbCalls.filter((c) => c === '/fb/scheduled').length;
  assert.equal(calls(), 1, '進入只讀一批（側邊欄不背景連讀）');
  assert.equal(await page.locator('#schedList li').count(), 20, '先 20 則');
  assert.equal(await page.isVisible('#schedPager'), false, '側邊欄不分頁');
  assert.equal((await page.textContent('#schedMore')).trim(), '載入更多');
  if (SHOT) { await page.evaluate(() => document.getElementById('schedMore').scrollIntoView({ block: 'end' })); await page.screenshot({ path: SHOT + '/fbpost-side-more.png' }); }
  await page.click('#schedMore'); await page.click('#schedMore'); await page.click('#schedMore');
  await page.waitForFunction(() => /共 100 則/.test(document.getElementById('schedHint').textContent));   // 剩不到 20 則時先讀了第 2 批
  assert.equal(await page.locator('#schedList li').count(), 80);
  await page.waitForTimeout(200);
  assert.equal(calls(), 2, '還剩 20 則，不先讀');
  await page.click('#schedMore');   // 顯示 100、剩 0 → 背景先讀第 3 批
  await page.waitForFunction(() => /共 110 則/.test(document.getElementById('schedHint').textContent));
  assert.equal(calls(), 3, '背景只先讀一批');
  assert.match(api.schedQs[2], /after=C3/);
  assert.equal(await page.isVisible('#schedMore'), true);
  await page.click('#schedMore');
  assert.equal(await page.locator('#schedList li').count(), 110);
  assert.equal(await page.isVisible('#schedMore'), false);
  assert.equal(await page.isVisible('#schedEnd'), true, '已經到底了');
  assert.equal(calls(), 3);
  if (SHOT) { await page.evaluate(() => document.getElementById('schedEnd').scrollIntoView()); await page.screenshot({ path: SHOT + '/fbpost-side-end.png' }); }
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄：背景還沒讀到就按載入更多＝等它接上；網頁版維持分頁', async () => {
  const soon = Math.floor(Date.now() / 1000) + 7200;
  let release; const gate = new Promise((r) => { release = r; });
  const { page, errors } = await newPage('admin', { width: 360, height: 760 }, {
    schedFn: (u) => { const a = u.searchParams.get('after'); return a === 'C3' ? { items: mkSched(5, 30, soon), next: null } : a ? { items: mkSched(10, 20, soon), next: 'C3' } : { items: mkSched(20, 0, soon), next: 'C2' }; }
  });
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('is-side')));
  let n = 0;
  await page.route(API_BASE + '/fb/scheduled**', async (r) => { if (++n >= 3) await gate; await r.fallback(); });   // 第 3 批（背景先讀）卡住
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForFunction(() => /共 30 則/.test(document.getElementById('schedHint').textContent) && document.querySelectorAll('#schedList li').length === 20);
  for (let i = 0; n < 3 && i < 100; i++) await page.waitForTimeout(30);
  await page.click('#schedMore');   // 快取裡還有 10 則：馬上接上
  assert.equal(await page.locator('#schedList li').count(), 30);
  await page.click('#schedMore');   // 背景還在讀：轉圈等它
  await page.waitForFunction(() => document.getElementById('schedMore').getAttribute('aria-busy') === 'true');
  release();
  await page.waitForFunction(() => document.querySelectorAll('#schedList li').length === 35);
  assert.equal(n, 3, '沒有重複讀');
  assert.equal(await page.isVisible('#schedEnd'), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('預設粉專＝值班粉專第一個；改值班時列表與 RD 狀態跟著切，沒有對應就回新聞', async () => {
  const { page, errors, fbCalls, api } = await newPage('admin', undefined, { duty: ['222', '333'] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li');
  assert.equal(await page.inputValue('#schedPage'), '222');
  assert.equal(await page.inputValue('#pubPage'), '222');
  assert.deepEqual(api.pubPages || [], [], '已發佈沒切過去不讀');
  const rdSeg = () => page.locator('.rdb-seg button.on').getAttribute('data-page');
  await page.waitForSelector('.rdb-seg button.on');
  assert.equal(await rdSeg(), 'ent', 'RD 狀態＝值班的娛樂');
  // 改值班：兩個列表都切到新值班粉專並讀取
  await page.click('#dutyBtn');
  await page.click('#dutyList input[value="222"]');
  await page.click('#dutyList input[value="333"]');
  await page.click('#dutyList input[value="111"]');
  await page.click('#dutyOk');
  await page.waitForFunction(() => document.getElementById('schedPage').value === '111');
  assert.equal(await page.inputValue('#pubPage'), '111');
  await page.waitForFunction(() => document.getElementById('schedList').getAttribute('aria-busy') === 'false');
  assert.equal(await rdSeg(), 'news');
  // 手動換過粉專後，改值班仍切到值班社群
  await page.selectOption('#schedPage', '333');
  await page.waitForFunction(() => document.getElementById('schedList').getAttribute('aria-busy') === 'false');
  await page.click('#dutyBtn');
  await page.click('#dutyList input[value="111"]');
  await page.click('#dutyList input[value="222"]');
  await page.click('#dutyOk');
  await page.waitForFunction(() => document.getElementById('schedPage').value === '222');
  assert.equal(await rdSeg(), 'ent');
  // 值班社群沒有 RD 區段（國際）：RD 維持新聞
  await page.click('#dutyBtn');
  await page.click('#dutyList input[value="222"]');
  await page.click('#dutyList input[value="333"]');
  await page.click('#dutyOk');
  await page.waitForFunction(() => document.getElementById('schedPage').value === '333');
  assert.equal(await rdSeg(), 'news');
  assert.ok(fbCalls.length > 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('沒有值班粉專：預設第一個粉專；列表／卡片切換記在瀏覽器、不重建資料', async () => {
  const { page, errors } = await newPage('admin', undefined, { noWide: true });   // 寬版右欄固定用橫條、沒有列表／卡片切換
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#schedList li');
  assert.equal(await page.inputValue('#schedPage'), '111');
  assert.equal(await page.$eval('#listCard', (e) => e.dataset.view), 'list');
  const li = await page.$('#schedList li');
  await page.click('#ctl-sched [data-view=card]');
  assert.equal(await page.$eval('#listCard', (e) => e.dataset.view), 'card');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbpost.view')), 'card');
  assert.equal(await li.evaluate((e) => e.isConnected), true, '切換不重建列');
  assert.equal(await page.$eval('#schedList', (e) => getComputedStyle(e).display), 'grid');
  await page.click('[data-tab=pub]');
  assert.equal(await page.$eval('#ctl-pub [data-view=card]', (e) => e.getAttribute('aria-pressed')), 'true', '兩個分頁共用');
  await page.reload();
  await page.waitForSelector('#schedList li');
  assert.equal(await page.$eval('#listCard', (e) => e.dataset.view), 'card', '重新整理還在');
  assert.deepEqual(errors, []);
  await page.close();
});

test('控制列在分頁右邊同一列；窄版與側邊欄換到下一行、不超出畫面', async () => {
  const wide = await newPage('admin', undefined, { noWide: true });   // 彈窗版的電腦寬度（滿版三欄的右欄控制列另有兩列版面）
  await wide.page.goto(srv.url + 'tools/fbpost/index.html');
  await wide.page.waitForSelector('#schedList li');
  const box = (pg, sel) => pg.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, b: r.bottom }; });
  const t = await box(wide.page, '#tabs'), c = await box(wide.page, '#ctl-sched');
  assert.ok(c.x > t.x + t.w - 1 && Math.abs(c.y - t.y) < 40, '電腦版同一列、在右邊');
  if (SHOT) { await wide.page.screenshot({ path: SHOT + '/fbpost-list-desktop.png' }); await wide.page.click('#ctl-sched [data-view=card]'); await wide.page.screenshot({ path: SHOT + '/fbpost-cards-desktop.png' }); }
  await wide.page.close();
  const side = await newPage('admin', { width: 360, height: 760 });
  await side.page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('is-side')));
  await side.page.goto(srv.url + 'tools/fbpost/index.html');
  await side.page.waitForSelector('#schedList li');
  const t2 = await box(side.page, '#tabs'), c2 = await box(side.page, '#ctl-sched');
  assert.ok(c2.y >= t2.b - 1, '側邊欄控制列在下一行');
  assert.ok(await overflow(side.page) <= 0, '不超出畫面');
  if (SHOT) { await side.page.click('#ctl-sched [data-view=card]'); await side.page.screenshot({ path: SHOT + '/fbpost-side.png' }); }
  assert.deepEqual(side.errors, []);
  await side.page.close();
  const phone = await newPage('admin', { width: 390, height: 800 });
  await phone.page.goto(srv.url + 'tools/fbpost/index.html');
  await phone.page.waitForSelector('#schedList li');
  assert.ok(await overflow(phone.page) <= 0);
  const c3 = await box(phone.page, '.lb'), t3 = await box(phone.page, '#tabs');
  assert.ok(c3.y >= t3.b - 1, '手機篩選列（摘要鈕）在下一行');
  await phone.page.close();
});

test('第一則留言移除預覽（實驗功能）：/fb/me 沒開不顯示；開了在「留言內容」右側，勾了才送 noPreview、結果顯示已試移除預覽、送出完成恢復不勾', async () => {
  // 沒開：不顯示、不送
  let t = await newPage('admin', undefined, { me: { admin: true, perms: [], noPreview: false } });
  await t.page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(t.page);
  assert.equal(await t.page.isVisible('#npChk'), false);
  await t.page.close();
  // 開了
  const { page, api, errors } = await newPage('admin', undefined, {
    me: { admin: true, perms: [], noPreview: true },
    post: (targets, body) => ({ results: targets.map((x) => ({ page: x.page, ok: true, postId: x.page + '_9', scheduled: false, comment: 'done', ...(/name="noPreview"/.test(body) ? { preview: 'tried' } : {}) })) })
  });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.waitForSelector('#npChk:not([hidden])');
  const lbl = await page.locator('label[for=lead]').boundingBox(), chk = await page.locator('#npChk').boundingBox();
  assert.ok(chk.x > lbl.x && Math.abs((chk.y + chk.height / 2) - (lbl.y + lbl.height / 2)) < 8, '在留言內容標題右側同一列');
  assert.equal(await page.isChecked('#noPreview'), false, '預設不勾');
  assert.equal(await page.isVisible('#npNote'), false);
  await page.check('#noPreview');
  assert.equal(await page.isVisible('#npNote'), true);
  if (SHOT) await page.locator('.lbl-row').screenshot({ path: path.join(SHOT, 'fbpost-np-chk.png') });
  await page.fill('#link', 'https://news.tvbs.com.tw/life/1');
  await page.fill('#msg', '第一則');
  await withPhoto(page);
  await page.click(chip(111) + ' .chip-l');
  await sendAndWait(page);
  assert.match(api.posts[0], /name="noPreview"\r\n\r\n1\r\n/);
  assert.match(await queueText(page), /第 1 則已試移除預覽/);
  assert.equal(await page.isChecked('#noPreview'), false, '送出完成恢復不勾');
  assert.equal(await page.isVisible('#npNote'), false);
  // 沒勾：不送
  await page.fill('#link', 'https://news.tvbs.com.tw/life/2');
  await page.fill('#msg', '第二則');
  await withPhoto(page);
  await page.click(chip(111) + ' .chip-l');
  await sendAndWait(page);
  assert.doesNotMatch(api.posts[1], /name="noPreview"/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('已排程／已發佈列表：第 1 則留言移除預覽結果接在留言狀態後面', async () => {
  const { page } = await newPage('admin', undefined, { pub: [{ id: '111_5', message: '已發的貼文', time: new Date().toISOString(), picture: null, url: null, comment: { status: 'done', preview: 'tried' } }, { id: '111_6', message: '另一則', time: new Date().toISOString(), picture: null, url: null, comment: { status: 'done', preview: 'failed' } }] });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.click('#tabs [data-tab=pub]');
  await page.waitForSelector('#tab-pub li[data-id="111_6"]');
  assert.match(await page.textContent('#tab-pub li[data-id="111_5"] .cm'), /已留言（試移預覽）/);
  assert.match(await page.textContent('#tab-pub li[data-id="111_6"] .cm'), /移預覽失敗/);
  await page.close();
});

test('背景送出清單：失敗排最上面，再來是完成；完成只留最新 5 則，失敗一直保留', async () => {
  const { page, api, errors } = await newPage('admin', { width: 1280, height: 900 });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  const send = async (title, pageId) => {
    await page.click('#modeSeg [data-mode=text]');
    await setTitle(page, title);
    await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
    if (!(await page.isChecked(chip(pageId) + ' input').catch(() => false))) await page.click(chip(pageId) + ' .chip-l');
    const n = api.posts.length;
    await page.click('#sendBtn');
    if (await page.waitForSelector('#tbxConfirm[open]', { timeout: 800 }).catch(() => null)) await page.click('#tbxCfYes');   // 娛樂沒有文字 UTM 的提醒
    for (let i = 0; i < 100 && api.posts.length <= n; i++) await page.waitForTimeout(50);
    await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0');
  };
  await send('失敗那則', '222');
  for (let i = 1; i <= 6; i++) await send('成功' + i, '111');
  if (await page.isHidden('#bgqPop')) await toggleBgq(page);
  await page.waitForSelector('#bgqList li');
  const names = await page.$$eval('#bgqList .bgq-name', (els) => els.map((e) => e.textContent));
  assert.deepEqual(names, ['失敗那則', '成功6', '成功5', '成功4', '成功3', '成功2'], names.join('、'));
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-bgq-order.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

test('送出 3 秒緩衝：按鈕由左往右填滿、左側停止可取消（內容保留）；填滿才送出，捲回最上方聚焦網址；即時狀態綠底「送出成功」', async () => {
  const { page, api, errors } = await newPage('admin', { width: 1280, height: 900 });
  await page.addInitScript(() => { sessionStorage.setItem('test.sendDelay', '1'); window.__tbxSendDelay = 1500; });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '緩衝測試');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  await page.waitForSelector('#sendBtn.arming');
  assert.equal(await page.isVisible('#sendStop'), true, '左側停止');
  assert.match(await page.textContent('#sendBtn'), /秒後送出/);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-send-arming.png'), clip: { x: 600, y: 680, width: 540, height: 110 } });
  await page.click('#sendStop');
  await page.waitForSelector('#sendBtn:not(.arming)');
  assert.equal(await page.isHidden('#sendStop'), true);
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/life/1', '停止後內容保留');
  await page.waitForTimeout(1700);
  assert.equal(api.posts.length, 0, '停止後沒有送出');
  // 再按一次：填滿才送出
  await page.click('#sendBtn');
  await page.waitForTimeout(600);
  assert.equal(api.posts.length, 0, '緩衝中還沒送');
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.done === '1');
  assert.equal(api.posts.length, 1);
  assert.equal(await page.inputValue('#link'), '', '送出後清空');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'link', '游標停在文章網址');
  await page.waitForSelector('#liveState.is-okflash');
  assert.match(await page.textContent('#liveState'), /送出成功/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('即時狀態：失敗分「貼文失敗」「留言失敗」，貼文尚未發布不算失敗；清單標「貼文」「留言」', async () => {
  const notes = { enabled: true, items: [{ kind: 'post', pageName: '新聞', seq: 1, failed: true, error: '權限不足' }, { kind: 'post', pageName: '國際', seq: 1, failed: false, error: '貼文尚未發布，發布後會補留言' }] };
  const { page } = await newPage('admin', { width: 1280, height: 900 }, { notices: notes });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(page);
  await page.waitForFunction(() => /留言失敗 1/.test(document.getElementById('liveText').textContent));
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '會失敗');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(222) + ' .chip-l');
  await page.click('#sendBtn');
  if (await page.waitForSelector('#tbxConfirm[open]', { timeout: 800 }).catch(() => null)) await page.click('#tbxCfYes');
  await page.waitForFunction(() => document.getElementById('bgqBtn').dataset.active === '0' && document.getElementById('bgqBtn').dataset.done === '1');
  assert.match(await page.textContent('#bgqText'), /貼文失敗 1 則/);
  if (await page.isHidden('#bgqPop')) await toggleBgq(page);
  assert.match(await page.textContent('#bgqList .is-fail'), /貼文.*會失敗[\s\S]*娛樂：貼文失敗（臉書拒絕）/);
  await page.close();
});

test('外掛側邊欄：3 秒緩衝與送出成功（截圖用＋送出後聚焦網址）', async () => {
  const { page, errors } = await sidePage({ notices: { enabled: true, items: [] } });
  await page.addInitScript(() => { sessionStorage.setItem('test.sendDelay', '1'); window.__tbxSendDelay = 3000; });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.evaluate(() => document.documentElement.classList.add('is-side'));
  await openPost(page);
  await page.click('#modeSeg [data-mode=text]');
  await setTitle(page, '側邊欄緩衝');
  await page.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await page.click(chip(111) + ' .chip-l');
  await page.click('#sendBtn');
  await page.waitForTimeout(1500);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'side-arming.png') });
  await page.waitForSelector('#liveState.is-okflash', { timeout: 8000 });
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'side-okflash.png') });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'link');
  const top = await page.$eval('#link', (e) => e.getBoundingClientRect().top);
  assert.ok(top >= 0 && top < 400, '網址欄在畫面上方 ' + top);
  assert.deepEqual(errors, []);
  await page.close();
});

for (const width of [320, 360, 400]) test(`外掛側邊欄 ${width}px：不顯示「排程發布」標題、留言失敗時即時狀態仍在同一列且文字精簡、小視窗不超出畫面`, async () => {
  const t = await newPage('admin', { width, height: 760 }, { duty: ['111'], notices: FAIL_NOTE });
  await t.page.route('**/tools/fbpost/index.html', async (r) => {
    const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
  });
  await t.page.goto(srv.url + 'tools/fbpost/index.html');
  await t.page.waitForSelector('#liveState.is-bad:not([hidden])');
  assert.equal(await t.page.$eval('.fp-head h1', (e) => e.getBoundingClientRect().width <= 1), true, '標題視覺隱藏');
  assert.equal((await t.page.textContent('#liveText')).trim(), '留言失敗 1');
  const tops = await t.page.$$eval('#dutyBtn, #connPill, #liveState', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 3, '同一列：' + tops);
  await t.page.hover('#liveState');
  await t.page.waitForSelector('#liveTip:not([hidden])');
  if (process.env.SHOT_DIR) await t.page.screenshot({ path: path.join(process.env.SHOT_DIR, `side-live-${width}.png`), clip: { x: 0, y: 0, width, height: 260 } });
  const r = await t.page.$eval('#liveTip', (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, vw: document.documentElement.clientWidth }; });
  assert.ok(r.l >= 7.5 && r.r <= r.vw - 7.5, '小視窗在畫面內：' + JSON.stringify(r));
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('外掛側邊欄標題列：排程發布｜值班｜已連線｜即時狀態；新增發文打開時即時狀態搬進新增發文標題列、關掉搬回；沒有獨立測試模式膠囊', async () => {
  const t = await newPage('admin', { width: 360, height: 760 }, { duty: ['111'] });   // 值班有選＝「值班：新聞」（比「值班粉專」長）
  await t.page.route('**/tools/fbpost/index.html', async (r) => {
    const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
  });
  await t.page.goto(srv.url + 'tools/fbpost/index.html');
  await t.page.waitForSelector('#fbpostApp:not([hidden])');
  assert.match(await t.page.textContent('#dutyBtn'), /值班：新聞/);
  const order = () => t.page.$eval('.fp-head', (h) => [...h.children].map((c) => c.id || c.querySelector('[id]')?.id || c.tagName.toLowerCase()).filter((x) => x !== 'span'));
  const ord = await order();
  assert.deepEqual(ord.slice(0, 4), ['h1', 'dutyBtn', 'connPill', 'liveState'], ord.join(','));
  assert.equal(await t.page.locator('.fp-head > .pill.warn').count(), 0, '沒有獨立測試模式膠囊');
  // 四顆在 360px 同一列（即時狀態顯示時）
  await t.page.evaluate(() => { document.getElementById('liveState').hidden = false; });
  const tops = await t.page.$$eval('#dutyBtn, #connPill, #liveState', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 3, '同一列：' + tops);
  await openNew(t.page);
  await t.page.waitForSelector('#postDlg:not([hidden])');
  assert.equal(await t.page.$eval('#liveState', (e) => !!e.closest('#postDlg')), true, '打開新增發文：搬進新增發文標題列');
  await closeNew(t.page);
  await t.page.waitForSelector('#postDlg', { state: 'hidden' });
  assert.equal(await t.page.$eval('#liveState', (e) => e.parentElement.previousElementSibling?.contains(document.getElementById('connPill'))), true, '關掉：回到已連線右邊');
  assert.deepEqual(t.errors, []);
  await t.page.close();
});

test('同步發文：從數據報表帶網址與粉專，開新增發文只勾指定粉專（不套值班）、讀完就刪；過期不帶', async () => {
  for (const [age, expectOpen] of [[60e3, true], [11 * 60e3, false]]) {
    const { page, errors } = await newPage('admin', undefined, { duty: ['111'] });
    await page.addInitScript((at) => {
      if (!sessionStorage.getItem('test.synced')) { sessionStorage.setItem('tbx.fbpost.sync', JSON.stringify({ url: 'https://example.com/news/1', pages: ['222', '333'], at })); sessionStorage.setItem('test.synced', '1'); }
    }, Date.now() - age);
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.waitForSelector('#fbpostApp:not([hidden])');
    if (expectOpen) {
      // 寬版新增發文常駐，視窗可見不代表同步發文已填完：等到網址出現
      await page.waitForFunction(() => document.getElementById('link')?.value === 'https://example.com/news/1');
      await page.waitForFunction(() => document.querySelectorAll('#pages .chip.on').length === 2);
      assert.deepEqual(await page.$$eval('#pages .chip.on', (els) => els.map((e) => e.dataset.page)), ['222', '333']);
    } else {
      await page.waitForTimeout(500);
      assert.equal(await page.inputValue('#link').catch(() => ''), '', '超過 10 分鐘不帶（寬版新增發文常駐，看網址沒被填）');
    }
    assert.equal(await page.evaluate(() => sessionStorage.getItem('tbx.fbpost.sync')), null, '讀完就刪');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

// 排程發布頁首「社群即時」
const TICK = (pv, items, extra = {}) => ({ pvMin: pv, items, windowsAvailable: true, fetchedAt: Date.now(), nextRefreshAt: Date.now() + 60000, cached: false, stale: false, ...extra });
const TI = [
  { id: '1', title: '台北耶誕季開跑　市府公布交通管制與接駁資訊', href: 'https://news.tvbs.com.tw/politics/1', recent: 60, previous: 40, accel: 1.5 },
  { id: '2', title: '寒流來襲　氣象署發布低溫特報', href: 'https://news.tvbs.com.tw/life/2', recent: 45, previous: 0, accel: null }
];
const ME_T = (perms) => ({ admin: false, id: 'A3', name: '丙', group: '發文', perms, mode: 'company' });

test('社群即時：值班含「新聞」且有 ticker 權限才顯示；顯示「社群PV 約 N /分」與第一篇', async () => {
  const a = await newPage('companyOpen', undefined, { duty: ['111'], me: ME_T(['view', 'post', 'ticker']), ticker: TICK(1379, TI) });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#socTick:not([hidden])');
  await a.page.waitForFunction(() => document.querySelector('#socNum').textContent.includes('1,379'));
  assert.match(await a.page.textContent('#socKey'), /社群PV\s*約\s*1,379\s*\/分/);
  assert.match(await a.page.textContent('#socRoll'), /台北耶誕季開跑/);
  assert.equal(await a.page.evaluate(() => getComputedStyle(document.querySelector('#socRoll .ttl')).whiteSpace), 'nowrap');
  // 「約 N /5分」要完整落在這一列裡（曾被縮圖用的 .pv 樣式撐成 64px 高而被切掉）
  const g = await a.page.evaluate(() => { const r = document.querySelector('#socRoll .soc-row').getBoundingClientRect(), v = document.querySelector('#socRoll .spv').getBoundingClientRect(); return { rt: r.top, rb: r.bottom, vt: v.top, vb: v.bottom }; });
  assert.ok(g.vt >= g.rt - 0.5 && g.vb <= g.rb + 0.5, 'PV 超出列：' + JSON.stringify(g));
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('社群即時：值班沒有新聞、或沒有 ticker 權限，不顯示也不打 API', async () => {
  const a = await newPage('companyOpen', undefined, { duty: ['222'], me: ME_T(['view', 'post', 'ticker']), ticker: TICK(1, TI) });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#fbpostApp:not([hidden])');
  await a.page.waitForTimeout(400);
  assert.equal(await a.page.isVisible('#socTick'), false);
  assert.equal(a.api.tickCalls || 0, 0);
  await a.page.close();
  const b = await newPage('companyOpen', undefined, { duty: ['111'], me: ME_T(['view', 'post']), ticker: TICK(1, TI) });
  await b.page.goto(srv.url + 'tools/fbpost/index.html');
  await b.page.waitForSelector('#fbpostApp:not([hidden])');
  await b.page.waitForTimeout(400);
  assert.equal(await b.page.isVisible('#socTick'), false);
  assert.equal(b.api.tickCalls || 0, 0);
  await b.page.close();
});

test('社群即時：點文章＝開新增發文並帶入網址；更新失敗保留上次畫面', async () => {
  const a = await newPage('companyOpen', undefined, { duty: ['111'], me: ME_T(['view', 'post', 'ticker']), ticker: (n) => (n === 1 ? TICK(800, TI, { nextRefreshAt: Date.now() + 5000 }) : { __fail: true }) });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForFunction(() => document.querySelector('#socNum').textContent.includes('800'));
  await a.page.click('#socRow');
  await a.page.waitForFunction(() => document.querySelector('#link') && document.querySelector('#link').value === 'https://news.tvbs.com.tw/politics/1');
  // 失敗後（>=30 秒才重試，這裡不等），畫面仍是原來的數字與文章
  assert.match(await a.page.textContent('#socNum'), /800/);
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('社群即時：窄版（側欄寬度）疊成兩列，標題仍單行', async () => {
  const a = await newPage('companyOpen', { width: 420, height: 800 }, { duty: ['111'], me: ME_T(['view', 'post', 'ticker']), ticker: TICK(1379, TI) });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#socTick:not([hidden])');
  const box = await a.page.evaluate(() => { const r = document.querySelector('#socTick').getBoundingClientRect(), t = document.querySelector('#socRoll .ttl'); return { w: r.width, sw: document.documentElement.scrollWidth, ws: getComputedStyle(t).whiteSpace }; });
  assert.equal(box.ws, 'nowrap');
  assert.ok(box.sw <= 421, '不橫向溢出：' + box.sw);
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

for (const W of [1536, 1280, 1100]) test(`社群即時：寬螢幕（${W}px）整條置中於頁首，且不蓋到左右的按鈕`, async () => {
  const a = await newPage('companyOpen', { width: W, height: 800 }, { duty: ['111'], me: ME_T(['view', 'post', 'ticker']), ticker: TICK(2000, TI) });
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#socTick:not([hidden])');
  const g = await a.page.evaluate(() => { const h = document.querySelector('.fp-head').getBoundingClientRect(), s = document.querySelector('#socTick').getBoundingClientRect(), d = document.querySelector('#rsvBtn').getBoundingClientRect().width ? document.querySelector('#rsvBtn').getBoundingClientRect() : document.querySelector('#dutyBtn').getBoundingClientRect(), c = document.querySelector('.fp-head .conn-pill'); return { hc: (h.left + h.right) / 2, sc: (s.left + s.right) / 2, sl: s.left, sr: s.right, dr: d.right, cl: c ? c.getBoundingClientRect().left : 1e9 }; });
  assert.ok(Math.abs(g.hc - g.sc) <= 1.5, '置中：' + JSON.stringify(g));
  assert.ok(g.sl >= g.dr, '不蓋值班鈕：' + JSON.stringify(g));
  assert.ok(g.sr <= g.cl, '不蓋右邊膠囊：' + JSON.stringify(g));
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('社群即時：連續翻列後每一列都剛好對齊視窗（不上下錯位、不被切掉），各寬度皆然', async () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ id: String(i), title: '第 ' + i + ' 篇的長標題'.repeat(3), href: 'https://news.tvbs.com.tw/x/' + i, recent: 50 + i, previous: 0, accel: null }));
  for (const W of [1536, 1100, 420]) {
    const a = await newPage('companyOpen', { width: W, height: 800 }, { duty: ['111'], me: ME_T(['view', 'post', 'ticker']), ticker: TICK(900, many) });
    await a.page.addInitScript(() => { const st = window.setInterval; window.setInterval = (f, ms, ...r) => st(f, ms === 5000 ? 900 : ms, ...r); });   // 5 秒換一列加速成 0.9 秒（大於 0.5 秒動畫）
    await a.page.goto(srv.url + 'tools/fbpost/index.html');
    await a.page.waitForSelector('#socTick:not([hidden])');
    for (let step = 0; step < 7; step++) {
      await a.page.evaluate(() => new Promise((res) => document.querySelector('#socRoll').addEventListener('transitionend', () => res(), { once: true })));   // 等這一步動畫結束
      const g = await a.page.evaluate(() => {
        const box = document.querySelector('#socRow').getBoundingClientRect(), bt = box.top + 0, rows = [...document.querySelectorAll('#socRoll .soc-row')];
        const vis = rows.map((r) => r.getBoundingClientRect()).filter((r) => r.bottom > box.top + 1 && r.top < box.bottom - 1);
        return { bt: box.top, bb: box.bottom, vis: vis.map((r) => [Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10]) };
      });
      assert.equal(g.vis.length, 1, `W${W} 步驟${step} 同時露出多列（錯位）：${JSON.stringify(g)}`);
      assert.ok(Math.abs(g.vis[0][0] - g.bt) < 1.5 && Math.abs(g.vis[0][1] - g.bb) < 1.5, `W${W} 步驟${step} 沒對齊：${JSON.stringify(g)}`);
      // 每一列的排名、標題、PV、倍數都要垂直置中（中心與視窗中心差 < 2px）
      const cs = await a.page.evaluate(() => { const box = document.querySelector('#socRow').getBoundingClientRect(), mid = (box.top + box.bottom) / 2; const r = [...document.querySelectorAll('#socRoll .soc-row')].find((x) => { const b = x.getBoundingClientRect(); return b.bottom > box.top + 1 && b.top < box.bottom - 1; }); return [...r.children].map((c) => { const b = c.getBoundingClientRect(); return Math.round(Math.abs((b.top + b.bottom) / 2 - mid) * 10) / 10; }); });
      assert.ok(cs.every((d) => d < 2), `W${W} 步驟${step} 沒垂直置中：${JSON.stringify(cs)}`);
    }
    assert.deepEqual(a.errors, []);
    await a.page.close();
  }
});

// 新增發文標題列「今日 RD」：貼網址後比對新聞粉／少康／娛樂
const RDROWS = { news: [{ t: '00:01', text: '4046330/圖文/taipei-xmas' }, { t: '23:58', text: '4046330/圖文/taipei-xmas' }, { t: '10:00', text: '4000001/圖文/other' }], shaokang: [], ent: [{ t: '00:02', text: '4046330/文字/taipei-xmas' }] };
const rdOpts = (extra = {}) => ({ duty: ['111'], noWide: false, rdDay: (b) => ({ rows: RDROWS[b.page] || [], range: { from: '08:00', to: '23:59' } }), ...extra });

test('今日 RD：貼上網址只讀新聞粉／少康／娛樂三個區段，列出已發（✓）與預排時間', async () => {
  const a = await newPage('admin', undefined, rdOpts());
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#fbpostApp:not([hidden])');
  await a.page.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
  await a.page.waitForSelector('#rdCheck.is-posted');
  const t = await a.page.textContent('#rdCheck');
  assert.match(t, /新聞\s*✓ 00:01\s*23:58 預排/);
  assert.match(t, /少康粉\s*—/);
  assert.match(t, /娛樂\s*✓ 00:02/);
  assert.equal(await overflow(a.page), 0, '不橫向溢出');
  assert.deepEqual([...new Set(a.api.rdDays.map((x) => x.page))].sort(), ['ent', 'news', 'shaokang']);
  assert.ok(a.api.rdDays.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date)));
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('今日 RD：三個區段都沒有這篇＝提示；網址不是新聞編號＝說明；清空網址＝回到預留列', async () => {
  const a = await newPage('admin', undefined, rdOpts());
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await a.page.waitForSelector('#fbpostApp:not([hidden])');
  await a.page.waitForSelector('#rdCheck.is-idle');   // 還沒填網址就先顯示預留列
  assert.equal(await a.page.isVisible('#rdCheck'), true);
  await a.page.fill('#link', 'https://news.tvbs.com.tw/politics/4099999');
  await a.page.waitForSelector('#rdCheck.is-none');
  assert.match(await a.page.textContent('#rdCheck'), /都還沒有這篇/);
  await a.page.fill('#link', 'https://example.com/abc');
  await a.page.waitForFunction(() => /無法比對/.test(document.querySelector('#rdCheck').textContent));
  await a.page.fill('#link', '');
  await a.page.waitForSelector('#rdCheck.is-idle');
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('今日 RD：RD 沒設定或讀不到＝整條不顯示、不跳錯誤；單一區段讀不到只標讀不到', async () => {
  const off = await newPage('admin', undefined, rdOpts({ rdDay: () => ({ __err: 'rundown_off' }) }));
  await off.page.goto(srv.url + 'tools/fbpost/index.html');
  await off.page.waitForSelector('#fbpostApp:not([hidden])');
  await off.page.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
  await off.page.waitForTimeout(1200);
  assert.equal(await off.page.evaluate(() => document.querySelector('#rdCheck').hidden), true);
  assert.deepEqual(off.errors, []);
  await off.page.close();
  const one = await newPage('admin', undefined, rdOpts({ rdDay: (b) => (b.page === 'ent' ? { __err: 'rundown_noread' } : { rows: RDROWS[b.page] || [], range: { from: '08:00', to: '23:59' } }) }));
  await one.page.goto(srv.url + 'tools/fbpost/index.html');
  await one.page.waitForSelector('#fbpostApp:not([hidden])');
  await one.page.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
  await one.page.waitForSelector('#rdCheck.is-posted');
  assert.match(await one.page.textContent('#rdCheck'), /娛樂\s*讀不到/);
  await one.page.close();
});

test('預留 RD：值班粉專的 RD 區段、起訖可改、顯示結果', async () => {
  const { page, api, errors } = await newPage('admin', undefined, { duty: ['111', '222', '333'] });
  try {
    await page.goto(srv.url + 'tools/fbpost/index.html');
    await page.click('#rsvBtn');
    assert.equal(await page.textContent('#rsvPages'), '新聞、娛樂', '沒有 RD 區段的國際不列');
    await page.fill('#rsvFrom', '19:00');
    await page.fill('#rsvTo', '23:55');
    await page.click('#rsvOk');
    await page.waitForFunction(() => /填了 58 格/.test(document.getElementById('rsvMsg').textContent));
    assert.equal(api.reserves.length, 1);
    assert.deepEqual([api.reserves[0].pages, api.reserves[0].from, api.reserves[0].to], [['news', 'ent'], '19:00', '23:55']);
    assert.match(await page.textContent('#rsvMsg'), /新聞：填了 58 格（2 格原本就有）/);
    await page.click('#rsvCancel');
    // 「預留 RD」不能被置中的「社群即時」蓋住（各種寬版寬度）
    for (const width of [1100, 1280, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      const hit = await page.evaluate(() => {
        document.getElementById('socTick').hidden = false;
        const s = document.getElementById('socTick').getBoundingClientRect(), r = document.getElementById('rsvBtn').getBoundingClientRect();
        return r.right > s.left && r.left < s.right && r.bottom > s.top && r.top < s.bottom;
      });
      assert.equal(hit, false, `寬度 ${width}`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.click('#rsvBtn');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'reserve.png') });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('今日 RD 在模式列下方整列（橫跨預覽與網址欄）、固定一行：比對結果出現時，模式列、網址欄、分隔線都不位移', async () => {
  for (const width of [1158, 1366, 1920]) {
    const a = await newPage('admin', { width, height: 850 }, rdOpts());
    await a.page.goto(srv.url + 'tools/fbpost/index.html');
    await openPost(a.page);
    await a.page.click('#modeSeg [data-mode=text]');
    await a.page.waitForTimeout(500);
    const pos = () => a.page.evaluate(() => ['#modeSeg button', '#videoModes button', '#link', '#postFoot'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return s === '#link' ? `y${Math.round(b.y)}` : `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)}`; }));   // 網址欄只看高度位置（中欄出現捲軸時會左右讓出幾 px）
    const before = await pos();
    await a.page.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
    await a.page.waitForSelector('#rdCheck.is-posted');
    await a.page.waitForTimeout(300);
    assert.deepEqual(await pos(), before, `W${width} 版面位移`);
    const rd = await a.page.locator('#rdCheck').boundingBox(), head = await a.page.locator('.post-head').boundingBox();
    const left = await a.page.locator('.compose > .left').boundingBox(), right = await a.page.locator('.compose > .right').boundingBox();
    assert.ok(rd.y >= head.y + head.height && rd.y + rd.height <= left.y + 1, `W${width} 今日 RD 要在模式列分隔線下方、兩欄上方`);
    assert.ok(rd.x < left.x + left.width && rd.x + rd.width > right.x, `W${width} 今日 RD 要橫跨兩欄`);
    assert.ok(rd.height < 36, `W${width} 固定一行`);
    // 時段過多：不換行、左右可滑，還有內容那一側淡出
    const track = await a.page.$eval('#rdCheck .rdc-track', async (t) => {
      for (let i = 0; i < 40; i++) t.insertAdjacentHTML('beforeend', '<span class="rdc-g"><i class="done">12:00</i></span>');
      await new Promise((r) => setTimeout(r, 200));
      return { more: t.scrollWidth > t.clientWidth, fade: t.style.getPropertyValue('--sf-r'), h: t.parentElement.offsetHeight };
    });
    assert.ok(track.more && track.fade === '40px' && track.h < 36, JSON.stringify(track));
    if (SHOT) await a.page.screenshot({ path: path.join(SHOT, `rd-row-${width}.png`) });
    assert.deepEqual(a.errors, []);
    await a.page.close();
  }
});

test('13 吋 MacBook（1280×700）：左欄預覽、按鈕列、色票不用捲就看得到全部', async () => {
  const a = await newPage('admin', { width: 1280, height: 700 }, rdOpts());
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(a.page);
  // 矮螢幕膠囊縮成 36px，裡面的按鈕不能比外框高（否則文字偏下）
  const chips = await a.page.$$eval('#pages .chip', (list) => list.map((c) => [c.clientHeight, c.querySelector('.chip-l').offsetHeight]));
  assert.ok(chips.length && chips.every(([box, btn]) => btn <= box), JSON.stringify(chips));
  for (const mode of ['image', 'color', 'text']) {
    await a.page.click(`#modeSeg [data-mode=${mode}]`);
    await a.page.waitForTimeout(400);
    const r = await a.page.$eval('.compose > .left', (el) => ({ client: el.clientHeight, scroll: el.scrollHeight }));
    assert.ok(r.scroll <= r.client + 1, `${mode}：左欄超出 ${r.scroll - r.client}px`);
    if (SHOT) await a.page.screenshot({ path: path.join(SHOT, `fit-${mode}.png`) });
  }
  assert.deepEqual(a.errors, []);
  await a.page.close();
});

test('模式列：放得下兩組都展開；放不下才把另一組收成鈕，字級和展開的一樣', async () => {
  const a = await newPage('admin', { width: 1440, height: 660 }, rdOpts());
  await a.page.goto(srv.url + 'tools/fbpost/index.html');
  await openPost(a.page);
  await a.page.click('#modeSeg [data-mode=color]');
  const shown = () => a.page.evaluate(() => Object.fromEntries(['modeSeg', 'videoModes', 'postPill', 'videoPill'].map((id) => [id, document.getElementById(id).offsetWidth > 0])));
  const fits = () => a.page.$eval('#postModes', (el) => el.scrollWidth <= el.clientWidth + 1);
  const size = async (width, height) => { await a.page.setViewportSize({ width, height }); await a.page.waitForTimeout(400); };
  const BOTH = { modeSeg: true, videoModes: true, postPill: false, videoPill: false };
  const shot = async (name) => { if (SHOT) await a.page.screenshot({ path: path.join(SHOT, `modes-${name}.png`) }); };
  for (const [width, height] of [[900, 800], [1280, 700], [1440, 660], [1920, 1000]]) {
    await size(width, height);
    assert.deepEqual(await shown(), BOTH, `${width}×${height}`);
    assert.equal(await fits(), true);
    await shot(`post-${width}`);
    await a.page.click('#videoModes [data-video=youtube]');
    await a.page.waitForTimeout(400);
    assert.deepEqual(await shown(), BOTH, `${width}×${height} 影片模式也不收合`);
    assert.equal(await fits(), true);
    await shot(`video-${width}`);
    await a.page.click('#modeSeg [data-mode=color]');
  }
  await size(1115, 700);
  assert.deepEqual(await shown(), { modeSeg: true, videoModes: false, postPill: false, videoPill: true });
  assert.equal(await fits(), true);
  const look = await a.page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return { pill: getComputedStyle(q('#videoPill')).fontSize, seg: getComputedStyle(q('#modeSeg button')).fontSize, ph: q('#videoPill').offsetHeight, sh: q('#modeSeg').offsetHeight };
  });
  assert.equal(look.pill, look.seg, '收合鈕和展開的字級相同');
  assert.equal(look.ph, look.sh, '收合鈕和分段鈕同高');
  await shot('post-narrow');
  await a.page.click('#videoPill');
  await a.page.waitForSelector('#postPill', { state: 'visible' });
  assert.deepEqual(await shown(), { modeSeg: false, videoModes: true, postPill: true, videoPill: false });
  assert.equal(await fits(), true);
  assert.equal(await a.page.getAttribute('#videoModes [data-video=youtube]', 'aria-pressed'), 'true');
  await shot('video-narrow');
  await a.page.click('#postPill');
  await a.page.waitForSelector('#videoPill', { state: 'visible' });
  assert.equal(await a.page.getAttribute('#modeSeg [data-mode=color]', 'aria-pressed'), 'true', '回到原本的發文形式');
  assert.equal(await a.page.isHidden('#postVideoFrame'), true);
  await size(1920, 850);
  assert.deepEqual(await shown(), BOTH, '變寬後展開回來');
  assert.deepEqual(a.errors, []);
  await a.page.close();
});
