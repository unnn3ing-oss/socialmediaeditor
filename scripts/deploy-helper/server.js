#!/usr/bin/env node
'use strict';
// 部署小幫手：只聽 127.0.0.1 的本機網頁，用按鈕做「更新程式碼到 main」與「部署到 Cloudflare」。
// 啟動：Windows 雙擊 deploy-helper.bat，Mac 雙擊 deploy-helper.command（或 node scripts/deploy-helper/server.js）。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { createHelper } = require('./core.js');

const ROOT = path.resolve(__dirname, '..', '..');
const MAX_BODY = 4096;

function readAsset() {
  // 啟動時一次讀進記憶體：更新時 git 會換檔案，不能每次請求才讀
  const html = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf8');
  let tokens = '';
  try { tokens = fs.readFileSync(path.join(ROOT, 'ui', 'tokens.css'), 'utf8'); } catch { /* 沒有就用 ui.html 內建的備用值 */ }
  return { html, tokens };
}

function createApp({ root = ROOT, helper = createHelper({ root }), token = crypto.randomBytes(16).toString('hex'), onQuit = () => {} } = {}) {
  const asset = readAsset();
  let job = null;           // { lines, done, ok, message, kind }
  let port = 0;

  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const hostOk = (req) => { const h = String(req.headers.host || ''); return h === `127.0.0.1:${port}` || h === `localhost:${port}`; };
  const readBody = (req) => new Promise((resolve) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });

  function start(kind, fn) {
    if (job && !job.done) return false;
    const j = { kind, lines: [], done: false, ok: null, message: '' };
    job = j;
    const log = (line) => { j.lines.push(String(line).slice(0, 2000)); if (j.lines.length > 5000) j.lines.splice(0, 1000); };
    Promise.resolve().then(() => fn(log)).then((r) => { j.ok = !!r.ok; j.message = r.message || ''; })
      .catch((e) => { j.ok = false; j.message = '小幫手發生未預期的錯誤：' + (e && e.message || e); })
      .finally(() => { j.done = true; });
    return true;
  }

  const handler = async (req, res) => {
    try {
      if (!hostOk(req)) return send(res, 403, { error: 'bad_host' });
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        if (url.searchParams.get('t') !== token) return send(res, 403, '連結不正確，請從啟動檔重新開啟。', 'text/plain; charset=utf-8');
        return send(res, 200, asset.html.replace('/*TOKENS*/', asset.tokens).replace('__TOKEN__', token), 'text/html; charset=utf-8');
      }
      if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not_found' });
      if (req.headers['x-token'] !== token) return send(res, 403, { error: 'bad_token' });
      if (req.method === 'POST' && req.headers.origin && !hostOk({ headers: { host: new URL(req.headers.origin).host } })) return send(res, 403, { error: 'bad_origin' });

      if (req.method === 'GET' && url.pathname === '/api/status') return send(res, 200, await helper.status());
      if (req.method === 'GET' && url.pathname === '/api/job') {
        if (!job) return send(res, 200, { lines: [], next: 0, done: true, ok: null, message: '', kind: '' });
        const from = Math.max(0, Number(url.searchParams.get('from')) || 0);
        return send(res, 200, { lines: job.lines.slice(from), next: job.lines.length, done: job.done, ok: job.ok, message: job.message, kind: job.kind });
      }
      if (req.method === 'POST' && (url.pathname === '/api/update' || url.pathname === '/api/deploy')) {
        const body = await readBody(req);
        if (body === null) return send(res, 400, { error: 'bad_request' });
        const kind = url.pathname === '/api/update' ? 'update' : 'deploy';
        const ok = start(kind, (log) => (kind === 'update' ? helper.update(log) : helper.deploy(log, { confirmSha: String(body.confirmSha || '') })));
        return send(res, ok ? 200 : 409, ok ? { started: true } : { error: 'busy', message: '上一個工作還沒結束。' });
      }
      if (req.method === 'POST' && url.pathname === '/api/quit') {
        if (job && !job.done) return send(res, 409, { error: 'busy', message: '工作還在進行，結束前請等它跑完。' });
        send(res, 200, { bye: true });
        setTimeout(onQuit, 200);
        return;
      }
      return send(res, 404, { error: 'not_found' });
    } catch (e) {
      return send(res, 500, { error: 'server_error', message: String(e && e.message || e) });
    }
  };

  const server = http.createServer(handler);
  return {
    server, token,
    listen: (p = 0) => new Promise((resolve) => server.listen(p, '127.0.0.1', () => { port = server.address().port; resolve(port); })),
    url: () => `http://127.0.0.1:${port}/?t=${token}`
  };
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* 開不起來就請使用者自己貼網址 */ }
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) { console.error('Node 版本太舊（需要 18 以上），請到 https://nodejs.org 安裝新版。'); process.exit(1); }
  if (!fs.existsSync(path.join(ROOT, '.git'))) { console.error('這個資料夾不是 git 專案：' + ROOT); process.exit(1); }
  const app = createApp({ onQuit: () => { console.log('已結束。'); process.exit(0); } });
  await app.listen(0);
  const url = app.url();
  console.log('部署小幫手已啟動（只有這台電腦連得到）。');
  console.log('專案資料夾：' + ROOT);
  console.log('如果瀏覽器沒有自動開啟，請貼這個網址：\n' + url + '\n');
  console.log('用完請在網頁按「結束小幫手」，或直接關掉這個視窗。');
  if (!process.argv.includes('--no-open')) openBrowser(url);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { createApp };
