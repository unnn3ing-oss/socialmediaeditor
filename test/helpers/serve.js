// 測試用靜態伺服器：把 repo 當成網站根目錄提供，給 Playwright e2e 用。
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

// 驗證 Cloudflare 發布包用（預設都不開，行為與以前完全相同）：
//   TBX_DIST_ONLY=1        只提供 build-dist.js 白名單內的檔案（加上 test/fixtures），其他回 404，找出漏發的檔案
//   TBX_CSP=report|enforce  對網站頁面（不含 /test/）加上 build-dist.js 產生的 CSP；report 只回報不擋，違規寫進 TBX_CSP_LOG
let dist = null, cspValue = null;
if (process.env.TBX_DIST_ONLY === '1' || process.env.TBX_CSP) {
  const bd = require('../../build-dist.js');
  if (process.env.TBX_DIST_ONLY === '1') dist = new Set(bd.listPublished());
  if (process.env.TBX_CSP) cspValue = bd.buildCsp({ legacyApi: true });   // e2e 服務的是 repo 原始檔（GitHub 版 deploy.js），API 在另一個網域
}

function serve(root, port = 0) {
  const base = path.resolve(root);
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && req.url === '/__csp') {
        let body = '';
        for await (const c of req) body += c;
        if (process.env.TBX_CSP_LOG) await fs.appendFile(process.env.TBX_CSP_LOG, body.replace(/\s+/g, ' ') + '\n');
        res.writeHead(204); res.end(); return;
      }
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(base, '.' + rel);
      if (file !== base && !file.startsWith(base + path.sep)) throw new Error('outside root');
      if (dist && !rel.startsWith('/test/') && !dist.has(rel.slice(1))) throw new Error('not in dist');
      const body = await fs.readFile(file);
      const headers = { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' };
      if (cspValue && file.endsWith('.html') && !rel.startsWith('/test/')) {
        if (process.env.TBX_CSP === 'enforce') headers['content-security-policy'] = cspValue + '; report-uri /__csp';
        else headers['content-security-policy-report-only'] = cspValue + '; report-uri /__csp';
      }
      res.writeHead(200, headers);
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      resolve({ url, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

module.exports = { serve };
