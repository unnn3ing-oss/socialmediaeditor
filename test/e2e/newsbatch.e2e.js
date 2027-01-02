// 新聞批次排程：以 page.route 模擬後端，不打真的臉書／RD
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openTool, fakeAsset } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const SHOT = process.env.SHOT_DIR;
// 公司字型用 repo 內的公開字型代替（絕不放真的公司素材）
const FONT = fs.readFileSync(path.join(ROOT, 'tools/design/fonts/cactus-classical-serif.s00.woff2'));
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const NOW = new Date('2026-12-30T10:00:00+08:00');
const TITLES = ['川普跨年派對門票破8萬', '影音／美軍空襲引爆反美潮', 'Gucci母公司CEO失言', '比薩斜塔定點跳傘落跑', '聯合航空起飛前起火冒煙', '星巴克要賣披薩了', '美男為一台遊戲機喪命'];
const NEWS = TITLES.map((title, i) => ({ aid: String(4000100 - i), url: 'https://news.tvbs.com.tw/world/' + (4000100 - i), title, at: NOW.getTime() - (i + 1) * 600000, record: null }));
const cfg = (over) => ({ on: true, cats: ['world'], open: '08:00', close: '16:00', gap: 30, count: 5, ...over });
const ACCOUNTS = [{ id: '444', platform: 'fb', short: '國際＋', rd: 'intl', cfg: cfg() }, { id: 'th:111', platform: 'th', short: '新聞脆', rd: '', cfg: cfg({ open: '12:00', close: '20:00', gap: 60, count: 3 }) }];
const article = (title, img) => `<html><head><meta property="og:image" content="${img}"><meta property="article:tag" content="美國"></head><body><h1>${title}</h1><article><figure><img src="${img}"><figcaption>（圖／路透社）</figcaption></figure></article></body></html>`;

async function open(opts = {}) {
  const api = { claims: [], posts: [], results: [], rundown: [] };
  let failed = 0;
  const handler = (route) => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname;
    const json = (data, status = 200) => { route.fulfill({ status, headers: CORS, json: status === 200 ? { ok: true, data } : data }); return true; };
    if (req.method() === 'OPTIONS') { route.fulfill({ status: 204, headers: CORS }); return true; }
    if (p === '/auth/status') return json({ company: true });
    if (p === '/fb/news') {
      if (opts.news) return json(opts.news);
      const account = u.searchParams.get('account') || ACCOUNTS[0].id;
      const list = opts.accounts || ACCOUNTS.slice(0, 1);
      const a = list.find((x) => x.id === account) || list[0];
      if (opts.otherCategory && a.id === 'th:111') {
        return json({accounts:list,cats:{world:'國際'},account:a.id,items:[],extraRecords:{'4000100':{status:'scheduled'}}});
      }
      return json({ accounts: list, cats: { world: '國際', local: '社會' }, account: a.id, accountError: '', items: NEWS.map((x, i) => ({ ...x, cat: 'world' })) });
    }
    if (p === '/fb/threads/post') { const body = req.postDataBuffer().toString('utf8'); api.posts.push(body); return json({ ok: true, jobId: 'th-111-0123456789ab', scheduled: true }); }
    if (p === '/fetch/article') { const t = NEWS.find((x) => x.url === u.searchParams.get('url')).title; return json({ url: u.searchParams.get('url'), html: article(t, 'https://news-images.tvbs.com.tw/' + u.searchParams.get('url').split('/').pop() + '.png') }); }
    if (p === '/fetch/image' && opts.noImage && u.searchParams.get('url').includes(opts.noImage)) { route.fulfill({ status: 404, headers: CORS, json: { ok: false, error: { code: 'not_found' } } }); return true; }
    if (p === '/fetch/image') { route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/png' }, body: fakeAsset([40, 120, 90]) }); return true; }
    if (p === '/rundown/day' && opts.rdOffline && !req.postDataJSON().fresh) return json({},503);
    if (p === '/rundown/day') return json({ rows: req.postDataJSON().date === '2026-12-30' ? [{ t: '11:00', text: '4000096/圖文/聯合航空' }] : [] });
    if (p === '/fb/scheduled') return json({ items: [] });
    if (p === '/fb/news/claim') { const b = req.postDataJSON(); api.claims.push(b); return json(opts.taken === b.aid ? { claimed: false, status: 'scheduled' } : { claimed: true, status: 'claimed', sendId: `ap-${b.aid}-444-1` }); }
    if (p === '/fb/post') {
      const body = req.postDataBuffer().toString('utf8'); api.posts.push(body);
      const t = JSON.parse(/name="targets"\r\n\r\n([^\r]*)/.exec(body)[1]);
      const fail = opts.failSecond && api.posts.length === 2 && !failed++;
      if (opts.unknownFirst && api.posts.length === 1) return json({ results: t.map((x) => ({ page: x.page, ok: false, unknown: true, error: '結果不明' })) });
      return json({ results: t.map((x) => (fail ? { page: x.page, ok: false, error: '臉書暫時無法服務' } : { page: x.page, ok: true, postId: x.page + '_' + api.posts.length, scheduled: true, at: x.at, comment: 'armed' })) });
    }
    if (p === '/fb/news/result') { api.results.push(req.postDataJSON()); return json({ ok: true }); }
    if (p === '/rundown') { const b = req.postDataJSON(); api.rundown.push(...b.entries); return json({ results: b.entries.map((e) => ({ ok: true, page: e.page, time: e.time, cell: '2026.12!A1' })) }); }
    if (p === '/fb/presets') return json([{ name: '活動', body: '活動留言' }]);
    if (p === '/fb/warnings') return json([{ group: '分類', items: ['警語內容'] }]);
    if (p === '/fb/postlog') return json({ ok: false, code: 'postlog_off', error: '' }, 503);
    return false;
  };
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 660 }, timezoneId: 'Asia/Taipei' });
  await ctx.clock.install({ time: new Date(NOW.getTime() - 120000) });   // 留 2 分鐘餘裕：起始＝下一個 5 分格＋30 分
  const o = await openTool(ctx, srv.url, 'newsbatch', { company: opts.company !== false, staff: 'S1', api: handler, assets: opts.assets ?? { 'font-whz-heavy': FONT } });
  const errors = []; o.page.on('pageerror', (e) => errors.push(String(e)));
  return { ...o, ctx, api, errors };
}
const sendable = (frame) => frame.waitForFunction(() => { const b = document.getElementById('send'); return b && !b.disabled; });
const loaded = (frame) => frame.waitForFunction(() => document.getElementById('boot').hidden && !document.getElementById('app').inert && !document.getElementById('pick').disabled);
// 進頁面不預先勾選：沒有勾選時按一次「開始挑稿」
const ready = async (frame) => { await loaded(frame); if (!(await frame.locator('#list li.on').count())) await frame.click('#pick'); await sendable(frame); };

test('進頁面不預先勾選；過時快訊去前綴；重複膠囊縮短', async t => {
  const items = NEWS.map((x, i) => ({ ...x, cat: 'world', title: i === 0 ? '快訊／' + x.title : x.title, at: i === 0 ? NOW.getTime() - 3 * 3600000 : x.at }));
  const { frame, ctx, errors } = await open({ news: { accounts: ACCOUNTS.slice(0, 1), cats: { world: '國際' }, account: '444', items } });
  t.after(()=>ctx.close());
  await loaded(frame);
  assert.equal(await frame.locator('#list li.on').count(), 0);
  assert.equal(await frame.isDisabled('#send'), true);
  assert.equal(await frame.textContent('#pick'), '開始挑稿');
  assert.equal(await frame.textContent('#list [data-aid="4000100"] .card-head'), TITLES[0]);
  await frame.locator('#list .chip', { hasText: /^可能已發佈$/ }).waitFor();
  assert.deepEqual(errors, []);
});

test('系統挑 5 則（不含影音與 RD 查到的），避開 RD 時段，送出內容與 RD 正確', async () => {
  const { page, frame, api, ctx, errors } = await open();
  await ready(frame);
  assert.equal(await frame.locator('#list li.on').count(), 5);
  assert.equal(await frame.textContent('#target'), '抓取分類：國際');
  assert.equal(await frame.inputValue('#account'), '444');
  assert.match(await frame.textContent('#sum'), /已選 5 則・12\/30 10:30 → 12\/30 13:00/);
  assert.equal(await frame.locator('#list li.on', { hasText: '聯合航空' }).count(), 0, 'RD 已有的不挑');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'newsbatch-1440.png') });
  await frame.click('#send');
  await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.getElementById('sum').textContent === '5 則已排程');
  assert.equal(api.posts.length, 5);
  assert.equal(await frame.locator('#slots .taken').count(),6);
  const body = api.posts[0];
  assert.match(body, /name="sendId"\r\n\r\nap-4000100-444-1/);
  assert.match(body, /name="link"\r\n\r\nhttps:\/\/news\.tvbs\.com\.tw\/world\/4000100/);
  assert.match(body, /name="message"\r\n\r\n【川普跨年派對門票破8萬】\r?\n（圖／路透社）\r?\n#美國/);
  assert.equal((body.match(/name="image"; filename=/g) || []).length, 1);
  assert.equal(JSON.parse(/name="targets"\r\n\r\n([^\r]*)/.exec(body)[1])[0].at, Date.parse('2026-12-30T10:30:00+08:00') / 1000);
  assert.deepEqual(api.rundown.map((e) => e.time), ['10:30', '11:30', '12:00', '12:30', '13:00'], '11:00 已占用');
  assert.equal(api.rundown[0].text, '4000100/圖文/川普跨年');
  assert.deepEqual(api.results.map((r) => r.status), Array(5).fill('scheduled'));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('間隔可選 5 分：時間表每 5 分一則，照樣避開 RD 已占時段', async t => {
  const { frame, ctx, errors } = await open();
  t.after(() => ctx.close());
  await ready(frame);
  assert.deepEqual(await frame.locator('#gap option').evaluateAll((o) => o.map((x) => x.value)), ['5', '10', '15', '30', '45', '60']);
  await frame.selectOption('#gap', '5');
  assert.match(await frame.textContent('#sum'), /12\/30 10:30 → 12\/30 10:50/);
  await frame.fill('#start', '2026-12-30T10:50'); await frame.locator('#start').dispatchEvent('change');
  assert.match(await frame.textContent('#sum'), /12\/30 10:50 → 12\/30 11:15/, '11:00 已占用');
  assert.deepEqual(errors, []);
});

test('失敗可重試（同一個 sendId）；別人排過的不送', async () => {
  const { frame, api, ctx } = await open({ failSecond: true, taken: '4000098' });
  await ready(frame);
  await frame.click('#send'); await frame.click('#tbxCfYes');
  await frame.getByRole('button', { name: '重試' }).waitFor();
  await frame.waitForFunction(() => !document.getElementById('send').textContent.includes('排程中'));
  assert.equal(api.posts.length, 4, '別人排過的那則沒有送');
  assert.equal(await frame.locator('.chip', { hasText: '未送出' }).count(), 1);
  await frame.getByRole('button', { name: '重試' }).click();
  await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.querySelectorAll('#list .chip.ok').length === 4 && !document.getElementById('send').textContent.includes('排程中'));
  assert.equal(api.posts.length, 5);
  const ids = api.posts.map((b) => /name="sendId"\r\n\r\n([^\r]*)/.exec(b)[1]);
  assert.equal(ids[4], ids[1]);
  await ctx.close();
});

test('編輯：貼文內容、超字要確認、時段外順延到隔天', async () => {
  const { frame, ctx } = await open();
  await ready(frame);
  await frame.locator('#list li.on .card-head').first().click();
  assert.equal(await frame.locator('#drawer input[type=range]').count(), 0, '沒有縮放拉條');
  assert.equal(await frame.evaluate(() => document.querySelector('#drawer .d-foot').previousElementSibling.querySelector('#order') !== null), true, '前後移在底部按鈕列上一行');
  await frame.fill('#title', '一二三四五六七八九十一二三四五六');
  assert.match(await frame.inputValue('#msg'), /【一二三四五六七八九十一二三四五六】/);
  assert.equal(await frame.isDisabled('#send'), true);
  await frame.check('#ack');
  assert.equal(await frame.isDisabled('#send'), false);
  await frame.click('#close');
  await frame.fill('#start', '2026-12-30T15:45'); await frame.locator('#start').dispatchEvent('change');
  assert.match(await frame.textContent('#sum'), /12\/30 15:45 → 12\/31/);
  await ctx.close();
});

test('右欄：圖上直接改標題；留言、第 2 則、警語跟著各篇並一起送出', async t => {
  const { frame, page, api, ctx, errors } = await open();
  t.after(()=>ctx.close());
  await ready(frame);
  await frame.locator('#list [data-aid="4000100"] .card-head').click();
  const box = await frame.locator('#cv').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 931 / 1080);
  await frame.locator('.cv-title').fill('圖上改的標題');
  await frame.locator('.cv-title').press('Escape');
  assert.equal(await frame.inputValue('#title'), '圖上改的標題');
  assert.equal(await frame.isVisible('#drawer'), true);
  await frame.fill('#lead', '點我看更多');
  await frame.click('#addComment');
  assert.equal(await frame.isDisabled('#send'), true, '空白留言擋送出');
  await frame.locator('#extras textarea').fill('第二則內容');
  assert.equal(await frame.isDisabled('#send'), false);
  await frame.selectOption('#presetPick', 'warn');
  await frame.locator('.warn-opt').first().click();
  await frame.locator('#list [data-aid="4000098"] .card-head').click();
  assert.equal(await frame.inputValue('#lead'), '');
  assert.equal(await frame.isVisible('#warnBox'), false);
  assert.equal(await frame.locator('#extras textarea').count(), 0);
  await frame.locator('#list [data-aid="4000100"] .card-head').click();
  assert.equal(await frame.inputValue('#lead'), '點我看更多');
  assert.equal(await frame.locator('#extras textarea').inputValue(), '第二則內容');
  await frame.click('#send');
  assert.match(await frame.textContent('#tbxConfirm'), /另 1 則留言/);
  await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.getElementById('sum').textContent === '5 則已排程');
  assert.match(api.posts[0], /name="commentLead"\r\n\r\n點我看更多/);
  assert.match(api.posts[0], /name="comments"\r\n\r\n\[\{"message":"第二則內容","delay":5\}\]/);
  assert.match(api.posts[0], /name="warn"\r\n\r\n警語內容/);
  assert.doesNotMatch(api.posts[1], /name="(comment|warn)/);
  assert.deepEqual(errors, []);
});

test('沒有公司素材或可用帳號：擋送出並說明', async () => {
  const a = await open({ assets: {} });   // 假字型是 PNG，載入失敗
  await a.frame.waitForFunction(() => document.getElementById('why')?.textContent.includes('字型沒載入'));
  assert.equal(await a.frame.isDisabled('#send'), true);
  await a.ctx.close();
  const b = await open({ news: { accounts: [], cats: {}, account: null, accountError: '還沒有啟用的社群帳號', items: [] } });
  await b.frame.waitForFunction(() => document.getElementById('why')?.textContent === '沒有可用的社群帳號');
  assert.equal(await b.frame.isDisabled('#send'), true);
  await b.ctx.close();
});

test('390 寬與 1280×700 沒有整頁橫向溢位', async () => {
  for (const viewport of [{ width: 390, height: 800 }, { width: 1280, height: 700 }]) {
    const { page, frame, ctx } = await open({ viewport });
    await ready(frame);
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, viewport.width + '');
    await frame.locator('#list li.on .card-head').first().click();
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `newsbatch-${viewport.width}-edit.png`) });
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
    await ctx.close();
  }
});

test('結果不明不卡整批，確認沒發出後可再勾；手改的貼文內容不會被標題蓋掉', async () => {
  const { frame, api, ctx } = await open({ unknownFirst: true });
  await ready(frame);
  await frame.locator('#list li.on .card-head').first().click();
  await frame.fill('#msg', '【看更多新聞內容】\n【川普跨年派對門票破8萬】\n手改的圖說');
  await frame.fill('#title', '新的標題');
  assert.equal(await frame.inputValue('#msg'), '【看更多新聞內容】\n【新的標題】\n手改的圖說');
  await frame.click('#close');
  await frame.click('#send'); await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.getElementById('sum').textContent === '4 則已排程');
  await frame.getByRole('button', { name: '確認沒發出' }).click();
  await frame.click('#tbxCfYes');
  await frame.locator('.chip', { hasText: '排過但已取消' }).waitFor();
  assert.equal(api.results.at(-1).status, 'deleted');
  assert.equal(await frame.locator('#list li input').first().isDisabled(), false);
  await ctx.close();
});

test('主圖抓不到：改出文字圖、卡片有標註、不帶圖說，照樣送得出去', async () => {
  const { page, frame, api, ctx, errors } = await open({ noImage: '4000100' });
  await ready(frame);
  const card = frame.locator('#list li[data-aid="4000100"]');
  await card.locator('.chip', { hasText: '文字圖（主圖抓不到）' }).waitFor();
  assert.equal(await frame.locator('.chip', { hasText: '文字圖' }).count(), 1);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'newsbatch-textcard.png') });
  await card.locator('.card-head').click();
  assert.doesNotMatch(await frame.textContent('#panHelp'), /滾輪/);
  assert.doesNotMatch(await frame.inputValue('#msg'), /路透社/);
  await frame.click('#close');
  await frame.click('#send'); await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.getElementById('sum').textContent === '5 則已排程');
  assert.match(api.posts[0], /name="kind"\r\n\r\ntextimg/);
  assert.match(api.posts[1], /name="kind"\r\n\r\ntemplate/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('切到 Threads 帳號：套用該帳號時段間隔則數，走 Threads 排程、不寫 RD', async () => {
  const { frame, api, ctx, errors } = await open({ accounts: ACCOUNTS });
  await ready(frame);
  await frame.selectOption('#account', 'th:111');
  await frame.waitForFunction(() => document.getElementById('window').textContent.includes('12:00–20:00'));
  await ready(frame);
  assert.equal(await frame.locator('#list li.on').count(), 3);
  assert.equal(await frame.inputValue('#gap'), '60');
  assert.equal(await frame.isDisabled('#rd'), true);
  assert.match(await frame.textContent('#sum'), /12\/30 12:00 → 12\/30 14:00/);
  await frame.click('#send');
  assert.match(await frame.textContent('#tbxConfirm'), /Threads・新聞脆/);
  await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => document.getElementById('sum').textContent === '3 則已排程');
  assert.match(api.posts[0], /name="account"\r\n\r\n111\r\n/);
  assert.match(api.posts[0], /name="text"\r\n\r\n【川普/);
  assert.match(api.posts[0], /name="sendId"/);
  assert.deepEqual(api.results.map((r) => [r.page, r.postId]), Array(3).fill(['th:111', 'th-111-0123456789ab']));
  assert.equal(api.rundown.length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('工作台：單篇分轉保留目標草稿，切換帳號同步 RD 與構圖', async t => {
  const { page, frame, ctx, api, errors } = await open({ accounts: ACCOUNTS, viewport: {width: 1760,height: 1040} });
  t.after(()=>ctx.close());
  await ready(frame);
  const card = frame.locator('#list [data-aid="4000100"]');
  await card.locator('.card-head').click();
  await frame.fill('#msg','原社群文案');
  await frame.locator('#cv').hover({position:{x:150,y:40}});
  await page.mouse.wheel(0,-200);
  if (SHOT) await page.screenshot({path:path.join(SHOT,'newsbatch-desk.png')});
  await frame.click('#destinations button');
  await frame.click('#tbxCfYes');
  await frame.locator('#channels button').last().click();
  await ready(frame);
  assert.equal(await frame.isVisible('#rdBoard'),false,'沒有 RD 的帳號整欄收起');
  assert.equal(await frame.locator('#list .on').count(),1);
  await card.locator('.card-head').click();
  assert.equal(await frame.inputValue('#msg'),'原社群文案');
  await frame.fill('#msg','目標草稿');
  await frame.locator('#channels button').first().click();
  await ready(frame);
  assert.match(await frame.textContent('#rdHead'),/國際/);
  await card.locator('.card-head').click();
  assert.equal(await frame.inputValue('#msg'),'原社群文案');
  await frame.click('#share');
  await frame.check('#picker input');
  await frame.getByText('核對分轉').click();
  await frame.click('#tbxCfYes');
  await frame.locator('#channels button').last().click();
  await ready(frame);
  assert.equal(await frame.locator('#list .on').count(),5);
  await card.locator('.card-head').click();
  assert.equal(await frame.inputValue('#msg'),'目標草稿');
  assert.equal(api.posts.length,0);
  assert.deepEqual(errors,[]);
});

test('工作台：RD 空格改起點、衝突、點預排、切換底色與還原', async t => {
  const {frame,ctx,errors} = await open();
  t.after(()=>ctx.close());
  await ready(frame);
  await frame.uncheck('#avoid');
  await frame.locator('#slots .conflict').click();
  await frame.locator('#formats button').last().click();
  assert.doesNotMatch(await frame.textContent('#panHelp'),/滾輪/);
  await frame.locator('#formats button').first().click();
  assert.match(await frame.textContent('#panHelp'),/滾輪/);
  await frame.click('#close');
  await frame.getByRole('button',{name:'設為起始 11:15'}).click();
  assert.match(await frame.inputValue('#start'),/11:15$/);
  await frame.click('#fold');
  assert.equal(await frame.isVisible('#slots'),false);
  assert.deepEqual(errors,[]);
});

test('工作台：跨分類分轉略過本工具已排紀錄，重新抓取仍保留待排', async t => {
  const { frame, ctx, api, errors } = await open({ accounts: ACCOUNTS, otherCategory:true });
  t.after(()=>ctx.close());
  await ready(frame);
  await frame.click('#share');
  await frame.check('#picker input');
  await frame.getByText('核對分轉').click();
  await frame.waitForSelector('#tbxCfYes');
  assert.match(await frame.textContent('#tbxConfirm'),/新增 4 則、略過 1 則/);
  await frame.click('#tbxCfYes');
  await frame.locator('#channels button').last().click();
  await ready(frame);
  await frame.click('#reload');
  await ready(frame);
  assert.equal(await frame.locator('#list li.on').count(),4);
  assert.equal(await frame.locator('#list [data-aid="4000100"]').count(),0);
  assert.equal(api.posts.length,0);
  assert.deepEqual(errors,[]);
});

test('工作台：RD 失敗不顯示空檔，重讀後恢復，查看其他日不更動發稿起點', async t => {
  const { frame, ctx, errors } = await open({ rdOffline:true });
  t.after(()=>ctx.close());
  const reread = frame.getByRole('button',{name:'重新讀取 RD'});
  await reread.waitFor();
  assert.equal(await frame.isDisabled('#send'),true);
  assert.equal(await frame.locator('#slots button').count(),0);
  await reread.click();
  await ready(frame);
  assert.equal(await frame.locator('#slots .taken').count(),1);
  const start = await frame.inputValue('#start');
  await frame.getByRole('button',{name:'後一天'}).click();
  assert.match(await frame.textContent('#rdHead'),/12\/31/);
  assert.equal(await frame.inputValue('#start'),start);
  assert.deepEqual(errors,[]);
});

test('工作台：RD 每 5 分鐘自動重讀，確認框開著時不讀', async t => {
  const { frame, ctx, errors } = await open();
  t.after(()=>ctx.close());
  await ready(frame);
  let reads = 0;
  frame.page().on('request', (r) => { if (r.url().endsWith('/rundown/day') && r.method() === 'POST' && r.postDataJSON().fresh) reads++; });
  await frame.click('#send');
  await ctx.clock.fastForward('06:00');
  await frame.waitForTimeout(1500);
  assert.equal(reads, 0, '確認框開著');
  await frame.click('#tbxCfNo');
  await ctx.clock.runFor(2000);
  await frame.waitForTimeout(500);
  assert.equal(reads, 1);
  assert.deepEqual(errors,[]);
});
