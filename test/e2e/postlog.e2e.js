// 發文紀錄查詢頁：以 page.route 模擬 POST /fb/postlog/search，時間凍結在台北 2026/12/17 14:30
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const NOW = Date.parse('2026-12-17T14:30:00+08:00');
const tw = (s) => Date.parse(s + '+08:00') / 1000;
const FB = 'https://www.facebook.com/220050085932_1389765516904923';

const ROWS = [
  { sn: '辛酸人-2701', source: '辛酸人', id: '4064102', page: '主粉', pageName: '新聞', t: tw('2026-12-17T13:05:00'), title: '快訊／台積電法說會', msg: '【快訊／台積電法說會】\n#台積電', link: 'https://news.tvbs.com.tw/money/4064102', post: FB, rd: '2026.12!L120', by: 'ab12345', byName: '陳大文' },
  { sn: '工具箱-0431', source: '工具箱', id: '4064102', page: '國際＋', pageName: '國際＋', t: tw('2026-12-17T13:40:00'), title: '台積電法說會 外資看好', msg: '看好。', link: 'https://news.tvbs.com.tw/money/4064102', post: 'javascript:alert(1)', rd: '2026.12!L902', by: '10823', byName: '王小明' },
  { sn: '工具箱-0433', source: '工具箱', id: '4064120', page: '新聞 Threads', pageName: '新聞 Threads', t: tw('2026-12-17T13:22:00'), title: '寒流來襲<b>全台急凍</b>', msg: '多穿一件', link: 'https://news.tvbs.com.tw/life/4064120', post: '', rd: '', by: '10823', byName: '王小明' },
];

// 凍結時間：包一層 browser，讓每個頁面（含 iframe）載入前就把 Date 固定
function frozen() {
  return {
    newPage: async (o) => {
      const p = await browser.newPage(o);
      await p.addInitScript((T) => {
        const R = Date;
        class D extends R { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } }
        window.Date = D;
      }, NOW);
      return p;
    }
  };
}

// st.reply(body) → { status, json } ；st.hold 為 Promise 時先等
async function open({ company = true, viewport, reply } = {}) {
  const st = { calls: [], reply: reply || (() => ({ json: { rows: ROWS, truncated: false } })), hold: null };
  const { page, frame } = await openTool(frozen(), srv.url, 'postlog', {
    company, staff: 'X1', viewport,
    api: (route) => {
      const req = route.request();
      if (!req.url().includes('/fb/postlog/search')) return false;
      if (req.method() === 'OPTIONS') { route.fulfill({ status: 204, headers: CORS }); return true; }
      const body = JSON.parse(req.postData() || '{}');
      st.calls.push(body);
      (async () => {
        if (st.hold) await st.hold;
        const r = st.reply(body);
        await route.fulfill({ status: r.status || 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(r.status >= 400 ? r.json : { ok: true, data: r.json }) });
      })();
      return true;
    }
  });
  return { page, frame, st };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('開啟時送出的條件＝前一個整點', async () => {
  const { page, frame, st } = await open();
  await frame.waitForSelector('.art');
  assert.equal(st.calls.length, 1);
  assert.deepEqual(st.calls[0], { dayFrom: '2026-12-17', dayTo: '2026-12-17', timeFrom: '13:00', timeTo: '13:59' });
  assert.equal(await frame.inputValue('#d1'), '2026-12-17');
  assert.equal(await frame.inputValue('#t1'), '13:00');
  assert.equal(await frame.inputValue('#t2'), '13:59');
  await page.close();
});

test('結果依文章歸組：卡片、粉專、來源徽章、發文者、RD；文字不被當 HTML', async () => {
  const { page, frame } = await open();
  await frame.waitForSelector('.art');
  assert.equal(await frame.locator('.art').count(), 2);
  assert.match(await frame.locator('#sum').innerText(), /2 篇文章.*3 則貼文/);
  const first = frame.locator('.art').first();   // 最新那篇（4064102，最新列 13:40）
  assert.match(await first.locator('.art-h h2').innerText(), /台積電法說會/);
  assert.equal(await first.locator('.row').count(), 2);
  const r0 = first.locator('.row').first();
  assert.match(await r0.innerText(), /新聞/);
  assert.match(await r0.innerText(), /試算表：主粉/);
  assert.match(await r0.innerText(), /2026\/12\/17 13:05/);
  assert.match(await r0.innerText(), /陳大文/);
  assert.match(await r0.innerText(), /帳號 ab12345/);
  assert.match(await r0.innerText(), /RD 2026\.12!L120/);
  assert.equal(await r0.locator('.src').innerText(), '辛酸人');
  assert.equal(await first.locator('.row').nth(1).locator('.src').innerText(), '工具箱');
  assert.equal(await frame.locator('.art b').count(), 0);   // 標題裡的 <b> 要當文字
  assert.match(await frame.locator('.art').nth(1).innerText(), /<b>全台急凍<\/b>/);
  await page.close();
});

test('貼文連結：通過 safePostUrl 才是連結，其餘顯示連結待補', async () => {
  const { page, frame } = await open();
  await frame.waitForSelector('.art');
  const a = frame.locator('a.btn', { hasText: '開啟貼文' });
  assert.equal(await a.count(), 1);   // 一個合法；javascript: 與空字串都不是
  assert.equal(await a.getAttribute('href'), FB);
  assert.equal(await a.getAttribute('target'), '_blank');
  assert.match(await a.getAttribute('rel'), /noopener/);
  assert.equal(await frame.locator('.chip.warn', { hasText: '連結待補' }).count(), 2);
  await page.close();
});

test('搜尋條件完整送出；清除清空含日期時間；回到前一小時重新查', async () => {
  const { page, frame, st } = await open();
  await frame.waitForSelector('.art');
  await frame.fill('#d1', '2026-12-11'); await frame.fill('#d2', '2026-12-17');
  await frame.fill('#t1', '09:00'); await frame.fill('#t2', '18:30');
  await frame.fill('#by', '陳大文'); await frame.fill('#aid', '4064102');
  await frame.fill('#url', 'https://news.tvbs.com.tw/money/4064102'); await frame.fill('#kw', '寒流');
  await frame.click('#f button[type=submit]');
  await frame.waitForFunction(() => document.getElementById('out').getAttribute('aria-busy') !== 'true');
  await sleep(100);
  assert.deepEqual(st.calls[1], { dayFrom: '2026-12-11', dayTo: '2026-12-17', timeFrom: '09:00', timeTo: '18:30', poster: '陳大文', articleId: '4064102', url: 'https://news.tvbs.com.tw/money/4064102', kw: '寒流' });
  await frame.click('#reset');
  for (const id of ['d1', 'd2', 't1', 't2', 'by', 'aid', 'url', 'kw']) assert.equal(await frame.inputValue('#' + id), '', id);
  await frame.click('#prevHour');
  await frame.waitForFunction(() => document.getElementById('t1').value === '13:00');
  assert.equal(await frame.inputValue('#kw'), '');
  await sleep(100);
  assert.deepEqual(st.calls[st.calls.length - 1], { dayFrom: '2026-12-17', dayTo: '2026-12-17', timeFrom: '13:00', timeTo: '13:59' });
  await page.close();
});

test('空狀態不自動放寬（只查一次）', async () => {
  const { page, frame, st } = await open({ reply: () => ({ json: { rows: [], truncated: false } }) });
  await frame.waitForSelector('#out .state');
  assert.match(await frame.locator('#out').innerText(), /這個條件沒有發文紀錄/);
  assert.match(await frame.locator('#out').innerText(), /不會自動放寬/);
  await sleep(300);
  assert.equal(st.calls.length, 1);
  await page.close();
});

test('讀取失敗顯示重試，重試後成功；載入中顯示骨架與 aria-busy', async () => {
  let n = 0;
  const { page, frame, st } = await open({ reply: () => (++n === 1 ? { status: 503, json: { ok: false, code: 'postlog_unreachable', error: '讀不到' } } : { json: { rows: ROWS, truncated: false } }) });
  await frame.waitForSelector('#retry');
  assert.equal(await frame.locator('.state.bad').getAttribute('role'), 'alert');
  let release; st.hold = new Promise((r) => { release = r; });
  await frame.click('#retry');
  await frame.waitForSelector('#out[aria-busy=true] .sk');
  release();
  await frame.waitForSelector('.art');
  assert.equal(await frame.locator('#out').getAttribute('aria-busy'), null);
  await page.close();
});

test('舊回應被丟棄：先送的慢、後送的快，以後送為準', async () => {
  const { page, frame, st } = await open();
  await frame.waitForSelector('.art');
  let slow; const gate = new Promise((r) => { slow = r; });
  st.reply = (b) => (b.kw === 'slow' ? { json: { rows: [ROWS[2]], truncated: false } } : { json: { rows: [ROWS[0]], truncated: false } });
  st.hold = gate;
  await frame.fill('#kw', 'slow'); await frame.click('#f button[type=submit]');
  await sleep(100);
  st.hold = null;
  await frame.fill('#kw', 'fast'); await frame.click('#f button[type=submit]');
  await frame.waitForFunction(() => /台積電/.test(document.getElementById('out').innerText));
  slow();
  await sleep(300);
  assert.match(await frame.locator('#out').innerText(), /台積電/);
  assert.doesNotMatch(await frame.locator('#out').innerText(), /寒流/);
  await page.close();
});

test('truncated 顯示還有更多', async () => {
  const { page, frame } = await open({ reply: () => ({ json: { rows: ROWS, truncated: true } }) });
  await frame.waitForSelector('.art');
  assert.match(await frame.locator('#sum .chip.warn').innerText(), /還有更多，請縮小條件/);
  await page.close();
});

for (const code of ['fb_no_perm', 'postlog_closed', 'postlog_off']) {
  test(`${code} → 顯示無權限／關閉提示，不顯示搜尋表單`, async () => {
    const { page, frame } = await open({ reply: () => ({ status: 403, json: { ok: false, code, error: 'x' } }) });
    await frame.waitForSelector('#noPerm:not([hidden])');
    assert.equal(await frame.locator('#f').isVisible(), false);
    assert.equal(await frame.locator('#retry').count(), 0);
    await page.close();
  });
}

test('390 寬沒有橫向溢位，時間與 RD 位置都顯示', async () => {
  const { page, frame } = await open({ viewport: { width: 390, height: 844 } });
  await frame.waitForSelector('.art');
  const o = await frame.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  assert.ok(o.sw <= o.cw, `橫向溢位 ${o.sw}>${o.cw}`);
  assert.equal(await frame.locator('.c-t').first().isVisible(), true);
  assert.equal(await frame.locator('.c-rd').first().isVisible(), true);
  assert.match(await frame.locator('.c-rd').first().innerText(), /RD/);
  await page.close();
});
