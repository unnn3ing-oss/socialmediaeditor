// 排程發布手機版（≤820px）：列表工具列（摘要鈕＋底部抽屜）與新增發文 ①（網址卡片、左右滑版型、圖片設定鈕、【標題】反向同步）。電腦版不受影響。
const test = require('node:test');
const assert = require('node:assert/strict');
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
async function openFb({ side = false, noWide = true, width = 390, open = true } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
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
  if (open) {
    await openNew(frame);
    await frame.waitForSelector('#postDlg:not([hidden])');
    await frame.waitForSelector('#pages .chip', { state: 'attached' });
  } else await frame.waitForSelector('#fbpostApp:not([hidden])');
  return { page, frame, posts, errors, articles };
}

// 有明暗變化的假照片（純色圖縮放看不出差異）：64x64 灰階斜向漸層 PNG
function gradientPng() {
  const zlib = require('node:zlib'), W = 64, H = 64, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3, v = Math.round(((x + y) / (W + H - 2)) * 255); raw[o] = v; raw[o + 1] = 255 - v; raw[o + 2] = (x * 4) & 255; }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('手機列表：控制項收成一排，抽屜改篩選會送原本的 select；電腦版不變', async () => {
  const { page, frame, errors } = await openFb({ open: false });
  assert.equal(await frame.isVisible('.lb'), true);
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'm-list.png') });
  assert.equal(await frame.isVisible('#ctl-sched'), false, '原本多排控制項手機隱藏');
  await frame.waitForFunction(() => /^新聞$/.test(document.querySelector('.lb-st').textContent));
  await frame.click('#lbSum');
  await frame.waitForSelector('.lb-sheet.in');
  assert.equal(await frame.locator('.lb-sheet [data-g=sort]').count(), 2, '已排程有排序');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'm-sheet.png') });
  await frame.click('.lb-opt[data-g=kind][data-v=photo]');
  await frame.click('.lb-opt[data-g=sort][data-v=far]');
  await frame.click('[data-lb=apply]');
  await frame.waitForSelector('.lb-sheet', { state: 'detached' });
  assert.equal(await frame.inputValue('#schedKind'), 'photo');
  assert.equal(await frame.inputValue('#schedSort'), 'far');
  assert.match(await frame.textContent('.lb-st'), /新聞・相片・時間最遠/);
  assert.equal(await frame.textContent('.lb-badge'), '2');
  await frame.click('#lbSum');
  await frame.waitForSelector('.lb-sheet.in');
  await frame.click('[data-lb=reset]');
  await frame.click('[data-lb=apply]');
  assert.equal(await frame.inputValue('#schedKind'), 'all');
  await frame.click('.lb-view [data-lbview=card]');
  assert.equal(await frame.getAttribute('.lb-view [data-lbview=card]', 'aria-pressed'), 'true');
  assert.equal(await frame.getAttribute('#ctl-sched [data-view=card]', 'aria-pressed'), 'true', '代理點了原本的鈕');
  await frame.click('#tabs [data-tab=pub]');
  await frame.click('#lbSum');
  await frame.waitForSelector('.lb-sheet.in');
  assert.equal(await frame.locator('.lb-sheet [data-g=sort]').count(), 0, '已發佈沒有排序');
  await page.keyboard.press('Escape');
  await frame.waitForSelector('.lb-sheet', { state: 'detached' });
  assert.deepEqual(errors, []);
  await page.close();
  const wide = await openFb({ open: false, width: 1100, noWide: true });
  assert.equal(await wide.frame.isVisible('.lb'), false, '電腦版不顯示手機工具列');
  assert.equal(await wide.frame.isVisible('#ctl-sched'), true);
  await wide.page.close();
});

test('手機新增發文：網址卡片、左右滑版型、圖片設定鈕、【標題】反向同步', async () => {
  const { page, frame, errors } = await openFb();
  await page.route('**/fetch/image*', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' }, body: gradientPng() }));
  assert.equal(await frame.isVisible('.link-box.m-toast.is-open'), true, '進來先跳文章網址卡片');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'm-new-toast.png') });
  assert.equal(await frame.evaluate(() => document.querySelector('.link-box').parentElement.id), 'tab-new', '卡片搬到 .post 底下，不在有漸層遮罩的捲動欄位裡');
  assert.equal(await frame.evaluate(() => { const i = document.getElementById('link').getBoundingClientRect(); const t = document.elementFromPoint(i.x + i.width / 2, i.y + i.height / 2); return t && t.id; }), 'link', '網址輸入框在最上層，不被底部漸層蓋住');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.getElementById('link')).backgroundColor), 'rgb(237, 241, 247)', '輸入框灰底');
  assert.equal(await frame.isVisible('#frameRow'), false, '版型鈕列改成左右滑');
  assert.equal(await frame.isVisible('#fxBar'), false, '圖片設定預設收起');
  assert.equal(await frame.isVisible('#fxBtn'), false, '原本的 T寶／馬賽克按鈕手機不再多一顆');
  await frame.fill('#link', 'https://news.tvbs.com.tw/sports/4051394');
  await frame.press('#link', 'Enter');
  await frame.waitForFunction(() => /已帶入/.test(document.getElementById('pullHint').textContent));
  assert.equal(await frame.isVisible('.link-box.m-toast.is-open'), false, '填好收起');
  assert.match(await frame.textContent('.m-url-t'), /news\.tvbs\.com\.tw/);
  assert.equal(await frame.locator('.m-dots i').count(), 3, '新聞／娛樂／圖片三個版型');
  assert.equal(await frame.locator('.m-dots i.on').count(), 1);
  await frame.click('#mUrlChip');
  assert.equal(await frame.isVisible('.link-box.m-toast.is-open'), true, '膠囊可再打開');
  await frame.click('.m-link-ok');
  const swipe = async (dx) => {   // 左右滑預覽下方的圓點列
    const b = await frame.locator('.m-dots').boundingBox(), y = b.y + b.height / 2, x0 = b.x + b.width / 2;
    await page.mouse.move(x0, y); await page.mouse.down(); await page.mouse.move(x0 + dx, y, { steps: 6 }); await page.mouse.up();
  };
  assert.equal(await frame.getAttribute('#frameSeg [data-frame=entertainment]', 'aria-pressed'), 'true');
  await swipe(120);   // 往右滑＝上一個版型
  assert.equal(await frame.getAttribute('#frameSeg [data-frame=news]', 'aria-pressed'), 'true');
  await swipe(-120); await swipe(-120);
  assert.equal(await frame.getAttribute('#frameRow [data-frame=photo]', 'aria-pressed'), 'true', '往左滑到圖片（到底不循環）');
  await swipe(-120);
  assert.equal(await frame.getAttribute('#frameRow [data-frame=photo]', 'aria-pressed'), 'true');
  const d0 = await frame.locator('.m-dots i').first().boundingBox(); await page.mouse.click(d0.x + d0.width / 2, d0.y + d0.height / 2);   // 輕點第 1 個圓點＝新聞
  assert.equal(await frame.getAttribute('#frameSeg [data-frame=news]', 'aria-pressed'), 'true', '點圓點切版型');
  // 雙指縮放：兩指拉開→畫面改變（放大），再收攏→回到原樣；單指仍是拖曳
  const hash = () => frame.evaluate(async () => { const d = document.getElementById('cv').getContext('2d').getImageData(0, 0, 1080, 1080).data; return [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map((b) => b.toString(16).padStart(2, '0')).join(''); });
  const pe = (type, id, x, y) => frame.evaluate(([t, i, px, py]) => document.getElementById('cv').dispatchEvent(new PointerEvent(t, { pointerId: i, pointerType: 'touch', isPrimary: i === 1, button: 0, clientX: px, clientY: py, bubbles: true })), [type, id, x, y]);
  const cb = await frame.locator('#cv').boundingBox(), cx = cb.x + cb.width / 2, cy = cb.y + cb.height / 2;
  const h0 = await hash();
  await pe('pointerdown', 1, cx - 30, cy); await pe('pointerdown', 2, cx + 30, cy);
  await pe('pointermove', 1, cx - 90, cy); await pe('pointermove', 2, cx + 90, cy);
  await pe('pointerup', 2, cx + 90, cy); await pe('pointerup', 1, cx - 90, cy);
  await frame.waitForTimeout(200);
  const h1 = await hash();
  assert.notEqual(h1, h0, '雙指拉開：預覽放大');
  await pe('pointerdown', 1, cx - 90, cy); await pe('pointerdown', 2, cx + 90, cy);
  await pe('pointermove', 1, cx - 30, cy); await pe('pointermove', 2, cx + 30, cy);
  await pe('pointerup', 2, cx + 30, cy); await pe('pointerup', 1, cx - 30, cy);
  await frame.waitForTimeout(200);
  assert.equal(await hash(), h0, '雙指收攏：回到原樣');
  await frame.click('#mMore');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'm-new-more.png') });
  assert.equal(await frame.isVisible('#fxBar'), true, '圖示鈕直接展開原本的 T寶／馬賽克列');
  assert.equal(await frame.getAttribute('#fxBtn', 'aria-expanded'), 'true');
  assert.equal(await frame.getAttribute('#mMore', 'aria-expanded'), 'true');
  // 貼文內容的【標題】改了 → 預覽標題（標題欄資料）跟著換
  const msg = await frame.inputValue('#msg');
  const lines = msg.split('\n'); const i = lines.findIndex((l, k) => k > 0 && /^【.*】$/.test(l.trim()));
  lines[i] = '【手動改過的新標題】';
  await frame.fill('#msg', lines.join('\n'));
  assert.equal(await frame.inputValue('#title'), '手動改過的新標題');
  assert.equal(await frame.inputValue('#msg').then((v) => v.split('\n')[i]), '【手動改過的新標題】', '不會被正向同步改回');
  assert.equal(await frame.isVisible('.m-row #mCancel'), true, '取消發文仍在底部工具列');
  assert.deepEqual(errors, []);
  await page.close();
});

test('手機：新增發文鈕是右下角懸浮鈕；開／關新增發文時請外殼收起／還原頂部工具列', async () => {
  const { page, frame, errors } = await openFb({ open: false });
  await page.evaluate(() => { window.__chrome = []; window.tbxShell = window.tbxShell || {}; window.tbxShell.setChrome = (id, h) => window.__chrome.push([id, h]); });
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'm-fab.png') });
  const r = await frame.$eval('#newBtn', (e) => { const b = e.getBoundingClientRect(); return { pos: getComputedStyle(e).position, right: innerWidth - b.right, bottom: innerHeight - b.bottom, h: b.height }; });
  assert.equal(r.pos, 'fixed');
  assert.ok(r.right >= 8 && r.right <= 32 && r.bottom >= 8 && r.bottom <= 40 && r.h >= 44, '右下角、≥44px：' + JSON.stringify(r));
  await frame.click('#newBtn');
  await frame.waitForSelector('#postDlg:not([hidden])');
  assert.deepEqual(await page.evaluate(() => window.__chrome.at(-1)), ['fbpost', true], '進入新增發文：收起外殼頂欄');
  await frame.click('#dlgClose');
  await frame.waitForSelector('#postDlg', { state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.__chrome.at(-1)), ['fbpost', false], '關閉：還原');
  assert.deepEqual(errors, []);
  await page.close();
  const wide = await openFb({ open: false, width: 1100, noWide: true });
  assert.equal(await wide.frame.$eval('#newBtn', (e) => getComputedStyle(e).position), 'static', '電腦版維持原位');
  await wide.page.close();
});

test('外掛側邊欄：游標停在預覽區、貼文內容區或兩者中間，滾輪都捲得動整頁（沒東西可捲的區塊不攔）', async () => {
  const { page, frame, errors } = await openFb({ side: true });
  await page.setViewportSize({ width: 370, height: 640 });
  const top = () => frame.$eval('.post-body', (e) => e.scrollTop);
  for (const sel of ['#cvWrap', '#frameRow', '#msg', '#msgLbl']) {
    await frame.$eval('.post-body', (body, s) => { body.scrollTop = 0; body.scrollTop = document.querySelector(s).getBoundingClientRect().top - body.getBoundingClientRect().top - 40; }, sel);
    const max = await frame.$eval(".post-body", (e) => e.scrollHeight - e.clientHeight); const before = await top(), b = await frame.locator(sel).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 20));
    const down = before < max / 2;   // 已經靠近底部就往上滾
    await page.mouse.wheel(0, down ? 100 : -100);
    await page.waitForTimeout(300);
    assert.ok(down ? await top() > before : await top() < before, `${sel} 上滾輪要能捲整頁（停在 ${before}／最多 ${max}）`);
  }
  assert.deepEqual(errors, []);
  await page.close();
});
