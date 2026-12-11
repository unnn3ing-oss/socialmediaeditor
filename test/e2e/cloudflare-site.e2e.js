// Cloudflare 單一 Worker 版整合測試：真的 Worker 程式（server/index.js）＋實際產生的 dist/（build-dist.js），同一個網域。
//   靜態資源用一個仿 ASSETS 綁定的小實作（照 dist/_headers 加標頭），API 走 /api/*；用 Playwright 開真的頁面驗證
//   路由、同網域呼叫、CSP 有沒有擋壞、安全標頭、不該公開的檔案是否 404。後端用假 D1／KV／R2，不連任何外部服務。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('../helpers/browser.js');
const { mkEnv } = require('../helpers/fake-env.js');
const bd = require('../../build-dist.js');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };

// 解析 _headers：[{ pattern, headers: [[name, value]] }]
function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else { const i = line.indexOf(':'); rules[rules.length - 1].headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
  }
  return rules;
}
const matches = (pattern, p) => (pattern.endsWith('/*') ? p.startsWith(pattern.slice(0, -1)) || p === pattern.slice(0, -2) : pattern === '/*' || pattern === p);

let dist, server, base, browser, env, apiHits;

test.before(async () => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-site-'));
  const r = bd.build({ out: dist });
  assert.deepEqual(r.problems, []);
  const rules = parseHeaders(fs.readFileSync(path.join(dist, '_headers'), 'utf8'));
  const worker = (await import('../../server/index.js')).default;
  apiHits = [];
  server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
      const request = new Request(base + req.url.slice(1), { method: req.method, headers: req.headers, body });
      if (new URL(request.url).pathname.startsWith('/api')) apiHits.push(req.method + ' ' + new URL(request.url).pathname);
      const response = await worker.fetch(request, env, { waitUntil() {} });
      const headers = {};
      response.headers.forEach((v, k) => { headers[k] = v; });
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) { res.writeHead(500); res.end(String(e && e.stack || e)); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  // 仿 Workers 的 ASSETS 綁定：只服務 dist/，依 _headers 加標頭；沒有的檔案回 404
  const assets = {
    async fetch(request) {
      const url = new URL(request.url);
      let p = decodeURIComponent(url.pathname);
      if (p === '/admin') return new Response(null, { status: 307, headers: { location: '/admin/' } });
      const rel = p.endsWith('/') ? p + 'index.html' : p;
      const file = path.resolve(dist, '.' + rel);
      if (!file.startsWith(path.resolve(dist) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('not found', { status: 404 });
      const headers = new Headers({ 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      for (const rule of rules) if (matches(rule.pattern, p) || matches(rule.pattern, rel)) for (const [k, v] of rule.headers) headers.append(k, v);
      return new Response(fs.readFileSync(file), { status: 200, headers });
    }
  };
  env = mkEnv({ SYS_STAFF_ID: 'SYS1', ALLOWED_ORIGIN: base.slice(0, -1) });
  env.ASSETS = assets;
  browser = await launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
  if (dist) fs.rmSync(dist, { recursive: true, force: true });
});

async function open(url) {
  const page = await browser.newPage();
  const problems = [];
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (e) => {
      try { (window.top.__csp = window.top.__csp || []).push(e.effectiveDirective + ' ← ' + e.blockedURI); } catch { /* 跨來源就略過 */ }
    });
  });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  await page.goto(url, { waitUntil: 'load' });
  return { page, problems };
}
const csp = (page) => page.evaluate(() => window.__csp || []);

test('首頁：靜態網站由 ASSETS 提供、/api/site/vis 同網域呼叫成功、CSP 沒有擋壞任何東西', async () => {
  apiHits.length = 0;
  const { page, problems } = await open(base);
  await page.waitForSelector('#showcase .card');
  assert.ok((await page.locator('#showcase .card').count()) > 0, '櫥窗有工具卡片');
  await page.waitForFunction(() => true);
  await page.waitForTimeout(500);
  assert.ok(apiHits.some((h) => h === 'GET /api/site/vis'), '打的是同網域 /api：' + apiHits.join(', '));
  assert.ok(!apiHits.some((h) => !h.includes('/api/')), '沒有打到沒有前綴的路徑');
  assert.deepEqual(await csp(page), [], 'CSP 違規');
  assert.deepEqual(problems, []);
  const cfg = await page.evaluate(() => import('/shell/config.js').then((m) => ({ base: m.API_BASE, dev: m.HAS_DEV_API, env: m.API_ENV })));
  assert.deepEqual(cfg, { base: '/api', dev: false, env: 'prod' });
  await page.close();
});

test('開一個工具（iframe）：載得起來、沒有 CSP 違規', async () => {
  const { page } = await open(base);
  await page.waitForSelector('#showcase .card');
  await page.locator('#showcase .card').first().click();
  await page.waitForSelector('#work iframe', { state: 'attached' });
  await page.waitForTimeout(1200);
  const frame = page.frames().find((f) => f !== page.mainFrame() && /\/tools\//.test(f.url()));
  assert.ok(frame, '工具頁 iframe 已載入：' + page.frames().map((f) => f.url()).join(' '));
  assert.deepEqual(await csp(page), [], 'CSP 違規');
  await page.close();
});

test('管理頁 /admin/：靜態頁面可開，登入走 /api/admin/login（同源 POST 不被擋）', async () => {
  const { page, problems } = await open(base + 'admin/');
  const r = await page.evaluate(async () => {
    const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }) });
    return { status: res.status, body: await res.json() };
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, false);
  assert.deepEqual(await csp(page), []);
  assert.deepEqual(problems, []);
  await page.close();
});

test('安全標頭：全站 CSP／nosniff；首頁與管理頁禁止被嵌入，工具頁與 panel.html 不禁（外掛側邊欄要嵌）', async () => {
  const get = async (p) => { const r = await fetch(base + p.slice(1)); return r.headers.get('content-security-policy') || ''; };
  const home = await get('/index.html');
  assert.match(home, /default-src 'self'/);
  assert.match(home, /frame-ancestors 'self'/);
  assert.doesNotMatch(home, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.match(await get('/admin/'), /frame-ancestors 'self'/);
  assert.doesNotMatch(await get('/tools/fbpost/index.html'), /frame-ancestors/);
  assert.doesNotMatch(await get('/panel.html'), /frame-ancestors/);
  const r = await fetch(base + 'index.html');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('permissions-policy') || '', /camera=\(\)/);
});

test('不該公開的檔案一律 404；舊的根路徑 API 在這個網站不是 API', async () => {
  for (const p of ['server/wrangler.toml', 'server/index.js', 'wrangler.cloudflare.toml', '.dev.vars', 'docs/deploy.md', 'test/helpers/fake-env.js', 'CLAUDE.md', 'AGENTS.md',
    'extension/manifest.json', 'tools/ytdl/host/main.py', 'tools/fbpost/ext.js', 'package.json', 'site/vis', 'fb/trends/site']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
  }
  for (const p of ['tools/ytdl/installers/ytdl-install-windows.cmd', 'docs/fb-text-backgrounds/extract-fb-backgrounds.js', 'shell/deploy.js']) assert.equal((await fetch(base + p)).status, 200, p);
  assert.match(await (await fetch(base + 'shell/deploy.js')).text(), /api: '\/api'/);
  assert.equal((await fetch(base + 'api/site/vis')).status, 200);
  assert.equal((await fetch(base + 'api/nope')).status, 404);
});

test('長快取：頁面載入的 JS／CSS 都來自 /_v/<雜湊>/ 且帶 immutable；HTML 與 catalog.json 不長快取；工具頁（含延遲載入的模組）沒有 404', async () => {
  const bad = [], seen = [];
  const page = await browser.newPage();
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin !== new URL(base).origin) return;
    if (r.status() >= 400 && !u.pathname.startsWith('/api/')) bad.push(r.status() + ' ' + u.pathname);
    seen.push({ p: u.pathname, status: r.status(), cc: r.headers()['cache-control'] || '', type: r.request().resourceType() });
  });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForSelector('#showcase .card');
  await page.locator('#showcase .card').first().click();
  await page.waitForSelector('#work iframe', { state: 'attached' });
  await page.waitForTimeout(1500);
  // 少數檔案是程式用「相對文件」的字串動態載入（pattern 的 app／stickers／quickfill／layout、shell/install.css），仍走原路徑、每次驗證，行為與改動前相同
  const DYNAMIC_ORIGINAL = /^\/(tools\/pattern\/(app|stickers|quickfill|layout)\.js|shell\/install\.css)$/;
  const assets = seen.filter((x) => ['script', 'stylesheet'].includes(x.type) && !DYNAMIC_ORIGINAL.test(x.p));
  assert.ok(assets.length > 5, '有載入腳本與樣式');
  for (const x of assets) {
    assert.match(x.p, /^\/_v\/[0-9a-f]{12}\//, '腳本／樣式應走副本：' + x.p);
    assert.equal(x.cc, 'public, max-age=31536000, immutable', x.p);
  }
  for (const x of seen.filter((y) => y.type === 'document' || /catalog\.json$/.test(y.p))) assert.ok(!/immutable|max-age=31536000/.test(x.cc), '不該長快取：' + x.p);
  assert.deepEqual(bad, []);
  await page.close();
});

test('長快取：design 以 new URL(…, import.meta.url) 動態載入的 design-ui.js 走 /_v/ 副本且帶 immutable、沒有 404', async () => {
  const seen = [];
  const page = await browser.newPage();
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin === new URL(base).origin && !u.pathname.startsWith('/api/')) seen.push({ p: u.pathname, status: r.status(), cc: r.headers()['cache-control'] || '' });
  });
  await page.goto(base + 'tools/design/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.designReady === '1', null, { timeout: 15000 });
  const ui = seen.filter((x) => /design-ui\.js$/.test(x.p));
  assert.equal(ui.length, 1, 'design-ui.js 只載入一次');
  assert.match(ui[0].p, /^\/_v\/[0-9a-f]{12}\/tools\/design\/design-ui\.js$/);
  assert.equal(ui[0].status, 200);
  assert.equal(ui[0].cc, 'public, max-age=31536000, immutable');
  assert.ok(!seen.some((x) => x.p === '/tools/design/design-ui.js'), '不該再走原路徑');
  await page.close();
});

test('長快取：fbpost 的延遲載入模組（compose／rdboard 等）走副本、沒有 404', async () => {
  const bad = [], mods = new Set();
  const page = await browser.newPage();
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin !== new URL(base).origin || u.pathname.startsWith('/api/')) return;
    if (r.status() >= 400) bad.push(r.status() + ' ' + u.pathname);
    if (/\/tools\/fbpost\/.*\.js$/.test(u.pathname)) mods.add(u.pathname);
  });
  await page.goto(base + 'tools/fbpost/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  assert.ok(mods.size > 0, 'fbpost 載入了自己的模組');
  for (const m of mods) assert.match(m, /^\/_v\/[0-9a-f]{12}\/tools\/fbpost\//, m);
  assert.deepEqual(bad, []);
  await page.close();
});
