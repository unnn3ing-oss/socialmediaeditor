// 部署小幫手（scripts/deploy-helper）：用真的 git 在暫存資料夾重現使用者遇過的情境；部署指令換成假的，不碰 Cloudflare
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHelper, defaultRun, parsePorcelain } = require('../scripts/deploy-helper/core.js');
const { createApp } = require('../scripts/deploy-helper/server.js');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const fakeRun = (cmd, args, opts) => (cmd === 'npx' ? Promise.resolve({ code: 1, out: '' }) : defaultRun(cmd, args, opts));

// origin（bare）＋ me（使用者的電腦）＋ other（用來在 origin 的 main 上多推幾個提交）
function world(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git'), me = path.join(base, 'me'), other = path.join(base, 'other');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, me]);
  write(me, 'README.md', 'v1\n'); write(me, 'shell/catalog.json', '{"v":1}\n'); write(me, 'wrangler.cloudflare.toml', 'name = "x"\n');
  sh(me, 'checkout', '-q', '-b', 'main'); sh(me, 'add', '-A'); sh(me, 'commit', '-q', '-m', '第一版'); sh(me, 'push', '-q', '-u', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, other]);
  const advance = (file, text, msg) => { write(other, file, text); sh(other, 'add', '-A'); sh(other, 'commit', '-q', '-m', msg); sh(other, 'push', '-q', 'origin', 'main'); };
  const helper = (extra = {}) => createHelper({ root: me, run: fakeRun, ...extra });
  return { me, other, origin, advance, helper };
}

test('parsePorcelain：辨識建置產物與未解決的衝突', () => {
  const rows = parsePorcelain(' M wrangler.cloudflare.toml\nUU shell/catalog.json\n M "中文 檔.md"\n');
  assert.deepEqual(rows.map((r) => [r.file, r.generated, r.unmerged]), [['wrangler.cloudflare.toml', false, false], ['shell/catalog.json', true, true], ['中文 檔.md', false, false]]);
});

test('狀態：落後遠端幾個提交、本機設定檔列出、建置產物不算本機設定', async (t) => {
  const w = world(t);
  w.advance('README.md', 'v2\n', '第二版'); w.advance('README.md', 'v3\n', '第三版');
  write(w.me, 'wrangler.cloudflare.toml', 'name = "mine"\n'); write(w.me, 'shell/catalog.json', '{"v":99}\n');
  const s = await w.helper().status();
  assert.equal(s.branch, 'main'); assert.equal(s.behind, 2); assert.equal(s.ahead, 0); assert.equal(s.online, true);
  assert.deepEqual(s.localChanges, ['wrangler.cloudflare.toml']);
  assert.equal(s.remote.subject, '第三版');
  assert.equal(s.canDeploy, false); assert.match(s.deployReason, /落後遠端 2 個提交/);
});

test('更新：人在別的分支、本機設定檔有改、建置產物也有改 → 回到 main 最新，設定檔保留、產物還原', async (t) => {
  const w = world(t);
  sh(w.me, 'checkout', '-q', '-b', 'claude/old');
  w.advance('README.md', 'v2\n', '第二版');
  write(w.me, 'wrangler.cloudflare.toml', 'name = "mine"\n'); write(w.me, 'shell/catalog.json', '{"v":99}\n');
  const lines = [];
  const r = await w.helper().update((l) => lines.push(l));
  assert.equal(r.ok, true, r.message + '\n' + lines.join('\n'));
  assert.equal(sh(w.me, 'branch', '--show-current'), 'main');
  assert.equal(fs.readFileSync(path.join(w.me, 'README.md'), 'utf8'), 'v2\n');
  assert.equal(fs.readFileSync(path.join(w.me, 'wrangler.cloudflare.toml'), 'utf8'), 'name = "mine"\n', '本機設定檔保留');
  assert.equal(fs.readFileSync(path.join(w.me, 'shell/catalog.json'), 'utf8'), '{"v":1}\n', '建置產物還原');
  assert.equal(sh(w.me, 'stash', 'list'), '', '暫存已還原乾淨');
  assert.equal((await w.helper().status()).canDeploy, true);
});

test('更新：卡在 shell/catalog.json 合併衝突（上次 stash pop 失敗的樣子）→ 自動修復', async (t) => {
  const w = world(t);
  write(w.me, 'shell/catalog.json', '{"v":"mine"}\n'); sh(w.me, 'stash', 'push', '-q');
  w.advance('shell/catalog.json', '{"v":"theirs"}\n', '遠端改了 catalog');
  sh(w.me, 'pull', '-q', '--ff-only');
  assert.throws(() => sh(w.me, 'stash', 'pop'), /CONFLICT|conflict|could not|error/i);
  assert.match(sh(w.me, 'status', '--porcelain'), /^UU shell\/catalog\.json/m);
  const h = w.helper();
  const before = await h.status();
  assert.deepEqual(before.unmerged, ['shell/catalog.json']); assert.deepEqual(before.blockers, []); assert.equal(before.canUpdate, true);
  w.advance('README.md', 'v2\n', '又一版');
  const r = await h.update();
  assert.equal(r.ok, true, r.message);
  assert.equal(sh(w.me, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.equal(fs.readFileSync(path.join(w.me, 'README.md'), 'utf8'), 'v2\n');
});

test('更新：衝突在非建置產物檔案 → 拒絕、不動任何東西', async (t) => {
  const w = world(t);
  write(w.me, 'README.md', 'mine\n'); sh(w.me, 'stash', 'push', '-q');
  w.advance('README.md', 'theirs\n', '遠端改 README'); sh(w.me, 'pull', '-q', '--ff-only');
  assert.throws(() => sh(w.me, 'stash', 'pop'));
  const r = await w.helper().update();
  assert.equal(r.ok, false); assert.match(r.message, /README\.md/);
  assert.equal(sh(w.me, 'stash', 'list').split('\n').length, 1, '你的 stash 還在');
});

test('更新：本機 main 有自己的提交（不是單純快轉）→ 不合併，並把本機設定還原', async (t) => {
  const w = world(t);
  write(w.me, 'LOCAL.md', 'x\n'); sh(w.me, 'add', '-A'); sh(w.me, 'commit', '-q', '-m', '本機自己的提交');
  w.advance('README.md', 'v2\n', '遠端第二版');
  write(w.me, 'wrangler.cloudflare.toml', 'name = "mine"\n');
  const r = await w.helper().update();
  assert.equal(r.ok, false); assert.match(r.message, /不是單純的前後關係/);
  assert.equal(fs.readFileSync(path.join(w.me, 'wrangler.cloudflare.toml'), 'utf8'), 'name = "mine"\n', '設定檔已還原');
  assert.equal(sh(w.me, 'stash', 'list'), '');
});

test('部署：不在 main／落後／確認碼不符都拒絕；條件齊全才依序執行並抓出網址', async (t) => {
  const w = world(t);
  const calls = [];
  const cmds = [['建置', process.execPath, ['-e', 'console.log("built")']], ['上傳', process.execPath, ['-e', 'console.log("Deployed https://toolbox-site.example.workers.dev")']]];
  const h = w.helper({ deployCommands: cmds });
  const head = (await h.status()).head.sha;

  assert.equal((await h.deploy(() => {}, { confirmSha: 'deadbee' })).ok, false, '確認碼不符');
  w.advance('README.md', 'v2\n', '遠端第二版');
  assert.match((await h.deploy(() => {}, { confirmSha: head })).message, /落後遠端 1 個提交/);
  assert.equal((await h.update()).ok, true);
  sh(w.me, 'checkout', '-q', '-b', 'other-branch');
  assert.match((await h.deploy(() => {}, { confirmSha: 'x' })).message, /不在 main/);
  sh(w.me, 'checkout', '-q', 'main');

  const s = await h.status();
  const r = await h.deploy((l) => calls.push(l), { confirmSha: s.head.sha });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.url, 'https://toolbox-site.example.workers.dev');
  assert.deepEqual(calls.filter((l) => l.startsWith('▶')), ['▶ 建置', '▶ 上傳']);
});

test('部署：其中一步失敗就停下並說明；看起來沒登入時提示 wrangler login', async (t) => {
  const w = world(t);
  const h = w.helper({ deployCommands: [['建置', process.execPath, ['-e', 'console.log("ok")']], ['上傳', process.execPath, ['-e', 'console.error("You are not authenticated. Please login"); process.exit(3)']], ['不該執行', process.execPath, ['-e', 'require("fs").writeFileSync("SHOULD_NOT_EXIST","")']]] });
  const r = await h.deploy(() => {}, { confirmSha: (await h.status()).head.sha });
  assert.equal(r.ok, false); assert.match(r.message, /「上傳」失敗（結束碼 3）.*wrangler login/);
  assert.equal(fs.existsSync(path.join(w.me, 'SHOULD_NOT_EXIST')), false);
});

test('本機伺服器：沒有權杖或 Host 不對一律拒絕；有權杖可讀狀態；更新工作可輪詢到結束；同時間只跑一個工作', async (t) => {
  const w = world(t);
  const app = createApp({ root: w.me, helper: w.helper(), token: 'tok123' });
  const port = await app.listen(0);
  t.after(() => app.server.close());
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(base + '/')).status, 403, '首頁要權杖');
  assert.equal((await fetch(base + '/api/status')).status, 403);
  assert.equal((await fetch(base + '/api/status', { headers: { 'x-token': 'bad' } })).status, 403);
  const rebind = await new Promise((resolve) => { const req = require('node:http').request({ host: '127.0.0.1', port, path: '/api/status', headers: { host: 'evil.example', 'x-token': 'tok123' } }, (res) => resolve(res.statusCode)); req.end(); });
  assert.equal(rebind, 403, 'Host 不是本機（DNS rebinding）');
  const page = await fetch(base + '/?t=tok123'); const html = await page.text();
  assert.equal(page.status, 200); assert.match(html, /部署小幫手/); assert.doesNotMatch(html, /__TOKEN__/); assert.match(html, /const T = 'tok123'/);
  const H = { 'x-token': 'tok123', 'content-type': 'application/json' };
  const status = await (await fetch(base + '/api/status', { headers: H })).json();
  assert.equal(status.branch, 'main');
  w.advance('README.md', 'v2\n', '遠端第二版');
  const a = await fetch(base + '/api/update', { method: 'POST', headers: H, body: '{}' });
  assert.equal(a.status, 200);
  const b = await fetch(base + '/api/update', { method: 'POST', headers: H, body: '{}' });
  assert.equal(b.status, 409, '上一個還沒結束');
  let job;
  for (let i = 0; i < 100; i++) { job = await (await fetch(base + '/api/job?from=0', { headers: H })).json(); if (job.done) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.equal(job.done, true); assert.equal(job.ok, true, job.message); assert.match(job.message, /更新完成/);
  assert.equal(fs.readFileSync(path.join(w.me, 'README.md'), 'utf8'), 'v2\n');
});
