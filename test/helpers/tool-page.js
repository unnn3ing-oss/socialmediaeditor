// 工具 e2e 共用：用「沒密碼」或「有密碼」兩種模式開工具頁。
// 公司素材一律用假圖（fakeAsset），絕不放真的公司素材。
const API_BASE = 'https://toolbox-api.19jpz-3.workers.dev';

// 單色 PNG（1×1 放大用）；color 是 [r,g,b]
function fakeAsset(color = [255, 0, 255]) {
  const zlib = require('node:zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.from([0, ...color, 255]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// 回傳 { page, frame }：frame 是工具頁（沒密碼時就是 page.mainFrame()）。
// opts.company = true 時：注入假憑證、假外殼，後端 /assets/<key> 回 opts.assets[key]（Buffer，預設洋紅假圖）。
// opts.staff＝員工編號（假裝員工編號登入）；opts.api(route) 處理 /assets 以外的後端請求（回 true＝已處理）。
// opts.delays＝{ 素材代號: 毫秒 }，模擬素材下載慢。
async function openTool(browser, srvUrl, id, { company = false, admin = false, staff = '', api = null, assets = {}, delays = {}, viewport } = {}) {
  const page = await browser.newPage(viewport ? { viewport } : {});
  const requested = [];
  await page.route(API_BASE + '/**', async (route) => {
    const m = /\/assets\/([^/?]+)/.exec(route.request().url());
    if (!m && api && api(route)) return;
    if (!m) return route.fulfill({ status: 404, body: '' });
    const key = decodeURIComponent(m[1]);
    requested.push(key);
    if (delays[key]) await new Promise((r) => setTimeout(r, delays[key]));
    if (!company) return route.fulfill({ status: 401, body: '' });
    const body = assets[key] || fakeAsset();
    return route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' }, body });
  });
  if (!company) {
    await page.goto(srvUrl + 'tools/' + id + '/index.html');
    return { page, frame: page.mainFrame(), requested };
  }
  await page.addInitScript(() => {
    try { localStorage.setItem('tbx.company', JSON.stringify({ token: 'test', exp: Math.floor(Date.now() / 1000) + 3600 })); } catch {}
  });
  await page.goto(srvUrl + 'test/fixtures/company-host.html?tool=' + encodeURIComponent(id) + (admin ? '&admin=1' : '') + (staff ? '&staff=' + encodeURIComponent(staff) : ''));
  const handle = await page.waitForSelector('iframe[name=tool]');
  const frame = await handle.contentFrame();
  await frame.waitForLoadState('load');
  return { page, frame, requested };
}

// 排程發布：先替這個班段選好值班粉專（不然一開頁就跳出必選視窗）；ids＝預設勾選的粉專（空＝不預勾）
// 班段規則同 tools/fbpost/duty.js 的 shiftOf
async function presetDuty(page, ids = []) {
  // 排程發布送出鈕的 3 秒緩衝：測試預設不等（要測緩衝的測試在 sessionStorage 放 test.sendDelay）
  await page.addInitScript(() => { try { if (!sessionStorage.getItem('test.sendDelay')) window.__tbxSendDelay = 0; } catch {} });
  await page.addInitScript((list) => {
    const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), p = (n) => String(n).padStart(2, '0');
    const key = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${m < 870 ? 'am' : 'pm'}`;
    try { if (!sessionStorage.getItem('test.noDuty')) localStorage.setItem('tbx.fbpost.duty', JSON.stringify({ shift: key, pages: list })); } catch {}
  }, ids);
}

// 排程發布：照片套版／純文字圖／純文字的標題框隱藏（在預覽上改），測試直接設值並觸發 input
function setTitle(target, value) {
  return target.locator('#title').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
}

// 排程發布：按送出並等這一則在背景送完（成功或失敗都算；清單計數 data-done 增加且沒有送出中的）
async function sendAndWait(target, btn = '#sendBtn') {
  const before = Number(await target.locator('#bgqBtn').getAttribute('data-done') || 0);
  await target.click(btn);
  await target.waitForFunction((n) => { const b = document.getElementById('bgqBtn'); return Number(b.dataset.done || 0) > n && b.dataset.active === '0'; }, before);
}

// 排程發布開新增發文：網頁版寬螢幕（滿版三欄，html.wide）新增發文常駐中欄，不用按；其他（外掛側邊欄、窄螢幕）按「＋ 新增發文」
async function openNew(page) {
  await page.waitForSelector('#fbpostApp:not([hidden])');
  if (await page.evaluate(() => document.documentElement.classList.contains('wide'))) {
    await page.waitForFunction(() => !document.documentElement.classList.contains('wide-loading') && !document.getElementById('postDlg').hidden);
    return;
  }
  await page.click('#newBtn');
}

// 關掉新增發文回列表：寬版常駐沒有 ×，什麼都不做；其他按 ×
async function closeNew(page) {
  if (await page.evaluate(() => document.documentElement.classList.contains('wide'))) return;
  await page.click('#dlgClose');
}

module.exports = { closeNew, openNew, openTool, fakeAsset, API_BASE, presetDuty, setTitle, sendAndWait };
