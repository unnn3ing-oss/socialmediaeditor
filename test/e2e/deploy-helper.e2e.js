// 部署小幫手：在真的瀏覽器裡按按鈕跑完整流程（更新 → 部署），用暫存的真 git 與假的部署指令。
// 抓過的錯：工作回應的 ok 欄位蓋掉 HTTP 狀態（誤報「失去連線」）、紀錄行吃到 .step 卡片樣式、工作結束按鈕一直灰掉。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { createHelper, defaultRun } = require('../../scripts/deploy-helper/core.js');
const { createApp } = require('../../scripts/deploy-helper/server.js');

const sh = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (d, rel, t) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), t); };
const fakeRun = (cmd, args, o) => (cmd === 'npx' ? Promise.resolve({ code: 1, out: '' }) : defaultRun(cmd, args, o));

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser?.close(); });

test('按「更新」→ 紀錄逐行出現、不誤報斷線、紀錄行不吃卡片樣式、結束後按鈕恢復；再按「部署」→ 確認框 → 部署完成', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-e2e-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, 'origin.git'), me = path.join(base, 'me'), other = path.join(base, 'other');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, me]);
  write(me, 'README.md', 'v1\n'); write(me, 'shell/catalog.json', '{"v":1}\n'); write(me, 'wrangler.cloudflare.toml', 'name = "x"\n');
  sh(me, 'checkout', '-q', '-b', 'main'); sh(me, 'add', '-A'); sh(me, 'commit', '-q', '-m', '第一版'); sh(me, 'push', '-q', '-u', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, other]);
  write(other, 'README.md', 'v2\n'); sh(other, 'add', '-A'); sh(other, 'commit', '-q', '-m', '遠端第二版'); sh(other, 'push', '-q', 'origin', 'main');
  sh(me, 'checkout', '-q', '-b', 'claude/old');                                  // 使用者停在別的分支
  write(me, 'wrangler.cloudflare.toml', 'name = "mine"\n'); write(me, 'shell/catalog.json', '{"v":99}\n');

  const helper = createHelper({ root: me, run: fakeRun, deployCommands: [
    ['建置', process.execPath, ['-e', 'console.log("built")']],
    ['上傳', process.execPath, ['-e', 'console.log("Deployed https://toolbox-site.example.workers.dev")']]] });
  const app = createApp({ root: me, helper });
  await app.listen(0);
  t.after(() => app.server.close());

  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(app.url());
  await page.waitForFunction(() => document.querySelectorAll('#status dt').length > 3);
  assert.equal(await page.$eval('#b2', (e) => e.disabled), true, '不在 main 時不能部署');
  assert.match(await page.textContent('#why2'), /不在 main/);

  assert.equal(await page.$eval('#status .pill', (e) => getComputedStyle(e).display), 'inline-flex', '膠囊文字要能置中');
  const boxes = () => page.$$eval('.panel', (els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  const before = await boxes();

  await page.click('#b1');
  await page.waitForFunction(() => /更新完成/.test(document.getElementById('log').textContent), null, { timeout: 20000 });
  const logText = await page.textContent('#log');
  assert.doesNotMatch(logText, /失去連線/);
  assert.match(logText, /\$ git stash push/); assert.match(logText, /✓ 更新完成/);
  const head = await page.$eval('#log div.lhead', (e) => { const c = getComputedStyle(e); return { display: c.display, border: c.borderTopWidth }; });
  assert.deepEqual(head, { display: 'block', border: '0px' }, '紀錄行不能吃到 .step 卡片樣式');

  assert.equal(sh(me, 'branch', '--show-current'), 'main');
  assert.equal(fs.readFileSync(path.join(me, 'README.md'), 'utf8'), 'v2\n');
  assert.equal(fs.readFileSync(path.join(me, 'wrangler.cloudflare.toml'), 'utf8'), 'name = "mine"\n');
  await page.waitForFunction(() => !document.getElementById('b2').disabled, null, { timeout: 10000 });
  assert.equal(await page.$eval('#b1', (e) => e.disabled), false, '工作結束後按鈕要恢復');
  assert.equal(await page.$eval('#b2', (e) => e.disabled), false, '更新完才能部署');

  assert.deepEqual(await boxes(), before, '狀態與紀錄內容增減後，三區塊高度不變');

  await page.click('#b2');
  assert.equal(await page.$eval('#dlg', (d) => d.open), true);
  assert.match(await page.textContent('#dlg-body'), /遠端第二版/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'no', '預設焦點在「先不要」');
  await page.click('#no');
  assert.equal(fs.existsSync(path.join(me, 'dist')), false);
  await page.click('#b2'); await page.click('#yes');
  await page.waitForFunction(() => /部署完成/.test(document.getElementById('log').textContent), null, { timeout: 20000 });
  assert.match(await page.textContent('#log'), /✓ 部署完成：https:\/\/toolbox-site\.example\.workers\.dev/);

  await page.click('#quit');
  await page.waitForFunction(() => /已結束/.test(document.body.textContent));
  assert.deepEqual(errors, []);
});
