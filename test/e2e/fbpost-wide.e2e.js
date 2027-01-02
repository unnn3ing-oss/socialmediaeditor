// 排程發布網頁版滿版三欄（html.wide）：版面與抽屜。外掛側邊欄、≤820px 維持原本彈窗行為。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { fakeAsset, API_BASE, presetDuty } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 1, rd: 'news', noTextUtm: false }, { id: '222', short: '娛樂', order: 2, rd: 'ent', noTextUtm: true }];
const SHOT = process.env.WIDE_SHOT_DIR;

// opts.side＝模擬外掛側邊欄（一開始就加 is-side）；opts.me＝/fb/me 回應；opts.mode＝先寫入 localStorage 的版面
async function open(viewport, opts = {}) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (opts.clock) {
    const [day, time] = opts.clock.split('T');
    await page.addInitScript((shift) => localStorage.setItem('tbx.fbpost.duty', JSON.stringify({ shift, pages: [] })),
      day + (time < '14:30:00' ? '-am' : '-pm'));
  } else await presetDuty(page, opts.duty || []);
  if (opts.mode) await page.addInitScript((m) => { try { localStorage.setItem('tbx.fbpost.wideMode', m); } catch {} }, opts.mode);
  if (opts.side) await page.route('**/tools/fbpost/index.html', async (r) => {
    const res = await r.fetch();
    r.fulfill({ response: res, body: (await res.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
  });
  if (opts.clock) await page.clock.setFixedTime(new Date(opts.clock));
  const soon = Math.floor(Date.now() / 1000) + 7200;
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), p = new URL(req.url()).pathname;
    const json = (data) => r.fulfill({ status: 200, headers: CORS, json: { ok: true, data } });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p === '/auth/status') return json({ company: true, exp: soon, admin: true });
    if (p === '/fb/me') return json(opts.me || { admin: true });
    if (p === '/fb/pages') return json(PAGES);
    if (p === '/fb/threads/accounts' && opts.threads) { await opts.threadsGate; return json(opts.threads); }
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/rundown/day') { (opts.rdCalls || []).push(req.postDataJSON()); return opts.rd ? json(opts.rd) : r.fulfill({ status: 502, headers: CORS, json: { ok: false, code: 'rundown_noread', error: 'RD 讀取尚未設定' } }); }
    if (p === '/rundown/q2359') { (opts.qCalls || []).push(req.postDataJSON()); return opts.q ? json({ blocks: opts.q }) : r.fulfill({ status: 502, headers: CORS, json: { ok: false, code: 'rundown_noread', error: '2359 清單尚未啟用' } }); }
    if (p === '/fb/scheduled' && opts.sched) return json(opts.sched);
    if (p === '/fb/scheduled') return json([{ id: '111_7', message: '排好的貼文'.repeat(8), at: soon, picture: 'data:image/png;base64,' + fakeAsset().toString('base64'), comment: 'pending' }]);
    if (p === '/fb/published') return json({ items: [{ id: '111_5', message: '已發的貼文', time: new Date().toISOString(), picture: null, url: 'https://www.facebook.com/111/posts/5', comment: 'done' }], next: null });
    if (p === '/fb/presets') return json([]);
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  await page.goto(srv.url + 'tools/fbpost/index.html');
  await page.waitForSelector('#fbpostApp:not([hidden])');
  return { page, errors };
}
const box = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
const waitPost = (page) => page.waitForFunction(() => !document.documentElement.classList.contains('wide-loading') && !document.getElementById('postDlg').hidden && !!document.querySelector('#pages .chip'));

test('1920：三欄都在，新增發文不用按就看得到，網址欄可輸入', async () => {
  const { page, errors } = await open({ width: 1920, height: 1000 });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('wide')), true);
  await waitPost(page);
  const l = await box(page, '#rdBoard'), c = await box(page, '#postDlg'), r = await box(page, '#listCard');
  assert.equal(l.w, 320); assert.equal(r.w, 380);
  assert.ok(l.x < c.x && c.x < r.x, '左中右');
  assert.ok(c.w > 1000, '中欄最寬：' + c.w);
  assert.equal(await page.isVisible('#newBtn'), false, '常駐，不顯示「＋ 新增發文」');
  assert.equal(await page.isVisible('#dlgClose'), false, '不顯示 ×');
  assert.equal(await page.isVisible('#leadPreviewActions #presetPick'), true);
  assert.equal(await page.isVisible('#frameRow .raw-btn'), false);
  await page.click('#modeSeg [data-mode=text]');
  await page.click('#sideRawMode');
  assert.equal(await page.getAttribute('#sideRawMode', 'aria-pressed'), 'true');
  assert.equal(await page.isVisible('#imgArea'), true);
  await page.click('#modeSeg [data-mode=image]');
  assert.equal(await page.getAttribute('#sideRawMode', 'aria-pressed'), 'false');
  assert.equal(await page.isVisible('#wideSeg'), false, '≥1600 不顯示 A／B 切換');
  assert.equal(await page.locator('#rdBoardBody').count(), 1);
  await page.fill('#link', 'https://news.tvbs.com.tw/x/1');
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/x/1');
  // 頁面本身不捲、列表在欄內
  // 欄內不顯示原生捲軸（改用 ui/scrollfade 淡出提示），且元件已掛上
  const sb = await page.evaluate(() => ['.compose > .left', '.compose > .right', '#tab-sched'].map((q) => { const e = document.querySelector(q); return { q, bar: e.offsetWidth - e.clientWidth, on: e.style.getPropertyValue('--sf-b') !== '' }; }));
  for (const b of sb) { assert.equal(b.bar, 0, b.q + ' 沒有捲軸'); assert.equal(b.on, true, b.q + ' 已掛 scrollfade'); }
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  await page.waitForSelector('#schedList li');
  // Esc 不關閉；body 沒鎖捲動、背景沒 inert
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#postDlg'), true);
  assert.equal(await page.evaluate(() => document.querySelector('main.fp').inert), false);
  assert.equal(await page.evaluate(() => typeof window.fbpostWide.isWide === 'function' && window.fbpostWide.isWide()), true);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'wide-1920.png') });
  assert.deepEqual(errors, []);
  await page.close();
});

test('1280：預設 B 展開；切 A 簡潔變側邊條，點左側邊條滑出浮層，Esc 收回；重新整理記得 A', async () => {
  const { page, errors } = await open({ width: 1280, height: 800 });
  await waitPost(page);
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('wide-b')), true);
  assert.equal(await page.isVisible('#wideSeg'), true);
  const l = await box(page, '#rdBoard'), r = await box(page, '#listCard'), c = await box(page, '#postDlg');
  // 預設 320／380 放不下，兩側按比例縮（1280 → 254／298），中欄留 ≥680
  assert.equal(l.w, 254); assert.equal(r.w, 298);
  assert.ok(c.w >= 680, '中欄：' + c.w);
  // 預覽與欄位一律左右排；套版切換跟著預覽寬
  const cv = await box(page, '#cvWrap'), ln = await box(page, '#link'), fr = await box(page, '#frameRow');
  assert.ok(cv.w >= 259 && cv.w <= 401, '預覽寬 ' + cv.w);
  assert.ok(ln.x > cv.x + cv.w, '欄位在預覽右邊');
  assert.ok(Math.abs(fr.w - cv.w) <= 2, `套版切換 ${fr.w} 跟預覽 ${cv.w} 同寬`);
  assert.equal(await page.isVisible('#railL'), false);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'wide-1280-b.png') });
  await page.click('#wideSeg [data-wm="A"]');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbpost.wideMode')), 'A');
  await page.waitForSelector('#railL', { state: 'visible' });
  assert.equal(await page.isVisible('#railR'), true);
  assert.equal((await box(page, '#railL')).w, 44);
  await page.waitForSelector('#rdBoard', { state: 'hidden' });   // 收起時（滑出動畫後）看不到左欄
  await page.waitForSelector('#listCard', { state: 'hidden' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.rail-t')).writingMode), 'vertical-rl');
  assert.ok((await box(page, '#postDlg')).w > 1100, '中欄最寬');
  await page.click('#railL');
  await page.waitForSelector('#rdBoard', { state: 'visible' });
  await page.waitForFunction(() => document.getElementById('rdBoard').getBoundingClientRect().left >= 0);
  assert.equal((await box(page, '#rdBoard')).w, 320);
  assert.equal(await page.isVisible('#wideShade'), true);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'wide-1280-a-open.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#rdBoard', { state: 'hidden' });
  assert.equal(await page.isVisible('#wideShade'), false);
  // 右側邊條＋點遮罩收回
  await page.click('#railR');
  await page.waitForSelector('#listCard', { state: 'visible' });
  assert.equal((await box(page, '#listCard')).w, 380);
  await page.mouse.click(300, 400);
  await page.waitForSelector('#listCard', { state: 'hidden' });
  assert.equal(await page.isVisible('#postDlg'), true, '中欄一直都在');
  // 重新整理仍是 A
  await page.reload();
  await page.waitForSelector('#fbpostApp:not([hidden])');
  await page.waitForSelector('#railL', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('wide-a')), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('寬度跨過 820px：窄版變回彈窗（內容保留、× 可關、按「＋ 新增發文」再開），再拉寬又常駐', async () => {
  const { page, errors } = await open({ width: 1280, height: 800 });
  await waitPost(page);
  await page.fill('#link', 'https://news.tvbs.com.tw/x/2');
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForFunction(() => !document.documentElement.classList.contains('wide'));
  // 正在編輯的新增發文變回彈窗（背景 inert、鎖捲動），內容還在
  assert.equal(await page.isVisible('#postDlg'), true);
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/x/2', '內容保留');
  assert.equal(await page.isVisible('#rdBoard'), false);
  assert.equal(await page.isVisible('#dlgClose'), true);
  assert.equal(await page.evaluate(() => document.querySelector('main.fp').inert), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#postDlg', { state: 'hidden' });
  assert.equal(await page.isVisible('#newBtn'), true);
  await page.click('#newBtn');
  await page.waitForSelector('#postDlg', { state: 'visible' });
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/x/2', '再開內容保留');
  await page.click('#dlgClose');
  await page.waitForSelector('#postDlg', { state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.documentElement.classList.contains('wide'));
  await waitPost(page);
  assert.equal(await page.inputValue('#link'), 'https://news.tvbs.com.tw/x/2');
  assert.equal(await page.evaluate(() => document.body.classList.contains('no-scroll')), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄（is-side）與沒有新增發文權限：不進寬版，維持原本彈窗', async () => {
  const s = await open({ width: 1280, height: 800 }, { side: true });
  await s.page.waitForTimeout(300);
  assert.equal(await s.page.evaluate(() => document.documentElement.classList.contains('wide')), false);
  assert.equal(await s.page.isVisible('#postDlg'), false);
  assert.equal(await s.page.isVisible('#rdBoard'), false);
  assert.equal(await s.page.isVisible('#wideSeg'), false);
  await s.page.click('#newBtn');
  await s.page.waitForSelector('#postDlg', { state: 'visible' });
  assert.deepEqual(s.errors, []);
  await s.page.close();
  const n = await open({ width: 1280, height: 800 }, { me: { perms: ['view'] } });
  await n.page.waitForTimeout(300);
  assert.equal(await n.page.evaluate(() => document.documentElement.classList.contains('wide')), false);
  assert.equal(await n.page.isVisible('#postDlg'), false);
  assert.deepEqual(n.errors, []);
  await n.page.close();
});

test('手機 390px：不進寬版，兩步驟照舊', async () => {
  const { page, errors } = await open({ width: 390, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('wide')), false);
  await page.click('#newBtn');
  await page.waitForSelector('#postDlg', { state: 'visible' });
  assert.equal(await page.isVisible('#mNext'), true);
  assert.deepEqual(errors, []);
  await page.close();
});

// 左欄 RD 狀態（rdboard.js）：時間軸、空檔、排這裡、右欄對帳（固定時間 2026-12-04 10:02 本機）
test('左欄 RD：每 5 分鐘一列、空檔留空列、排這裡改排程時間、右欄 RD 對帳', async () => {
  const sec = (hm) => Math.floor(new Date('2026-12-04T' + hm + ':00').getTime() / 1000);
  const rdCalls = [];
  const { page, errors } = await open({ width: 1920, height: 1000 }, {
    clock: '2026-12-04T10:02:00', rdCalls,
    rd: { rows: [{ t: '10:00', text: '4120001/圖文/甲' }, { t: '10:05', text: '4120002/文字/乙' }, { t: '10:20', text: '/文字/' }, { t: '10:30', text: '4120760/圖文/丙' }, { t: '10:31', text: '熱文/丁' }], range: { from: '10:00', to: '10:59' } },
    sched: [{ id: '111_7', message: '有在 RD', at: sec('10:30'), aid: '4120760', comment: 'pending' }, { id: '111_8', message: '不在 RD', at: sec('10:45'), aid: '4999999', comment: 'pending' }]
  });
  await waitPost(page);
  await page.waitForSelector('#rdBoardBody .rdb-row');
  assert.deepEqual(rdCalls[0], { date: '2026-12-04', page: 'news' });
  // 10:00～10:55 共 12 格：有稿 10:00、10:05、10:30（同格兩則）；10:20 是預留格算空檔 → 空檔 9
  const gaps = await page.$$eval('#rdBoardBody .rdb-row.gap .rdb-t', (a) => a.map((x) => x.textContent));
  assert.deepEqual(gaps, ['10:10', '10:15', '10:20', '10:25', '10:35', '10:40', '10:45', '10:50', '10:55']);
  assert.equal(await page.textContent('#rdRailBadge'), '9', '空檔數在左欄頁籤徽章');
  assert.equal(await page.locator('#rdBoardBody .rdb-stat').count(), 0, '已排／未排程／最近空檔三塊已拿掉');
  assert.equal(await page.$$eval('#rdBoardBody .rdb-row:not(.gap)', (a) => a.length), 4, '有稿 4 則（含熱文），預留格不列');
  assert.ok(await page.isVisible('#rdBoardBody .rdb-now'), '現在時間線');
  // 10:10 離現在不到 10 分鐘：沒有「排這裡」；10:15 有
  const place = (t) => page.locator('#rdBoardBody .rdb-row.gap', { hasText: t }).locator('.rdb-place');
  assert.equal(await place('10:10').count(), 0);
  await place('10:15').click();
  assert.match(await page.textContent('#rdBoardBody .rdb-msg'), /先在下方勾選/);
  await page.click('#pages .chip[data-page="111"] .chip-l');
  await place('10:15').click();
  assert.match(await page.textContent('#pages .chip[data-page="111"] .chip-r'), /排程 10:15/);
  assert.match(await page.textContent('#rdBoardBody .rdb-msg'), /1 個粉專改成排程 10:15/);
  await page.fill('#link', 'https://news.tvbs.com.tw/life/482716');
  await page.click('#modeSeg [data-mode=text]');
  await page.click('.rd-switch');
  await page.fill('#rdSlug', '週末天氣');
  assert.match(await page.textContent('.rdb-draft-text'), /482716\/文字\/週末天氣/);
  await page.click('#modeSeg [data-mode=color]');
  await page.waitForFunction(() => document.querySelector('.rdb-draft-text')?.textContent.includes('482716/圖文/週末天氣'));
  // 右欄對帳
  await page.waitForSelector('#listCard .rd-mark');
  const marks = await page.$$eval('#listCard li[data-aid]', (a) => a.map((li) => [li.dataset.aid, (li.querySelector('.rd-mark') || {}).textContent]));
  assert.deepEqual(marks.sort(), [['4120760', 'RD ✓'], ['4999999', 'RD 沒有']]);
  // 重新讀取帶 fresh
  await page.click('#rdBoardBody .rdb-reload');
  for (let i = 0; i < 50 && !rdCalls.at(-1).fresh; i++) await page.waitForTimeout(100);
  assert.equal(rdCalls.at(-1).fresh, true);
  assert.deepEqual(errors, []);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'wide-rd-1920.png') });
  await page.close();
});

test('左欄 RD：Apps Script 補丁還沒貼 → 顯示設定提示，其他照常', async () => {
  const { page, errors } = await open({ width: 1920, height: 1000 });
  await waitPost(page);
  await page.waitForSelector('#rdBoardBody .rdb-err');
  assert.match(await page.textContent('#rdBoardBody .rdb-err'), /RD 讀取尚未設定/);
  assert.equal(await page.$$eval('#listCard .rd-mark', (a) => a.length), 0, '讀不到不顯示對帳');
  await page.waitForSelector('#rdBoardBody .rdq-msg.err');
  assert.match(await page.textContent('#rdBoardBody .rdq'), /2359 清單尚未啟用/, '清單也顯示啟用提示、沒有重試鈕');
  assert.equal(await page.locator('#rdBoardBody .rdq-retry').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('左欄 2359／網新 清單：只列已填 SLUG、現在前後 2 小時、由早到晚、不顯示捲軸', async () => {
  const qCalls = [];
  const { page, errors } = await open({ width: 1920, height: 1000 }, {
    clock: '2026-12-04T20:12:00', qCalls,
    rd: { rows: [{ t: '20:00', text: '4120001/圖文/甲' }], range: { from: '20:00', to: '20:59' } },
    q: [{ t: '22:00', items: [{ text: 'Reels/加班日常' }] }, { t: '18:00', items: [{ text: 'Reels/颱風假' }, { text: '網新/長片' }] }, { t: '20:00', items: [{ text: 'Reels/跨年' }] }, { t: '15:00', items: [{ text: 'Reels/太早' }] }]
  });
  await waitPost(page);
  await page.waitForSelector('#rdBoardBody .rdq-it');
  assert.deepEqual(qCalls[0], { date: '2026-12-04', page: 'news' });
  assert.deepEqual(await page.$$eval('#rdBoardBody .rdq-grp', (a) => a.map((x) => x.textContent)), ['18:00–18:59已過', '20:00–20:59● 現在', '22:00–22:59之後'], '15:00 超過 2 小時不列');
  assert.deepEqual(await page.$$eval('#rdBoardBody .rdq-tx', (a) => a.map((x) => x.textContent)), ['Reels/颱風假', '網新/長片', 'Reels/跨年', 'Reels/加班日常']);
  assert.equal(await page.textContent('#rdBoardBody .rdq-n'), '4 則');
  assert.equal(await page.$eval('#rdBoardBody .rdq-body', (e) => getComputedStyle(e).scrollbarWidth), 'none', '捲軸隱藏，同上方時間軸');
  assert.equal(await page.locator('#rdBoardBody .rdb-stat').count(), 0);
  // 上緣把手：拖曳／方向鍵調高度、記住、雙擊恢復
  const h0 = (await box(page, '#rdBoardBody .rdq')).h, g = await box(page, '#rdBoardBody .rdq-grip');
  await page.mouse.move(g.x + g.w / 2, g.y + g.h / 2); await page.mouse.down();
  await page.mouse.move(g.x + g.w / 2, g.y + g.h / 2 - 120, { steps: 5 }); await page.mouse.up();
  const h1 = (await box(page, '#rdBoardBody .rdq')).h;
  assert.ok(h1 > h0 + 100, `往上拖變高：${h0} → ${h1}`);
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbpost.rdqh')), String(h1), '高度記住');
  await page.focus('#rdBoardBody .rdq-grip'); await page.keyboard.press('ArrowDown');
  assert.equal((await box(page, '#rdBoardBody .rdq')).h, h1 - 24, '方向鍵 ↓ 矮 24px');
  await page.dblclick('#rdBoardBody .rdq-grip');
  assert.equal((await box(page, '#rdBoardBody .rdq')).h, h0, '雙擊恢復預設');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbpost.rdqh')), null);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'wide-q2359.png') });
  await page.click('#rdBoardBody .rdb-reload');
  await page.waitForFunction(() => document.querySelector('#rdBoardBody .rdb-reload')?.textContent.includes('重讀'));
  assert.equal(qCalls[qCalls.length - 1].fresh, true, '按重新讀取 → 清單也 fresh 重讀');
  assert.deepEqual(errors, []);
  await page.close();
});

test('兩側欄寬可拖曳、記住、雙擊恢復；發文形式切換與右欄分頁同高；預覽與輸入欄維持 4：6', async () => {
  const { page, errors } = await open({ width: 1920, height: 1000 });
  await waitPost(page);
  // 發文形式切換 34px＝右欄「已排程｜已發佈」
  const mh = await page.$eval('#modeSeg button', (e) => e.getBoundingClientRect().height);
  const th = await page.$eval('#listCard .tabs button', (e) => e.getBoundingClientRect().height);
  assert.equal(mh, th);
  const cv0 = await box(page, '#cvWrap');
  assert.equal(cv0.w, 400, '寬螢幕預覽 400');
  // 拖左欄 +100
  const g = await box(page, '#gripL');
  await page.mouse.move(g.x + g.w / 2, g.y + 200); await page.mouse.down();
  await page.mouse.move(g.x + g.w / 2 + 100, g.y + 200, { steps: 5 }); await page.mouse.up();
  assert.equal((await box(page, '#rdBoard')).w, 420);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('tbx.fbpost.colw'))), { l: 420, r: 380 });
  // 拖右欄到最大：中欄縮，預覽欄跟著比例縮（輸入欄維持約 6 成）
  await page.focus('#gripR');
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
  assert.equal((await box(page, '#listCard')).w, 560, '右欄最大 560');
  const lw = (await box(page, '.compose > .left')).w, rw = (await box(page, '.compose > .right')).w, share = lw / (lw + rw);
  assert.ok(share > 0.37 && share < 0.43, '預覽欄比例 ' + share);
  // 重新整理記得
  await page.reload(); await waitPost(page);
  assert.equal((await box(page, '#rdBoard')).w, 420);
  assert.equal((await box(page, '#listCard')).w, 560);
  // 視窗變窄：中欄最少 640，預覽縮到不低於 260
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.waitForTimeout(100);
  const c = await box(page, '#postDlg'), cv = await box(page, '#cvWrap'), ln = await box(page, '#link');
  assert.ok(c.w >= 680, '中欄 ' + c.w);
  assert.ok(cv.w >= 259, '預覽 ' + cv.w);
  assert.ok(ln.w >= 298, '輸入框 ' + ln.w);
  // 雙擊恢復預設
  await page.setViewportSize({ width: 1920, height: 1000 }); await page.waitForTimeout(100);
  await page.dblclick('#gripL'); await page.dblclick('#gripR');
  assert.equal((await box(page, '#rdBoard')).w, 320);
  assert.equal((await box(page, '#listCard')).w, 380);
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄：新增發文標題列的空白有小 Claude；網頁版沒有', async () => {
  const s = await open({ width: 366, height: 900 }, { side: true });
  assert.equal(await s.page.locator('.bd-rig').count(), 0, '視窗沒開之前不載入');
  await s.page.click('#newBtn');
  await s.page.waitForSelector('#postDlg', { state: 'visible' });
  await s.page.waitForSelector('#postBuddy .bd-rig');
  await s.page.waitForFunction(() => !document.querySelector('#postBuddy').classList.contains('bd-paused'), null, { timeout: 3000 });
  const b = await s.page.$eval('#postBuddy .buddy', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; });
  const t = await s.page.$eval('#postTitle', (e) => e.getBoundingClientRect().right);
  const lv = (await s.page.isVisible('#liveState')) ? await s.page.$eval('#liveState', (e) => e.getBoundingClientRect().left) : null;
  assert.ok(b.l >= t - 1, '在標題右邊');
  if (lv != null) assert.ok(b.r <= lv + 1, '不壓到即時狀態');
  assert.equal(await s.page.$eval('#postBuddy', (e) => getComputedStyle(e).pointerEvents), 'none');
  // 點牠：對話泡泡完整留在頁面裡（上方是外掛自己的分頁列，超出去會被切掉）
  await s.page.click('#postBuddy .buddy', { force: true });
  await s.page.waitForSelector('#postBuddy .bubble.on');
  if (SHOT) for (let i = 0; i < 4; i++) { await s.page.screenshot({ path: path.join(SHOT, `hop-${i}.png`), clip: { x: 0, y: 0, width: 366, height: 70 } }); await s.page.waitForTimeout(110); }
  await s.page.waitForTimeout(250);
  const bb = await s.page.$eval('#postBuddy .bubble', (e) => { const r = e.getBoundingClientRect(); return { t: r.top, l: r.left, r: r.right }; });
  assert.ok(bb.t >= 0 && bb.l >= 0 && bb.r <= 366, '泡泡不超出頁面：' + JSON.stringify(bb));
  if (process.env.BUDDY_DEBUG) console.log(JSON.stringify(await s.page.evaluate(() => { const out = []; let e = document.querySelector('#postBuddy'); while (e && e !== document.documentElement) { const c = getComputedStyle(e), r = e.getBoundingClientRect(); out.push([e.id || e.className, c.overflow, Math.round(r.top), Math.round(r.height)]); e = e.parentElement; } const b = document.querySelector('#postBuddy .buddy').getBoundingClientRect(); return { buddyTop: b.top, out }; })));
  const hop = await s.page.$eval('#postBuddy .buddy', (e) => e.getBoundingClientRect().top);
  assert.ok(hop >= -1, '跳起來頭不被切掉：' + hop);
  // 節慶帽子：整段跳躍取最高點，也不能超出頁面上緣
  await s.page.waitForTimeout(700);
  const hatTop = await s.page.evaluate(() => new Promise((done) => {
    document.querySelector('#postBuddy .buddy').click();
    let min = Infinity; const t0 = performance.now();
    const tick = () => { const r = document.querySelector('#postBuddy .bd-wear').getBoundingClientRect(); if (r.height) min = Math.min(min, r.top); if (performance.now() - t0 < 600) requestAnimationFrame(tick); else done(min); };
    requestAnimationFrame(tick);
  }));
  assert.ok(hatTop === null || hatTop >= -1, '節慶帽子跳起來也不被切掉：' + hatTop);
  assert.equal(await s.page.$eval('#postBuddy .bd-fall', (e) => getComputedStyle(e).display), 'none', '側邊欄不顯示飄落物');
  const sc = await s.page.$eval('#postBuddy .bd-scene', (e) => { const r = e.getBoundingClientRect(); return { on: getComputedStyle(e).display !== 'none', top: r.top, h: r.height }; });
  assert.ok(sc.on && sc.top >= 0, '側邊欄也有場景小物、不超出頁面上緣：' + JSON.stringify(sc));
  if (SHOT) { await s.page.screenshot({ path: path.join(SHOT, 'side-buddy-1.png'), clip: { x: 0, y: 0, width: 366, height: 130 } }); await s.page.keyboard.press('a'); await s.page.waitForTimeout(400); await s.page.screenshot({ path: path.join(SHOT, 'side-buddy-2.png'), clip: { x: 0, y: 0, width: 366, height: 130 } }); }
  // 關掉視窗後跑道寬度 0 → 暫停
  await s.page.click('#dlgClose');
  await s.page.waitForFunction(() => document.querySelector('#postBuddy').classList.contains('bd-paused'), null, { timeout: 3000 });
  assert.deepEqual(s.errors, []);
  await s.page.close();
  const w = await open({ width: 1280, height: 800 }, { me: { perms: ['view'] } });
  assert.equal(await w.page.locator('.bd-rig').count(), 0, '網頁版不放');
  await w.page.close();
});

// 重新整理後左欄 RD 的分頁要跟值班：Threads 帳號清單比左欄晚到時，以前會停在「新聞」
const TH = [{ id: 't1', short: '新聞脆', name: '新聞脆', order: 1, rd: 'threads' }];
const rdTab = (page) => page.evaluate(() => document.querySelector('.rdb-seg button.on')?.dataset.page || '');
const gate = () => { let release; const wait = new Promise((r) => { release = r; }); return { wait, release }; };

test('左欄 RD：值班只有 Threads、帳號清單晚到 → 分頁與內容都是 Threads，不先讀新聞', async () => {
  const rdCalls = [], g = gate();
  const { page, errors } = await open({ width: 1920, height: 1000 }, { duty: ['th:t1'], threads: TH, threadsGate: g.wait, rdCalls, rd: { rows: [] } });
  await page.waitForSelector('.rdb-seg button');
  await page.waitForTimeout(300);
  assert.equal(rdCalls.length, 0, '還不知道值班的區段，先不讀');
  assert.equal(await page.locator('#rdBoardBody .sk').count() > 0, true, '先顯示骨架');
  g.release();
  await page.waitForFunction(() => document.querySelector('.rdb-seg button.on')?.dataset.page === 'threads');
  await page.waitForSelector('#rdBoardBody .rdb-hour, #rdBoardBody .rdb-fold');
  assert.deepEqual(rdCalls.map((c) => c.page), ['threads']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('左欄 RD：帳號清單還沒到就自己點了分頁，後到的資料不蓋掉', async () => {
  const rdCalls = [], g = gate();
  const { page, errors } = await open({ width: 1920, height: 1000 }, { duty: ['th:t1'], threads: TH, threadsGate: g.wait, rdCalls, rd: { rows: [] } });
  await page.click('.rdb-seg button[data-page="ent"]');
  assert.equal(await rdTab(page), 'ent');
  g.release();
  await page.waitForFunction(() => /Threads/.test(document.getElementById('dutyBtn').textContent));
  await page.waitForTimeout(300);
  assert.equal(await rdTab(page), 'ent');
  assert.deepEqual(rdCalls.map((c) => c.page), ['ent']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('左欄 RD：值班有臉書區段時不等 Threads 帳號清單', async () => {
  const rdCalls = [], g = gate();
  const { page, errors } = await open({ width: 1920, height: 1000 }, { duty: ['222', 'th:t1'], threads: TH, threadsGate: g.wait, rdCalls, rd: { rows: [] } });
  await page.waitForSelector('#rdBoardBody .rdb-hour, #rdBoardBody .rdb-fold');
  assert.equal(await rdTab(page), 'ent');
  g.release();
  await page.waitForTimeout(300);
  assert.deepEqual(rdCalls.map((c) => c.page), ['ent']);
  assert.deepEqual(errors, []);
  await page.close();
});
