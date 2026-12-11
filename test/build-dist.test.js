// 網站發布包（build-dist.js）：白名單、自檢、CSP 與 _headers
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bd = require('../build-dist.js');

const ROOT = path.join(__dirname, '..');
const files = bd.listPublished();
const set = new Set(files);

test('白名單：不含後端、文件、測試、外掛與設定檔', () => {
  for (const f of files) {
    assert.ok(!/^(server|test|test-results|extension|node_modules|\.github|\.git)\//.test(f), '不該發布：' + f);
    assert.ok(!/(^|\/)(wrangler\.toml|CLAUDE\.md|AGENTS\.md|package\.json|schema\.sql)$/.test(f), '不該發布：' + f);
    assert.ok(!/\.(md|py|map)$/.test(f), '不該發布：' + f);
  }
  assert.ok(!files.some((f) => /^tools\/[^/]+\/(ext\/|ext\.js$)/.test(f) && !f.startsWith('tools/ytdl/ext/lib/')), '外掛專用檔不發布（只有下載助手的共用模組 ext/lib 例外）');
  assert.ok(!files.some((f) => f.startsWith('tools/ytdl/host/') || f.startsWith('tools/ytdl/tests/')), '下載助手原始碼不發布');
});

test('白名單：網站要用的檔案都在，含下載安裝檔與字型', () => {
  for (const f of ['index.html', 'panel.html', 'shell/main.js', 'shell/catalog.json', 'sdk/api.js', 'ui/tokens.css', 'admin/index.html',
    'tools/ytdl/installers/ytdl-install-windows.cmd', 'tools/ytdl/installers/ytdl-install-mac.zip', 'tools/ytdl/installers/ytdl-install-mac.sh',
    'tools/design/fonts/cactus-classical-serif.woff2']) assert.ok(set.has(f), '漏發：' + f);
});

test('每個發布的 HTML 引用的本機腳本、樣式、圖示都在發布包裡', () => {
  const missing = [];
  for (const f of files.filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of html.matchAll(/<(?:script|link|img)\b[^>]*?\s(?:src|href)="([^"]+)"/gi)) {
      const ref = m[1];
      if (/^(https?:|data:|blob:|#|mailto:|\/\/)/.test(ref)) continue;
      const clean = ref.split(/[?#]/)[0];
      if (!clean) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), clean));
      if (clean.endsWith('/')) continue;
      if (!set.has(target)) missing.push(`${f} → ${ref}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('發布的 HTML／JS／CSS 之間的相對 import、src、href、url() 都在發布包裡（避免漏發）', () => {
  const missing = [];
  for (const f of files.filter((x) => /\.(js|mjs|html|css)$/.test(x))) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const refs = [...t.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
    if (f.endsWith('.html')) refs.push(...[...t.matchAll(/\s(?:src|href)="(\.{1,2}\/[^"?#]+)/g)].map((m) => m[1]));
    for (const r of refs) {
      const clean = r.split(/[?#]/)[0];
      if (clean.endsWith('/')) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), clean));
      if (!set.has(target)) missing.push(`${f} → ${r}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('例外放行：下載助手共用模組與管理頁抓取的擷取腳本；其餘 docs、ext 仍不發布', () => {
  assert.ok(set.has('tools/ytdl/ext/lib/queue.js') && set.has('tools/ytdl/ext/lib/urls.js') && set.has('tools/ytdl/ext/lib/format.js'));
  assert.ok(set.has('docs/fb-text-backgrounds/extract-fb-backgrounds.js'));
  assert.ok(!files.some((f) => f.startsWith('docs/') && f !== 'docs/fb-text-backgrounds/extract-fb-backgrounds.js'));
  assert.ok(!set.has('tools/ytdl/ext/index.js'), '外掛入口不發布');
  assert.deepEqual(bd.auditDist(['docs/fb-text-backgrounds/extract-fb-backgrounds.js'], () => ''), []);
  assert.ok(bd.auditDist(['docs/other.md'], () => '').length > 0);
});

test('自檢：真實 repo 的發布包沒有問題', () => {
  const r = bd.build();
  assert.deepEqual(r.problems, []);
  assert.ok(r.files.includes('_headers') && r.files.includes('.assetsignore'));
});

test('自檢：會擋下設定檔、密鑰檔、後端資料夾與寫死的密鑰', () => {
  const read = (f) => ({ 'a.js': "const SESSION_SECRET = 'abcdefgh1234';", 'k.html': '-----BEGIN PRIVATE KEY-----', 't.js': 'EAA' + 'x'.repeat(90) }[f] || 'ok');
  const bad = ['wrangler.toml', 'tools/x/.dev.vars', '.env.local', 'server/index.js', 'docs/a.md', 'tools/a/x.pem', 'a.js', 'k.html', 't.js', 'shell/schema.sql'];
  const problems = bd.auditDist(bad, read);
  for (const f of bad) assert.ok(problems.some((p) => p.includes(f)), '沒擋到：' + f);
  assert.deepEqual(bd.auditDist(['index.html', 'shell/main.js'], () => 'const x = 1;'), []);
});

test('CSP：腳本不允許 unsafe-inline／unsafe-eval，行內腳本用 sha256，擋掉 object 與外來 base', () => {
  const csp = bd.buildCsp();
  const dir = (n) => (csp.split('; ').find((x) => x.startsWith(n + ' ')) || '').split(' ').slice(1);
  const script = dir('script-src');
  assert.ok(!script.includes("'unsafe-inline'") && !script.includes("'unsafe-eval'"));
  assert.ok(script.includes("'self'"));
  const hashes = script.filter((x) => x.startsWith("'sha256-"));
  assert.ok(hashes.length >= 2, 'fbpost 與 ytdl 各有一段行內腳本');
  assert.deepEqual(dir('object-src'), ["'none'"]);
  assert.deepEqual(dir('base-uri'), ["'self'"]);
  assert.ok(dir('font-src').includes('blob:'), '公司字型以 blob: 載入');
  assert.ok(dir('connect-src').includes("'self'"));
  assert.ok(!dir('connect-src').includes('*') && !dir('connect-src').includes('https:'));
  // dist 的 API 同網域：不再放行獨立的 toolbox-api，只剩 'self' 與圖片代理
  assert.ok(!dir('connect-src').some((x) => /toolbox-api/.test(x)), 'dist 版不連獨立後端');
  assert.ok(bd.buildCsp({ legacyApi: true }).includes('https://toolbox-api.19jpz-3.workers.dev'), 'GitHub 版（e2e 用）仍連獨立後端');
});

test('CSP：每個有行內腳本的 HTML，其雜湊都在 script-src', () => {
  const csp = bd.buildCsp();
  for (const f of files.filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const h of bd.inlineScriptHashes([html])) assert.ok(csp.includes(h), f + ' 的行內腳本雜湊不在 CSP');
  }
  assert.ok(bd.inlineScriptHashes([fs.readFileSync(path.join(ROOT, 'tools/fbpost/index.html'), 'utf8')]).length >= 1, 'fbpost 有行內腳本');
});

test('inlineScriptHashes：只算沒有 src 的行內腳本，空的不算，結果固定排序', () => {
  const h = bd.inlineScriptHashes(['<script>var a=1</script><script src="x.js"></script><script> </script><script type="module">import "./a.js"</script>']);
  assert.equal(h.length, 2);
  assert.deepEqual(h, [...h].sort());
  assert.ok(h.every((x) => /^'sha256-[A-Za-z0-9+/=]+'$/.test(x)));
});

test('_headers：全站標頭與 CSP，只有首頁與管理頁禁止被嵌入（外掛側邊欄要嵌工具頁與 panel.html）', () => {
  const h = bd.buildHeaders('default-src \'self\'');
  assert.match(h, /^\/\*\n {2}X-Content-Type-Options: nosniff\n/m);
  assert.match(h, /Content-Security-Policy: default-src 'self'/);
  for (const p of ['/', '/index.html', '/admin', '/admin/*']) assert.match(h, new RegExp('^' + p.replace(/[/*]/g, '\\$&') + '\\n {2}Content-Security-Policy: frame-ancestors \'self\'', 'm'), p);
  assert.ok(!/^\/(panel\.html|tools)/m.test(h), '工具頁與 panel.html 不能加 frame-ancestors');
  assert.ok(h.split('\n').filter((l) => l && !l.startsWith('#') && !l.startsWith(' ')).length <= 100, '規則數不超過 Cloudflare 的 100 條');
});

test('.gitignore 與 .assetsignore 擋掉本機密鑰檔', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n');
  for (const x of ['.dev.vars', '.env', 'dist/']) assert.ok(gi.includes(x), '.gitignore 缺 ' + x);
  assert.match(bd.ASSETSIGNORE, /\.dev\.vars/);
  assert.match(bd.ASSETSIGNORE, /\.env/);
});

test('dist 的 shell/deploy.js：API 同網域 /api、沒有測試後端；來源檔維持 GitHub 版預設值不動', () => {
  assert.match(bd.DIST_DEPLOY, /api: '\/api'/);
  assert.match(bd.DIST_DEPLOY, /apiDev: ''/);
  const src = fs.readFileSync(path.join(ROOT, 'shell/deploy.js'), 'utf8');
  assert.match(src, /api: 'https:\/\/toolbox-api\.19jpz-3\.workers\.dev'/);
  assert.match(src, /apiDev: 'https:\/\/toolbox-api-dev\.19jpz-3\.workers\.dev'/);
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tbx-dist-'));
  try {
    const r = bd.build({ out });
    assert.deepEqual(r.problems, []);
    assert.equal(fs.readFileSync(path.join(out, 'shell/deploy.js'), 'utf8'), bd.DIST_DEPLOY);
    assert.ok(fs.existsSync(path.join(out, '_headers')) && fs.existsSync(path.join(out, 'index.html')));
    assert.ok(!fs.existsSync(path.join(out, 'server')) && !fs.existsSync(path.join(out, 'wrangler.toml')));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
