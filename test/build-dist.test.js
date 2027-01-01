// 網站發布包（build-dist.js）：白名單、自檢、CSP 與 _headers
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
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

test('發布檔：release/latest.json 列出外掛、下載助手、安裝檔，每個檔案在 release/blob/<git blob SHA>', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-rel-'));
  try {
    assert.deepEqual(bd.build({ out }).problems, []);
    const rel = JSON.parse(fs.readFileSync(path.join(out, 'release/latest.json'), 'utf8'));
    assert.match(rel.id, /^[0-9a-f]{40}$/);
    assert.ok(rel.extension.some((f) => f.path === 'manifest.json') && rel.extension.some((f) => f.path === 'core/updater.js'));
    assert.ok(rel.host.some((f) => f.path === 'host.py') && rel.host.every((f) => /^[A-Za-z0-9_]+\.py$/.test(f.path)));
    assert.deepEqual(rel.installers.map((f) => f.path).filter((p) => /windows\.cmd$|mac\.sh$/.test(p)).length, 2);
    for (const f of [...rel.extension, ...rel.host, ...rel.installers]) {
      const bytes = fs.readFileSync(path.join(out, 'release/blob', f.sha));
      assert.equal(crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'), f.sha, f.path);
      assert.equal(f.size, bytes.length, f.path);
    }
    assert.match(fs.readFileSync(path.join(out, '_headers'), 'utf8'), /^\/release\/\*\n {2}Access-Control-Allow-Origin: \*$/m);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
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

// ---- 長快取副本（dist/_v/<雜湊>/）----
const mirror = bd.mirrorList(files);
const mirrorSet = new Set(mirror);

test('長快取副本：只含瀏覽器直接載入的靜態資源；HTML（除 shell/install.html）與下載安裝檔不放', () => {
  assert.ok(mirror.length > 100);
  for (const f of mirror) {
    assert.ok(/\.(js|mjs|css|woff2|svg|png|jpe?g|webp|gif|ico)$/i.test(f) || f === 'shell/install.html', '不該進副本：' + f);
    assert.ok(!f.startsWith('tools/ytdl/installers/') && !f.startsWith('docs/'), '不該進副本：' + f);
  }
  // admin/index.html 若進副本，/_v/…/admin/index.html 會繞過 /admin/* 的 frame-ancestors
  assert.ok(!mirror.some((f) => f.endsWith('.html') && f !== 'shell/install.html'), 'HTML 不進副本');
  for (const f of ['shell/main.js', 'ui/tokens.css', 'sdk/api.js', 'shell/deploy.js', 'tools/design/fonts/cactus-classical-serif.woff2', 'shell/install.html']) assert.ok(mirrorSet.has(f), '副本缺：' + f);
  assert.ok(!mirrorSet.has('shell/catalog.json'), 'catalog.json 要每次驗證，不進副本');
});

test('副本版本：相同內容得到相同版本（可重現）；任何一個檔案或路徑改變，版本就變', () => {
  const buf = (f) => Buffer.from('content of ' + f);
  const v = bd.mirrorVersion(['a.js', 'b.css'], buf);
  assert.match(v, /^[0-9a-f]{12}$/);
  assert.equal(bd.mirrorVersion(['b.css', 'a.js'], buf), v, '與順序無關');
  assert.notEqual(bd.mirrorVersion(['a.js', 'b.css'], (f) => (f === 'b.css' ? Buffer.from('x') : buf(f))), v, '內容變');
  assert.notEqual(bd.mirrorVersion(['a.js', 'c.css'], buf), v, '路徑變');
  assert.notEqual(bd.mirrorVersion(['a.js'], buf), v, '少一個檔案');
  assert.equal(bd.build().mirrorVersion, bd.build().mirrorVersion, '連續兩次建置版本相同');
});

test('rewriteHtml：<script src>／stylesheet／modulepreload 指向副本並去掉 ?v=；其餘（網址、絕對路徑、icon、行內腳本、不在副本的目標）不動', () => {
  const set = new Set(['ui/a.js', 'tools/x/x.css', 'tools/x/app.js']);
  const html = [
    '<script src="../../ui/a.js?v=old"></script>',
    '<link rel="stylesheet" href=\'x.css?v=wide5\'>',
    '<script type="module" src="app.js"></script>',
    '<link rel="modulepreload" href="app.js">',
    '<link rel="icon" href="../../ui/a.js">',
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=X">',
    '<script src="/abs/a.js"></script>',
    '<script src="missing.js"></script>',
    '<script>var s = "src=\\"../../ui/a.js\\"";</script>'
  ].join('\n');
  const out = bd.rewriteHtml(html, 'tools/x/index.html', 'abc123abc123', set).split('\n');
  assert.equal(out[0], '<script src="../../_v/abc123abc123/ui/a.js"></script>');
  assert.equal(out[1], '<link rel="stylesheet" href=\'../../_v/abc123abc123/tools/x/x.css\'>');
  assert.equal(out[2], '<script type="module" src="../../_v/abc123abc123/tools/x/app.js"></script>');
  assert.equal(out[3], '<link rel="modulepreload" href="../../_v/abc123abc123/tools/x/app.js">');
  assert.deepEqual(out.slice(4), html.split('\n').slice(4));
});

test('副本自足：副本內 JS／CSS 的相對 import、url()、new URL(…, import.meta.url) 目標都在副本裡（原路徑以外沒有漏網）', () => {
  const missing = [];
  const need = (f, ref) => {
    const clean = ref.split(/[?#]/)[0];
    if (!clean || /^(data:|blob:|https?:|\/|#)/.test(clean)) return;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), clean));
    if (!mirrorSet.has(target)) missing.push(`${f} → ${ref}`);
  };
  for (const f of mirror) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (/\.(js|mjs)$/.test(f)) {
      for (const m of t.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) need(f, m[1]);
      for (const m of t.matchAll(/new URL\(\s*['"`]([^'"`]+)['"`]\s*,\s*import\.meta\.url/g)) need(f, m[1]);
      // import.meta.url 的其他用法（目標算不出來）要人工確認，不能默默漏掉
      const other = [...t.matchAll(/import\.meta\.url/g)].length - [...t.matchAll(/new URL\(\s*['"`]([^'"`]+)['"`]\s*,\s*import\.meta\.url/g)].length;
      assert.equal(other, 0, f + ' 有無法靜態判斷目標的 import.meta.url，請確認目標在副本裡後再放行');
    }
    if (f.endsWith('.css')) for (const m of t.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/g)) need(f, m[2] || m[4]);
  }
  assert.deepEqual(missing, []);
});

test('design/tool.js 以 new URL(\'design-ui.js\', import.meta.url) 載入 design-ui.js（走副本），不再用相對文件的字串路徑', () => {
  const t = fs.readFileSync(path.join(ROOT, 'tools/design/tool.js'), 'utf8');
  assert.match(t, /new URL\(\s*'design-ui\.js'\s*,\s*import\.meta\.url\s*\)/);
  assert.ok(!/\.src\s*=\s*'design-ui\.js'/.test(t), '不可退回字串相對路徑');
  assert.ok(mirrorSet.has('tools/design/design-ui.js'), 'design-ui.js 在副本裡');
  assert.match(fs.readFileSync(path.join(ROOT, 'tools/design/index.html'), 'utf8'), /<script type="module" src="tool\.js"><\/script>/, 'tool.js 以 module 載入');
});

test('建置輸出：副本與來源逐位元相同（deploy.js 除外）、HTML 引用全進副本且都存在、手寫 ?v= 消失、行內腳本與 CSP 雜湊一致', () => {
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tbx-mirror-'));
  try {
    const r = bd.build({ out });
    assert.deepEqual(r.problems, []);
    const prefix = bd.MIRROR_DIR + '/' + r.mirrorVersion + '/';
    for (const f of r.mirrorFiles) {
      const a = fs.readFileSync(path.join(out, prefix + f));
      const b = f === 'shell/deploy.js' ? Buffer.from(bd.DIST_DEPLOY) : fs.readFileSync(path.join(ROOT, f));
      assert.ok(a.equals(b), '副本與來源不同：' + f);
      assert.ok(fs.readFileSync(path.join(out, f)).equals(a), '原路徑檔案要和副本相同（沒有被改寫）：' + f);
    }
    assert.ok(!fs.readdirSync(path.join(out, bd.MIRROR_DIR)).some((d) => d !== r.mirrorVersion), '只有一個版本目錄');
    const outHtml = [];
    for (const f of files.filter((x) => x.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(out, f), 'utf8');
      outHtml.push(html);
      for (const m of html.matchAll(/<script\b[^>]*?\ssrc="([^"]+)"|<link\b[^>]*?\srel="(?:stylesheet|modulepreload)"[^>]*?\shref="([^"]+)"/gi)) {
        const ref = m[1] || m[2];
        if (/^(https?:|\/\/|\/)/.test(ref)) continue;
        assert.ok(ref.includes(prefix), `${f} 的 ${ref} 沒有指向副本`);
        assert.ok(!/\?v=/.test(ref), `${f} 的 ${ref} 還帶手寫版本`);
        assert.ok(fs.existsSync(path.join(out, path.posix.normalize(path.posix.join(path.posix.dirname(f), ref)))), `${f} 的 ${ref} 不存在`);
      }
    }
    // 行內腳本沒被動到，CSP 的雜湊包含 dist 內每一段
    for (const h of bd.inlineScriptHashes(outHtml)) assert.ok(r.csp.includes(h), '行內腳本雜湊不在 CSP：' + h);
    assert.deepEqual(bd.inlineScriptHashes(outHtml), bd.inlineScriptHashes(files.filter((x) => x.endsWith('.html')).map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'))), '行內腳本內容與來源一致');
    assert.equal(fs.readFileSync(path.join(out, '_headers'), 'utf8'), r.headers);
    // 不該憑空多出 HTML 副本，也不該有安裝檔副本
    const walked = [];
    (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? w(path.join(d, e.name)) : walked.push(path.relative(path.join(out, bd.MIRROR_DIR), path.join(d, e.name)))); })(path.join(out, bd.MIRROR_DIR));
    assert.ok(!walked.some((p) => /\.html$/.test(p) && !p.endsWith('shell/install.html')) && !walked.some((p) => /installers|\.(zip|cmd|sh)$/.test(p)));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('_headers：只有 /_v/* 設 immutable 長快取，其餘不設 Cache-Control（HTML 沿用每次驗證）；規則數仍在 100 條內', () => {
  const h = bd.buildHeaders("default-src 'self'");
  assert.match(h, /^\/_v\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
  assert.equal(bd.MIRROR_CACHE, 'public, max-age=31536000, immutable');
  assert.equal(h.split('\n').filter((l) => /^\s+Cache-Control:/.test(l)).length, 1, '整份 _headers 只有一行 Cache-Control');
  assert.ok(!/^\/(\*|index\.html|)\n(?: {2}[^\n]*\n)*? {2}Cache-Control/m.test(h), '/* 與首頁規則不能有 Cache-Control（會蓋到 /_v/* 或讓 HTML 無法驗證）');
  assert.ok(h.split('\n').filter((l) => l && !l.startsWith('#') && !l.startsWith(' ')).length <= 100);
});

test('發布包的工具入口寫資料夾網址（…/index.html 在 Cloudflare 會多一次 307 轉址）；來源檔不動', () => {
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tbx-entry-'));
  try {
    assert.deepEqual(bd.build({ out }).problems, []);
    const dist = JSON.parse(fs.readFileSync(path.join(out, 'shell/catalog.json'), 'utf8')).tools;
    const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'shell/catalog.json'), 'utf8')).tools;
    assert.equal(dist.length, src.length);
    dist.forEach((t, i) => {
      assert.match(t.entry, /^tools\/[a-z0-9-]+\/\?v=[0-9a-f]+$/);
      assert.equal(t.entry, src[i].entry.replace('index.html?', '?'));
      assert.ok(fs.existsSync(path.join(out, t.entry.split('?')[0], 'index.html')), t.entry);
    });
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
