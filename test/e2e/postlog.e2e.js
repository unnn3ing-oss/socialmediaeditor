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
async function open({ company = true, viewport, reply, cfg } = {}) {
  const st = { calls: [], posts: [], gets: 0, cfg: cfg || { posters: {}, pages: {}, canEdit: false }, cfgFail: false, postReply: null, reply: reply || (() => ({ json: { rows: ROWS, truncated: false } })), hold: null, postHold: null };
  const { page, frame } = await openTool(frozen(), srv.url, 'postlog', {
    company, staff: 'X1', viewport,
    api: (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS' && /\/fb\/postlog\/(search|config)/.test(req.url())) { route.fulfill({ status: 204, headers: CORS }); return true; }
      if (req.url().includes('/fb/postlog/config')) {
        const send = (status, json) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(json) });
        if (req.method() === 'GET') {
          st.gets++;
          if (st.cfgFail) send(500, { ok: false, code: 'http_500', error: 'x' }); else send(200, { ok: true, data: st.cfg });
        } else {
          const b = JSON.parse(req.postData() || '{}');
          st.posts.push(b);
          (async () => {
            if (st.postHold) await st.postHold;
            const r = st.postReply ? st.postReply(b) : null;
            if (r) send(r.status, r.json);
            else { st.cfg = { ...st.cfg, posters: b.posters, pages: b.pages, ...(b.links ? { links: b.links } : {}) }; send(200, { ok: true, data: st.cfg }); }
          })();
        }
        return true;
      }
      if (!req.url().includes('/fb/postlog/search')) return false;
      const body = JSON.parse(req.postData() || '{}');
      st.calls.push(body);
      (async () => {
        if (st.hold) await st.hold;
        const r = st.reply(body, st);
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

// ---- 設定頁籤 ----
const CFG = { posters: { ab12345: '陳大文' }, pages: { 主粉: '新聞' }, links: {}, canEdit: true, staff: { 10823: '王小明', 10977: '林佳穎', 11122: '張雅婷' } };
// 回應依目前設定換顯示名，模擬後端 shapeRows
const shaped = (b, st) => ({ json: { rows: ROWS.map((r) => ({ ...r, pageName: st.cfg.pages[r.page] || r.page, byName: st.cfg.posters[r.by] || r.by })), truncated: false } });
async function openSet(o = {}) {
  const cfg = JSON.parse(JSON.stringify(o.cfg || CFG));
  const r = await open({ ...o, cfg, reply: shaped });
  await r.frame.waitForSelector('.art');
  return r;
}
const gotoSet = async (frame) => { await frame.click('#tabS'); await frame.waitForSelector('#paneS:not([hidden])'); };

test('canEdit:false 沒有設定頁籤，查詢照常', async () => {
  const { page, frame } = await open();
  await frame.waitForSelector('.art');
  assert.equal(await frame.locator('#tabS').isVisible(), false);
  assert.equal(await frame.locator('#tabQ').isVisible(), false);
  assert.equal(await frame.locator('#paneQ').isVisible(), true);
  await page.close();
});

test('設定讀取失敗：不影響查詢頁、沒有設定頁籤', async () => {
  const r = await open({ cfg: CFG, reply: shaped });
  r.st.cfgFail = true;
  await r.page.reload();
  const f = await (await r.page.waitForSelector('iframe[name=tool]')).contentFrame();
  await f.waitForSelector('.art');
  await sleep(300);
  assert.ok(r.st.gets >= 2);
  assert.equal(await f.locator('#tabS').isVisible(), false);
  await r.page.close();
});

test('canEdit:true 顯示頁籤；設定頁列出別名、粉專對照與同事列', async () => {
  const { page, frame } = await openSet();
  await frame.waitForSelector('#tabS', { state: 'visible' });
  assert.equal(await frame.locator('#paneS').isVisible(), false);
  await gotoSet(frame);
  assert.equal(await frame.locator('#paneQ').isVisible(), false);
  assert.equal(await frame.getAttribute('#tabS', 'aria-selected'), 'true');
  assert.match(await frame.locator('#tblBy').innerText(), /ab12345\s+陳大文/);
  assert.match(await frame.locator('#tblPg').innerText(), /主粉\s+新聞/);
  assert.equal(await frame.locator('#stList .strow').count(), 3);   // 授權名單改列在「同事的其他工具帳號」
  assert.match(await frame.locator('#stList .strow').first().innerText(), /10823\s+王小明/);
  await page.close();
});

test('新增與移除發文者對照：POST 完整 {posters,pages}，並更新已顯示的名稱', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  await frame.fill('#addCode', 'cd999'); await frame.fill('#addName', '小華');
  await frame.click('#addBy');
  await frame.waitForFunction(() => /cd999/.test(document.getElementById('tblBy').innerText));
  assert.deepEqual(st.posts[0], { posters: { ab12345: '陳大文', cd999: '小華' }, pages: { 主粉: '新聞' }, links: {} });
  assert.equal(await frame.inputValue('#addCode'), '');
  await frame.locator('#tblBy button[data-by="ab12345"]').click();
  await frame.waitForFunction(() => !/ab12345/.test(document.getElementById('tblBy').innerText));
  assert.deepEqual(st.posts[1], { posters: { cd999: '小華' }, pages: { 主粉: '新聞' }, links: {} });
  // 切回查詢：結果的發文者顯示名已重查更新（陳大文 → 原值 ab12345）
  await frame.click('#tabQ');
  await frame.waitForFunction(() => !/陳大文/.test(document.getElementById('out').innerText));
  assert.match(await frame.locator('#out').innerText(), /ab12345/);
  await page.close();
});

test('新增與移除粉專對照：POST 完整 {posters,pages}，顯示名即時更新', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  await frame.fill('#addFrom', '國際＋'); await frame.fill('#addTo', '國際');
  await frame.click('#addPg');
  await frame.waitForFunction(() => /國際＋/.test(document.getElementById('tblPg').innerText));
  assert.deepEqual(st.posts[0], { posters: { ab12345: '陳大文' }, pages: { 主粉: '新聞', '國際＋': '國際' }, links: {} });
  await frame.click('#tabQ');
  await frame.waitForFunction(() => /國際/.test(document.getElementById('out').innerText) && !/國際＋/.test(document.getElementById('out').innerText.split('試算表')[0]));
  await gotoSet(frame);
  await frame.locator('#tblPg button[data-pg="主粉"]').click();
  await frame.waitForFunction(() => !/主粉/.test(document.getElementById('tblPg').innerText));
  assert.deepEqual(st.posts[1], { posters: { ab12345: '陳大文' }, pages: { '國際＋': '國際' }, links: {} });
  await page.close();
});

const rowOf = (frame, id) => frame.locator(`.strow[data-row="${id}"]`);
const blurIn = async (frame, id, v) => { const i = frame.locator(`input[data-st="${id}"]`); await i.fill(v); await i.blur(); };
const statOk = (frame, id) => frame.waitForFunction((x) => document.querySelector(`.strow[data-row="${x}"] .stat`).textContent === '已儲存 ✓', id);

test('填同事帳號：離開欄位自動儲存，POST 完整 {posters,pages,links}，顯示已儲存', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  await blurIn(frame, '10823', 'az1, b2');
  await statOk(frame, '10823');
  assert.deepEqual(st.posts[0], { posters: { ab12345: '陳大文' }, pages: { 主粉: '新聞' }, links: { 10823: ['az1', 'b2'] } });
  assert.equal(await frame.inputValue('input[data-st="10823"]'), 'az1, b2');
  await blurIn(frame, '10823', '');   // 清空＝移除該員工
  await frame.waitForFunction(() => document.querySelector('.strow[data-row="10823"] input').value === '');
  await sleep(150);
  assert.deepEqual(st.posts[1].links, {});
  await page.close();
});

test('同帳號填給第二人（含大小寫不同）：不送 POST、顯示原因、輸入還原；格式錯與對照衝突同樣擋下', async () => {
  const { page, frame, st } = await openSet({ cfg: { ...CFG, links: { 10823: ['AZ1'] } } });
  await gotoSet(frame);
  assert.equal(await frame.inputValue('input[data-st="10823"]'), 'AZ1');
  await blurIn(frame, '10977', 'az1');
  await frame.waitForFunction(() => /已經填給 王小明/.test(document.querySelector('.strow[data-row="10977"] .err').textContent));
  assert.equal(await frame.inputValue('input[data-st="10977"]'), '');
  assert.equal(await frame.getAttribute('input[data-st="10977"]', 'aria-invalid'), 'true');
  assert.equal(await frame.inputValue('input[data-st="10823"]'), 'AZ1');
  await sleep(150);
  assert.equal(st.posts.length, 0);
  await blurIn(frame, '10977', '小明');   // 格式錯誤：不送、保留輸入讓人修正
  assert.match(await rowOf(frame, '10977').locator('.err').innerText(), /格式不對/);
  assert.equal(await frame.inputValue('input[data-st="10977"]'), '小明');
  await blurIn(frame, '10977', 'AB12345');   // 與「其他帳號對照」的代碼衝突
  await frame.waitForFunction(() => /其他帳號對照/.test(document.querySelector('.strow[data-row="10977"] .err').textContent));
  await sleep(100);
  assert.equal(st.posts.length, 0);
  await page.close();
});

test('POST 失敗：該列還原並顯示原因，其他列已存的不受影響，後續儲存不含失敗那列', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  await blurIn(frame, '10823', 'ok1');
  await statOk(frame, '10823');
  st.postReply = () => ({ status: 400, json: { ok: false, code: 'bad_request', error: '帳號重複了。' } });
  await blurIn(frame, '10977', 'bad1');
  await frame.waitForFunction(() => /帳號重複了/.test(document.querySelector('.strow[data-row="10977"] .err').textContent));
  assert.equal(await frame.inputValue('input[data-st="10977"]'), '');
  const errTxt = await rowOf(frame, '10977').locator('.err').innerText();
  assert.ok(!/。，/.test(errTxt) && /請重新整理後再試/.test(errTxt), errTxt);
  assert.equal(await frame.inputValue('input[data-st="10823"]'), 'ok1');
  assert.match(await rowOf(frame, '10977').locator('.stat').innerText(), /失敗/);
  st.postReply = null;
  await blurIn(frame, '11122', 'cc3');
  await statOk(frame, '11122');
  assert.deepEqual(st.posts[st.posts.length - 1].links, { 10823: ['ok1'], 11122: ['cc3'] });
  await page.close();
});

test('兩列連續快速編輯：POST 串行（前一次未回不送下一次），第二次以前一次結果為基底', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  let release; st.postHold = new Promise((r) => { release = r; });
  await blurIn(frame, '10823', 'a1');
  await blurIn(frame, '10977', 'b1');
  await sleep(300);
  assert.equal(st.posts.length, 1);   // 第一次還沒回，第二次不能先送
  assert.deepEqual(st.posts[0].links, { 10823: ['a1'] });
  st.postHold = null; release();
  await statOk(frame, '10977');
  assert.equal(st.posts.length, 2);
  assert.deepEqual(st.posts[1].links, { 10823: ['a1'], 10977: ['b1'] });
  await page.close();
});

test('搜尋姓名、編號或帳號：列被過濾，共 N 位／顯示 M 位更新', async () => {
  const { page, frame } = await openSet({ cfg: { ...CFG, links: { 10977: ['zz9'] } } });
  await gotoSet(frame);
  assert.match(await frame.locator('#stCount').innerText(), /共 3 位，顯示 3 位/);
  await frame.fill('#stSearch', '小明');
  assert.match(await frame.locator('#stCount').innerText(), /共 3 位，顯示 1 位/);
  assert.equal(await frame.locator('.strow:not([hidden])').count(), 1);
  await frame.fill('#stSearch', '11122');
  assert.match(await frame.locator('#stCount').innerText(), /顯示 1 位/);
  await frame.fill('#stSearch', 'ZZ9');
  assert.equal(await rowOf(frame, '10977').isVisible(), true);
  assert.match(await frame.locator('#stCount').innerText(), /顯示 1 位/);
  await frame.fill('#stSearch', '沒有這個人');
  assert.match(await frame.locator('#stList').innerText(), /沒有符合的同事/);
  await frame.fill('#stSearch', '');
  assert.match(await frame.locator('#stCount').innerText(), /顯示 3 位/);
  await page.close();
});

test('權限：只有 postlog（canEdit:false）→ DOM 沒有設定頁籤、面板與同事列；就算回應夾帶 staff／links 也不渲染', async () => {
  const { page, frame } = await open({ cfg: { posters: {}, pages: {}, canEdit: false } });
  await frame.waitForSelector('.art');
  await sleep(300);
  assert.equal(await frame.locator('#tabs').isVisible(), false);
  for (const sel of ['#paneS', '#tabS', '.strow', '#stList', 'input[data-st]', '#stSearch']) assert.equal(await frame.locator(sel).count(), 0, sel);
  const r = await open({ cfg: { posters: {}, pages: {}, canEdit: false, staff: { 10823: '王小明' }, links: { 10823: ['x'] } } });
  await r.frame.waitForSelector('.art');
  await sleep(300);
  for (const sel of ['#paneS', '.strow', 'input[data-st]']) assert.equal(await r.frame.locator(sel).count(), 0, sel);
  assert.doesNotMatch(await r.frame.locator('body').innerHTML(), /王小明<\/div>|data-st/);
  await r.page.close();
  await page.close();
});

test('手機寬度 390：設定頁無橫向溢位、每列上下排（姓名在上、輸入框滿寬在下）', async () => {
  const { page, frame } = await openSet({ viewport: { width: 390, height: 844 }, cfg: { ...CFG, links: { 10823: ['az1', 'b2'] } } });
  await gotoSet(frame);
  const o = await frame.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  assert.ok(o.sw <= o.cw, `橫向溢位 ${o.sw}>${o.cw}`);
  const b = await frame.evaluate(() => { const r = document.querySelector('.strow'); const nm = r.querySelector('.snm').getBoundingClientRect(), inp = r.querySelector('input').getBoundingClientRect(); return { nmBottom: nm.bottom, inpTop: inp.top, inpW: inp.width, rowW: r.getBoundingClientRect().width }; });
  assert.ok(b.inpTop >= b.nmBottom, '輸入框應在姓名下方');
  assert.ok(b.inpW > b.rowW * 0.8, '輸入框應滿寬');
  await page.close();
});

test('空白欄位不送出並提示', async () => {
  const { page, frame, st } = await openSet();
  await gotoSet(frame);
  await frame.fill('#addCode', 'zz1');
  await frame.click('#addBy');
  assert.match(await frame.locator('#toast').innerText(), /代碼與名稱都要填/);
  await frame.fill('#addFrom', 'x');
  await frame.click('#addPg');
  assert.match(await frame.locator('#toast').innerText(), /兩邊都要填/);
  await sleep(150);
  assert.equal(st.posts.length, 0);
  await page.close();
});

test('儲存失敗：顯示後端訊息、本地表格還原', async () => {
  const { page, frame, st } = await openSet();
  st.postReply = () => ({ status: 400, json: { ok: false, code: 'bad_request', error: '代碼格式不對' } });
  await gotoSet(frame);
  await frame.fill('#addCode', 'cd999'); await frame.fill('#addName', '小華');
  await frame.click('#addBy');
  await frame.waitForFunction(() => /代碼格式不對/.test(document.getElementById('toast').innerText));
  assert.doesNotMatch(await frame.locator('#tblBy').innerText(), /cd999/);
  assert.equal(await frame.inputValue('#addCode'), 'cd999');   // 保留輸入方便修正
  await frame.locator('#tblBy button[data-by="ab12345"]').click();
  await frame.waitForFunction(() => /代碼格式不對/.test(document.getElementById('toast').innerText));
  assert.match(await frame.locator('#tblBy').innerText(), /ab12345/);
  await page.close();
});

test('切換頁籤保留搜尋條件與結果（不重建、不重查）', async () => {
  const { page, frame, st } = await openSet();
  await frame.fill('#kw', '寒流');
  const n = st.calls.length;
  await gotoSet(frame);
  await frame.click('#tabQ');
  assert.equal(await frame.inputValue('#kw'), '寒流');
  assert.equal(await frame.locator('.art').count(), 2);
  await sleep(150);
  assert.equal(st.calls.length, n);
  await page.close();
});

test('清除（全空）不送請求、提示請先選擇日期，aria-busy 不殘留', async () => {
  const { page, frame, st } = await open();
  await frame.waitForSelector('.art');
  let release; st.hold = new Promise((r) => { release = r; });
  await frame.click('#prevHour');
  await frame.waitForSelector('#out[aria-busy=true]');
  const n = st.calls.length;
  await frame.click('#reset');
  assert.match(await frame.locator('#sum').innerText(), /請先選擇日期/);
  assert.equal(await frame.locator('#out').getAttribute('aria-busy'), null);
  await sleep(100);
  assert.equal(st.calls.length, n);
  release();
  await sleep(200);
  assert.match(await frame.locator('#sum').innerText(), /請先選擇日期/);
  await page.close();
});

test('網路失敗（沒有錯誤碼）顯示中文提示而不是原始訊息', async () => {
  const { page, frame } = await open();
  await frame.waitForSelector('.art');
  await page.unroute('https://toolbox-api.19jpz-3.workers.dev/**');
  await page.route('https://toolbox-api.19jpz-3.workers.dev/**', (route) => route.abort('failed'));
  await frame.click('#f button[type=submit]');
  await frame.waitForSelector('#retry');
  const t = await frame.locator('#out .state.bad').innerText();
  assert.match(t, /連不上伺服器/);
  assert.doesNotMatch(t, /Failed to fetch/);
  await page.close();
});
