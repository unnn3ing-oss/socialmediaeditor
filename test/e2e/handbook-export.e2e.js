// 文件匯出（Phase 6）：預覽、實際下載並開啟 DOCX、實際產生 PDF、介面上的備份與還原演練
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { mkEnv } = require('../helpers/fake-env.js');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const API = 'https://toolbox-api.19jpz-3.workers.dev';
let srv, browser, worker;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); worker = (await import('../../server/index.js')).default; });
test.after(async () => { await browser.close(); await srv.close(); });

async function backend() {
  const env = mkEnv({ FAIL_DELAY_MS: '0', SYS_STAFF_ID: 'SYS1' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 3600);
  const send = async (p, body, token = admin, method) => (await worker.fetch(new Request('https://api.test' + p, { method: method || (body ? 'POST' : 'GET'), headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  const login = async (id, code) => { const r = (await send('/auth', { staffId: id, code, newPassword: 'password-1' }, '')).data; return { token: r.token, exp: r.exp }; };
  const staff = async (id, perms) => {
    await send('/admin/staff-groups', { name: '組' + id, perms });
    const group = (await send('/admin/staff')).data.groups.find((g) => g.name === '組' + id).id;
    return login(id, (await send('/admin/staff', { id, name: '員' + id, group })).data.setup.code);
  };
  await send('/admin/staff');
  const sys = await login('SYS1', (await send('/admin/staff/SYS1/reset', null, admin, 'POST')).data.setup.code);
  return { env, sys, ed: await staff('ED1', ['hb_read', 'hb_edit']), pub: await staff('PB1', ['hb_read', 'hb_publish']) };
}

const errors = [];
async function open(be, who, viewport = { width: 1440, height: 660 }) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((c) => localStorage.setItem('tbx.company', JSON.stringify(c)), who);
  await page.route(API + '/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const res = await worker.fetch(new Request(req.url().replace(API, 'https://api.test'), { method: req.method(), headers: { ...req.headers(), origin: 'https://unnn3ing-oss.github.io' }, body: req.postDataBuffer() || undefined }), be.env, { waitUntil() {} });
    return route.fulfill({ status: res.status, headers: { ...cors, 'content-type': 'application/json' }, body: Buffer.from(await res.arrayBuffer()) });
  });
  await page.goto(srv.url + 'admin/#hb');
  await page.locator('#hbRoot h2', { hasText: '工作手冊' }).waitFor();
  await page.locator('#hbRoot [data-view="content"]').waitFor();
  return page;
}
const click = (page, name) => page.locator('#hbRoot button:visible', { hasText: new RegExp(`^${name}$`) }).first().click();
const saved = (page) => page.locator('#hbSaveState', { hasText: '已儲存草稿' }).waitFor();
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);



// 中文下載檔名在 C 語系的無頭瀏覽器會變成「download」
process.env.LANG = process.env.LC_ALL = 'C.UTF-8';
const OUT = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'hbx-'));
const hasOffice = (() => { try { execFileSync('which', ['soffice']); execFileSync('which', ['pdftotext']); return true; } catch { return false; } })();
const pdfText = (file) => execFileSync('pdftotext', ['-layout', file, '-']).toString();
const long = Array.from({ length: 80 }, (_, i) => [`第 ${i + 1} 列`, '示例值']);

async function seed(be) {
  const send = async (who, p, body) => (await worker.fetch(new Request('https://api.test/handbook/admin/' + p, { method: 'POST', headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json' }, body: JSON.stringify(body) }), be.env, { waitUntil() {} })).json();
  const article = { id: 'x1', cat: '工作流程', nav: '', title: '匯出示例文章', aliases: [], owner: '示例', review: '2026-12-01', audience: '早班', work: '現行', done: '已驗證', blocks: [
    { id: 'b1', type: 'anim', title: '動畫教學', steps: [{ id: 's1', title: '選擇粉專', note: '在示例畫面選粉專。', image: 'demo:post-a', kind: 'none', box: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 } }] },
    { id: 'b2', type: 'table', title: '長表格', rows: [['項目', '值'], ...long] },
    { id: 'b3', type: 'text', title: '舊的做法', text: '以前的示例內容', off: { reason: '示例原因', date: '2026-11-01', replace: '動畫教學' } },
  ] };
  const s = await send(be.sys, 'draft', { id: 'x1', rev: 0, article, rules: {} });
  assert.equal(s.ok, true, JSON.stringify(s));
  const p = await send(be.sys, 'publish', { id: 'x1', rev: s.data.rev });
  assert.equal(p.ok, true, JSON.stringify(p));
}
async function download(page, name) {
  const [d] = await Promise.all([page.waitForEvent('download'), click(page, name)]);
  const file = path.join(OUT, d.suggestedFilename());
  await d.saveAs(file);
  return file;
}

test('匯出：預覽跟著選項變；DOCX 打得開；PDF 有內容、頁碼與表頭', async () => {
  const be = await backend();
  await seed(be);
  const page = await open(be, be.pub, { width: 1280, height: 700 });
  await click(page, '文件匯出');
  const paper = page.locator('.hb-paper').first();
  await paper.locator('h2', { hasText: '匯出示例文章' }).waitFor();
  assert.equal(await page.locator('#hbRoot [data-fmt="JSON"]').count(), 0, '備份只給系統管理者');
  assert.doesNotMatch(await paper.innerText(), /以前的示例內容/);
  await page.locator('#hbRoot label', { hasText: '包含已停用的做法' }).locator('input').check();
  await paper.locator('text=以前的示例內容').waitFor();
  await page.waitForFunction(() => { const i = document.querySelector('.hb-paper img'); return i && i.naturalWidth > 0; });
  await shot(page, 'hb-export-1280');
  assert.doesNotMatch(await page.locator('#hbRoot').innerText(), /null|undefined/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);

  const docx = await download(page, '下載 DOCX');
  assert.match(path.basename(docx), /^工作手冊_v1_.*\.docx$/);
  if (hasOffice) {
    execFileSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', OUT, docx], { stdio: 'ignore' });
    const text = pdfText(docx.replace(/docx$/, 'pdf'));
    for (const s of ['目錄', '匯出示例文章', '步驟 1：選擇粉專', '第 80 列', '［已停用］舊的做法']) assert.ok(text.includes(s), 'DOCX 缺 ' + s);
    assert.ok(text.split('\f').length > 2 && text.split('項目').length > 2, '長表格跨頁重複表頭');
  }

  await page.locator('#hbRoot [data-fmt="PDF"]').click();
  await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await click(page, '列印／存成 PDF');
  await page.waitForFunction(() => window.__printed);
  const pdf = path.join(OUT, 'handbook-print.pdf');
  await page.pdf({ path: pdf, preferCSSPageSize: true });
  const text = pdfText(pdf);
  for (const s of ['匯出示例文章', '步驟 1：選擇粉專', '第 80 列', '以前的示例內容']) assert.ok(text.includes(s), 'PDF 缺 ' + s);
  assert.doesNotMatch(text, /工具設定|公司模式/, '只印內容，不印管理頁');
  const pages = text.split('\f').filter((p) => p.trim());
  assert.ok(pages.length > 1);
  assert.match(pages[1].trim(), /\b2$/, '頁碼');
  assert.match(pages[1], /項目/, '表頭跨頁重複');
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.locator('#hbPrint').count(), 0);
  await page.close();
  assert.deepEqual(errors, []);
});

test('備份與還原演練：系統管理者下載備份，還原到空手冊後內容一致', async () => {
  const src = await backend();
  await seed(src);
  const page = await open(src, src.sys, { width: 1280, height: 700 });
  await click(page, '文件匯出');
  await page.locator('#hbRoot [data-fmt="JSON"]').click();
  const zip = await download(page, '下載完整備份');
  assert.match(path.basename(zip), /^工作手冊備份_.*\.zip$/);
  assert.equal(await page.locator('#hbRestore').count(), 0, '手冊有內容時不提供還原');
  await page.close();

  const dst = await backend();
  const other = await open(dst, dst.sys, { width: 1280, height: 700 });
  await click(other, '文件匯出');
  await other.locator('#hbRoot [data-fmt="JSON"]').click();
  await other.setInputFiles('#hbRestore', { name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('壞掉的檔') });
  await other.locator('#hbMsg', { hasText: '損壞' }).waitFor();
  await other.setInputFiles('#hbRestore', zip);
  await other.click('#tbxCfYes');
  await other.locator('#hbMsg', { hasText: '已還原' }).waitFor();
  await click(other, '內容管理');
  await other.locator('#hbRoot tbody tr', { hasText: '匯出示例文章' }).waitFor();
  await other.close();
  assert.deepEqual(errors, []);
});
