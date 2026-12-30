// 排程發布：貼網址帶入＋套版（共用畫圖核心）。公司模式用測試外殼、公司素材一律假圖。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { openNew, fakeAsset, API_BASE, openTool, presetDuty, setTitle, sendAndWait } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const SHOT = process.env.SHOT_DIR;
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 0 }, { id: '222', short: '娛樂', order: 1 }];
const TITLE = 'Buffet離場「偷換人吃」會被抓？員工曝驚人內幕：恐背詐欺罪';
const IMG_URL = 'https://cc.tvbs.com.tw/img/upload/2026/11/16/a.jpg';
const ARTICLE = `<html><head><meta property="og:title" content="${TITLE}"><meta property="og:image" content="${IMG_URL}">
<meta name="keywords" content="監視器,吃到飽,詐欺,很長很長的標籤"></head><body><article><h1>${TITLE}</h1>
<figure><img src="${IMG_URL}"><figcaption>（圖／TVBS）</figcaption></figure><p>內文</p></article></body></html>`;
const PHOTO = fakeAsset([60, 170, 90]);
const BGS = [{ id: '106018623298955', name: '純紫', type: 'solid', css: '#C600FF', text: '#FFFFFF' }, { id: '249307305544279', name: '紅→藍漸層', type: 'gradient', css: 'linear-gradient(to top right,#FF0047,#2C34C7)', text: '#FFFFFF' },
  { id: '303063890126415', name: '黃橘粉圖樣', type: 'image', css: '#DC7A5A', text: '#FFFFFF', img: '/fb/bg/303063890126415' },
  { id: '303063890126499', name: '壞圖樣', type: 'image', css: '#33234B', text: '#FFFFFF', img: 'https://evil.example/x.jpg' }];
const BG_IMG_HITS = [];

// 公司模式（假外殼＋假憑證）開排程發布
async function openFb({ side = false, noWide = false } = {}) {
  const page = await browser.newPage({ viewport: { width: side ? 366 : 1280, height: 1000 } });
  if (side) await page.route(srv.url + 'tools/fbpost/index.html', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW" class="is-side">') });
  });
  const posts = [], errors = [], articles = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await presetDuty(page);
  if (noWide) await page.addInitScript(() => { try { sessionStorage.setItem('test.noWide', '1'); } catch {} });   // 測彈窗內兩欄版面的尺寸：不進滿版三欄
  await page.addInitScript(() => { try { localStorage.setItem('tbx.company', JSON.stringify({ token: 't', exp: Math.floor(Date.now() / 1000) + 3600, admin: true })); } catch {} });
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), u = new URL(req.url()), p = u.pathname;
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    const json = (data) => r.fulfill({ headers: CORS, json: { ok: true, data } });
    if (p.startsWith('/assets/')) return r.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: fakeAsset() });
    if (p === '/auth/status') return json({ company: true, exp: 9e9, admin: true });
    if (p === '/fb/pages') return json(PAGES);
    if (side && p === '/fb/me') return json({ admin: true, noPreview: true });
    if (p === '/fb/warnings') return json([{ group: '自訂分類', items: ['新版警語'] }]);
    if (p === '/fb/presets') return json([{ name: '活動範本', body: '活動留言' }]);
    if (p === '/fb/backgrounds') return json(BGS);
    if (p.startsWith('/fb/bg/')) { BG_IMG_HITS.push({ p, auth: req.headers().authorization || '' }); return r.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: fakeAsset([10, 200, 30]) }); }
    if (p === '/fetch/article') {
      const url = u.searchParams.get('url'); articles.push(url);
      if (/slow/.test(url)) await new Promise((res) => setTimeout(res, 1500));
      return json({ html: ARTICLE, url });
    }
    if (p === '/fetch/image') return r.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: PHOTO });
    if (p === '/fb/post') { posts.push(req.postDataBuffer()); return json({ results: [{ page: '111', ok: true, postId: '111_1', scheduled: false, comment: 'done' }] }); }
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  await page.goto(srv.url + 'test/fixtures/company-host.html?tool=fbpost');
  const frame = await (await page.waitForSelector('iframe[name=tool]')).contentFrame();
  await openNew(frame);   // 窄版按「＋ 新增發文」（第一次開啟才載入做圖模組）；寬版常駐不用按
  await frame.waitForSelector('#postDlg:not([hidden])');
  await frame.waitForSelector('#pages .chip', { state: 'attached' });
  return { page, frame, posts, errors, articles };
}
const canvasHash = (frame, sel) => frame.evaluate(async (s) => {
  const d = document.querySelector(s).getContext('2d').getImageData(0, 0, 1080, 1080).data;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map((b) => b.toString(16).padStart(2, '0')).join('');
}, sel);

test('停在純文字時帶入網址：切回照片套版仍有圖說', async () => {
  const { page, frame, errors } = await openFb();
  await frame.click('#modeSeg [data-mode=text]');
  await frame.fill('#link', 'https://news.tvbs.com.tw/life/4051394');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  await frame.click('#modeSeg [data-mode=image]');
  assert.match(await frame.inputValue('#msg'), /】\n（圖／TVBS）\n#/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('貼網址帶入：sports 切娛樂框、標題自動換行、主圖、貼文內容與 hashtag', async () => {
  const { page, frame, posts, errors } = await openFb();
  assert.equal(await frame.isVisible('#frameSeg'), true, '公司模式有新聞／娛樂框');
  await frame.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');   // 打完新聞網址就自動帶入，不用按鈕
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  assert.match(await frame.textContent('#pullHint'), /娛樂粉框.*標題.*貼文內容.*主圖/);
  assert.equal(await frame.getAttribute('#frameSeg [data-frame=entertainment]', 'aria-pressed'), 'true');
  const title = await frame.inputValue('#title');
  assert.ok(title.split('\n').length >= 2, '標題已自動換行：' + title);
  assert.equal(title.replace(/\n/g, ''), TITLE.replace(/\s/g, ''));
  const msg = await frame.inputValue('#msg');
  assert.equal(msg.split('\n')[1], '【' + title.split('\n').join(' ') + '】', '【標題】照預覽的分行補空格');
  assert.match(msg, /（圖／TVBS）/);
  assert.match(msg, /#監視器 #吃到飽 #詐欺/);
  assert.equal(await frame.isHidden('#cvEmpty'), true, '預覽已有圖');
  assert.equal(await frame.inputValue('#lead'), '', '留言內容不預先填字，避免誤刪');
  assert.match(await frame.getAttribute('#lead', 'placeholder'), /看更多新聞內容/);
  assert.equal(await frame.locator('#pullBtn, #img, #photo, [data-mode=own]').count(), 0, '沒有帶入鈕與自己的圖（選照片用預覽框連點兩下）');

  await frame.fill('#lead', '完整報導看這裡');
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  await sendAndWait(frame);
  const body = posts[0].toString('latin1');
  assert.match(body, /name="image"; filename="fbpost\.png"\r\nContent-Type: image\/png/);
  assert.match(Buffer.from(body, 'latin1').toString('utf8'), /name="commentLead"\r\n\r\n完整報導看這裡/);
  assert.match(Buffer.from(body, 'latin1').toString('utf8'), /name="message"\r\n\r\n【/, '開頭留給小編文的空行沒填，送出時拿掉');
  assert.match(body, /name="link"\r\n\r\nhttps:\/\/news\.tvbs\.com\.tw\/sports\/4051394/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('已有內容時帶入先確認，按返回不覆蓋', async () => {
  const { page, frame } = await openFb();
  await setTitle(frame, '我自己打的標題');
  await frame.fill('#link', 'https://news.tvbs.com.tw/politics/1');
  await frame.press('#link', 'Enter');
  await frame.waitForSelector('#tbxConfirm[open]');
  await frame.click('#tbxCfNo');
  await frame.waitForFunction(() => /已取消帶入/.test(document.getElementById('pullHint').textContent));
  assert.equal(await frame.inputValue('#title'), '我自己打的標題');
  await page.close();
});

// 字型載完後工具會非同步重畫：連續兩次（間隔 150ms）雜湊相同才算畫好，最多等約 3 秒
async function stableHash(frame, sel) {
  let prev = await canvasHash(frame, sel);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const h = await canvasHash(frame, sel);
    if (h === prev) return h;
    prev = h;
  }
  return prev;
}

test('同樣的輸入與字級，排程發布與共用畫圖核心畫出來的圖完全相同（選套版 66px＋標題靠下排法、純文字圖 76px）', async () => {
  const { page, frame } = await openFb();
  // 作圖框：帶入（新聞框）
  await frame.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  await setTitle(frame, '藍營大老拋\n兩岸統一「10年計畫」\n關中、丁守中急切割');
  await frame.evaluate(async () => { await (await import('../../ui/compose/render.js')).loadTitleGlyphs(document.getElementById('title').value); await new Promise((r) => setTimeout(r, 100)); });
  const fbImage = await stableHash(frame, '#cv');
  // 純文字底圖（預設紅）
  await frame.click('#modeSeg [data-mode=color]');
  await setTitle(frame, '快訊／\n蔣萬安激戰沈伯洋\nTVBS封關民調出爐！');
  await frame.evaluate(async () => { await (await import('../../ui/compose/render.js')).loadTitleGlyphs(document.getElementById('title').value); await new Promise((r) => setTimeout(r, 100)); });
  const fbColor = await stableHash(frame, '#cv');
  await page.close();

  const { page: pp, frame: pf } = await openTool(browser, srv.url, 'pattern', { company: true });
  await pf.waitForSelector('.batch-item-block');
  const [ptImage, ptColor] = await pf.evaluate(async (photoB64) => {
    const im = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + photoB64; });
    const hash = async (ctx) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', ctx.getImageData(0, 0, 1080, 1080).data))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await PATTERN.renderer.ready;
    await PATTERN.compose.loadTitleGlyphs('藍營大老拋兩岸統一「10年計畫」關中、丁守中急切割快訊／蔣萬安激戰沈伯洋TVBS封關民調出爐！');
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = 1080; return c.getContext('2d'); };
    const a = mk(); renderComposite(a, { type: 'image', image: im, view: newView() }, '藍營大老拋\n兩岸統一「10年計畫」\n關中、丁守中急切割', 66, 'news', null, undefined, { titleAnchor: 'bottom' });
    const b = mk(); renderComposite(b, { type: 'color', color: '#c80000' }, '快訊／\n蔣萬安激戰沈伯洋\nTVBS封關民調出爐！', 76, 'news', null);
    return [await hash(a), await hash(b)];
  }, PHOTO.toString('base64'));
  assert.equal(fbImage, ptImage, '作圖框');
  assert.equal(fbColor, ptColor, '純文字底圖');
  await pp.close();
});

test('貼圖與馬賽克：加到預覽，畫布跟著改變', async () => {
  const { page, frame } = await openFb();
  await frame.click('#modeSeg [data-mode=color]');
  await setTitle(frame, '貼圖測試');
  const before = await canvasHash(frame, '#cv');
  assert.equal(await frame.isVisible('#fxBar'), false, '貼圖列預設收起');
  await frame.click('#fxBtn');
  // 純色底上的馬賽克平均後還是同色、標題又畫在上面，所以用貼圖（最後畫、蓋在最上面）驗證
  await frame.click('#fxSlot .fx-mosaic-tile');
  await frame.click('#fxSlot .fx-sticker-tile >> nth=0');
  await frame.waitForFunction(() => /已加 2 個/.test(document.getElementById('fxCount').textContent));
  assert.equal(await frame.locator('#cvWrap .fx-item').count(), 2, '預覽上有 2 個可拖曳方框');
  assert.notEqual(await canvasHash(frame, '#cv'), before);
  await page.close();
});

test('純文字：不附圖送出；標題字數超過 15 字紅字提醒但仍可送', async () => {
  const { page, frame, posts } = await openFb();
  await setTitle(frame, '一二三四五六七八九十一二三四五六\n第二行');
  assert.match(await frame.textContent('#titleCount'), /第 1 行 16 字，超過 15 字（仍可送出）/);
  assert.match(await frame.getAttribute('#titleCount', 'class'), /\bbad\b/);
  await frame.fill('#msg', '這段不會送出');
  await frame.click('#modeSeg [data-mode=text]');
  assert.equal(await frame.isHidden('#imgArea'), true);
  assert.equal(await frame.isVisible('#noImg'), true);
  // 純文字：只剩標題框（＝貼文內容），貼文內容框隱藏但內容保留、不送出；文字背景選「無」時不顯示每行字數
  await frame.waitForSelector('#bgBox:not([hidden])');
  await frame.click('#bgSws .sw.bg-none');
  assert.equal(await frame.isHidden('#msg'), true);
  assert.equal(await frame.isHidden('#msgLbl'), true);
  assert.equal(await frame.textContent('#titleName'), '標題（貼文內容）');
  assert.equal(await frame.textContent('#titleCount'), '20 字');
  assert.equal(await frame.getAttribute('#title', 'wrap'), 'soft');
  assert.equal(await frame.isHidden('#titleLines'), true);
  await setTitle(frame, '只有文字\n第二行');
  assert.equal(await frame.textContent('#titleCount'), '8 字');
  // 切回選套版：貼文內容還在、標題每行字數回來
  await frame.click('#modeSeg [data-mode=image]');
  assert.equal(await frame.inputValue('#msg'), '這段不會送出');
  assert.equal(await frame.textContent('#titleName'), '標題');
  assert.equal(await frame.getAttribute('#title', 'wrap'), 'off');
  await frame.click('#modeSeg [data-mode=text]');
  await frame.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });   // 網址必填（不觸發帶入）
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  await sendAndWait(frame);
  const body = posts[0].toString('utf8');
  assert.doesNotMatch(body, /name="image"/, '純文字不附圖');
  assert.match(body, /name="message"\r\n\r\n只有文字\r?\n第二行\r\n/);
  assert.doesNotMatch(body, /這段不會送出/);
  assert.doesNotMatch(body, /name="commentLead"/, '留言內容沒輸入就不送，後端用預設文字');
  await page.close();
});

test('純文字文字背景：預設隨機純色／漸層、選「無」不顯示；N／130 字、送出帶 bg；超過 130 字擋送出；清空重新隨機', async () => {
  const { page, frame, posts } = await openFb();
  await frame.click('#modeSeg [data-mode=text]');
  await frame.waitForSelector('#bgBox:not([hidden])');
  assert.equal(await frame.locator('#bgSws .sw').count(), 4, '「無」＋圖樣 1＋純色漸層 2');
  assert.equal(await frame.isVisible('#bgPrev'), true, '預設隨機一個背景');
  assert.equal(await frame.isVisible('#bgName'), false);
  assert.notEqual(await frame.textContent('#bgName'), '無');
  await frame.click('#bgSws .sw.bg-none');
  assert.match(await frame.getAttribute('#bgPrev', 'class'), /\bplain\b/, '「無」：預覽變白底卡片（可直接打字）');
  assert.equal(await frame.isHidden('#titleRow'), true, '純文字不顯示標題框');
  assert.equal(await frame.isVisible('#bgRule'), true, '只留一行字數提醒');
  assert.equal(await frame.getAttribute('#title', 'wrap'), 'soft');
  // 在白卡上直接打字＝同步到貼文內容
  await frame.click('#bgText');
  await page.keyboard.type('白卡打字');
  assert.equal(await frame.inputValue('#title'), '白卡打字');
  assert.match(await frame.textContent('#bgRule'), /4 字/);
  await setTitle(frame, '今天你投票了嗎？');
  await frame.click('#bgSws .sw[data-bg="106018623298955"]');
  assert.equal(await frame.isVisible('#bgPrev'), true);
  assert.equal(await frame.textContent('#bgText'), '今天你投票了嗎？');
  assert.equal(await frame.textContent('#bgName'), '純紫');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.getElementById('bgPrev')).color), 'rgb(255, 255, 255)');
  assert.equal(await frame.locator('#bgSws .bg-sep').count(), 3, '純色、漸層、圖樣各一組');
  assert.match(await frame.textContent('#titleCount'), /^8／130 字/);
  await frame.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  // 超過 130 字：字數變紅、擋送出
  await setTitle(frame, '字'.repeat(131));
  assert.match(await frame.getAttribute('#titleCount', 'class'), /\bbad\b/);
  await frame.click('#sendBtn');
  await frame.waitForFunction(() => /最多 130 字（目前 131 字）/.test(document.getElementById('sendErr').textContent));
  assert.equal(posts.length, 0);
  await setTitle(frame, '短句');
  await sendAndWait(frame);
  const body = posts[0].toString('utf8');
  assert.match(body, /name="bg"\r\n\r\n106018623298955/);
  assert.doesNotMatch(body, /name="image"/);
  assert.ok(['純紫', '紅→藍漸層'].includes(await frame.textContent('#bgName')), '送出完成清空後重新隨機（沒回 rnd＝只挑純色／漸層）');
  // 切到選套版：不帶 bg、字數不顯示 130
  await frame.click('#bgSws .sw[data-bg="249307305544279"]');
  await frame.click('#modeSeg [data-mode=image]');
  assert.doesNotMatch(await frame.textContent('#titleCount'), /130/);
  await page.close();
});

test('純文字背景預覽：可直接編輯並同步標題框；字級自適應；每行 11 字右側提醒不擋送出', async () => {
  const { page, frame, posts } = await openFb({ noWide: true });
  await frame.click('#modeSeg [data-mode=text]');
  await frame.waitForSelector('#bgBox:not([hidden])');
  await frame.click('#bgSws .sw[data-bg="106018623298955"]');
  assert.equal(await frame.getAttribute('#title', 'wrap'), 'off', '有背景時不自動換行（右側字數才對得齊）');
  // 預覽上打字 → 標題框同步
  await frame.click('#bgText');
  await page.keyboard.type('第一行');
  await page.keyboard.press('Enter');
  await page.keyboard.type('第二行');
  assert.equal(await frame.inputValue('#title'), '第一行\n第二行');
  assert.deepEqual(await frame.$$eval('#titleLines div', (els) => els.map((e) => e.textContent)), ['3/11', '3/11']);
  await page.keyboard.press('Enter');
  assert.equal(await frame.inputValue('#title'), '第一行\n第二行\n', '結尾按 Enter 只多一個換行');
  await page.keyboard.type('三');
  assert.equal(await frame.inputValue('#title'), '第一行\n第二行\n三');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  // 標題框改 → 預覽同步（預覽沒在編輯時）
  await frame.evaluate(() => document.activeElement.blur());
  await setTitle(frame, '短');
  const big = await frame.evaluate(() => parseFloat(document.getElementById('bgText').style.fontSize));
  assert.equal(big, 30, '字少用最大字級');
  assert.equal(await frame.textContent('#bgText'), '短');
  // 超過 11 字：提醒、變紅，字級縮小但不超出預覽框
  await setTitle(frame, '一二三四五六七八九十一二\n短\n' + '多\n'.repeat(8) + '尾');
  assert.match(await frame.textContent('#titleCount'), /^字數超過可能換行顯示・\d+／130 字$/);
  assert.match(await frame.getAttribute('#titleCount', 'class'), /\bbad\b/);
  assert.match(await frame.getAttribute('#titleLines div:first-child', 'class'), /\bbad\b/);
  const fit = await frame.evaluate(() => { const b = document.getElementById('bgPrev'), p = document.getElementById('bgText'), cs = getComputedStyle(b);
    return { s: parseFloat(p.style.fontSize), ow: p.scrollWidth <= b.clientWidth - parseFloat(cs.paddingLeft) * 2 + 1, oh: p.scrollHeight <= b.clientHeight - parseFloat(cs.paddingTop) * 2 + 1 }; });
  assert.ok(fit.s < 30 && fit.s >= 14, '字多時字級縮小：' + fit.s);
  assert.ok(fit.ow && fit.oh, '縮小後塞得進預覽框');
  if (SHOT) await frame.locator('.compose').first().screenshot({ path: path.join(SHOT, 'fbpost-text-preview.png') });
  // 不擋送出
  await frame.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  await sendAndWait(frame);
  assert.equal(posts.length, 1);
  await page.close();
});

test('純文字圖樣背景：直接排在最前面（無｜圖樣｜純色｜漸層），切到純文字才帶登入讀圖；選了預覽用圖片；送出帶 bg；不合法的圖片路徑不列', async () => {
  BG_IMG_HITS.length = 0;
  const { page, frame, posts } = await openFb();
  await page.waitForTimeout(300);
  assert.equal(BG_IMG_HITS.length, 0, '還沒切到純文字不讀圖');
  await frame.click('#modeSeg [data-mode=text]');
  await frame.waitForSelector('#bgBox:not([hidden])');
  const order = await frame.$$eval('#bgSws .sw', (els) => els.map((e) => e.dataset.bg));
  assert.deepEqual(order, ['', '303063890126415', '106018623298955', '249307305544279'], '無→圖樣→純色→漸層；壞路徑的圖樣不列');
  assert.equal(await frame.locator('#bgSws .bg-more').count(), 0, '沒有「圖樣 ▾」按鈕');
  await frame.waitForFunction(() => /blob:/.test(document.querySelector('#bgSws .sw[data-bg="303063890126415"]').style.backgroundImage));
  assert.deepEqual(BG_IMG_HITS.map((h) => h.p), ['/fb/bg/303063890126415']);
  assert.match(BG_IMG_HITS[0].auth, /^Bearer /);
  await setTitle(frame, '\n圖樣背景測試');
  await frame.click('#bgSws .sw[data-bg="303063890126415"]');
  assert.equal(await frame.textContent('#bgName'), '黃橘粉圖樣');
  assert.match(await frame.evaluate(() => document.getElementById('bgPrev').style.backgroundImage), /blob:/);
  if (SHOT) await frame.locator('.left').first().screenshot({ path: path.join(SHOT, 'fbpost-bg-image.png') });
  // 切走再切回不重抓
  await frame.click('#modeSeg [data-mode=color]'); await frame.click('#modeSeg [data-mode=text]');
  assert.equal(BG_IMG_HITS.length, 1);
  await frame.evaluate(() => { document.getElementById('link').value = 'https://news.tvbs.com.tw/life/1'; });
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  await sendAndWait(frame);
  assert.match(posts[0].toString('utf8'), /name="bg"\r\n\r\n303063890126415/);
  assert.match(posts[0].toString('utf8'), /name="kind"\r\n\r\ntext/, '操作紀錄用的發文類型');
  await page.close();
});

test('Ctrl+V 貼上照片（純文字圖時自動切回選套版）；預覽點兩下改標題', async () => {
  const { page, frame } = await openFb();
  await frame.click('#modeSeg [data-mode=color]');
  await frame.evaluate((b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([u8], 'x.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, PHOTO.toString('base64'));
  await frame.waitForFunction(() => /已貼上照片/.test(document.getElementById('pullHint').textContent));
  assert.equal(await frame.getAttribute('#modeSeg [data-mode=image]', 'aria-pressed'), 'true');
  assert.equal(await frame.isHidden('#cvEmpty'), true);
  // 點兩下預覽 → 出現輸入框，打字同步到右欄標題
  await frame.dblclick('#cv');
  await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
  await frame.fill('#cvWrap .cv-title', '預覽上改的標題');
  assert.equal(await frame.inputValue('#title'), '預覽上改的標題');
  await frame.press('#cvWrap .cv-title', 'Escape');
  assert.equal(await frame.isHidden('#cvWrap .cv-title'), true);
  // 一般文字貼上不受影響
  await frame.focus('#msg');
  await frame.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'abc'); document.getElementById('msg').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); });
  assert.match(await frame.textContent('#pullHint'), /已貼上照片/, '文字貼上不會被當成照片');
  await page.close();
});

test('貼上網址只帶入一次；帶入中換網址，讀完會接著帶入新網址', async () => {
  const { page, frame, articles } = await openFb();
  await frame.evaluate(() => {
    const el = document.getElementById('link');
    el.value = 'https://news.tvbs.com.tw/sports/4051394';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true }));
  });
  await page.waitForTimeout(1500);
  assert.deepEqual(articles, ['https://news.tvbs.com.tw/sports/4051394'], '只帶入一次');

  await frame.fill('#link', 'https://news.tvbs.com.tw/slow/4000001');   // 讀很久
  await page.waitForTimeout(900);
  await frame.fill('#link', 'https://news.tvbs.com.tw/politics/4000002'); // 讀取中換網址
  await frame.waitForSelector('#tbxConfirm[open]', { timeout: 6000 });         // 已有內容 → 問要不要覆蓋
  await frame.click('#tbxCfYes');
  for (let i = 0; i < 40 && !articles.includes('https://news.tvbs.com.tw/politics/4000002'); i++) await page.waitForTimeout(100);
  assert.ok(articles.includes('https://news.tvbs.com.tw/politics/4000002'), '新網址有帶入：' + articles.join(','));
  await page.close();
});

test('從 Excel／Word 貼上（同時有文字和圖片）：文字照常貼，不換照片', async () => {
  const { page, frame } = await openFb();
  const prevented = await frame.evaluate((b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.setData('text/plain', '儲存格文字');
    dt.items.add(new File([u8], 'cell.png', { type: 'image/png' }));
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    document.getElementById('msg').dispatchEvent(ev);
    return ev.defaultPrevented;
  }, PHOTO.toString('base64'));
  assert.equal(prevented, false);
  await page.waitForTimeout(300);
  assert.doesNotMatch(await frame.textContent('#pullHint'), /已貼上照片/);
  await page.close();
});

test('預覽上編輯標題時帶入：編輯框收起，標題是文章標題', async () => {
  const { page, frame } = await openFb();
  await frame.evaluate((b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([u8], 'x.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, PHOTO.toString('base64'));
  await frame.waitForSelector('#cvEmpty', { state: 'hidden' });
  await frame.dblclick('#cv');
  await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
  await frame.evaluate(() => { const el = document.getElementById('link'); el.value = 'https://news.tvbs.com.tw/life/4000003'; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await frame.waitForSelector('#tbxConfirm[open]');
  await frame.click('#tbxCfYes');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  assert.equal(await frame.isHidden('#cvWrap .cv-title'), true);
  assert.equal((await frame.inputValue('#title')).replace(/\n/g, ''), TITLE.replace(/\s/g, ''));
  await page.close();
});

test('底色選色列：一排 34px 小方塊可左右滑、滾輪左右捲、邊緣淡出、點色塊換底色並顯示色碼；文字背景同樣式', async () => {
  const { page, frame } = await openFb();
  await frame.click('#modeSeg [data-mode=color]');
  await frame.waitForSelector('#swatchBox:not([hidden])');
  const t = await frame.$eval('#swatches', (el) => ({ sw: el.scrollWidth, cw: el.clientWidth, rows: new Set([...el.children].map((c) => c.offsetTop)).size }));
  assert.equal(t.rows, 1, '只有一排');
  assert.ok(t.sw > t.cw, '比可視寬度長，可以左右滑');
  await frame.waitForFunction(() => { const el = document.getElementById('swatches'), b = el.querySelector('.is-on'), l = b.offsetLeft - el.offsetLeft; return l >= el.scrollLeft - 1 && l + b.offsetWidth <= el.scrollLeft + el.clientWidth + 1; }, null, { timeout: 3000 });   // 選到的底色捲到看得見
  assert.equal(await frame.$eval('#swatches .sw', (el) => el.getBoundingClientRect().width), 34, '和文字背景一樣 34px');
  assert.equal(await frame.locator('#swatchBox .shelf-nav').count(), 0, '沒有左右圓鈕');
  await frame.$eval('#swatches', (el) => { el.scrollLeft = 0; });
  await frame.waitForFunction(() => { const c = document.getElementById('swatches').classList; return !c.contains('fade-l') && c.contains('fade-r'); }, null, { timeout: 3000 });   // 最左邊：只有右邊淡出
  await frame.hover('#swatches');
  await page.mouse.wheel(0, 200);   // 滾輪上下 → 左右捲
  await frame.waitForFunction(() => { const el = document.getElementById('swatches'); return el.scrollLeft > 50 && el.classList.contains('fade-l'); }, null, { timeout: 3000 });
  assert.match(await frame.textContent('#colorCode'), /#c80000/i);
  const before = await canvasHash(frame, '#cv');
  const c = await frame.locator('#swatches [data-color]:not(.is-on)').first().getAttribute('data-color');
  const btn = frame.locator(`#swatches [data-color="${c}"]`);   // 用色碼固定住，點完它變成選取也找得到
  await btn.click();
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  assert.equal((await frame.textContent('#colorCode')).toLowerCase(), c.toLowerCase());
  assert.notEqual(await canvasHash(frame, '#cv'), before);
  if (SHOT) await frame.locator('.compose .left').first().screenshot({ path: path.join(SHOT, 'fbpost-color-row.png') });
  // 文字背景：同樣式、一排、沒有灰字說明
  await frame.click('#modeSeg [data-mode=text]');
  await frame.waitForSelector('#bgBox:not([hidden])');
  assert.equal(await frame.$eval('#bgSws .sw', (el) => el.getBoundingClientRect().width), 34);
  assert.equal(await frame.$eval('#bgSws', (el) => getComputedStyle(el).flexWrap), 'nowrap');
  assert.equal(await frame.locator('#bgBox .hint').count(), 0, '不要灰字說明');
  if (SHOT) await frame.locator('.compose .left').first().screenshot({ path: path.join(SHOT, 'fbpost-bg-row.png') });
  await page.close();
});

test('選套版標題照舊版排法：最後一行中心在 y 931、行距 93、往上長；公司字型沒載入時顯示原因', async () => {
  const { page, frame } = await openFb();
  await frame.fill('#link', 'https://news.tvbs.com.tw/politics/4046330');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  // 測試的假素材不是字型檔 → 提示原因
  assert.equal(await frame.isVisible('#fontWarn'), true);
  assert.match(await frame.textContent('#fontWarn'), /公司標題字型沒載入.*字型檔無法載入/);
  // 單色一字「一」：橫畫中心就是該行中心，好量
  const rows = async (title) => {
    await setTitle(frame, title);
    await frame.evaluate(async () => { await (await import('../../ui/compose/render.js')).loadTitleGlyphs(document.getElementById('title').value); await new Promise((r) => setTimeout(r, 100)); });
    return frame.evaluate(() => {
      const d = document.getElementById('cv').getContext('2d').getImageData(500, 600, 80, 480).data;
      const hit = []; for (let y = 0; y < 480; y++) { let n = 0; for (let x = 0; x < 80; x++) { const i = (y * 80 + x) * 4; if (d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245) n++; } if (n > 20) hit.push(600 + y); }
      const runs = []; for (const y of hit) { const r = runs[runs.length - 1]; if (r && y - r[1] <= 1) r[1] = y; else runs.push([y, y]); }
      return runs.map(([a, b]) => (a + b) / 2);
    });
  };
  const one = await rows('一');
  assert.equal(one.length, 1); assert.ok(Math.abs(one[0] - 931) <= 8, '一行：' + one);
  const three = await rows('一\n一\n一');
  assert.equal(three.length, 3, String(three));
  assert.ok(Math.abs(three[2] - 931) <= 8 && Math.abs(three[1] - 838) <= 8 && Math.abs(three[0] - 745) <= 8, '三行：' + three);
  await page.close();
});

test('貼網址讀取中：預覽顯示骨架，讀完收起；T寶／馬賽克旁沒有「？」', async () => {
  const { page, frame, errors } = await openFb();
  assert.equal(await frame.locator('#cvHelp').count(), 0);
  assert.equal(await frame.isHidden('#cvSkel'), true, '平常不顯示骨架');
  await frame.fill('#link', 'https://news.tvbs.com.tw/slow/1234567');
  await frame.waitForSelector('#cvSkel:not([hidden])');
  assert.equal(await frame.locator('#cvSkel .sk').count(), 3);
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  assert.equal(await frame.isHidden('#cvSkel'), true, '讀完收起');
  assert.deepEqual(errors, []);
  await page.close();
});

// 白字範圍（r,g,b 都 > 200）的外框；兩張截圖比對預覽編輯框的字和畫布上的字是否同一位置
const whiteBox = (page, pngs) => page.evaluate(async (list) => Promise.all(list.map(async (b64) => {
  const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const x = c.getContext('2d'); x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let l = 1e9, t = 1e9, r = -1, bt = -1;
  for (let y = 20; y < c.height - 20; y++) for (let i = 20; i < c.width - 20; i++) {   // 避開圓角外的白底
    const p = (y * c.width + i) * 4;
    if (d[p] > 200 && d[p + 1] > 200 && d[p + 2] > 200) { l = Math.min(l, i); r = Math.max(r, i); t = Math.min(t, y); bt = Math.max(bt, y); }
  }
  return { l, t, r, b: bt };
})), pngs);

for (const mode of ['image', 'color']) {
  test(`預覽上點一下標題（${mode === 'image' ? '選套版' : '純文字圖'}）：游標落在點的字，編輯框的字和畫布同一位置`, async () => {
    const { page, frame, errors } = await openFb();
    await frame.evaluate((b64) => {
      const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer(); dt.items.add(new File([u8], 'x.png', { type: 'image/png' }));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, PHOTO.toString('base64'));
    await frame.waitForSelector('#cvEmpty', { state: 'hidden' });
    if (mode === 'color') { await frame.click('#modeSeg [data-mode=color]'); await frame.click('#swatches .sw'); }
    await setTitle(frame, '第一行標題\n第二行比較長的標題');
    await page.waitForTimeout(400);
    const cv = frame.locator('#cv');
    const before = (await cv.screenshot()).toString('base64');
    const at = { len1: '第一行標題'.length };
    const box = await cv.boundingBox();
    // 用畫布座標換算：找第 2 行白字的範圍，取它前 3 個字的右緣
    const lineRect = await frame.evaluate(() => {
      const c = document.getElementById('cv'), x = c.getContext('2d');
      const d = x.getImageData(0, 0, 1080, 1080).data;
      // 由下往上找白字行
      const rows = [];
      for (let y = 0; y < 1080; y++) { let n = 0; for (let i = 0; i < 1080; i++) { const p = (y * 1080 + i) * 4; if (d[p] > 230 && d[p + 1] > 230 && d[p + 2] > 230) n++; } rows.push(n); }
      const bands = []; let s = -1;
      rows.forEach((n, y) => { if (n && s < 0) s = y; if (!n && s >= 0) { bands.push([s, y]); s = -1; } });
      const big = bands.filter(([a, b]) => b - a > 20);
      const [y0, y1] = big[big.length - 1];
      let l = 1080, r = 0;
      for (let y = y0; y < y1; y++) for (let i = 0; i < 1080; i++) { const p = (y * 1080 + i) * 4; if (d[p] > 230 && d[p + 1] > 230 && d[p + 2] > 230) { l = Math.min(l, i); r = Math.max(r, i); } }
      return { y: (y0 + y1) / 2, l, r };
    });
    const k = box.width / 1080, charW = (lineRect.r - lineRect.l) / 9;
    await page.mouse.click(box.x + (lineRect.l + charW * 2.8) * k, box.y + lineRect.y * k);
    await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
    const sel = await frame.evaluate(() => document.querySelector('#cvWrap .cv-title').selectionStart);
    assert.equal(sel, at.len1 + 1 + 3, '游標在第 2 行第 3 個字後面');
    // 拿掉虛線框與游標，比對字的位置
    await frame.addStyleTag({ content: '#cvWrap .cv-title{outline:none!important;caret-color:transparent!important}' });
    await page.waitForTimeout(200);
    const after = (await cv.screenshot()).toString('base64');
    const [a, b] = await whiteBox(page, [before, after]);
    assert.ok(a.r > a.l && a.b > a.t && a.r - a.l > 100, '畫布上有抓到標題白字 ' + JSON.stringify(a));
    for (const key of ['l', 't', 'r', 'b']) assert.ok(Math.abs(a[key] - b[key]) <= 3, `${key}：畫布 ${a[key]}、編輯框 ${b[key]}`);
    await frame.press('#cvWrap .cv-title', 'Escape');
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('貼文內容：有填小編文就照原樣送出；字數不算開頭空行', async () => {
  const { page, frame, posts } = await openFb();
  await frame.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  const msg = await frame.inputValue('#msg');
  assert.equal(msg[0], '\n', '第一行空白');
  assert.match(await frame.textContent('#msgCount'), new RegExp(`^${[...msg.slice(1)].length} 字`));
  await frame.focus('#msg');
  await frame.evaluate(() => { const t = document.getElementById('msg'); t.setSelectionRange(0, 0); });
  await frame.type('#msg', '小編文');
  await frame.click('#pages .chip[data-page="111"] .chip-l');
  await sendAndWait(frame);
  assert.match(posts[0].toString('utf8'), /name="message"\r\n\r\n小編文\r?\n【/);
  await page.close();
});

test('照片套版不顯示標題框（只留一行字數提醒）；電腦版聚焦外框不被裁切', async () => {
  const { page, frame } = await openFb({ noWide: true });
  await setTitle(frame, '第一行\n第二行標題\n第三行\n第四行');
  assert.equal(await frame.isHidden('#titleRow'), true, '標題在預覽上改，不顯示標題框');
  assert.equal(await frame.isVisible('#sideRule'), true);
  assert.equal(await frame.getAttribute('#title', 'wrap'), 'off');
  // 聚焦外框（outline 2px＋offset 2px）完整落在捲動區內
  for (const id of ['link', 'msg']) {
    await frame.focus('#' + id);
    const ok = await frame.evaluate((id) => {
      const el = document.getElementById(id), sc = el.closest('.compose > .right');
      const a = el.getBoundingClientRect(), b = sc.getBoundingClientRect();
      return a.left - 4 >= b.left && a.right + 4 <= b.right - (sc.offsetWidth - sc.clientWidth);
    }, id);
    assert.ok(ok, id + ' 的外框被裁切');
  }
  await page.close();
});

test('改標題同步貼文內容的【標題】：預覽上改、標題欄改都同步；刪掉【】行後不補回', async () => {
  const { page, frame, errors } = await openFb();
  await frame.fill('#link', 'https://news.tvbs.com.tw/world/4053093');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  await frame.fill('#msg', '小編文\n' + (await frame.inputValue('#msg')).replace(/^\n/, ''));
  await frame.dblclick('#cv');
  await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
  await frame.fill('#cvWrap .cv-title', '預覽上改的\n新款 iPhone\n17 標題');
  await frame.press('#cvWrap .cv-title', 'Escape');
  let msg = await frame.inputValue('#msg');
  assert.equal(msg.split('\n')[0], '小編文', '小編文不動');
  assert.equal(msg.split('\n')[1], '【預覽上改的 新款 iPhone 17 標題】', '換行處一律空一格');
  assert.match(msg, /（圖／TVBS）/, '圖說不動');
  await setTitle(frame, '標題欄改的');
  assert.equal((await frame.inputValue('#msg')).split('\n')[1], '【標題欄改的】');
  await frame.fill('#msg', '只剩小編文');
  await setTitle(frame, '再改一次');
  assert.equal(await frame.inputValue('#msg'), '只剩小編文', '沒有【】行不補回');
  assert.deepEqual(errors, []);
  await page.close();
});

test('純照片：版型列不顯示、標題一行；貼文內容預設 4 行、多打幾行自動長高', async () => {
  const { page, frame, errors } = await openFb();
  await frame.click('#sideRawMode');   // 只有純照片有標題框；寬版入口是上方「純照片」，版型列的「圖片」鈕隱藏
  const box = (id) => frame.$eval(id, (e) => { const cs = getComputedStyle(e); return { h: e.offsetHeight, sh: e.scrollHeight, ch: e.clientHeight, lh: parseFloat(cs.lineHeight), rows: (e.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight) }; });
  const t0 = await box('#title'), m0 = await box('#msg');
  assert.equal(await frame.getAttribute('#msg', 'rows'), '4');
  assert.ok(m0.rows > 3.6 && m0.rows < 4.6, `預設 4 行：${m0.rows}`);
  assert.ok(t0.rows < 1.8, `標題一行：${t0.rows}`);
  assert.equal(await frame.isVisible('#frameRow'), false, '純照片不顯示版型切換');
  await frame.fill('#msg', '一\n二\n三\n四\n五\n六\n七\n八');
  const m1 = await box('#msg');
  assert.ok(m1.h > m0.h + m0.lh * 3, `內文長高：${m0.h}→${m1.h}`);
  assert.ok(m1.sh <= m1.ch + 1, '沒有框內捲軸');
  await frame.fill('#msg', '');
  assert.equal((await box('#msg')).h, m0.h, '清掉回到 4 行');
  await setTitle(frame, '一\n二\n三\n四\n五\n六');
  assert.equal(await frame.inputValue('#title'), '一 二 三 四 五 六', '分行併成一行');
  assert.equal((await box('#title')).h, t0.h, '標題維持一行');
  await frame.click('#title'); await frame.press('#title', 'Enter');
  assert.equal(await frame.inputValue('#title'), '一 二 三 四 五 六', 'Enter 不換行');
  await frame.click('#modeSeg [data-mode=image]');
  assert.equal(await frame.isVisible('#frameRow'), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('沒照片的預覽：底圖＋兩行提示；點一下聚焦、連點兩下選照片、可拖曳照片進來', async () => {
  const { page, frame, errors } = await openFb();
  assert.equal(await frame.isVisible('#cvEmpty strong'), true);
  assert.match(await frame.textContent('#cvEmpty'), /連點兩下選照片.*拖曳照片進來.*Ctrl\+V/);
  const px = await frame.$eval('#cv', (c) => [...c.getContext('2d').getImageData(540, 300, 1, 1).data]);
  assert.ok(px[3] === 255 && px[2] > 150, '畫了淡藍灰底圖：' + px);
  // 點一下：聚焦預覽框，不開選檔
  let chooser = false;
  page.on('filechooser', () => { chooser = true; });
  await frame.click('#cv');
  assert.equal(await frame.evaluate(() => document.activeElement.id), 'cvWrap');
  await page.waitForTimeout(200);
  assert.equal(chooser, false, '點一下不開選檔');
  // 連點兩下：開選檔，選了就換上照片
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), frame.dblclick('#cv')]);
  await fc.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: PHOTO });
  await frame.waitForFunction(() => document.getElementById('cvEmpty').hidden);
  assert.match(await frame.textContent('#pullHint'), /已選擇照片/);
  await page.close();
  const b = await openFb();
  await b.frame.evaluate((b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([u8], 'x.png', { type: 'image/png' }));
    const w = document.getElementById('cvWrap');
    w.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    w.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, PHOTO.toString('base64'));
  await b.frame.waitForFunction(() => document.getElementById('cvEmpty').hidden);
  assert.match(await b.frame.textContent('#pullHint'), /已放入照片/);
  assert.deepEqual([...errors, ...b.errors], []);
  await b.page.close();
});

test('沒照片時也能在預覽上點標題直接改（不開選檔）', async () => {
  const { page, frame, errors } = await openFb();
  await setTitle(frame, '還沒有照片的標題');
  let chooser = false;
  page.on('filechooser', () => { chooser = true; });
  // 點標題那一帶（套版標題最後一行中心 y=931）；frame 在 iframe 裡，換成頁面座標
  const r = await frame.$eval('#cv', (c) => { const b = c.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height * 931 / 1080 }; });
  const off = await page.$eval('iframe[name=tool]', (f) => { const b = f.getBoundingClientRect(); return { x: b.left, y: b.top }; });
  await page.mouse.click(r.x + off.x, r.y + off.y);
  await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
  await frame.fill('#cvWrap .cv-title', '預覽上改');
  assert.equal(await frame.inputValue('#title'), '預覽上改');
  await frame.press('#cvWrap .cv-title', 'Escape');
  assert.equal(chooser, false);
  assert.equal(await frame.isVisible('#cvEmpty'), true, '仍是沒照片狀態');
  assert.deepEqual(errors, []);
  await page.close();
});

test('外掛側邊欄（is-side）預覽上改標題：編輯框不被側邊欄輸入框樣式撐小，最後一行不被切掉', async () => {
  const { page, frame, errors } = await openFb();
  await page.setViewportSize({ width: 360, height: 900 });
  await frame.evaluate(() => document.documentElement.classList.add('is-side'));
  await frame.evaluate((b64) => { const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([u8], 'x.png', { type: 'image/png' })); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); }, PHOTO.toString('base64'));
  await frame.waitForFunction(() => document.getElementById('cvEmpty').hidden);
  await setTitle(frame, '蔣萬安靠老師加分？\n老同學翻往事全說了\n嘆「對手像恐怖情人」');
  await frame.dblclick('#cv');
  await frame.waitForSelector('#cvWrap .cv-title:not([hidden])');
  const b = await frame.$eval('#cvWrap .cv-title', (e) => { const cs = getComputedStyle(e); return { h: e.clientHeight, sh: e.scrollHeight, pt: cs.paddingTop, pb: cs.paddingBottom }; });
  assert.equal(b.pt, '0px'); assert.equal(b.pb, '0px');
  assert.ok(b.sh <= b.h + 1, `內容沒超出編輯框：${b.sh}／${b.h}`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('沒照片時展開「T寶／馬賽克」：貼圖列不被停用頁的 .off 樣式撐成整個畫面高（網頁＋側邊欄）', async () => {
  for (const side of [false, true]) {
    const { page, frame, errors } = await openFb();
    await page.setViewportSize({ width: 360, height: 800 });
    if (side) await frame.evaluate(() => document.documentElement.classList.add('is-side'));
    if (!side) await frame.click('#mMore'); else await frame.click('#fxBtn');   // 手機寬度：圖示鈕直接展開 T寶／馬賽克列
    const b = await frame.$eval('#fxBar', (e) => ({ off: e.classList.contains('off'), h: e.offsetHeight, d: getComputedStyle(e).display, hint: document.getElementById('fxHint').offsetWidth }));
    assert.equal(b.off, true, '沒照片＝灰掉狀態');
    assert.notEqual(b.d, 'flex');
    assert.ok(b.h < 200, `貼圖列高度正常：${b.h}`);
    assert.ok(b.hint > 200, `說明文字不被擠成一直條：${b.hint}`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('隨機背景：照管理頁「列入隨機」（rnd）挑；舊後端沒回 rnd＝純色／漸層列入、圖樣不列入', async () => {
  const keep = BGS.map((b) => ({ ...b }));
  // 後台設定：純紫不列入、漸層與黃橘粉圖樣列入
  BGS[0].rnd = false; BGS[1].rnd = true; BGS[2].rnd = true; BGS[3].rnd = false;
  try {
    const { page, frame } = await openFb();
    await frame.click('#modeSeg [data-mode=text]');
    const pick = async (r) => {
      await frame.evaluate((v) => { Math.random = () => v; }, r);
      await frame.click('#clearBtn'); await frame.waitForSelector('#tbxConfirm[open]'); await frame.click('#tbxCfYes');
      return frame.textContent('#bgName');
    };
    assert.equal(await pick(0), '紅→藍漸層');
    assert.equal(await pick(0.999), '黃橘粉圖樣');
    await page.close();
  } finally { BGS.splice(0, BGS.length, ...keep); }
  // 舊後端（沒有 rnd）：只挑純色／漸層
  const { page, frame } = await openFb();
  await frame.click('#modeSeg [data-mode=text]');
  await frame.evaluate(() => { Math.random = () => 0.999; });
  await frame.click('#clearBtn'); await frame.waitForSelector('#tbxConfirm[open]'); await frame.click('#tbxCfYes');
  assert.equal(await frame.textContent('#bgName'), '紅→藍漸層');
  await page.close();
});


test('網頁編輯器：依照單次選檔、拖曳及貼上的張數切換，逐張預覽並送出浮水印', async () => {
  const { page, frame, posts, errors } = await openFb();
  try {
    await frame.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
    await frame.waitForFunction(() => document.getElementById('pullHint').textContent.includes('主圖'));
    const raw = '#frameRow [data-frame=photo]';
    const photos = [[30, 130, 30], [50, 90, 210]].map((color, i) => ({ name: `photo${i}.png`, mimeType: 'image/png', buffer: fakeAsset(color) }));
    await frame.setInputFiles('#photoFile', photos[0]);
    await frame.waitForFunction(() => document.getElementById('pullHint').textContent === '已選擇照片');
    assert.equal(await frame.getAttribute(raw, 'aria-pressed'), 'false');
    await frame.setInputFiles('#photoFile', photos[1]);
    await frame.waitForFunction(() => document.getElementById('pullHint').textContent === '已選擇照片');
    assert.equal(await frame.getAttribute(raw, 'aria-pressed'), 'false', '分兩次各加入一張，維持套版');
    await frame.setInputFiles('#photoFile', photos);
    await frame.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 3);
    assert.equal(await frame.getAttribute(raw, 'aria-pressed'), 'true');
    assert.doesNotMatch(await frame.inputValue('#msg'), /（圖／TVBS）/);
    assert.equal(await frame.isChecked('#sideWatermark'), true);
    await frame.waitForFunction(() => {
      const [r, g, b] = document.getElementById('cv').getContext('2d').getImageData(960, 96, 1, 1).data;
      return r === 255 && g === 0 && b === 255;
    });
    const marked = await canvasHash(frame, '#cv');
    await frame.uncheck('#sideWatermark');
    assert.notEqual(await canvasHash(frame, '#cv'), marked);
    await frame.check('#sideWatermark');
    assert.equal(await canvasHash(frame, '#cv'), marked);

    const add = (type, count, selector) => frame.evaluate(async ({ type, count, selector }) => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      c.getContext('2d').fillRect(0, 0, 64, 64);
      const blob = await new Promise((resolve) => c.toBlob(resolve));
      const transfer = new DataTransfer();
      for (let i = 0; i < count; i++) transfer.items.add(new File([blob], `extra${i}.png`, { type: 'image/png' }));
      const target = document.querySelector(selector);
      target.dispatchEvent(type === 'paste'
        ? new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer })
        : new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, { type, count, selector });
    await add('paste', 1, '#cv');
    await frame.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 4);
    assert.equal(await frame.isVisible('#frameRow'), false, '純照片不顯示版型切換');
    await frame.click('#modeSeg [data-mode=image]');
    assert.match(await frame.inputValue('#msg'), /（圖／TVBS）/);
    await frame.click('#modeSeg [data-mode=text]');
    await add('drop', 2, '#noImg');
    await frame.waitForFunction(() => document.querySelectorAll('#psList .ps-thumb').length === 6);
    assert.equal(await frame.getAttribute(raw, 'aria-pressed'), 'true');

    await frame.click('#pages .chip[data-page="111"] .chip-l');
    await sendAndWait(frame);
    assert.equal(posts.length, 1);
    const boundary = posts[0].subarray(2, posts[0].indexOf('\r\n')).toString();
    const form = await new Response(posts[0], { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }).formData();
    const images = form.getAll('image');
    assert.deepEqual(images.map((f) => f.name), ['photo1.jpg', 'photo2.jpg', 'photo3.jpg', 'photo4.jpg', 'photo5.jpg', 'photo6.jpg']);
    for (const file of images.slice(3)) {
      const logoPixel = await frame.evaluate(async (bytes) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
        const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
        const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
        return [...ctx.getImageData(57, 6, 1, 1).data];
      }, [...new Uint8Array(await file.arrayBuffer())]);
      assert.ok(logoPixel[0] > 180 && logoPixel[1] < 70 && logoPixel[2] > 180, logoPixel.join(','));
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('外掛編輯器：一次貼兩張切純照片，保留貼文格式和浮水印，切回套版仍可使用 T寶', async () => {
  const { page, frame, posts, errors } = await openFb({ side: true });
  try {
    assert.equal(await frame.isVisible('#sideRawMode'), true);
    assert.equal(await frame.isVisible('#sideAddPhoto'), false);
    assert.equal(await frame.evaluate(() => document.querySelector('.link-box').nextElementSibling.id), 'modeSeg');
    await frame.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
    await frame.waitForFunction(() => document.getElementById('pullHint').textContent.includes('主圖'));
    await frame.evaluate(() => {
      const transfer = new DataTransfer();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#558755';
      ctx.fillRect(0, 0, 16, 16);
      return new Promise((resolve) => canvas.toBlob((blob) => {   // 同一次貼上兩張＝切純照片
        transfer.items.add(new File([blob], 'photo1.png', { type: 'image/png' }));
        transfer.items.add(new File([blob], 'photo2.png', { type: 'image/png' }));
        document.getElementById('cv').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
        resolve();
      }));
    });
    await frame.waitForFunction(() => document.getElementById('sideRawMode').getAttribute('aria-pressed') === 'true');
    assert.equal(await frame.isVisible('#titleRow'), false);
    assert.equal(await frame.isVisible('#photoStrip'), false);
    assert.equal(await frame.isVisible('#frameRow'), false);
    assert.equal(await frame.isVisible('#fxBtn'), false);
    assert.equal(await frame.isVisible('#sideAddPhoto'), true);
    assert.deepEqual((await frame.inputValue('#msg')).split('\n'), ['', '【' + (await frame.inputValue('#title')).split('\n').join(' ') + '】', '#監視器 #吃到飽 #詐欺']);
    assert.equal(await frame.isChecked('#sideWatermark'), true);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-side-raw.png') });
    const withLogo = await canvasHash(frame, '#cv');
    await frame.uncheck('#sideWatermark');
    assert.notEqual(await canvasHash(frame, '#cv'), withLogo);
    const edgeGap = (id, previous) => frame.evaluate(({ id, previous }) => {
      const canvas = document.getElementById('cv').getBoundingClientRect();
      const edge = document.getElementById(id).getBoundingClientRect();
      return previous ? canvas.left - edge.right : edge.left - canvas.right;
    }, { id, previous });
    assert.ok(await edgeGap('sideNextPhoto', false) >= 9);
    await frame.click('#sideNextPhoto');
    assert.equal(await frame.textContent('#sideRawCount'), '2 / 2');
    assert.equal(await frame.isVisible('#sidePrevPhoto'), true);
    assert.ok(await edgeGap('sidePrevPhoto', true) >= 9);
    await page.setViewportSize({ width: 320, height: 1000 });
    assert.ok(await edgeGap('sidePrevPhoto', true) >= 9);
    await frame.click('#sidePrevPhoto');
    assert.ok(await edgeGap('sideNextPhoto', false) >= 9);
    await frame.click('#modeSeg [data-mode=image]');
    assert.equal(await frame.isVisible('#titleRow'), false, '照片套版：標題在預覽上直接改，不顯示標題框');
    assert.equal(await frame.isVisible('#sideRule'), true);
    assert.equal(await frame.isVisible('#fxBtn'), true);
    await frame.click('#fxBtn');
    assert.equal(await frame.isVisible('#fxBar'), true);
    await frame.click('#fxSlot .fx-sticker-tile >> nth=0');
    assert.equal(await frame.locator('#cvWrap .fx-item').count(), 1);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-side-stickers.png') });
    await frame.click('#modeSeg [data-mode=color]');
    assert.equal(await frame.isVisible('#fxBtn'), false);
    assert.equal(await frame.isVisible('#leadAvatar'), true);
    assert.match(await frame.textContent('#leadPreviewMeta'), /剛剛.*讚.*回覆/);
    assert.equal(await frame.textContent('#leadBubbleHead'), '新聞粉專');
    await frame.click('#pages .chip[data-page="222"] .chip-l');
    assert.equal(await frame.textContent('#leadBubbleHead'), '娛樂粉專');
    await frame.click('#pages .chip[data-page="222"] .chip-l');
    assert.equal(await frame.getAttribute('#leadBubbleUrl', 'href'), 'https://news.tvbs.com.tw/sports/4051394');
    assert.equal(await frame.isVisible('#leadBubbleUrl'), true);
    assert.equal(await frame.locator('#leadBubbleUrl').evaluate(node => node.isContentEditable), false);
    await frame.fill('#lead', '留言預覽直接編輯');
    assert.equal(await frame.getAttribute('#leadBubbleUrl', 'href'), 'https://news.tvbs.com.tw/sports/4051394');
    assert.equal(await frame.isVisible('#addComment'), true);
    assert.equal(await frame.isVisible('#warnBtn'), false, '警語併進活動留言下拉');
    assert.deepEqual(await frame.locator('#presetPick option').allTextContents(), ['活動留言', '活動：活動範本', '警語留言']);
    assert.equal(await frame.isVisible('#npChk'), false);
    await frame.selectOption('#presetPick', 'warn');   // 只要警語也不用先新增第二則
    await frame.getByRole('menuitemcheckbox', { name: '新版警語' }).click();
    assert.equal(await frame.inputValue('#warnText'), '新版警語');
    assert.equal(await frame.locator('#extras .extra').count(), 0);
    assert.equal(await frame.textContent('#warnBox .cm-time'), '剛剛');
    assert.equal(await frame.textContent('#warnBox .cm-name'), '新聞粉專');
    await frame.getByRole('menuitemcheckbox', { name: '新版警語' }).press('Escape');
    await frame.click('#warnDel');
    await frame.click('#addComment');
    assert.equal(await frame.evaluate(() => document.querySelector('.lead-preview-row').nextElementSibling.id), 'extras');
    assert.equal(await frame.evaluate(() => document.getElementById('extras').compareDocumentPosition(document.getElementById('leadPreviewActions')) & Node.DOCUMENT_POSITION_FOLLOWING), 4);
    assert.equal(await frame.textContent('#extras .extra-title'), '第二則');
    const leftEdges = await frame.evaluate(() => ['#leadPreview', '#extras .cm-bubble', '#addComment'].map(
      (selector) => document.querySelector(selector).getBoundingClientRect().left
    ));
    assert.ok(leftEdges.every(left => Math.abs(left - leftEdges[0]) < 1), JSON.stringify(leftEdges));
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth), 320);
    if (SHOT) await frame.locator('#leadPreviewActions').evaluate(node => node.scrollIntoView({ block: 'end' }));
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbpost-side-comment-alignment.png') });
    const preset = frame.locator('#extras select.preset');
    assert.equal(await preset.inputValue(), '');
    await preset.selectOption({ label: '活動：活動範本' });
    assert.equal(await frame.inputValue('#extras textarea'), '活動留言');
    const delay = frame.locator('#extras input.delay');
    assert.equal(await delay.inputValue(), '5');
    assert.equal(await frame.textContent('#extras .cm-time'), '5 分鐘', '留言時間依延遲累計');
    await delay.hover();
    await page.mouse.wheel(0, 100);
    await frame.waitForFunction(() => document.querySelector('#extras input.delay').value === '0');
    assert.equal(await delay.getAttribute('aria-valuetext'), '同時發布');
    await page.mouse.wheel(0, -100);
    await frame.waitForFunction(() => document.querySelector('#extras input.delay').value === '5');
    await delay.fill('0');
    await delay.blur();
    assert.equal(await frame.textContent('#extras .cm-time'), '剛剛');
    await frame.click('#sideRawMode');
    await frame.check('#sideWatermark');
    await frame.click('#pages .chip[data-page="111"] .chip-l');
    await sendAndWait(frame);
    assert.equal(posts.length, 1);
    assert.match(posts[0].toString(), /filename="photo1.jpg"/);
    assert.match(posts[0].toString(), /filename="photo2.jpg"/);
    assert.match(posts[0].toString(), /name="commentLead"\r\n\r\n留言預覽直接編輯/);
    assert.match(posts[0].toString(), /"message":"活動留言","delay":0/);
    assert.doesNotMatch(posts[0].toString(), /name="noPreview"/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('外掛側邊欄：單次拖入張數決定模式、連點兩下選照片、預覽超字浮框、純文字背景浮框', async () => {
  const { page, frame, errors } = await openFb({ side: true });
  try {
    const drop = (n, sel = '#cv') => frame.evaluate(({ n, sel }) => new Promise((resolve) => {
      const c = document.createElement('canvas'); c.width = c.height = 16;
      c.getContext('2d').fillRect(0, 0, 16, 16);
      c.toBlob((blob) => {
        const t = new DataTransfer();
        for (let i = 0; i < n; i++) t.items.add(new File([blob], `d${i}.png`, { type: 'image/png' }));
        document.querySelector(sel).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: t }));
        resolve();
      });
    }), { n, sel });
    const raw = () => frame.getAttribute('#sideRawMode', 'aria-pressed');
    // 1 張：照片套版、換第 1 張
    await drop(1);
    await frame.waitForFunction(() => !document.getElementById('cvWrap').classList.contains('is-blank'));
    assert.equal(await raw(), 'false');
    await drop(1);   // 再拖 1 張：不切純照片
    await page.waitForTimeout(300);
    assert.equal(await raw(), 'false', '單張拖入不切換');
    // 手動選過娛樂框，拖 2 張：切純照片
    await frame.click('#frameSeg [data-frame=entertainment]');
    await drop(2);
    await frame.waitForFunction(() => document.getElementById('sideRawMode').getAttribute('aria-pressed') === 'true');
    // 純照片時拖 1 張：留在純照片、多一張
    const before = await frame.textContent('#sideRawCount');
    await drop(1);
    await frame.waitForFunction((b) => document.getElementById('sideRawCount').textContent !== b, before);
    assert.equal(await raw(), 'true');
    // 純文字也能拖：1 張切照片套版
    await frame.click('#modeSeg [data-mode=text]');
    await drop(1, '#noImg');
    await frame.waitForFunction(() => document.getElementById('modeSeg').querySelector('[data-mode=image]').classList.contains('is-on'));

    // 連點兩下標題以外＝開選檔；點標題＝編輯
    let chooser = 0; page.on('filechooser', () => { chooser++; });
    const box = await frame.locator('#cv').boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + 20);
    await page.waitForTimeout(200);
    assert.equal(chooser, 1, '連點兩下開選照片');
    assert.equal(await frame.isVisible('#titleRow'), false, '照片套版沒有標題框');

    // 超字浮框：剛好 15 字沒有；超過才有；兩行各一個；修短就消失
    await setTitle(frame, '一二三四五六七八九十一二三四五');
    assert.equal(await frame.locator('#overMarks .over-mark').count(), 0);
    await setTitle(frame, '一二三四五六七八九十一二三四五a');
    assert.equal(await frame.locator('#overMarks .over-mark').count(), 1, '半形累計剛超過才出現');
    assert.equal(await frame.getAttribute('#overMarks .over-mark', 'title'), '15.5／15 字');
    await setTitle(frame, '一二三四五六七八九十一二三四五六\n一二三四五六七八九十一二三四五六');
    const tops = await frame.locator('#overMarks .over-mark').evaluateAll((els) => els.map((e) => parseFloat(e.style.top)));
    assert.equal(tops.length, 2); assert.ok(tops[1] > tops[0]);
    assert.match(await frame.textContent('#sideRule'), /超過 15 字/);
    await setTitle(frame, '短標題');
    assert.equal(await frame.locator('#overMarks .over-mark').count(), 0);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.86);
    assert.equal(await frame.isVisible('#cvWrap .cv-title'), true, '點標題直接編輯');
    await page.keyboard.press('Escape');

    // 純文字＋背景：每行 11 字
    await frame.click('#modeSeg [data-mode=text]');
    await frame.waitForSelector('#bgSws .sw.is-on:not([data-bg=""])', { state: 'attached' });
    assert.match(await frame.textContent('#titleName'), /^貼文內容$/);
    await setTitle(frame, '一二三四五六七八九十一二\n短');
    await frame.waitForFunction(() => document.querySelectorAll('#bgOver .over-mark').length === 1);
    assert.equal(await frame.getAttribute('#bgOver .over-mark', 'title'), '12／11 字');
    assert.equal(await frame.isVisible('#titleLines'), false);
    await setTitle(frame, '一二三四五六七八九十一');
    await frame.waitForFunction(() => document.querySelectorAll('#bgOver .over-mark').length === 0);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('圖說：切到純文字圖拿掉（圖／…）、切回照片套圖補回；在純文字圖帶入就不放；網頁與側邊欄都一樣', async () => {
  for (const side of [false, true]) {
    const { page, frame, errors } = await openFb({ side });
    await frame.fill('#link', 'https://news.tvbs.com.tw/world/4053093');
    await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
    assert.match(await frame.inputValue('#msg'), /（圖／TVBS）/, '照片套圖有圖說');
    await frame.click('#modeSeg [data-mode=color]');
    let msg = await frame.inputValue('#msg');
    assert.doesNotMatch(msg, /（圖／TVBS）/, '純文字圖拿掉圖說');
    assert.match(msg, /【.+】\n#/, '【標題】下一行直接接 hashtag');
    await frame.click('#modeSeg [data-mode=image]');
    assert.match(await frame.inputValue('#msg'), /】\n（圖／TVBS）\n#/, '切回照片套圖補回原位');
    assert.deepEqual(errors, [], side ? '側邊欄' : '網頁');
    await page.close();
    // 停在純文字圖時帶入：不放圖說，切回照片套圖才出現
    const t2 = await openFb({ side });
    await t2.frame.click('#modeSeg [data-mode=color]');
    await t2.frame.fill('#link', 'https://news.tvbs.com.tw/world/4053094');
    await t2.frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
    assert.doesNotMatch(await t2.frame.inputValue('#msg'), /（圖／TVBS）/, '純文字圖帶入不放圖說');
    await t2.frame.click('#modeSeg [data-mode=image]');
    assert.match(await t2.frame.inputValue('#msg'), /】\n（圖／TVBS）\n#/, '切回照片套圖補回');
    assert.deepEqual(t2.errors, []);
    await t2.page.close();
  }
});

// ---- 外部帶入（熱門新聞庫「立即發布」）：外殼同源轉進 tool-handoff → 開新增發文、帶入文章、標題換成帶來的改標 ----
const handoff = (page, data) => page.evaluate((d) => document.querySelector('iframe[name=tool]').contentWindow.postMessage(d, location.origin), data);

test('外部帶入：自動帶入文章，標題與貼文裡的【標題】換成帶來的改標', async () => {
  const { page, frame, errors, articles } = await openFb();
  await handoff(page, { source: 'tbx-shell', type: 'tool-handoff', url: 'https://news.tvbs.com.tw/sports/4051394', title: '我的改標第一行\n第二行' });
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent), null, { timeout: 8000 });
  await frame.waitForFunction(() => document.getElementById('title').value === '我的改標第一行\n第二行');
  assert.equal(await frame.inputValue('#link'), 'https://news.tvbs.com.tw/sports/4051394');
  assert.deepEqual(articles, ['https://news.tvbs.com.tw/sports/4051394']);
  assert.equal((await frame.inputValue('#msg')).split('\n')[1], '【我的改標第一行 第二行】');
  assert.equal(await frame.isHidden('#cvEmpty'), true, '預覽已有圖');
  assert.deepEqual(errors, []);
  await page.close();
});

test('外部帶入：沒帶標題就維持文章原標題；非 https、格式錯誤的訊息不動作', async () => {
  const { page, frame, articles } = await openFb();
  await handoff(page, { source: 'tbx-shell', type: 'tool-handoff', url: 'http://news.tvbs.com.tw/sports/1', title: 'x' });
  await handoff(page, { source: 'hottopic', type: 'handoff', v: 1, url: 'https://news.tvbs.com.tw/sports/2' });
  await handoff(page, { source: 'tbx-shell', type: 'tool-handoff', url: 5 });
  await page.waitForTimeout(400);
  assert.deepEqual(articles, []);
  assert.equal(await frame.inputValue('#link'), '');
  await handoff(page, { source: 'tbx-shell', type: 'tool-handoff', url: 'https://news.tvbs.com.tw/sports/4051394' });
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent), null, { timeout: 8000 });
  assert.equal((await frame.inputValue('#title')).replace(/\n/g, ''), TITLE.replace(/\s/g, ''));
  await page.close();
});

test('外部帶入：新增發文已有內容 → 先確認，按返回不覆蓋', async () => {
  const { page, frame, articles } = await openFb();
  await setTitle(frame, '我自己打的標題');
  await handoff(page, { source: 'tbx-shell', type: 'tool-handoff', url: 'https://news.tvbs.com.tw/sports/4051394', title: '帶來的改標' });
  await frame.waitForSelector('#tbxConfirm[open]');
  await frame.click('#tbxCfNo');
  await page.waitForTimeout(400);
  assert.equal(await frame.inputValue('#title'), '我自己打的標題');
  assert.deepEqual(articles, []);
  await page.close();
});

test('拼圖：有照片才可按；按下分成左右兩半、預設同一張；連點兩下某一半只換那一半；再按回到單張', async () => {
  for (const side of [true, false]) {
    const { page, frame, errors } = await openFb({ side });
    const pix = (x, y) => frame.$eval('#cv', (c, [a, b]) => [...c.getContext('2d').getImageData(a, b, 1, 1).data], [x, y]);
    const near = (p, rgb) => rgb.every((v, i) => Math.abs(p[i] - v) < 12);
    assert.equal(await frame.isVisible('#splitBtn'), true, '拼圖鈕在 T寶／馬賽克旁');
    assert.equal(await frame.isDisabled('#splitBtn'), true, '沒照片不能拼圖');
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), frame.dblclick('#cv')]);
    await fc.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: PHOTO });
    await frame.waitForFunction(() => !document.getElementById('splitBtn').disabled);
    await frame.click('#splitBtn');
    assert.equal(await frame.getAttribute('#splitBtn', 'aria-pressed'), 'true');
    assert.ok(near(await pix(270, 200), [60, 170, 90]) && near(await pix(810, 200), [60, 170, 90]), '左右預設都是同一張');
    for (const x of [537, 539, 540, 542]) assert.ok(near(await pix(x, 200), [60, 170, 90]), '兩半直接相接、沒有中間線 x=' + x);
    // 連點兩下右半邊（避開標題）：只換右半
    const b = await frame.$eval('#cv', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }; });
    const [fc2] = await Promise.all([page.waitForEvent('filechooser'), frame.dblclick('#cv', { position: { x: b.w * 0.75, y: b.w * 0.2 } })]);
    await fc2.setFiles({ name: 'b.png', mimeType: 'image/png', buffer: fakeAsset([200, 30, 40]) });
    await frame.waitForFunction(() => /右半邊/.test(document.getElementById('pullHint').textContent));
    assert.ok(near(await pix(270, 200), [60, 170, 90]), '左半不變');
    assert.ok(near(await pix(810, 200), [200, 30, 40]), '右半換成新照片');
    assert.ok(near(await pix(539, 200), [60, 170, 90]) && near(await pix(540, 200), [200, 30, 40]), '不同照片也在正中間直接相接');
    // 送出用的圖就是畫面上的拼圖
    assert.ok(near(await pix(810, 200), [200, 30, 40]));
    await frame.click('#splitBtn');
    assert.equal(await frame.getAttribute('#splitBtn', 'aria-pressed'), 'false');
    assert.ok(near(await pix(540, 200), [60, 170, 90]) && near(await pix(810, 200), [60, 170, 90]), '回到單張原照片');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

// 一次只展開一組（桌面）：另一組要先按收合鈕
// 換尺寸後「收成一顆鈕」要等頁面處理完才切換，先等它跟上再判斷按哪顆
const settled = (frame) => frame.waitForFunction(() => document.getElementById('postModes').classList.contains('is-compact') === !matchMedia('(max-width: 820px)').matches);
const pickVideo = async (frame, mode) => {
  await settled(frame);
  if (await frame.isVisible('#videoPill')) await frame.click('#videoPill');
  await frame.click(`[data-video=${mode}]`);
};
const pickText = async (frame) => {
  await settled(frame);
  if (await frame.isVisible('#postPill')) await frame.click('#postPill');
  await frame.click('#modeSeg [data-mode=text]');
};

test('影片模式：中欄讀取 Shorts、返回貼文保留草稿、手機單列隱藏網新影', async () => {
  const { page, frame, errors } = await openFb();
  try {
    await page.route(API_BASE + '/fb/{me,video/settings}', route => {
      const data = route.request().url().endsWith('/me') ? { admin: true } : { youtubeSource: 'https://www.youtube.com/@company/videos' };
      return route.fulfill({ headers: CORS, json: { ok: true, data } });
    });
    await page.addInitScript(() => {
      window.addEventListener('message', ({ data: msg }) => {
        if (msg?.source !== 'tbx-web' || !msg.nonce) return;
        const data = msg.op === 'ytdl.get_status'
          ? { state: 'running', ready: { companyTransfer: true, outputDir: '/tmp' } }
          : { items: Array.from({ length: 23 }, (_, i) => ({ id: 'preview' + String(i).padStart(4, '0'), title: msg.payload?.url })) };
        window.postMessage({ source: 'tbx-ext', nonce: msg.nonce, ok: true, data }, '*');
      });
    });
    await page.route('https://i.ytimg.com/**', r => r.fulfill({ body: PHOTO, contentType: 'image/png' }));
    await pickText(frame);
    await frame.fill('#link', '保留草稿');
    await pickVideo(frame, 'shorts');
    const video = frame.frameLocator('#postVideoFrame');
    await video.locator('.yt-title').first().waitFor({ timeout: 7000 });
    assert.equal(await video.locator('.yt-title').first().innerText(), 'https://www.youtube.com/@company/shorts');
    const fits = () => video.locator('#app').evaluate(app => {
      // 桌面版不顯示「已連線」；手機版仍在頻道列右側
      const wrap = app.querySelector('#connPill').parentElement, pill = wrap.getBoundingClientRect();
      const bar = app.querySelector('#companyYtBar').getBoundingClientRect();
      const placed = getComputedStyle(wrap).display === 'none'
        || (pill.top >= bar.top && pill.right <= bar.right + 1 && pill.right >= bar.right - 1);
      return placed && document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await video.locator('#companyYtNext').click();
    assert.ok(await fits());
    await video.locator('.yt-card:visible .yt-title').first().click();
    await video.locator('#ytCoverDialog[open]').waitFor();
    assert.match(await video.locator('#ytCoverImage').getAttribute('src'), /maxresdefault/);
    await page.keyboard.press('Escape');
    await video.locator('#ytCoverDialog').waitFor({ state: 'hidden' });
    await video.locator('#companyYtPrev').click();
    if (SHOT) await page.screenshot({path: SHOT + "/embedded-desktop.png"});
    assert.ok(await frame.locator('#postModes').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await frame.isVisible('#postFoot'), false);
    assert.ok((await frame.locator('#postVideoFrame').boundingBox()).height > 400);
    await pickVideo(frame, 'new');
    await video.locator('#foot').waitFor();
    const checkAction = async () => {
      assert.ok(await video.locator('#tabs').evaluate(el => {
        const button = el.querySelector('button:not([hidden])');
        const box = button.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth && getComputedStyle(el).overflowX === 'visible'
          && box.left >= 0 && box.right <= innerWidth && button.scrollWidth <= button.clientWidth;
      }));
    };
    // 桌面：送出紀錄在頁首最左邊，影片工具裡那顆收起
    assert.equal(await video.locator('#videoTabLog').isVisible(), false);
    const lb = await frame.locator('#videoLogBtn').boundingBox(), seg = await frame.locator('#videoModes').boundingBox();
    assert.ok(lb.x >= seg.x + seg.width && Math.abs((lb.y + lb.height / 2) - (seg.y + seg.height / 2)) < 6, '和切換鈕同一列、最右邊');
    if (SHOT) await frame.locator('#tab-new').screenshot({ path: SHOT + '/log-desktop.png' });
    await frame.click('#videoLogBtn');
    await video.locator('#tab-log').waitFor();
    assert.equal(await frame.textContent('#videoLogBtn'), '返回列表');
    await pickText(frame);
    assert.equal(await frame.inputValue('#link'), '保留草稿');
    assert.equal(await frame.isVisible('#videoLogBtn'), false, '貼文模式不顯示');
    await page.setViewportSize({ width: 390, height: 844 });
    await pickVideo(frame, 'shorts');
    await video.locator('.yt-title').first().waitFor();
    await video.locator('.yt-card:visible .yt-media').first().press('Enter');
    await video.locator('#ytCoverDialog button').click();
    assert.ok(await fits());
    if (SHOT) await page.screenshot({path: SHOT + "/embedded-mobile.png"});
    assert.equal(await frame.isVisible('[data-video=nas]'), false);
    assert.equal(await frame.isVisible('#sideRawMode'), true);
    assert.equal(await frame.evaluate(() => {
      const row = document.querySelector('#postModes');
      return row.scrollWidth > row.clientWidth && row.querySelector('#modeSeg').offsetTop === row.querySelector('#videoModes').offsetTop;
    }), true);
    await pickVideo(frame, 'new');
    await video.locator('#videoTabLog').waitFor();
    await checkAction();
    if (SHOT) await frame.locator('#tab-new').screenshot({ path: SHOT + '/log-mobile.png' });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('影片模式：按「加入排序」後下載狀態留在卡片內，卡片尺寸與每頁支數不變', async () => {
  const { page, frame, errors } = await openFb();
  try {
    await page.route(API_BASE + '/fb/{me,video/settings}', route => {
      const data = route.request().url().endsWith('/me') ? { admin: true } : { youtubeSource: 'https://www.youtube.com/@company/videos' };
      return route.fulfill({ headers: CORS, json: { ok: true, data } });
    });
    await page.addInitScript(() => {
      const items = [];
      window.addEventListener('message', ({ data: msg }) => {
        if (msg?.source !== 'tbx-web' || !msg.nonce) return;
        const reply = (data) => window.postMessage({ source: 'tbx-ext', nonce: msg.nonce, ok: true, data }, '*');
        if (msg.op === 'ytdl.get_status') return reply({ state: 'running', ready: { companyTransfer: true, outputDir: '/tmp' } });
        if (msg.op === 'ytdl.company_list') return reply({ items: Array.from({ length: 23 }, (_, i) => ({ id: 'preview' + String(i).padStart(4, '0'), title: '台鐵出軌撞月台 單線雙向通行西部列車延誤 ' + i, duration: 59, uploaded: Math.floor(Date.now() / 1000) - 7200 })) });
        if (msg.op === 'ytdl.company_download') { const uid = items.length + 1; items.push({ uid, status: uid === 1 ? 'downloading' : 'failed', percent: 40, error: '下載失敗：YouTube 暫時拒絕這次請求，請稍後按重試下載，或改用下載資料夾手動加入影片。' }); return reply({ uid }); }
        if (msg.op === 'ytdl.queue_get') return reply({ state: { running: true, hostConnected: true, items } });
      });
    });
    await page.route('https://i.ytimg.com/**', r => r.fulfill({ body: PHOTO, contentType: 'image/png' }));
    await pickVideo(frame, 'youtube');
    const video = frame.frameLocator('#postVideoFrame');
    await video.locator('.yt-title').first().waitFor({ timeout: 7000 });
    const layout = () => video.locator('#companyYtVideos').evaluate(list => ({
      page: list.ownerDocument.getElementById('companyYtPage').textContent,
      cards: [...list.children].filter(c => !c.hidden).map(c => `${Math.round(c.offsetWidth)}x${Math.round(c.offsetHeight)}`),
    }));
    let n = 0;
    for (const [width, height] of [[1280, 720], [1158, 800], [1280, 820], [1280, 830], [1280, 840], [1280, 850], [900, 800], [390, 844]]) {
      await video.locator('#companyYtKeepOpen').evaluate(el => { el.hidden = true; });   // 每個尺寸都從「還沒按加入」的狀態量起
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(300);
      if (!await video.locator('#app').count() || !await video.locator('.yt-card:visible').count()) await pickVideo(frame, 'youtube');
      const before = await layout();
      for (let i = 0; i < 2; i++) {
        const button = video.locator('.yt-card:visible .yt-queue:enabled').filter({ hasText: '加入排序' }).first();
        if (await button.count()) { await button.click(); n++; }
      }
      // 進度遮罩蓋滿整張封面
      for (const gap of await video.locator('.yt-card:visible .yt-job:not([hidden])').evaluateAll(jobs => jobs.map(j => { const a = j.getBoundingClientRect(), b = j.parentElement.querySelector('.yt-media').getBoundingClientRect(); return Math.abs(a.width - b.width) + Math.abs(a.height - b.height); }))) assert.ok(gap < 1.5);
      await video.locator('#companyYtKeepOpen').evaluate(el => { el.hidden = false; });   // 下載中的提示列也不能讓每頁支數變少
      await page.waitForTimeout(600);
      if (SHOT) await page.screenshot({ path: `${SHOT}/queued-${width}.png` });
      assert.deepEqual(await layout(), before, `${width}×${height} 加入排序後版面改變`);
      // 下載完成後按鈕字變長，底列也不能換行撐高卡片
      await video.locator('.yt-card:visible .yt-queue').last().evaluate(b => { b.textContent = '已加入發佈列表'; });
      await page.waitForTimeout(300);
      assert.deepEqual(await layout(), before, `${width}×${height} 已加入後版面改變`);
    }
    assert.ok(n >= 2);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('影片模式（桌面）：上傳狀態收成頁首膠囊，移上去才展開；拿掉「已連線」', async () => {
  const { page, frame, errors } = await openFb();
  try {
    await page.route(API_BASE + '/fb/{me,video/settings}', route => {
      const data = route.request().url().endsWith('/me') ? { admin: true } : { prefixes: [], suffixes: [], reelsTag: '', tags: [] };
      return route.fulfill({ headers: CORS, json: { ok: true, data } });
    });
    await page.setViewportSize({ width: 1440, height: 800 });
    await pickVideo(frame, 'new');
    const video = frame.frameLocator('#postVideoFrame');
    await video.locator('#foot').waitFor();
    assert.equal(await video.locator('#connPill').isVisible(), false, '已連線不顯示');
    assert.equal(await video.locator('#upPill').isVisible(), false, '沒有上傳就沒有膠囊');
    await video.locator('#fileIn').setInputFiles({ name: '新片.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(path.join(__dirname, '../fixtures/fbvideo/wide.mp4')) });
    await video.locator('.ed:visible').first().waitFor();
    // 直接填上傳明細（上傳流程由 fbvideo.e2e 驗）
    await video.locator('.up-box').first().evaluate((el) => { el.hidden = false; el.querySelector('.up-msg').textContent = '上傳完成'; });
    await video.locator('#upPill').waitFor();
    assert.equal(await video.locator('#upPill').innerText(), '上傳完成');
    assert.equal(await video.locator('.up-box').first().isVisible(), false);
    const pill = await video.locator('#upPill').boundingBox();
    await video.locator('#upPill').hover();
    await video.locator('.up-box').first().waitFor();
    const box = await video.locator('.up-box').first().boundingBox();
    assert.ok(box.y >= pill.y + pill.height && Math.abs(box.x + box.width - (pill.x + pill.width)) < 3, '明細浮在膠囊下面靠右');
    if (SHOT) await page.screenshot({ path: SHOT + '/up-pill-open.png' });
    await video.locator('.up-box').first().hover();
    assert.equal(await video.locator('.up-box').first().isVisible(), true, '移到明細上不收');
    await video.locator('#tab-new .main').hover({ position: { x: 5, y: 300 } });
    await video.locator('.up-box').first().waitFor({ state: 'hidden' });
    await video.locator('.up-box').first().evaluate((el) => { el.querySelector('.up-msg').textContent = '上傳失敗：x'; el.querySelector('.up-msg').classList.add('bad'); });
    await video.locator('.up-box').first().waitFor();   // 出問題自動打開
    assert.equal(await video.locator('#upPill').getAttribute('data-state'), 'bad');
    // 13 吋 MacBook：影片列表在左、設定在右
    for (const [width, height] of [[1280, 700], [1440, 780]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(400);
      const side = await video.locator('.side').boundingBox(), main = await video.locator('#tab-new .main').boundingBox();
      assert.ok(main.x >= side.x + side.width && Math.abs(main.y - side.y) < 4, `W${width} 要左右並排`);
      assert.equal(await video.locator('#app').evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `W${width} 不可橫向超出`);
      if (SHOT) await page.screenshot({ path: SHOT + `/side-by-side-${width}.png` });
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
