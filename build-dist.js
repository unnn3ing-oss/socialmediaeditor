#!/usr/bin/env node
// 網站發布包：只把「網站會用到」的檔案白名單複製到 dist/，並產生 _headers（CSP 與安全標頭）、.assetsignore。
//   目的：Cloudflare 靜態資源是公開的，資源目錄絕不能是 repo 根目錄（會連 server/、docs/、test/、wrangler.toml 一起公開）。
//   用法：node build-dist.js [--out dist]      寫出 dist/ 並自檢，有問題就以非 0 結束（部署前一定要先過）
//         node build-dist.js --check            只在記憶體檢查白名單與 CSP，不寫檔
//   CSP 的依據與驗證見 docs/handoff/2026-12-11-cloudflare-worker-security.md
//   長快取：把 JS／CSS／字型／圖片原封不動再複製一份到 dist/_v/<內容雜湊>/（路徑結構相同，相對 import 與 url() 照常運作），
//   HTML 內的 <script src>／<link rel=stylesheet href> 改指向這份副本，_headers 對 /_v/* 設 immutable；HTML 與原路徑檔案維持 Cloudflare 預設（每次驗證）。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;

// ---- 白名單 ----
const TOP_FILES = ['index.html', 'panel.html', 'favicon.svg', 'legal.css', 'manifest.webmanifest'];
const TOP_DIRS = ['shell', 'ui', 'sdk', 'admin', 'privacy', 'data-deletion', 'assets-public', 'icons', 'tools'];
// 一般資料夾裡不發布的檔案（Node 測試用的 package.json、文件、原始碼對照）
const SKIP_FILE = /(^package\.json$|\.md$|\.map$|\.py$|\.ini$|\.tpl$|\.gitattributes$)/;
// tools/ 底下只發布瀏覽器會載入的副檔名；外掛專用（ext、ext.js）、下載助手原始碼（host、tests、installer-templates）不發布
const TOOL_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff2']);
const TOOL_SKIP_DIRS = new Set(['ext', 'host', 'tests', 'installer-templates', '_template', 'node_modules', '__pycache__']);
// 網站提供下載的安裝檔（tools/ytdl/index.html 的下載按鈕與 shell/install.js 引用）：明確放行
const DOWNLOAD_DIRS = new Set(['tools/ytdl/installers']);
// 例外一：下載助手網頁端與外掛共用的模組（tools/ytdl/web、app.js 會 import ../ext/lib/*），其餘 ext 仍不發布
const SHARED_PREFIXES = ['tools/ytdl/ext/lib/'];
// 例外二：網頁會自己抓取的單一檔案（admin/admin.js 的「複製擷取腳本」fetch('../docs/fb-text-backgrounds/…')），docs 其他檔案不發布
const EXTRA_FILES = ['docs/fb-text-backgrounds/extract-fb-backgrounds.js'];
const DOWNLOAD_EXT = new Set(['.cmd', '.sh', '.zip']);

// ---- 自檢：dist 裡出現這些就失敗 ----
const FORBIDDEN_TOP = new Set(['server', 'test', 'test-results', 'docs', 'extension', 'node_modules', '.git', '.github', '.claude', '.wrangler']);
const FORBIDDEN_NAME = /^(wrangler(\..+)?\.(toml|json|jsonc)|\.dev\.vars.*|\.env.*|.*\.pem|.*\.key|schema\.sql|.*\.gen\.js\.map|CLAUDE\.md|AGENTS\.md)$/;
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, '私鑰'],
  [/\bEAA[A-Za-z0-9]{80,}/, '疑似 Facebook 權杖'],
  [/\b(ADMIN_PASSWORD|SESSION_SECRET|FB_USER_TOKEN|FB_APP_SECRET)\s*[:=]\s*['"][^'"\s]{8,}['"]/, '疑似寫死的密鑰']
];

// Cloudflare 單一 Worker 版的部署設定：網站與 API 同網域，API 掛在 /api；沒有測試後端。覆蓋 dist/shell/deploy.js（來源檔是 GitHub Pages 版的預設值）
const DIST_DEPLOY_PATH = 'shell/deploy.js';
const DIST_DEPLOY = [
  '// 由 build-dist.js 產生（Cloudflare 單一 Worker 版），請勿手動修改',
  "export const DEPLOY = { site: '/', api: '/api', apiDev: '', release: '/release' };",
  ''
].join('\n');

// ---- 安裝與更新用的發布檔（dist/release/）----
// 外掛、安裝頁與下載助手更新都從這裡取檔，不再連 GitHub。latest.json 列清單，檔案本體以 git blob SHA 命名（blob/<sha>，沒有副檔名，
// 不會被當成網頁或腳本執行），用戶端下載後用同一個 SHA 驗證。
const RELEASE_DIR = 'release';
const RELEASE_TEXT = /\.(js|html|css|json|md|svg|txt|py)$/i;   // 文字檔一律 LF：在 Windows 部署也算出相同的雜湊
const RELEASE_SETS = {
  extension: { dir: 'extension', keep: () => true, lf: true },
  host: { dir: 'tools/ytdl/host', keep: (p) => /^[A-Za-z0-9_]+\.py$/.test(p), lf: true },
  installers: { dir: 'tools/ytdl/installers', keep: (p) => DOWNLOAD_EXT.has(path.extname(p).toLowerCase()), lf: false }   // .cmd 要保留 CRLF
};
const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// 回傳 Map：dist 內的路徑 → 內容
function buildRelease(root = ROOT) {
  const out = new Map();
  const lists = {};
  for (const [name, set] of Object.entries(RELEASE_SETS)) {
    const found = [];
    const base = path.join(root, set.dir);
    if (fs.existsSync(base)) walk(base, (rel) => { if (!rel.split('/').some((p) => p.startsWith('.')) && set.keep(rel)) found.push(rel); });
    lists[name] = found.sort().map((rel) => {
      let buf = fs.readFileSync(path.join(base, rel));
      if (set.lf && RELEASE_TEXT.test(rel)) buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'));
      const sha = blobSha(buf);
      out.set(`${RELEASE_DIR}/blob/${sha}`, buf);
      return { path: rel, sha, size: buf.length };
    });
  }
  const id = crypto.createHash('sha1').update(JSON.stringify(lists)).digest('hex');
  out.set(`${RELEASE_DIR}/latest.json`, Buffer.from(JSON.stringify({ id, ...lists })));
  return out;
}

// ---- 長快取副本（dist/_v/<雜湊>/）----
// 只放「瀏覽器直接載入的靜態資源」；HTML 不放（否則 /_v/…/admin/index.html 會繞過 /admin/* 的 frame-ancestors），下載用安裝檔不放。
// 唯一的 HTML 例外：shell/install.html 是 SVG 圖示片段，shell/install.js 以 new URL('install.html', import.meta.url) 抓取，會落在副本目錄下。
const MIRROR_DIR = '_v';
const MIRROR_EXT = new Set(['.js', '.mjs', '.css', '.woff2', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico']);
const MIRROR_EXTRA = new Set(['shell/install.html']);
const MIRROR_SKIP = (f) => DOWNLOAD_DIRS.has(f.split('/').slice(0, -1).join('/')) || EXTRA_FILES.includes(f);
const MIRROR_CACHE = 'public, max-age=31536000, immutable';

const posix = (p) => p.split(path.sep).join('/');

function walk(dir, visit, rel = '') {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + ent.name : ent.name;
    if (ent.isDirectory()) walk(path.join(dir, ent.name), visit, r);
    else if (ent.isFile()) visit(r);
  }
}

// 要發布的檔案（相對 repo 根目錄、以 / 分隔）
function listPublished(root = ROOT) {
  const out = [];
  for (const f of [...TOP_FILES, ...EXTRA_FILES]) if (fs.existsSync(path.join(root, f))) out.push(f);
  for (const d of TOP_DIRS) {
    const base = path.join(root, d);
    if (!fs.existsSync(base)) continue;
    walk(base, (rel) => {
      const full = d + '/' + rel;
      const parts = full.split('/');
      const name = parts[parts.length - 1];
      const ext = path.extname(name).toLowerCase();
      if (d === 'tools') {
        const shared = SHARED_PREFIXES.some((x) => full.startsWith(x));
        if (!shared && parts.slice(1, -1).some((p) => TOOL_SKIP_DIRS.has(p))) return;
        if (name === 'ext.js') return;
        const dir = parts.slice(0, -1).join('/');
        if (DOWNLOAD_DIRS.has(dir)) { if (DOWNLOAD_EXT.has(ext)) out.push(full); return; }
        if (SKIP_FILE.test(name) || !TOOL_EXT.has(ext)) return;
      } else if (SKIP_FILE.test(name)) return;
      out.push(full);
    });
  }
  return out.sort();
}

// 回傳問題清單（空陣列＝通過）。files＝dist 內的相對路徑；read(file)＝讀文字內容（只掃文字檔）
function auditDist(files, read) {
  const problems = [];
  for (const f of files) {
    const parts = f.split('/');
    if (FORBIDDEN_TOP.has(parts[0]) && !EXTRA_FILES.includes(f)) problems.push(`不該發布的資料夾：${f}`);
    if (parts.some((p) => FORBIDDEN_NAME.test(p))) problems.push(`不該發布的檔案：${f}`);
    if (/\.(html|css|js|mjs|json|svg|txt|cmd|sh)$/i.test(f)) {
      const text = read(f);
      if (text == null) continue;
      for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) problems.push(`${f} 含${what}`);
    }
  }
  return problems;
}

// 哪些發布檔案要放進長快取副本
function mirrorList(files) {
  return files.filter((f) => !MIRROR_SKIP(f) && (MIRROR_EXTRA.has(f) || MIRROR_EXT.has(path.extname(f).toLowerCase())));
}

// 副本目錄的版本＝所有副本檔案（路徑＋內容）的雜湊；任何一個檔案變動版本就變，沒變動就固定不變（可重現）
// getBuf(f)＝dist 實際會輸出的內容（Buffer）
function mirrorVersion(list, getBuf) {
  const h = crypto.createHash('sha256');
  for (const f of [...list].sort()) h.update(f + '\0' + crypto.createHash('sha256').update(getBuf(f)).digest('hex') + '\n');
  return h.digest('hex').slice(0, 12);
}

// 把 HTML 的 <script src>、<link rel=stylesheet|modulepreload href> 的本機相對路徑指向副本；順便去掉手寫的 ?v=…（雜湊已在路徑裡）
// 只動這兩種標籤的這兩個屬性，行內 <script> 內容完全不碰（CSP 的 sha256 不受影響）；不在副本裡的目標原樣保留
function rewriteHtml(html, htmlPath, version, mirrorSet) {
  const fix = (tag, attr) => tag.replace(new RegExp('(\\s' + attr + '\\s*=\\s*)(["\'])([^"\']*)\\2', 'i'), (all, pre, q, ref) => {
    if (!ref || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(ref)) return all;   // 網址、絕對路徑、錨點都不動
    const clean = ref.split(/[?#]/)[0];
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(htmlPath), clean));
    if (!mirrorSet.has(target)) return all;
    const rel = path.posix.relative(path.posix.dirname(htmlPath), MIRROR_DIR + '/' + version + '/' + target);
    return pre + q + rel + q;
  });
  return html
    .replace(/<script\b[^>]*>/gi, (tag) => fix(tag, 'src'))
    .replace(/<link\b[^>]*>/gi, (tag) => (/\srel\s*=\s*["']?[^"'>]*\b(stylesheet|modulepreload)\b/i.test(tag) ? fix(tag, 'href') : tag));
}

// 模組預載：<script type="module"> 的入口會一層一層往下找 import，瀏覽器每層都要等上一層下載完才知道下一層是誰（慢網路下
// 一個工具的 JS 會排成 5 層才開始打第一個 API）。這裡沿著入口的靜態 import（import … from、export … from）把整張圖找出來，
// 在 <head> 加 <link rel="modulepreload">，讓瀏覽器一開始就同時下載。只改發布包（dist）的 HTML，原始檔不動。
//   不跟 import()（動態載入是刻意晚載）、不跟帶 ?查詢 的指定（預載網址對不上就白抓）、只預載副本裡有的檔案。
const IMPORT_RE = /(?:^|[\n;}])\s*(?:import\s+(?:[^'"()]*?\s+from\s+)?|export\s+[^'"()]*?\s+from\s+)(['"])(\.{1,2}\/[^'"?#]+)\1/g;
const PRELOAD_MAX = 60;
function moduleGraph(entry, read, mirrorSet) {
  const seen = new Set([entry]), order = [];
  for (let i = 0, queue = [entry]; i < queue.length; i++) {
    const text = read(queue[i]);
    if (text == null) continue;
    for (const m of text.matchAll(IMPORT_RE)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(queue[i]), m[2]));
      if (seen.has(target) || !mirrorSet.has(target) || !/\.m?js$/.test(target)) continue;
      seen.add(target); order.push(target); queue.push(target);
    }
  }
  return order.slice(0, PRELOAD_MAX);
}
// html：已經過 rewriteHtml 的內容；來源 HTML 的 module 入口從 srcHtml 找（rewriteHtml 已把路徑改到副本，不好解析）
function addModulePreloads(html, srcHtml, htmlPath, version, mirrorSet, read) {
  const dir = path.posix.dirname(htmlPath);
  const entries = [...srcHtml.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0])
    .filter((tag) => /\stype\s*=\s*["']?module\b/i.test(tag))
    .map((tag) => /\ssrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1])
    .filter((src) => src && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(src))
    .map((src) => path.posix.normalize(path.posix.join(dir, src.split(/[?#]/)[0])))
    .filter((f) => mirrorSet.has(f));
  const files = [...new Set(entries.flatMap((entry) => moduleGraph(entry, read, mirrorSet)))].filter((f) => !entries.includes(f));
  if (!files.length || !/<\/head>/i.test(html)) return html;
  const links = files.map((f) => `<link rel="modulepreload" href="${path.posix.relative(dir, MIRROR_DIR + '/' + version + '/' + f)}">`).join('\n');
  return html.replace(/<\/head>/i, links + '\n</head>');
}

// 字型樣式表延後載入：只處理 FONT_DEFER_PAGES 裡的頁面。<head> 的 Google Fonts <link> 會擋 script 執行與首次繪製，
// 改成同位置放一支 defer 腳本（ui/fontload.js），由它動態插入同一個樣式表。
//   為什麼不是每一頁：畫布類工具（設計、拼貼、浮水印…）畫字前用 document.fonts.load，樣式表還沒到時會畫成備用字型，
//   要逐一確認才能加進來；數據報表只有一般文字，字型晚到只是換字。
const FONT_DEFER_PAGES = new Set(['tools/fbreports/index.html']);
const FONT_LINK_RE = /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*\bhref\s*=\s*["'](https:\/\/fonts\.googleapis\.com\/css2[^"']*)["'][^>]*>\n?/i;
function deferFonts(html, htmlPath, version, mirrorSet) {
  const script = 'ui/fontload.js';
  if (!FONT_DEFER_PAGES.has(htmlPath) || !mirrorSet.has(script)) return html;
  const m = FONT_LINK_RE.exec(html);
  if (!m) return html;
  const src = path.posix.relative(path.posix.dirname(htmlPath), MIRROR_DIR + '/' + version + '/' + script);
  const href = m[1].replace(/&amp;/g, '&').replace(/&/g, '&amp;');
  return html.replace(m[0], `<script src="${src}" data-href="${href}" defer></script>\n`);
}

// ---- CSP ----
// 行內 <script>（沒有 src）逐一算 sha256 放進 script-src，不用 'unsafe-inline'
function inlineScriptHashes(htmls) {
  const set = new Set();
  const re = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const html of htmls) {
    for (const m of html.matchAll(re)) {
      if (!m[2].trim()) continue;
      set.add("'sha256-" + crypto.createHash('sha256').update(m[2], 'utf8').digest('base64') + "'");
    }
  }
  return [...set].sort();
}

// legacyApi＝true：連 deploy.js 預設值（GitHub Pages 版，API 在另一個 Worker）；預設（dist 用）API 同網域，只有 'self'
function apiOrigins(root = ROOT, legacyApi = false) {
  const origins = new Set(["'self'"]);
  if (legacyApi) {
    const dep = fs.readFileSync(path.join(root, DIST_DEPLOY_PATH), 'utf8');
    const prod = /\bapi:\s*'(https?:[^']+)'/.exec(dep);
    if (prod) origins.add(new URL(prod[1]).origin);
    const release = /\brelease:\s*'(https?:[^']+)'/.exec(dep);   // GitHub 版的安裝頁跨網域向新站取發布檔
    if (release) origins.add(new URL(release[1]).origin);
  }
  // 目前寫在 tools/linepush/tool.js 的圖片代理
  const lp = fs.readFileSync(path.join(root, 'tools/linepush/tool.js'), 'utf8');
  const proxy = /IMAGE_PROXY\s*=\s*'([^']+)'/.exec(lp);
  if (proxy) origins.add(new URL(proxy[1]).origin);
  return [...origins];
}

function buildCsp({ root = ROOT, scriptHashes = null, legacyApi = false } = {}) {
  const hashes = scriptHashes || inlineScriptHashes(listPublished(root).filter((f) => f.endsWith('.html')).map((f) => fs.readFileSync(path.join(root, f), 'utf8')));
  const d = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...hashes],
    // 行內 <style> 與 style="" 屬性很多（見 docs），先允許；腳本不允許 unsafe-inline
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:', 'blob:'],   // blob:＝公司字型下載後以 FontFace 載入（ui/compose/assets.js）
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'media-src': ["'self'", 'blob:', 'https:'],
    'connect-src': apiOrigins(root, legacyApi),
    'frame-src': ["'self'"],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"]
  };
  return Object.entries(d).map(([k, v]) => k + ' ' + v.join(' ')).join('; ');
}

function buildHeaders(csp) {
  return [
    '# 由 build-dist.js 產生，請勿手動修改',
    '# 只套用在靜態檔；Worker 程式回應的標頭要在 Worker 裡設（Cloudflare 文件：_headers 不套用到 Worker 產生的回應）',
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    '  Content-Security-Policy: ' + csp,
    '',
    '# 外掛側邊欄會把工具頁與 panel.html 嵌進 chrome-extension://，所以只限制「首頁與管理頁」不能被別人嵌入',
    '/',
    '  Content-Security-Policy: frame-ancestors \'self\'',
    '/index.html',
    '  Content-Security-Policy: frame-ancestors \'self\'',
    '/admin',
    '  Content-Security-Policy: frame-ancestors \'self\'',
    '/admin/*',
    '  Content-Security-Policy: frame-ancestors \'self\'',
    '',
    '# 長快取副本：路徑含內容雜湊，內容永遠不變，可以快取一年。其餘檔案（含 HTML）不設 Cache-Control，沿用 Cloudflare 預設的每次驗證（ETag／304）',
    '/' + MIRROR_DIR + '/*',
    '  Cache-Control: ' + MIRROR_CACHE,
    '',
    '# 舊站（github.io）的安裝頁跨網域讀取發布檔；這些檔案本來就公開',
    '/' + RELEASE_DIR + '/*',
    '  Access-Control-Allow-Origin: *',
    ''
  ].join('\n');
}

const ASSETSIGNORE = ['.dev.vars*', '.env*', 'wrangler*.toml', 'wrangler*.json*', '*.pem', '*.key', '_worker.js', '**/node_modules', '**/.git', '**/.DS_Store', ''].join('\n');

// Cloudflare 靜態資源會把 …/index.html 307 轉到資料夾網址，每次開工具白走一趟；發布包的工具入口直接寫資料夾網址。
//   只改 dist（GitHub Pages 與本機測試仍用 index.html）；相對路徑的解析結果相同。
const CATALOG_PATH = 'shell/catalog.json';
const directoryEntries = (json) => json.replace(/("entry": "tools\/[^"?]+\/)index\.html(?=[?"])/g, '$1');

function build({ root = ROOT, out = null } = {}) {
  const files = listPublished(root);
  // dist 實際會輸出的原始內容（deploy.js 用 Cloudflare 版覆蓋）
  const raw = (f) => {
    if (f === DIST_DEPLOY_PATH) return Buffer.from(DIST_DEPLOY);
    const buf = fs.readFileSync(path.join(root, f));
    return f === CATALOG_PATH ? Buffer.from(directoryEntries(buf.toString('utf8'))) : buf;
  };
  const mirror = mirrorList(files);
  const mirrorSet = new Set(mirror);
  const version = mirrorVersion(mirror, raw);
  const mirrorPath = (f) => MIRROR_DIR + '/' + version + '/' + f;
  const readText = (f) => { try { return raw(f).toString('utf8'); } catch { return null; } };
  const htmlText = new Map(files.filter((f) => f.endsWith('.html')).map((f) => {
    const src = raw(f).toString('utf8');
    return [f, deferFonts(addModulePreloads(rewriteHtml(src, f, version, mirrorSet), src, f, version, mirrorSet, readText), f, version, mirrorSet)];
  }));
  const csp = buildCsp({ root, scriptHashes: inlineScriptHashes([...htmlText.values()]) });
  const headers = buildHeaders(csp);
  const release = buildRelease(root);
  const outFiles = [...files, ...mirror.map(mirrorPath), ...release.keys(), '_headers', '.assetsignore'];
  const mirrorOf = new Map(mirror.map((f) => [mirrorPath(f), f]));
  const content = (f) => (release.has(f) ? release.get(f) : f === '_headers' ? Buffer.from(headers) : f === '.assetsignore' ? Buffer.from(ASSETSIGNORE) : htmlText.has(f) ? Buffer.from(htmlText.get(f)) : raw(mirrorOf.get(f) || f));
  const problems = auditDist(outFiles, (f) => { try { return content(f).toString('utf8'); } catch { return null; } });
  for (const [f, buf] of release) {   // blob 沒有副檔名，上面的密鑰掃描看不到，這裡另外掃
    for (const [re, what] of SECRET_PATTERNS) if (re.test(buf.toString('utf8'))) problems.push(`${f} 含${what}`);
  }
  if (out && !problems.length) {
    fs.rmSync(out, { recursive: true, force: true });
    for (const f of outFiles) {
      const to = path.join(out, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, content(f));
    }
  }
  return { files: outFiles, csp, headers, problems, mirrorVersion: version, mirrorFiles: mirror };
}

module.exports = { RELEASE_DIR, buildRelease, DIST_DEPLOY, EXTRA_FILES, MIRROR_DIR, MIRROR_CACHE, build, mirrorList, mirrorVersion, rewriteHtml, addModulePreloads, moduleGraph, deferFonts, FONT_DEFER_PAGES, buildCsp, buildHeaders, listPublished, auditDist, inlineScriptHashes, ASSETSIGNORE };

if (require.main === module) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const oi = args.indexOf('--out');
  const out = check ? null : path.resolve(ROOT, oi >= 0 ? args[oi + 1] : 'dist');
  const r = build({ out });
  if (r.problems.length) {
    console.error('發布包檢查失敗，未寫出 dist：\n' + r.problems.map((p) => '  - ' + p).join('\n'));
    process.exit(1);
  }
  console.log(`${check ? '檢查通過' : '已寫出 ' + path.relative(ROOT, out)}：${r.files.length} 個檔案`);
}
