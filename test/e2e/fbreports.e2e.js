// 數據報表：以 page.route 模擬後端 /fb/reports/posts，不打真的臉書。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { API_BASE } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const SHOT = process.env.SHOT_DIR;
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 1 }, { id: '222', short: '少康', order: 2 }];
const taipei = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const today = () => taipei(Date.now());
// 台北 d 天前某時刻（h 時 m 分）→ ISO
const at = (d, h, m = 0) => { const day = taipei(Date.now() - d * 86400e3); return new Date(Date.parse(day + 'T00:00:00+08:00') + (h * 60 + m) * 60e3).toISOString(); };
const P = (page, n, time, type, v) => ({ page, id: page + '_' + n, time, type, text: `${page} 第 ${n} 篇 貼文摘要`, url: 'https://www.facebook.com/' + page + '_' + n, views: null, reach: null, clicks: null, reactions: null, comments: null, shares: null, missing: {}, ...v });

// 111：3 篇分 2 批（跨午夜 23:59／00:00）；222：2 篇 1 批，其中一篇瀏覽未知
function dataset() {
  return {
    111: [
      [P('111', 1, at(1, 23, 59), 'image', { views: 1000, clicks: 40, reactions: 10, comments: 5, shares: 5, reach: 200 }),
        P('111', 2, at(0, 0, 0), 'video', { views: 3000, clicks: 10, reactions: 6, comments: 2, shares: 2, reach: 50 })],
      [P('111', 3, at(0, 1), 'reels', { views: 500, clicks: 1, reactions: 2, comments: 1, shares: 1, reach: null, missing: { reach: 'unverified' } })]
    ],
    222: [[P('222', 1, at(2, 9), 'text', { views: null, clicks: 3, reactions: 1, comments: 0, shares: 0, missing: { views: 'no_data' } }),
      P('222', 2, at(0, 2), 'link', { views: 200, clicks: 5, reactions: 0, comments: 0, shares: 0 })]]
  };
}

async function newPage({ viewport = { width: 1280, height: 900 }, hasTouch = false, handler, me = { admin: true, perms: [] }, off = false, init, setup } = {}) {
  const page = await browser.newPage({ viewport, hasTouch });
  if (init) await init(page);
  const errors = [], calls = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const data = dataset();
  const st = { asOf: Math.floor(Date.now() / 1000), scopeBad: false, hold: null, throttleOnce: false, trend: [], fb: trendFb(), site: null };
  if (setup) setup(st);   // 進入就讀即時數據監控，替身資料要在開頁前備好
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), url = new URL(req.url()), p = url.pathname;
    const json = (d, status = 200) => r.fulfill({ status, headers: CORS, json: status === 200 ? { ok: true, data: d } : d }).then(() => true);   // true＝已回應
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p === '/auth/status') return json({ company: true });
    if (p === '/fb/pages') return json(st.pages || PAGES);
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/fb/me') return json(me);
    if (p === '/fb/trends/fb') { st.trend.push('fb'); return json(st.fb); }
    if (p === '/fb/trends/live-articles' && st.live) return json(st.live);
    if (p === '/fb/duty' && req.method() === 'GET') { st.dutyDays = [...(st.dutyDays || []), url.searchParams.get('day')]; return json(dutyFixture(url.searchParams.get('day'), st.dutySheet)); }
    if (p === '/fb/duty/sheet') { st.dutySheet = JSON.parse(req.postData()).url; return json({ sheet: { url: 'https://docs.google.com/spreadsheets/d/' + st.dutySheet + '/edit' } }); }
    if (p === '/fb/trends/history' && st.history) return json(st.history(url.searchParams));
    if (p === '/fb/trends/site') {
      const v = url.searchParams.get('view'), channel = url.searchParams.get('ch'), range = url.searchParams.get('r');
      if (channel) {
        st.trend.push([v, channel, range]);
        return json(drillFixture(v, channel, range));
      }
      st.trend.push(v);
      if (st.siteHold) await st.siteHold;
      if (!st.site) return json({ ok: false, code: 'ga4_off', error: 'GA4 還沒連結。' }, 503);
      if (st.siteError) return json({ ok: false, code: 'ga4_error', error: 'GA4 暫時無法讀取。' }, 503);
      return json(st.site[v]);
    }
    if (p === '/fb/reports/posts') {
      const q = Object.fromEntries(url.searchParams);
      calls.push(q);
      if (handler && (await handler(q, json, st))) return;
      if (st.hold) await st.hold;
      if (st.scopeBad) return json({ ok: false, code: 'report_scope', error: '已變更' }, 409);
      let page2, k;
      if (q.cursor) [page2, k] = q.cursor.split('~').map((x, i) => (i ? Number(x) : x)); else { page2 = q.page; k = 0; }
      if (st.throttleOnce) { st.throttleOnce = false; return json({ items: [], next: page2 + '~' + k, status: 'throttled', issues: ['throttled'], asOf: st.asOf, scope: 'S' }); }
      const batches = data[page2];
      return json({ items: batches[k], next: k + 1 < batches.length ? page2 + '~' + (k + 1) : null, status: 'ok', issues: [], asOf: st.asOf, scope: 'S' });
    }
    return json({ ok: false, code: 'not_found' }, 404);
  });
  await page.goto(srv.url + 'tools/fbreports/index.html');
  await page.waitForSelector(off ? '#offMain:not([hidden])' : '#app:not([hidden])');
  return { page, errors, calls, st };
}
// 趨勢：5 篇（飆升 2、上升 1、熱門 1、計算中 1）；第 5 篇已經每個粉專都發過
const PG3 = [{ id: '111', name: '新聞' }, { id: '222', name: '少康' }, { id: '333', name: '娛樂' }];
function trendFb() {
  const T = (id, label, o) => ({ id, page: '111', pageName: '新聞', title: '標題' + id, pic: '', type: 'image', created: Date.now() - 20 * 60e3, views: 1000, eng: 50, clicks: 3,
    speed: 40, basis: 'view', hist: [1, 2, 3], acc: 2, label, url: '40' + id, href: 'https://news.tvbs.com.tw/politics/40' + id, posted: ['111'], todo: ['222', '333'], ...o });
  return { at: Date.now(), on: true, pages: PG3, state: { at: Date.now(), skipped: '', error: '' }, counts: { all: 5, surge: 2, rise: 1, hot: 1 },
    items: [T('1', 'surge', { speed: 90 }), T('2', 'surge', { speed: 60, views: null, basis: 'eng' }), T('3', 'rise', { todo: ['222'], planned: [{ id: '333', t: '21:30' }] }), T('4', 'hot', { speed: 5 }), T('5', '', { speed: null, posted: ['111', '222', '333'], todo: [] })] };
}
// 進入預設「趨勢 → 即時數據監控」；臉書即時飆升與成效報表要自己切
const openTrend = async (page) => { await page.click('#tv-fb'); await page.waitForFunction(() => document.querySelectorAll('#trCards .al-card').length > 0); };
const openReport = (page) => page.click('#m-report');

// 下拉多選：打開 → 勾／取消 → 按 Esc 關閉
async function pick(page, dd, sel, on = true) {
  if (!(await page.locator('#' + dd).evaluate((d) => d.open))) await page.click(`#${dd} summary`);
  const i = page.locator(`#${dd} ${sel}`);
  if (on) await i.check(); else await i.uncheck();
  await page.keyboard.press('Escape');
}
const kpi = async (page, name) => { const k = page.locator('.kpi', { hasText: name }); const v = await k.locator('strong').innerText(); const n = await k.locator('small').count() ? (await k.locator('small').innerText()).split('．')[0] : ''; return /篇有資料/.test(n) ? `${v}（${n}）` : v; };

test('進入預設趨勢 → 即時數據監控；成效報表是分頁列最後一個，切過去再切回', async () => {
  const { page, errors, calls, st } = await newPage();
  assert.equal(await page.locator('#tv-site').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#tp-site').isVisible(), true);
  assert.equal(await page.locator('#reportMain').isHidden(), true);
  assert.deepEqual(await page.locator('#trTabs [role="tab"]').allInnerTexts(), ['即時數據監控', '內容成效分析', '臉書即時飆升', '值班流量', '成效報表']);
  assert.deepEqual(st.trend.slice(0, 1), ['realtime'], '只讀即時，不讀臉書');
  await page.click('#m-report');
  assert.equal(await page.locator('#m-report').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#tv-site').getAttribute('aria-selected'), 'false');
  assert.equal(await page.locator('#trendMain').isHidden(), true);
  assert.equal(await page.locator('#trReload').isHidden(), true);
  assert.equal(calls.length, 0, '切到成效報表不自動查詢');
  await page.focus('#m-report');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#tv-duty').getAttribute('aria-selected'), 'true', '方向鍵在整列分頁間移動');
  assert.equal(await page.locator('#reportMain').isHidden(), true);
  await page.click('#tv-site');
  assert.equal(await page.locator('#tp-site').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('開啟只載入粉專、預設第一個粉專、按查詢才讀報表', async () => {
  const { page, errors, calls } = await newPage();
  await openReport(page);
  assert.equal(calls.length, 0);
  assert.equal(await page.locator('#pageChips input[value="111"]').isChecked(), true);
  assert.equal(await page.locator('#pageChips input[value="222"]').isChecked(), false);
  assert.equal(await page.locator('#report').isHidden(), true);
  assert.equal(await page.locator('#probeBtn').isVisible(), true, '系統管理者看得到欄位檢查');
  // 下拉：預設收起、按鈕顯示選了誰；打開後點外面關閉；Esc 關閉且焦點回按鈕；同時只開一個
  assert.equal(await page.locator('#pageSum').innerText(), '新聞');
  assert.equal(await page.locator('#typeSum').innerText(), '全部類型');
  assert.equal(await page.locator('#pageChips').isVisible(), false);
  await page.click('#pageDd summary');
  assert.equal(await page.locator('#pageChips').isVisible(), true);
  await page.click('#typeDd summary');
  assert.equal(await page.locator('#pageChips').isVisible(), false, '開另一個時先關前一個');
  await page.click('.rp-head h1');
  assert.equal(await page.locator('#typeChips').isVisible(), false, '點外面關閉');
  await page.focus('#pageDd summary'); await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#pageChips').isVisible(), true, '↓ 打開並移到第一個選項');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');
  assert.equal(await page.locator('#pageSum').innerText(), '未選擇');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pageChips').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
  assert.deepEqual(errors, []);
  await page.close();
});

test('兩個粉專＋跨午夜：總覽七項、互動率口徑、續頁共用 asOf 與範圍代碼、明細與下鑽', async () => {
  const { page, errors, calls } = await newPage();
  await openReport(page);
  await pick(page, 'pageDd', 'input[name="pageAll"]');
  assert.equal(await page.locator('#pageSum').innerText(), '全部粉專');
  if (SHOT) { await page.click('#pageDd summary'); await page.screenshot({ path: path.join(SHOT, 'fbreports-dd-open.png'), clip: { x: 0, y: 0, width: 1280, height: 360 } }); await page.keyboard.press('Escape'); }
  await page.click('#queryBtn');
  await page.waitForFunction(() => /已完成 2 個粉專，共 5 篇/.test(document.getElementById('qsText').textContent));
  // 第一批 page＋日期；續頁只帶游標；第二個粉專帶回 asOf 與範圍代碼
  assert.deepEqual(Object.keys(calls[0]).sort(), ['from', 'page', 'to']);
  assert.ok(calls[1].cursor);
  assert.equal(calls[2].page, '222'); assert.ok(calls[2].asOf); assert.equal(calls[2].scope, 'S');
  assert.equal(await kpi(page, '發文數'), '5');
  assert.equal(await kpi(page, '瀏覽數'), '4,700（4／5 篇有資料）');
  assert.equal(await kpi(page, '互動數'), '35');
  assert.equal(await kpi(page, '互動率'), '12.00%（2／5 篇有資料）', '(20+10)/(200+50)：只算互動與觸及都有的貼文');
  assert.equal(await kpi(page, '點擊數'), '59');
  assert.match(await page.locator('#qsMeta').innerText(), /依貼文發布日統計.*資料讀取時間/);
  // 跨午夜：23:59 算昨天、00:00 算今天
  const vals = await page.$$eval('#trend details tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
  const t = vals.find((r) => r[0] === new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10));
  assert.equal(t[1], '3');
  // 類型篩選只用已載入結果
  const n = calls.length;
  await pick(page, 'typeDd', 'input[value="video"]', false);
  assert.equal(await page.locator('#typeSum').innerText(), '文字等 6 個');
  assert.equal(await kpi(page, '發文數'), '4');
  assert.equal(calls.length, n);
  await pick(page, 'typeDd', 'input[value="video"]');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-overview.png'), fullPage: true });
  // 類型成效
  await page.click('#t-types');
  assert.equal(await page.locator('#typeTable tbody tr').count(), 5);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-types.png'), fullPage: true });
  // 粉專成效 → 點粉專名稱看該粉專的貼文
  await page.click('#t-pages');
  await page.click('#pageTable [data-drill="222"]');
  assert.equal(await page.locator('#p-posts').isVisible(), true);
  assert.equal(await page.locator('#postTable tbody tr').count(), 2);
  assert.match(await page.locator('#drillText').innerText(), /少康/);
  await page.click('#drillClear');
  assert.equal(await page.locator('#postTable tbody tr').count(), 5);
  // 排序：瀏覽由高到低，未知放最後
  await page.click('[data-sort="posts:views"]');
  const v = await page.$$eval('#postTable tbody tr td:nth-child(5)', (c) => c.map((x) => x.textContent));
  assert.deepEqual(v, ['3,000', '1,000', '500', '200', '—']);
  assert.equal(await page.locator('#postTable a[target=_blank]').first().getAttribute('href'), 'https://www.facebook.com/111_2');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-posts.png'), fullPage: true });
  // 方向鍵切分頁
  await page.focus('#t-posts'); await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#p-overview').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('限流：保留游標，按繼續讀取接著讀', async () => {
  const { page, st, calls } = await newPage();
  await openReport(page);
  st.throttleOnce = true;
  await page.click('#queryBtn');
  await page.waitForSelector('#moreBtn:not([hidden])');
  assert.match(await page.locator('#qsWarn').innerText(), /限流/);
  await page.click('#moreBtn');
  await page.waitForFunction(() => /已完成 1 個粉專，共 3 篇/.test(document.getElementById('qsText').textContent));
  assert.ok(calls[1].cursor, '續查帶原本的游標');
  await page.close();
});

test('範圍變更：停止續頁、清除報表並重讀粉專', async () => {
  const { page, st } = await newPage();
  await openReport(page);
  await page.click('#queryBtn');
  await page.waitForFunction(() => /共 3 篇/.test(document.getElementById('qsText').textContent));
  st.scopeBad = true; st.pages = [PAGES[1]];
  await page.click('#queryBtn');
  await page.waitForSelector('#report', { state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('#pageChips input[name=page]').length === 1);
  assert.match(await page.locator('#toast').innerText(), /已變更/);
  assert.equal(await page.locator('#qstate').isHidden(), true);
  await page.close();
});

test('舊查詢晚回不覆蓋畫面', async () => {
  let release;
  const { page } = await newPage({
    handler: async (q, json, st) => {
      if (q.page === '111' && !st.slowDone) { st.slowDone = true; await new Promise((r) => { release = r; }); return json({ items: [P('111', 9, at(0, 3), 'text', { views: 999999 })], next: null, status: 'ok', issues: [], asOf: st.asOf, scope: 'S' }); }
      return undefined;
    }
  });
  await openReport(page);
  await page.click('#queryBtn');                                         // 第一次：111 卡住
  await page.waitForFunction(() => /讀取中/.test(document.getElementById('qsText').textContent));
  await pick(page, 'pageDd', 'input[value="111"]', false);
  await pick(page, 'pageDd', 'input[value="222"]');
  await page.click('#queryBtn');                                         // 第二次：222
  await page.waitForFunction(() => /共 2 篇/.test(document.getElementById('qsText').textContent));
  release();
  await page.waitForTimeout(300);
  assert.equal(await kpi(page, '發文數'), '2');
  assert.doesNotMatch(await kpi(page, '瀏覽數'), /999/);
  await page.close();
});

test('期間驗證、零篇、窄窗不撐寬', async () => {
  const { page, errors } = await newPage({ viewport: { width: 360, height: 780 }, handler: (q, json, st) => json({ items: [], next: null, status: 'ok', issues: [], asOf: st.asOf, scope: 'S' }) });
  await openReport(page);
  await page.selectOption('#range', 'custom');
  await page.fill('#from', '2026-01-01'); await page.fill('#to', '2026-03-01');
  await page.click('#queryBtn');
  assert.match(await page.locator('#formErr').innerText(), /31 天/);
  await page.selectOption('#range', '7');
  if (SHOT) { await page.click('#typeDd summary'); await page.screenshot({ path: path.join(SHOT, 'fbreports-dd-mobile.png') }); await page.keyboard.press('Escape'); }
  await page.click('#queryBtn');
  await page.waitForFunction(() => /共 0 篇/.test(document.getElementById('qsText').textContent));
  assert.equal(await kpi(page, '發文數'), '0');
  assert.equal(await kpi(page, '瀏覽數'), '0');
  assert.equal(await kpi(page, '互動率'), '—');
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(w <= 360, 'scrollWidth ' + w);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await page.close();
});

test('日期區間日曆：點開始再點結束寫回兩欄、超過 31 天與未來日灰掉、快速鈕、Esc 關閉', async () => {
  const { page, errors } = await newPage({ handler: (q, json, st) => json({ items: [], next: null, status: 'ok', issues: [], asOf: st.asOf, scope: 'S' }) });
  await openReport(page);
  assert.equal(await page.locator('#toL + .rc-wrap .rc-btn').isVisible(), false, '不是自訂區間時不顯示日曆鈕');
  await page.selectOption('#range', 'custom');
  await page.click('#toL + .rc-wrap .rc-btn');
  assert.equal(await page.locator('#toL + .rc-wrap .rc-pop').isVisible(), true);
  const today = await page.getAttribute('#to', 'max');
  assert.equal(await page.locator(`#toL + .rc-wrap .rc-day[data-d="${today}"]`).getAttribute('aria-disabled'), null, '今天可選');
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  const tm = page.locator(`#toL + .rc-wrap .rc-day[data-d="${tomorrow}"]`);
  if (await tm.count()) assert.equal(await tm.getAttribute('aria-disabled'), '', '未來日灰掉');
  const month = today.slice(0, 7);
  await page.click(`#toL + .rc-wrap .rc-day[data-d="${month}-01"]`);
  await page.hover(`#toL + .rc-wrap .rc-day[data-d="${month}-02"]`);
  assert.ok(await page.locator('#toL + .rc-wrap .rc-cell.is-start').count() === 1);
  await page.click(`#toL + .rc-wrap .rc-day[data-d="${month}-02"]`);
  assert.equal(await page.locator('#toL + .rc-wrap .rc-pop').isVisible(), false, '選完結束日自動關閉');
  assert.equal(await page.inputValue('#from'), `${month}-01`);
  assert.equal(await page.inputValue('#to'), `${month}-02`);
  await page.click('#toL + .rc-wrap .rc-btn');
  await page.click('#toL + .rc-wrap .rc-chip[data-q="7"]');
  assert.equal(await page.inputValue('#to'), today, '近 7 天結束於今天');
  await page.click('#toL + .rc-wrap .rc-btn');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#toL + .rc-wrap .rc-pop').isVisible(), false, 'Esc 關閉');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'rc-btn', '關閉後焦點回到日曆鈕');
  assert.deepEqual(errors, []);
  await page.close();
});

test('起迄日：文字欄固定 YYYY-MM-DD，可打 8 碼、不合法標紅、日曆選取寫回、超過今天停在今天', async () => {
  const { page, errors } = await newPage({ handler: (q, json, st) => json({ items: [], next: null, status: 'ok', issues: [], asOf: st.asOf, scope: 'S' }) });
  await openReport(page);
  await page.selectOption('#range', 'custom');
  assert.equal(await page.getAttribute('#from', 'type'), 'text', '不用原生日期欄（會跟地區顯示成 12/09/2026）');
  await page.fill('#from', '20260105');
  assert.equal(await page.inputValue('#from'), '2026-01-05', '8 碼自動補成 YYYY-MM-DD');
  await page.fill('#to', '2026/2/3'); await page.locator('#to').blur();
  assert.equal(await page.inputValue('#to'), '2026-02-03');
  await page.fill('#to', '2026-02-30'); await page.locator('#to').blur();
  assert.equal(await page.getAttribute('#to', 'aria-invalid'), '');
  await page.fill('#to', '2999-01-01'); await page.locator('#to').blur();
  assert.match(await page.inputValue('#to'), /^20\d\d-\d\d-\d\d$/);
  assert.equal(await page.inputValue('#to'), await page.getAttribute('#to', 'max'), '超過今天停在今天');
  assert.equal(await page.locator('#toL button, #toL input[type=date]').count(), 0, '沒有日曆按鈕');
  await page.fill('#to', '2026-02-04'); await page.press('#to', 'ArrowUp');
  assert.equal(await page.inputValue('#to'), '2026-02-05', '↑ 加 1 天');
  await page.press('#to', 'ArrowDown'); await page.press('#to', 'ArrowDown');
  assert.equal(await page.inputValue('#to'), '2026-02-03', '↓ 減 1 天');
  await page.fill('#to', await page.getAttribute('#to', 'max')); await page.press('#to', 'ArrowUp');
  assert.equal(await page.inputValue('#to'), await page.getAttribute('#to', 'max'), '↑ 不超過今天');
  assert.deepEqual(errors, []);
  await page.close();
});

test('權限：沒有 report 顯示「沒有權限」且不載入報表；有 report 可用（舊版只有 view 也不行）', async () => {
  for (const perms of [['view'], ['vview', 'vpost']]) {
    const { page, errors, calls } = await newPage({ me: { admin: false, perms }, off: true });
    assert.match(await page.locator('#offTitle').innerText(), /沒有權限/);
    assert.match(await page.locator('#offDesc').innerText(), /數據報表/);
    assert.equal(await page.locator('#app').isHidden(), true);
    assert.equal(calls.length, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  const ok = await newPage({ me: { admin: false, perms: ['report'] } });
  await openReport(ok.page);
  assert.equal(await ok.page.locator('#probeBtn').isVisible(), false, '只有系統管理者看得到欄位檢查');
  assert.deepEqual(ok.errors, []);
  await ok.page.close();
});

test('趨勢：臉書即時飆升卡片、狀態卡篩選、只看還沒發、粉專膠囊與同步發文', async () => {
  const { page, errors, st } = await newPage();
  await openTrend(page);
  const cards = page.locator('#trCards .al-card');
  assert.equal(await cards.count(), 4, '預設只看還有粉專沒發的');
  assert.match(await cards.first().innerText(), /飆升/);
  assert.match(await cards.nth(1).innerText(), /入帳中/);
  assert.deepEqual(await cards.nth(2).locator('.al-planned b').allInnerTexts(), ['娛樂 21:30'], 'RD 已排的粉專不列還沒發');
  assert.equal(await cards.nth(2).locator('.tr-pg').count(), 1);
  assert.match(await page.locator('#fbSide .sb-cue.t-hot').first().innerText(), /飆升.*\+90.*標題1/s, '建議先看列出還沒發的飆升貼文');
  assert.match(await page.locator('#fbSide .sb-cue.t-warn').innerText(), /還沒發.*4 篇/s);
  assert.equal(await page.locator('#trLab [data-fb-todo]').getAttribute('aria-pressed'), 'true');
  await page.locator('#trLab [data-fb-todo]').click();
  assert.equal(await page.locator('#trTodo').isChecked(), false, '還沒發狀態卡與勾選同步');
  assert.equal(await cards.count(), 5);
  await page.click('#trLab [data-lab="hot"]');
  assert.equal(await cards.count(), 1);
  assert.match(await page.innerText('#trLab [data-lab="surge"]'), /飆升\s*2/);
  await page.click('#trLab [data-lab=""]');
  assert.equal(await cards.first().locator('a[href="https://www.facebook.com/1"]').count(), 0, '貼文 ID 不是 頁面_貼文 格式就不給連結');
  const card = cards.first();
  assert.equal(await card.locator('.tr-sync').innerText(), '同步發文（2）');
  await card.locator('[data-pg="333"]').click();
  assert.equal(await cards.first().locator('.tr-sync').innerText(), '同步發文（1）');
  assert.equal(await cards.first().locator('[data-pg="333"]').getAttribute('aria-pressed'), 'false');
  await page.locator('#fbSide [data-brief-goto="2"]').click();
  await page.waitForSelector('#trCards li[data-id="2"].is-flash');
  await page.addInitScript(() => {
    if (location.pathname.includes('/fbpost/')) window.syncAtLoad = sessionStorage.getItem('tbx.fbpost.sync');
  });
  await cards.first().locator('.tr-sync').click();
  await page.waitForURL(/fbpost/);
  const sync = JSON.parse(await page.evaluate(() => window.syncAtLoad));
  assert.equal(sync.url, 'https://news.tvbs.com.tw/politics/401');
  assert.deepEqual(sync.pages, ['222']);
  assert.ok(st.trend.includes('fb'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('趨勢：手機顯示卡片；沒有發文權限不顯示同步發文；文字不用表情符號', async () => {
  const { page, errors } = await newPage({ viewport: { width: 390, height: 844 }, me: { admin: false, perms: ['report'] } });
  await openTrend(page);
  assert.equal(await page.locator('#trCards .al-card').count(), 4);
  assert.equal(await page.locator('.tr-sync').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '手機寬不超出');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-trend-mobile.png'), fullPage: true });
  const txt = await page.textContent('#trendMain');
  assert.doesNotMatch(txt, /\p{Extended_Pictographic}/u);
  assert.deepEqual(errors, []);
  await page.close();
});

// 總站流量假資料（照樣張數字）
function siteFixture() {
  const at = Date.parse('2026-12-05T14:03:00+08:00');
  const RT = [34, 33, 34, 34, 33, 31, 31, 32, 32, 36, 32, 34, 31, 30, 32, 36, 32, 29, 29, 31, 30, 30, 32, 29, 28, 26, 27, 27, 25, 8];
  const series = RT.map((x, i) => ({ min: 29 - i, views: i === 10 ? null : i === 28 ? 2299 : x * 80, users: i === 10 ? null : 1500 }));
  const groups = [
    { key: 'social', name: '社群', share: 0.69, subs: [{ key: 'fb', name: 'FB', share: 0.61 }, { key: 'threads', name: 'Threads', share: 0.07 }, { key: 'ig', name: 'IG', share: 0.003 }] },
    { key: 'search', name: '搜尋', share: 0.06, subs: [{ name: 'Google', share: 0.05 }, { name: 'Yahoo', share: 0.01 }] },
    { key: 'line', name: 'LINE', share: 0.1, subs: [{ key: 'line_news', name: '新聞', share: 0.08 }, { key: 'line_ent', name: '娛樂', share: 0.02 }] },
    { key: 'direct', name: '直接／其他', share: 0.15, subs: [] }
  ];
  const H = [52, 30, 18, 12, 10, 14, 35, 78, 120, 140, 150, 158, 166, 160, 72].map((x) => x * 600);
  const B = [48, 29, 20, 13, 11, 15, 33, 70, 112, 131, 139, 146, 160, 150, 148, 140, 130, 128, 135, 140, 120, 100, 80, 60].map((x) => x * 600);
  const total = 1386000;
  return {
    realtime: { view: 'realtime', at, kpi: { pv: 2299, users: 1512, active5: 1662, views30: series.reduce((sum, x) => sum + (x.views ?? 0), 0), hour: { views: 41000, from: at - 25 * 60000, full: true } }, series, base: { pvMin: 2704, hour: 14 }, groups, top: [{ title: '台北耶誕季開跑', views: 300 }, { title: '台北交通消息', views: 180 }, { title: '高雄活動', views: 120 }] },
    today: {
      view: 'today', at, hour: 14, min: 3, total, baseToNow: 1307000, hours: H.map((v, h) => ({ h, views: v, base: B[h] })),
      groups: groups.map((g) => ({ ...g, views: Math.round(total * g.share), hours: H.map((v) => v * g.share) })),
      fbPages: [['新聞', 412000], ['少康', 98000], ['茶水間', 41000], ['TVBS+', 23000]].map(([name, views], i) => ({ name, views, page: String(i) })),
      pages: PG3,
      top: [{ host: 'news.tvbs.com.tw', path: '/politics/4046330', title: '台北耶誕季開跑', views: 1000, fb: 400, id: '4046330', posted: ['111'], todo: ['222', '333'] }]
    }
  };
}

test('趨勢：總站流量 GA4 沒連結顯示提示；連結後即時與今天（今天有同步發文）', async () => {
  const { page, errors, st } = await newPage();
  await openTrend(page);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbreports-trend.png'), fullPage: true });
  await page.click('#tv-site');
  await page.locator('#trSiteMsg').filter({ hasText: 'GA4 還沒連結' }).waitFor();
  assert.match(await page.textContent('#trSiteMsg'), /GA4 還沒連結（到管理頁進階設定連結）/);
  st.site = siteFixture();
  await page.click('#trReload');
  await page.waitForSelector('#siteRt:not([hidden])');
  await page.getByRole('button', { name: '重新整理', exact: true }).waitFor();
  assert.equal(await page.textContent('#rtPv'), '2,299');
  assert.equal(await page.locator('#rtSrc .st-sc').count(), 5);
  assert.match(await page.textContent('#rtSrc .c-social'), /~1,586.*FB 61%/s);
  assert.match(await page.textContent('#rtState'), /近 7 日 −15%/);
  assert.match(await page.locator('#rtState .st-p').getAttribute('class'), /\bp-neg\b/, '負值綠色');
  assert.match(await page.locator('#rtState .st-p').getAttribute('title'), /2,704 PV／分/);
  // 現在狀態快報暫時移除；上一分鐘改成浮在圖左側的懸浮卡
  assert.equal(await page.locator('#rtHero').isVisible(), true);
  assert.equal(await page.locator('#rtSide').count(), 0, '即時頁已移除左側「建議先看」');
  assert.match(await page.textContent('#rtSrc .c-all'), /2,299.*近 30 分鐘/s);
  assert.equal(await page.locator('#rtSrc .st-sc svg').count(), 5, '五張來源卡都有線圖（各來源為全站每分鐘 PV × 今日占比的估算）');
  assert.equal(await page.locator('#rtGraph .st-base-line').count(), 1);
  assert.equal(await page.locator('#rtBars .st-pv-bar:not(.is-zero)').count(), 29, '未回傳的分鐘不畫柱');
  assert.equal(await page.locator('#rtBars .st-pv-bar.is-current').count(), 1);
  assert.equal(await page.locator('#rtBars .st-pv-bar.is-high, #rtBars .st-pv-bar.is-mid, #rtBars .st-pv-bar.is-low').count(), 28, '完成的分鐘依近 30 分平均分深淺');
  assert.match(await page.textContent('#rtBaseline'), /近 30 分平均 [\d,]+ PV／分/);
  assert.match(await page.innerText('#rtNow'), /全站即時使用者 1,662 人.*\d\d:\d\d–現在 累計 41,000 PV/s);
  assert.equal(await page.isVisible('#rtLegend'), false, '圖說收起');
  await page.hover('.st-legend-btn');
  assert.equal(await page.isVisible('#rtLegend'), true, '游標移入才顯示圖說');
  assert.equal(await page.getByRole('button', { name: '折線', exact: true }).count(), 0);
  const point = page.locator('#rtPoint');
  await point.focus();
  assert.match(await point.getAttribute('aria-valuetext'), /2,299 PV/);
  await point.press('ArrowRight');
  assert.match(await page.textContent('#rtFoot'), /本分鐘累計中.*640 PV/s);
  assert.match(await page.textContent('#rtFoot .st-week'), /^近 7 日 [\d,]+$/, '累計中的分鐘只標 7 日均值不比較');
  assert.equal(await page.locator('#rtHero').evaluate((el) => el.classList.contains('is-away')), false);
  const plot = page.locator('#rtPlot'), bounds = await plot.boundingBox();
  await plot.click({ position: { x: Math.round(bounds.width * 10 / 29), y: 35 } });
  assert.match(await page.textContent('#rtFoot'), /尚無回傳值/);
  await point.press('Home');
  assert.equal(await page.locator('#rtHero').evaluate((el) => el.classList.contains('is-away')), true, '選到被懸浮卡蓋住的分鐘時收起');
  await point.press('End');
  await point.press('ArrowLeft');
  assert.match(await page.textContent('#rtFoot .st-week'), /^近 7 日 [\d,]+・[+−]\d+%$/);
  const wk = page.locator('#rtFoot .st-week');
  const pct = Number((await wk.textContent()).match(/([+−])(\d+)%$/).slice(1).join('').replace('−', '-'));
  assert.equal(await wk.getAttribute('class'), 'st-week' + (pct > 0 ? ' w-pos' : pct < 0 ? ' w-neg' : ''), '近 7 日正紅負綠');
  assert.equal(await page.locator('#rtHero').evaluate((el) => el.classList.contains('is-away')), false);
  assert.match(await page.textContent('#rtTop'), /台北耶誕季開跑/);
  if (SHOT) {
    await point.press('End');
    await point.press('ArrowLeft');
    await point.blur();
    await page.screenshot({ path: path.join(SHOT, 'site-rt.png'), fullPage: true, animations: 'disabled' });
  }
  await plot.click({ position: { x: Math.round(bounds.width * 10.5 / 30), y: 35 } });
  assert.match(await page.textContent('#rtFoot'), /尚無回傳值/);
  await point.press('End');
  assert.match(await page.textContent('#rtFoot'), /本分鐘累計中.*640 PV/);
  await page.selectOption('#siteTabs', 'today');
  await page.waitForSelector('#siteToday:not([hidden])');
  assert.equal(await page.textContent('#tdTotal'), '138.6 萬');
  assert.match(await page.textContent('#tdState'), /符合常態 \+6%/);
  assert.equal(await page.locator('#tdBars .c').count(), 24);
  assert.match(await page.textContent('#tdFb'), /新聞.*41.2 萬.*少康/s);
  assert.match(await page.textContent('#tdRows'), /已發 新聞/);
  if (SHOT) {
    await page.screenshot({ path: path.join(SHOT, 'site-td.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  assert.equal(await page.locator('#tdRows .tr-sync').innerText(), '同步發文（2）');
  await page.selectOption('#siteTabs', 'realtime');
  assert.equal(await page.locator('#rtBars .st-pv-bar.is-current').count(), 1, '切回即時圖仍在');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'site-rt-m.png'), fullPage: true, animations: 'disabled' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('趨勢：即時排行搜尋與排序保留，更新失敗保留上次資料，成功後清除提示', async () => {
  const { page, errors, st } = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, setup: (st) => {
    st.site = siteFixture();
    st.site.realtime.series[5] = { min: 24, views: 0, users: 0 };
  } });
  await openTrend(page);
  await page.click('#tv-site');
  const search = page.locator('#rtSearch'), sort = page.locator('#rtSort');
  await search.fill('無結果');
  assert.equal(await page.locator('#rtTopEmpty').innerText(), '沒有符合搜尋的頁面');
  await search.fill('台北');
  await sort.selectOption('asc');
  assert.deepEqual(await page.locator('#rtTop .r-text').allTextContents(), ['台北交通消息', '台北耶誕季開跑']);
  assert.equal(await page.locator('#rtBars .st-pv-bar.is-zero').count(), 1, '實際零值仍有基線記號');
  const plot = page.locator('#rtPlot');
  const bounds = await plot.boundingBox();
  await plot.tap({ position: { x: Math.round(bounds.width * 5.5 / 30), y: 30 } });
  assert.match(await page.locator('#rtFoot').getAttribute('aria-label'), / · 0 PV/);
  await search.focus();

  st.siteError = true;
  await page.evaluate(() => window.tbxTrends.refresh());
  assert.match(await page.locator('#trSiteMsg').innerText(), /更新失敗.*上次結果/);
  assert.equal(await page.locator('#rtPv').innerText(), '2,299');
  assert.equal(await page.locator('#rtTop li').count(), 2);
  assert.equal(await page.locator(':focus').getAttribute('id'), 'rtSearch');

  st.siteError = false;
  st.site.realtime.top[1].views = 500;
  await page.evaluate(() => window.tbxTrends.refresh());
  assert.equal(await page.locator('#trSiteMsg').isHidden(), true);
  assert.equal(await search.inputValue(), '台北');
  assert.equal(await sort.inputValue(), 'asc');
  assert.equal(await page.locator('#rtBars .st-pv-bar.is-zero').count(), 1, '重查後圖照常重畫');
  assert.deepEqual(await page.locator('#rtTop .r-text').allTextContents(), ['台北耶誕季開跑', '台北交通消息']);
  assert.equal(await page.locator(':focus').getAttribute('id'), 'rtSearch');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  await page.close();
});

test('趨勢：後端標 stale 時顯示「資料略舊」並保留畫面；正常時顯示約每分鐘更新', async () => {
  const { page, errors, st } = await newPage({ viewport: { width: 1280, height: 900 }, setup: (st) => { st.site = siteFixture(); } });
  await openTrend(page);
  await page.click('#tv-site');
  assert.match(await page.locator('#trAt').innerText(), /資料時間 \d\d:\d\d・約每分鐘更新/);
  st.site.realtime.stale = true;
  await page.evaluate(() => window.tbxTrends.refresh());
  assert.match(await page.locator('#trAt').innerText(), /資料略舊/);
  assert.equal(await page.locator('#rtPv').innerText(), '2,299', '畫面照常顯示，不當成錯誤');
  assert.equal(await page.locator('#trSiteMsg').isHidden(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('趨勢：切到成效報表或分頁到背景就不再自動讀', async () => {
  const { page, st } = await newPage({ init: (p) => p.clock.install() });
  await openTrend(page);
  const n0 = st.trend.length;
  await page.clock.runFor(125000);
  await page.waitForFunction((n) => true, n0);
  assert.ok(st.trend.length > n0, '開著會每 2 分鐘讀');
  await page.click('#m-report');
  const n1 = st.trend.length;
  await page.clock.runFor(400000);
  assert.equal(st.trend.length, n1, '切走不讀');
  await page.close();
});

function drillFixture(view, channel, range) {
  const social = ['新聞', '娛樂', '少康戰情室', 'TVBS+', '國際', '未標示粉專'].map((name, i) => ({
    name, page: i === 5 ? '' : String(i + 111), views: [103000, 11000, 7965, 900, 90, 45][i],
    share: [0.837, 0.089, 0.065, 0.007, 0.001, 0.001][i],
    posts: i === 5 ? [] : [{ title: name + ' 粉專貼文', views: 18942, href: 'https://www.facebook.com/111/posts/1' }]
  }));
  const sources = {
    social, search: [{ name: 'Google', views: 600, share: 0.75 }, { name: 'Yahoo', views: 200, share: 0.25 }],
    line: [{ name: '新聞', views: 500, share: 0.8 }, { name: '娛樂', views: 125, share: 0.2 }], direct: []
  };
  const titles = [
    '雲林首起驗票結果出爐！差 2 票沒翻盤 「這人」維持當選',
    '東北季風增強北台灣轉涼　氣象署曝這兩天降雨最明顯',
    '台北耶誕季開跑　燈區亮點與交通資訊一次看'
  ];
  return {
    items: Array.from({ length: channel === 'social' && range === '1' ? 45 : 3 }, (_, i) => ({
      title: titles[i] || '今日新聞 ' + (i + 1),
      href: 'https://news.tvbs.com.tw/politics/' + (4046330 + i),
      category: ['政治', '生活', '生活'][i % 3],
      views: view === 'today' ? ({ social: 130000, search: 800, line: 625, direct: 300 })[channel] : Number(range) * (37 - Math.min(i, 26)),
      articleShare: 0.997 - 0.01 * i,
      channelShare: 0.024 - 0.0001 * i,
      sources: sources[channel]
    }))
  };
}

test('初次進入：資料還沒回來先顯示和版面同形的骨架（不空一整片），資料回來換成內容；出錯則換成錯誤訊息', async () => {
  let release; const siteHold = new Promise((ok) => { release = ok; });
  const { page, st } = await newPage({ viewport: { width: 1280, height: 900 }, setup: (s) => { s.site = siteFixture(); s.siteHold = siteHold; } });
  await page.waitForSelector('#app:not([hidden])');
  await page.waitForSelector('#siteSk:not([hidden])');
  const r = await page.evaluate(() => { const q = (i) => document.getElementById(i), b = q('siteSk').getBoundingClientRect(); return { rt: q('siteRt').hidden, cards: q('siteSk').querySelectorAll('.sk-src .sk').length, h: b.height, w: b.width }; });
  assert.equal(r.rt, true);
  assert.equal(r.cards, 5, '五張來源卡的位置');
  assert.ok(r.h > 400 && r.w > 600, `骨架有實際高度：${JSON.stringify(r)}`);
  release();
  await page.waitForSelector('#siteRt:not([hidden])');
  assert.equal(await page.locator('#siteSk').isHidden(), true, '資料回來後骨架消失');
  await page.close();
  const e = await newPage({ viewport: { width: 1280, height: 900 }, setup: (s) => { s.site = siteFixture(); s.siteError = true; } });
  await e.page.waitForSelector('#siteSk', { state: 'hidden' });
  assert.match(await e.page.textContent('#trSiteMsg'), /GA4 暫時無法讀取/, '出錯：不留骨架，改顯示錯誤訊息');
  await e.page.close();
});

test('總站流量渠道明細：鍵盤開啟、粉專貼文、載入更多、切時段及今天實數', async () => {
  const { page, st, errors } = await newPage({ viewport: { width: 1280, height: 1060 }, setup: (st) => { st.site = siteFixture(); } });
  await openTrend(page);
  await page.click('#tv-site');
  const social = page.locator('#rtSrc [data-channel="social"]');
  await social.waitFor();
  assert.deepEqual(st.trend, ['realtime', 'fb'], '進入先讀即時數據監控');
  await social.press('Enter');
  const rt = page.locator('#siteRt .st-drill');
  const shown = rt.locator('.st-article-list:not([hidden])');
  const first = shown.locator('.st-article').first();
  await first.waitFor();
  assert.equal(await social.getAttribute('aria-pressed'), 'true');
  assert.match(await first.innerText(), /~37 PV／分.*佔社群 2.4%/s);
  assert.equal(await shown.locator('.st-article').count(), 20);
  await first.locator('.st-posts summary').first().click();
  assert.match(await first.innerText(), /新聞 粉專貼文.*瀏覽 18,942/s);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'site-channel-desktop.png'), animations: 'disabled' });
  await first.getByText('更多粉專（2）').click();
  await first.locator('.st-more-pages .st-posts summary').first().click();
  assert.match(await first.innerText(), /TVBS\+ 粉專貼文/);
  assert.equal(await first.locator('.st-posts', { hasText: '未標示粉專' }).count(), 0);
  await shown.getByRole('button', { name: '載入更多' }).click();
  assert.equal(await shown.locator('.st-article').count(), 40);
  assert.equal(await first.locator('.st-posts[open]').count(), 2);

  await rt.getByRole('button', { name: '近 5 分', exact: true }).click();
  await first.filter({ hasText: '~185 PV' }).waitFor();
  assert.equal(await shown.locator('.st-article').count(), 3);
  await rt.getByRole('button', { name: '近 30 分', exact: true }).click();
  await first.filter({ hasText: '~1,110 PV' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbreports.siteRange')), '30');

  await page.selectOption('#siteTabs', 'today');
  const td = page.locator('#siteToday .st-drill');
  await td.locator('.st-article').first().locator('.st-article-views').filter({ hasText: '13 萬 PV' }).waitFor();
  assert.equal(await td.getByRole('button', { name: '每分鐘' }).count(), 0);
  assert.equal(await page.locator('#tdFb').isVisible(), true);
  assert.doesNotMatch(await td.locator('.st-article').first().innerText(), /~/);
  await page.locator('#tdSrc [data-channel="search"]').click();
  await td.getByText('Google 600 PV（75%）').first().waitFor();
  const distribution = td.locator('.st-article-list:not([hidden]) .st-source-bar').first();
  assert.deepEqual(await distribution.locator('span').evaluateAll((bars) => bars.map((bar) => bar.style.width)), ['75%', '25%']);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'site-channel-search.png'), animations: 'disabled' });
  await page.locator('#tdSrc [data-channel="line"]').click();
  await td.getByText('娛樂 125 PV（20%）').first().waitFor();
  await page.locator('#tdSrc [data-channel="direct"]').click();
  await td.locator('.st-article-list:not([hidden]) .st-article').first().waitFor();
  assert.equal(await td.locator('.st-article-list:not([hidden]) .st-source-row').count(), 0);
  await page.locator('#tdSrc [data-channel="direct"]').press('Space');
  assert.equal(await td.isHidden(), true);
  assert.equal(await page.locator('#tdOverviewRank').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('總站流量渠道明細：手機寬度、保留渠道與時段', async () => {
  const { page, errors, st } = await newPage({
    viewport: { width: 390, height: 844 }, hasTouch: true,
    init: (p) => p.addInitScript(() => {
      localStorage.setItem('tbx.fbreports.siteChannel', 'social');
      localStorage.setItem('tbx.fbreports.siteRange', '5');
    }),
    setup: (st) => { st.site = siteFixture(); }
  });
  await openTrend(page);
  await page.click('#tv-site');
  const rt = page.locator('#siteRt .st-drill');
  const first = rt.locator('.st-article').first();
  await first.waitFor();
  assert.equal(await rt.getByRole('button', { name: '近 5 分', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#rtSrc [data-channel="social"]').getAttribute('aria-pressed'), 'true');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const ranking = first.locator('.st-page-list');
  assert.ok(await ranking.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await ranking.locator(':scope > .st-posts .st-page-name').allTextContents(), ['新聞', '娛樂', '少康戰情室']);
  assert.ok(await first.evaluate((card) => {
    const title = card.querySelector('h4').getBoundingClientRect();
    const views = card.querySelector('.st-article-views').getBoundingClientRect();
    return views.top >= title.bottom - 0.5;
  }), '手機版流量值排在標題下方');
  await first.locator('.st-posts summary').first().tap();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'site-channel-mobile.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 320, height: 780 });
  assert.ok(await ranking.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.locator('#rtSrc [data-channel="all"]').click();
  assert.equal(await rt.isHidden(), true);
  assert.equal(await page.locator('#rtOverviewRank').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('分析分頁：即時文章卡、近 8 小時與 Facebook 平台排行沿用條件', async () => {
  const at = Date.now(), article = {
    id: '4046330', href: 'https://news.tvbs.com.tw/politics/4046330', title: '台北耶誕季開跑',
    category: '政治', views: 1100, recent: 210, previous: 100, shares: { fb: 0.5, social: 0.6 }, pages: [{ name:'新聞', page:'111', share:0.35 }], todo: ['333'], planned: [{ id: '222', t: '21:30' }]
  };
  const { page, errors, st } = await newPage({ viewport: { width: 390, height: 844 }, setup: (st) => {
    st.site = siteFixture();
    st.live = { at, items: [article], pages: PG3.map((p) => (p.id === '111' ? { ...p, pic: 'data:,x' } : p)) };
    st.history = (query) => ({
      at, range:query.get('range'), source:query.get('source'), start:at - 8 * 3600_000, end:at, timezone:'Asia/Taipei', granularity:'hour',
      comparison:{ kind:'previous', start:at - 16 * 3600_000, end:at - 8 * 3600_000, until:at - 1800_000 },
      kpi:{ views:5000, social:3000, search:700, selected:2200, previous:1800, growth:0.2 },
      series:[{ at:at - 8 * 3600_000, end:at - 7 * 3600_000, selected:700, previous:null }],
      top:[{ ...article, views:2200, compared:2000, previous:1000, growth:1 }], pages: PG3,
      groups:[{ key:'social', name:'社群', views:3000, share:0.6, subs:[{ key:'fb', name:'FB', views:2500, share:0.5 }] }],
      coverage:{ provisional:true, rankingLimit:50 }
    });
  } });
  await openTrend(page);
  await page.click('#tv-site');
  await page.waitForSelector('#rtTop .al-card');
  assert.match(await page.locator('#rtTop').innerText(), /文章 ID 4046330/);
  assert.deepEqual(await page.locator('#rtTop .al-card').first().locator('.al-todo b').allInnerTexts(), ['娛樂'], '熱門文章標出還沒發的粉專');
  assert.deepEqual(await page.locator('#rtTop .al-card').first().locator('.al-planned b').allInnerTexts(), ['少康 21:30'], 'RD 已排的另外標');
  const [todoBox, rdBox] = await Promise.all(['.al-todo', '.al-planned'].map((s) => page.locator('#rtTop .al-card').first().locator(s).boundingBox()));
  assert.ok(Math.abs(todoBox.y - rdBox.y) < 2 && rdBox.x > todoBox.x + todoBox.width, '還沒發、RD 已排同一行，RD 接在後面');
  assert.ok((await page.locator('#rtTop .al-card').first().locator('.al-pages').boundingBox()).height < 40, '還沒發不換成兩行（放不下就橫向捲動）');
  assert.deepEqual(await page.locator('#rtTop .al-card').first().locator('.al-act > *').allInnerTexts(), ['立即發文（1）', '原文'], '動作鈕在趨勢卡下方');
  // 標題不蓋到右邊的前後 5 分比較圖；比較圖不用拉很長（約 72～112px 的條就夠看出差異）
  const card0 = page.locator('#rtTop .al-card').first();
  const [storyBox, cmpBox, trackBox] = await Promise.all(['.al-story', '.al-compare', '.al-track'].map((x) => card0.locator(x).first().boundingBox()));
  const stacked = cmpBox.y >= storyBox.y + storyBox.height - 1;   // 窄畫面卡片改上下排
  assert.ok(stacked || storyBox.x + storyBox.width <= cmpBox.x + 1, '標題欄不超出到比較圖：' + JSON.stringify([storyBox, cmpBox]));
  assert.ok(trackBox.width >= 72 && trackBox.width <= 112, '比較條長度適中：' + trackBox.width);
  if (SHOT) await card0.screenshot({ path: path.join(SHOT, 'fbreports-live-card.png') });
  // 粉專導流膠囊：近 5 分平均 42 PV／分 × 今天新聞占比 35%；頭貼只收 https，其他退回首字
  const pill = page.locator('#rtTop .al-card').first().locator('.al-story .al-share-pill');
  assert.match(await pill.innerText(), /新聞\s*35%\s*約 14\.7 PV／分/);
  assert.equal(await pill.locator('i').innerText(), '新', '非 https 頭貼不載入，退回首字');
  // https 頭貼載入失敗（網址過期）也退回首字
  await page.evaluate(() => { const li = document.querySelector('#rtTop .al-card .al-share'); li.insertAdjacentHTML('beforeend', '<span class="al-share-pill"><img src="https://127.0.0.1:9/x.png" alt="" data-initial="娛">娛樂</span>'); });
  await page.waitForFunction(() => document.querySelector('#rtTop .al-share-pill:last-child i')?.textContent === '娛');
  if (SHOT) await page.locator('#rtTop .al-card').first().screenshot({ path: path.join(SHOT, 'rt-card-todo.png') });
  assert.match(await page.locator('#rtTop').innerText(), /升溫 \+110%/);
  assert.equal(await page.locator('#rtTop a').getAttribute('href'), article.href);
  // 來源卡切到社群：同樣是文章卡＋右側趨勢指標（依來源占比推估），不另開明細
  await page.locator('#rtSrc [data-channel="social"]').click();
  assert.equal(await page.locator('#rtRankH').innerText(), '社群帶來的即時文章（推估）');
  assert.equal(await page.locator('#rtOverviewRank').isVisible(), true);
  assert.equal(await page.locator('#siteRt .st-drill').isHidden(), true);
  assert.match(await page.locator('#rtTop .al-card .al-heat').innerText(), /約 25\.2.*升溫 \+110%/s);
  assert.equal(await page.locator('#rtTop .al-arrow path').count() >= 1, true);
  await page.locator('#rtSrc [data-channel="all"]').click();
  assert.equal(await page.locator('#rtRankH').innerText(), '即時文章排行');
  // 內容成效分析只看歷史區間：從即時進來改看今天，切回即時數據監控還原即時
  await page.click('#tv-content');
  assert.equal(await page.locator('#siteTabs').inputValue(), 'today');
  assert.equal(await page.locator('#siteTabs option[value="realtime"]').evaluate((o) => o.disabled && o.hidden), true, '內容成效分析不給選即時');
  await page.click('#tv-site');
  assert.equal(await page.locator('#siteTabs').inputValue(), 'realtime');
  await page.selectOption('#siteTabs', '8h');
  await page.waitForSelector('#analyticsHistory:not([hidden])');
  assert.match(await page.locator('#analyticsHistory').innerText(), /5,000 PV/);
  await page.selectOption('#analyticsSource', 'fb');
  await page.click('#tv-content');
  await page.waitForSelector('#ctTop .al-card');
  assert.match(await page.locator('#ctRankH').innerText(), /文章排行｜Facebook・近 8 小時/);
  assert.match(await page.locator('#ctTop .al-card').innerText(), /近 8 小時 2,200 PV.*成長 \+100%/s);
  assert.match(await page.locator('#ctCompare').innerText(), /前一段等長區間（算到 \d\d:\d\d）/);
  assert.match(await page.locator('#ctSide .sb-cue.t-hot').innerText(), /成長.*\+100%.*台北耶誕季開跑/s, '成長 ≥ +50%、本期 ≥ 1,000 PV 列入建議先看');
  assert.equal(await page.locator('#ctTop [data-brief-sync]').getAttribute('data-brief-pages'), '333');
  assert.equal(await page.locator('#ctSrc [data-as-source="social"]').getAttribute('aria-pressed'), 'true', 'FB 屬於社群卡');
  await page.selectOption('#ctSort', 'todo');
  assert.equal(await page.locator('#ctTop .al-card').count(), 1);
  assert.equal(await page.locator('#siteTabs').inputValue(), '8h', '使用者自己選的區間不改');
  assert.equal(await page.locator('#analyticsSource').inputValue(), 'fb');
  assert.equal(await page.locator('#tv-social, #tv-insights').count(), 0, '社群成效分析、智慧洞察已併入');
  assert.ok(await page.locator('#tp-analysis').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  // 建議先看「立即發文」：寫入同步發文交接（網址＋還沒發的粉專，RD 已排的不帶）並開排程發布
  await page.click('#tv-site');
  await page.selectOption('#siteTabs', 'realtime');
  await page.evaluate(() => { sessionStorage.removeItem('tbx.fbpost.sync'); });
  await page.route('**/tools/fbpost/index.html', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>排程發布</title>' }));
  await page.locator('#rtTop [data-brief-sync]').first().click();
  await page.waitForURL(/\/tools\/fbpost\/index\.html/, { waitUntil: 'commit' });
  const handoff = JSON.parse(await page.evaluate(() => sessionStorage.getItem('tbx.fbpost.sync')));
  assert.equal(handoff.url, article.href);
  assert.deepEqual(handoff.pages, ['333']);
  await page.close();
});

// 值班流量替身：今天 08:00、10:00 已記，10:00 試算表沒寫進去；12:00 記錄失敗；其他時段依現在時間是待記錄或沒記到
function dutyFixture(day, sheet) {
  const tpe = (t) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
  const today = tpe(Date.now());
  const d = day || today;
  const slot = (s, o) => ({ slot: s, at: Date.parse(d + 'T' + s + ':00+08:00') + 60e3, error: '', sheet: 'ok', ...o });
  return { day: d, today, at: Date.now(), next: '15:00', sources: ['m.facebook.com', 'facebook'],
    slots: ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '18:00', '20:00', '22:00', '23:00', '23:59'],
    rows: [slot('08:00', { fbViews: 41200, active: 9830, fbActive: 3120 }), slot('10:00', { fbViews: 86400, active: 14210, fbActive: 5260, sheet: '打不開試算表' }),
      slot('12:00', { fbViews: null, active: null, fbActive: null, error: 'FB 招攬：GA4 回應錯誤' })],
    threads: { slots: ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '16:30', '18:00', '20:00', '22:00', '23:00', '23:30', '23:59'], next: '16:30',
      rows: [{ slot: '08:00', at: Date.parse(d + 'T08:00:00+08:00'), views: 812, error: '', sheet: 'ok' }, { slot: '10:00', at: Date.parse(d + 'T10:00:00+08:00'), views: 1745, error: '', sheet: 'ok' }] },
    sheet: sheet ? { url: 'https://docs.google.com/spreadsheets/d/' + sheet + '/edit' } : null };
}

test('即時文章：社群管道膠囊只看單一粉專，文章卡展開該粉專貼文；記住上次的管道，LINE 子類走來源篩選', async () => {
  const at = Date.parse('2026-12-28T12:00:00+08:00');   // 固定時鐘：21:30 的 RD 排程要永遠是「還沒到」
  const post = { id: '111_1', title: '驗票結果出爐，重點整理', type: 'image', created: at - 25 * 60e3, views: 511, eng: 40, comments: 4, speed: 12.5, href: 'https://www.facebook.com/111/posts/1' };
  const art = (id, title, recent, o = {}) => ({ id, href: 'https://news.tvbs.com.tw/politics/' + id, title, category: '政治', views: 1000, recent, previous: 100, rawRecent: recent,
    shares: { social: 0.7, fb: 0.6, threads: 0.07, line: 0.1, line_news: 0.08 }, todo: [], planned: [], posts: {}, ...o });
  const items = [
    art('4046330', '雲林首起驗票結果出爐', 420, { pages: [{ name: '新聞', page: '111', share: 0.5 }, { name: '少康', page: '222', share: 0.1 }], posts: { 111: [post] }, planned: [{ id: '222', t: '21:30' }] }),
    art('4046331', '東北季風增強', 300, { pages: [{ name: '少康', page: '222', share: 0.3 }] }),
    art('4046332', '只有新聞發的文章', 200, { pages: [{ name: '新聞', page: '111', share: 0.2 }] })
  ];
  const { page, errors } = await newPage({ viewport: { width: 1280, height: 900 }, init: (p) => p.clock.setFixedTime(at), setup: (st) => {
    st.site = siteFixture();
    st.live = { at, items, pages: PG3 };
  } });
  await page.waitForSelector('#rtTop .al-card');
  const lay = await page.evaluate(() => { const d = document.getElementById('siteRt').getBoundingClientRect(), b = document.querySelector('#siteRt > .box').getBoundingClientRect(); return { dl: d.left, dr: d.right, bl: b.left, br: b.right }; });
  assert.ok(lay.bl - lay.dl < 2 && lay.dr - lay.br < 2, `即時頁內容撐滿，不留空的左欄：${JSON.stringify(lay)}`);
  assert.equal(await page.locator('#rtChips .al-chip').count(), 0, '全站時不顯示膠囊');
  await page.locator('#rtSrc [data-channel="social"]').click();
  assert.deepEqual(await page.locator('#rtChips .al-chip').evaluateAll((els) => els.map((e) => e.dataset.chip)), ['', '111', '222', 'threads', 'ig'], '全部社群＋粉專（依估計 PV）＋Threads、IG');
  assert.equal(await page.locator('#rtChips .al-chip[data-chip=""]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#rtFocus').isHidden(), true);
  await page.locator('#rtChips [data-chip="222"]').click();
  assert.equal(await page.locator('#rtChips [data-chip="222"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#rtFocus').innerText(), /少康[\s\S]*約 .* PV／分[\s\S]*估/);
  assert.match(await page.locator('#rtRankH').innerText(), /少康帶來的即時文章（推估）/);
  const titles = await page.locator('#rtTop .al-card h3').allInnerTexts();
  assert.deepEqual(titles, ['東北季風增強', '雲林首起驗票結果出爐'], '只留少康有導流的文章，依少康估計 PV 由高到低');
  assert.equal(await page.locator('#rtTop .al-posts').count(), 1, '少康只有一篇有內容（RD 排程），預設展開；另一篇沒有貼文不展開');
  assert.equal(await page.locator('#rtTop [data-posts="4046330|222"]').getAttribute('aria-expanded'), 'true', '選了粉專，有內容的膠囊預設展開');
  assert.match(await page.locator('#rtTop .al-posts').innerText(), /排程待發[\s\S]*21:30|21:30[\s\S]*排程待發/);
  // 新聞：展開看貼文
  await page.locator('#rtChips [data-chip="111"]').click();
  await page.waitForSelector('#rtTop .al-posts');
  const panel = page.locator('#rtTop .al-posts').first();
  const text = await panel.innerText();
  assert.match(text, /圖片/);
  assert.match(text, /驗票結果出爐，重點整理/);
  assert.match(text, /瀏覽 511/);
  assert.match(text, /留言 4/);
  assert.equal(await panel.locator('a').getAttribute('href'), 'https://www.facebook.com/111/posts/1');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'chips-desktop-news.png'), fullPage: true, animations: 'disabled' });
  // 收合、再用膠囊展開
  await panel.locator('[data-posts-close]').click();
  assert.equal(await page.locator('#rtTop .al-posts').count(), 0);
  await page.locator('#rtTop [data-posts="4046330|111"]').click();
  assert.equal(await page.locator('#rtTop .al-posts').count(), 1);
  // 重新整理頁面後記住管道（只存代號）
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbreports.siteChip')), '111');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbreports.siteChannel')), 'social');
  // Threads 是來源子類：沿用來源下拉，沒有貼文清單
  await page.locator('#rtChips [data-chip="threads"]').click();
  assert.equal(await page.locator('#analyticsSource').inputValue(), 'threads');
  assert.equal(await page.locator('#rtSrc [data-channel="social"]').getAttribute('aria-pressed'), 'true', '所屬大類的卡仍亮著');
  assert.equal(await page.locator('#rtChips [data-chip="threads"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#rtFocus').innerText(), /Threads/);
  // 回全部社群
  await page.locator('#rtChips [data-chip=""]').click();
  assert.equal(await page.locator('#rtFocus').isHidden(), true);
  assert.equal(await page.locator('#rtTop .al-card').count(), 3);
  // LINE：新聞／娛樂
  await page.locator('#rtSrc [data-channel="line"]').click();
  assert.deepEqual(await page.locator('#rtChips .al-chip').evaluateAll((els) => els.map((e) => e.dataset.chip)), ['', 'line_news', 'line_ent']);
  // 搜尋：沒有膠囊
  await page.locator('#rtSrc [data-channel="search"]').click();
  assert.equal(await page.locator('#rtChips .al-chip').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('管道膠囊手機：橫向捲動不撐破版面，選到的膠囊可見，貼文清單單欄', async () => {
  const at = Date.now();
  const post = { id: '111_1', title: '驗票結果出爐，重點整理', type: 'link', created: at - 25 * 60e3, views: 511, eng: 40, comments: 4, speed: 12.5, href: 'https://www.facebook.com/111/posts/1' };
  const items = [{ id: '4046330', href: 'https://news.tvbs.com.tw/politics/4046330', title: '雲林首起驗票結果出爐', category: '政治', views: 1000, recent: 420, previous: 100, rawRecent: 420,
    shares: { social: 0.7 }, todo: [], planned: [], posts: { 333: [post] }, pages: [{ name: '新聞', page: '111', share: 0.5 }, { name: '少康', page: '222', share: 0.1 }, { name: '娛樂', page: '333', share: 0.05 }] }];
  const { page, errors } = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, setup: (st) => { st.site = siteFixture(); st.live = { at, items, pages: PG3 }; },
    init: (p) => p.addInitScript(() => { localStorage.setItem('tbx.fbreports.siteChannel', 'social'); localStorage.setItem('tbx.fbreports.siteChip', '333'); }) });
  await page.waitForSelector('#rtChips .al-chip[aria-pressed="true"]');
  assert.equal(await page.locator('#rtChips [data-chip="333"]').getAttribute('aria-pressed'), 'true', '重開還原上次的管道');
  const box = await page.locator('#rtChips [data-chip="333"]').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 + 1, '選到的膠囊捲進可見範圍：' + JSON.stringify(box));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '頁面不橫向捲動');
  await page.waitForSelector('#rtTop .al-posts');
  const post0 = await page.locator('#rtTop .al-post').first().boundingBox();
  assert.ok(post0.x >= 0 && post0.x + post0.width <= 391, '貼文列不超出螢幕');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'chips-mobile.png'), fullPage: true, animations: 'disabled' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('值班流量：分頁讀今天紀錄、增量與占比、失敗標示、換日、複製文字、管理者設定試算表', async () => {
  const { page, errors, st } = await newPage({ setup: (st) => { st.site = siteFixture(); } });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url() || 'http://localhost').origin }).catch(() => {});
  await page.click('#tv-duty');
  await page.waitForSelector('#dtTrack li');
  assert.equal(await page.isVisible('#analyticsFilters'), false, '值班流量不用時間／來源篩選');
  const first = await page.locator('#dtTrack li').nth(0).innerText();
  assert.match(first, /08:00.*41,200.*9,830.*3,120.*32%/s);
  assert.match(await page.locator('#dtTrack li').nth(1).innerText(), /10:00.*86,400.*\+45,200.*37%/s);
  assert.equal(await page.locator('#dtTrack li').nth(1).locator('.dt-inc').evaluate((e) => getComputedStyle(e).color), 'rgb(180, 35, 24)', '增加＝紅色（同網站其他漲跌配色）');
  assert.match(await page.locator('#dtTrack [data-slot="12:00"]').innerText(), /記錄失敗\s*FB 招攬：GA4 回應錯誤/);
  assert.match(await page.locator('#dtCards').innerText(), /86,400.*比 08:00 \+45,200/s, '最新一筆＝最後一筆成功的');
  assert.equal(await page.isVisible('#dtSheetSet'), true, '系統管理者可設定試算表');
  await page.click('#dtSheetSet');
  await page.fill('#dtSheetUrl', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit');
  await page.click('#dtSheetForm button[type="submit"]');
  await page.waitForSelector('#dtSheetLink:not([hidden])');
  assert.match(await page.locator('#dtTrack li').nth(1).innerText(), /試算表未寫入/, '設了試算表才標沒寫進去的');
  assert.equal(st.dutySheet, 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit');
  const text = await page.evaluate(async () => { const { dutyText, D } = await import('./duty.js'); return dutyText(D.data); });
  assert.match(text, /臉書流量\n08:00｜FB 瀏覽 41,200｜近 30 分活躍 9,830｜FB 招攬 3,120（32%）\n10:00｜FB 瀏覽 86,400（\+45,200）/);
  assert.deepEqual(await page.locator('#dtTrack li').nth(0).locator('.dt-k').allInnerTexts(), ['累計瀏覽', 'GA4整體', '臉書整體'], '卡片上的三個口語標籤');
  assert.equal(await page.locator('#dtTrack .dt-k').first().evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).fontWeight].join()), 'rgb(0, 0, 0),700', '純黑粗體');
  assert.equal(await page.locator('#dtTrack [data-dt-copy]').count(), 2, '只有記到的時段可複製');
  const rowCopy = await page.evaluate(async () => { const { rowText, D } = await import('./duty.js'); return rowText(D.data.rows[1]); });
  assert.equal(rowCopy, 'GA4整體14K / 臉書5.3K / 累計瀏覽8.6萬');
  assert.equal(await page.evaluate(async () => (await import('./duty.js')).rowText({ active: 27056, fbActive: null, fbViews: 164255 })),
    'GA4整體27K / 臉書K / 累計瀏覽16.4萬', '臉書沒值就留空');
  await page.locator('#dtTrack [data-dt-copy="10:00"]').click();
  await page.waitForFunction(() => document.querySelector('#dtTrack [data-dt-copy="10:00"]').textContent !== '複製數據');
  // Threads 子分頁：只有累計瀏覽與比上一筆，切回臉書照舊
  await page.click('#dt-tab-threads');
  assert.match(await page.locator('#dtTitle').innerText(), /^Threads流量｜/);
  assert.equal(await page.locator('#dtTrack li').count(), 13);
  assert.match(await page.locator('#dtTrack li').nth(1).innerText(), /10:00.*1,745.*\+933/s);
  assert.equal(await page.locator('#dtTrack [data-dt-copy]').count(), 0);
  assert.equal(await page.locator('#dtTrack dl').count(), 0, 'Threads 卡片只有累計瀏覽');
  assert.match(await page.evaluate(async () => { const { threadsText, D } = await import('./duty.js'); return threadsText(D.data); }), /Threads流量\n08:00｜Threads 累計瀏覽 812\n10:00｜Threads 累計瀏覽 1,745（\+933）/);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#dt-tab-fb').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#dtTrack dl').count(), 2);
  assert.match(await page.locator('#dtNote').innerText(), /m\.facebook\.com/);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (clip != null) assert.equal(clip, rowCopy);
  await page.click('#dtPrev');
  await page.waitForFunction(() => document.getElementById('dtNext').disabled === false);
  assert.equal(st.dutyDays.at(-1).length, 10, '前一天帶日期查詢');
  await page.click('#tv-site');
  assert.equal(await page.isVisible('#tp-duty'), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('值班流量時間軸：左過去右未來、到點顯示載入中並自動查到數字、逾時不再轉圈', async () => {
  const at = Date.parse(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) + 'T14:59:50+08:00');   // 替身的「今天」跟著實際日期
  const { page, errors, st } = await newPage({ init: (p) => p.clock.install({ time: at }), setup: (st) => { st.site = siteFixture(); } });
  await page.click('#tv-duty');
  await page.waitForSelector('#dtTrack li');
  const slot = page.locator('#dtTrack [data-slot="15:00"]');
  assert.deepEqual(await page.locator('#dtTrack li').evaluateAll((els) => els.map((e) => e.dataset.slot)),
    ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '18:00', '20:00', '22:00', '23:00', '23:59']);
  assert.match(await slot.innerText(), /下一筆[\s\S]*1 分鐘後更新/);
  assert.equal(await page.locator('#dtTrack .dt-spin').count(), 0, '14:00 過了 30 分鐘以上：不轉圈');
  assert.equal(await page.locator('#dtTrack').evaluate((e) => e.offsetHeight - e.clientHeight), 0, '沒有捲軸');
  const box = await page.locator('#dtTrack').evaluate((t) => { const r = t.getBoundingClientRect(), c = t.querySelector('[data-slot="12:00"]').getBoundingClientRect(); return { off: Math.round(Math.abs((c.left + c.right) / 2 - (r.left + r.right) / 2)), w: Math.round(c.width), h: Math.round(c.height) }; });
  assert.ok(box.off <= 1, '最新一張（12:00 記錄失敗）在正中間：' + box.off);
  assert.equal(box.w, box.h, '卡片是正方形');
  const before = st.dutyDays.length;
  await page.clock.runFor(20_000);
  assert.match(await slot.innerText(), /更新中[\s\S]*正在載入流量/);
  assert.equal(await slot.locator('.dt-spin').count(), 1);
  assert.ok(st.dutyDays.length > before, '載入中會自己再查');
  await page.waitForFunction(() => { const t = document.getElementById('dtTrack'), r = t.getBoundingClientRect(), c = t.querySelector('[data-slot="15:00"]').getBoundingClientRect(); return Math.abs((c.left + c.right) / 2 - (r.left + r.right) / 2) <= 1; }, null, { polling: 100, timeout: 5000 });   // 到點後移到正中間
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'duty-loading.png'), animations: 'disabled' });
  await page.clock.runFor(6 * 60_000);
  assert.match(await slot.innerText(), /還沒取得/);
  assert.equal(await page.locator('#dtTrack .dt-spin').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('多分頁：同一個瀏覽器同時開三個數據報表分頁，總站即時與文章排行各只打一次後端，三個都顯示資料；手動重新整理不用共用結果', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const hits = { site: 0, live: 0 };
  const site = siteFixture();
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  await ctx.route(API_BASE + '/**', async (r) => {
    const req = r.request(), p = new URL(req.url()).pathname, view = new URL(req.url()).searchParams.get('view');
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    const json = (d) => r.fulfill({ status: 200, headers: CORS, json: { ok: true, data: d } });
    if (p === '/auth/status') return json({ company: true });
    if (p === '/fb/pages') return json(PAGES);
    if (p === '/fb/me') return json({ admin: true, perms: [] });
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/fb/trends/site' && view === 'realtime') { hits.site++; await delay(400); return json(site.realtime); }
    if (p === '/fb/trends/live-articles') { hits.live++; await delay(400); return json({ at: Date.now(), items: [], pages: PG3 }); }
    return json({});
  });
  const pages = await Promise.all([0, 1, 2].map(() => ctx.newPage()));
  await Promise.all(pages.map((p) => p.goto(srv.url + 'tools/fbreports/index.html')));
  await Promise.all(pages.map((p) => p.waitForSelector('#siteRt:not([hidden])', { timeout: 15000 })));
  assert.equal(hits.site, 1, '三個分頁只有一個去抓總站即時');
  assert.equal(hits.live, 1, '三個分頁只有一個去抓文章排行');
  // 手動重新整理＝一定重抓，不用別的分頁剛抓到的
  await pages[1].click('#trReload');
  await pages[1].waitForFunction(() => !document.querySelector('#trReload').getAttribute('aria-busy') || document.querySelector('#trReload').getAttribute('aria-busy') === 'false');
  assert.equal(hits.site, 2);
  await ctx.close();
});
