'use strict';
// 部署小幫手的核心：更新程式碼到 main、檢查狀態、部署。只用 Node 內建模組。
// run 由外面注入（server.js 用真的 spawn，測試可用假的），所以邏輯可以在沒有 Cloudflare 的環境測試。
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// 建置時會重新產生的檔案：本機有改動或卡在合併衝突時，直接還原成目前提交的版本即可
const GENERATED = ['shell/catalog.json', 'extension/manifest.json', 'extension/routes.gen.js', 'server/routes.gen.js'];
const GIT = ['-c', 'core.quotepath=off'];

function parsePorcelain(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let file = line.slice(3).trim();
    if (file.includes(' -> ')) file = file.split(' -> ')[1];
    file = file.replace(/^"|"$/g, '');
    rows.push({ xy, file, unmerged: /U/.test(xy) || xy === 'AA' || xy === 'DD', generated: GENERATED.includes(file) });
  }
  return rows;
}

// 真的執行指令；onLine 逐行回報輸出。Windows 的 npx 是 .cmd，要走 shell（參數都是固定值，沒有使用者輸入）。
function defaultRun(cmd, args, { cwd, onLine, timeout = 0 } = {}) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' && /^(npx|npm)$/i.test(cmd);
    let out = '', buf = '', timer = null, settled = false;
    const finish = (code) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); if (buf && onLine) onLine(buf); resolve({ code, out: out.trim(), raw: out }); };
    let child;
    const opts = { cwd, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', CI: '1' } };
    try {
      // shell 模式下 Node 不再接受參數陣列（DEP0190）：參數都是固定值，自己組成一行；含空白的加雙引號
      child = shell ? spawn([cmd, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' '), opts) : spawn(cmd, args, opts);
    }
    catch (e) { out = String(e.message); return finish(127); }
    const feed = (chunk) => {
      const text = chunk.toString('utf8');
      out += text;
      if (!onLine) return;
      buf += text;
      const parts = buf.split(/\r?\n|\r/);
      buf = parts.pop();
      for (const p of parts) if (p.trim()) onLine(p);
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => { out += String(e.message); finish(127); });
    child.on('close', (code) => finish(code === null ? 1 : code));
    if (timeout) timer = setTimeout(() => { try { child.kill(); } catch { /* 已結束 */ } out += '\n逾時'; finish(124); }, timeout);
  });
}

const short = (line) => { const [sha = '', ...rest] = String(line || '').trim().split('\t'); return sha ? { sha, subject: rest.join('\t') } : null; };

function createHelper({ root, run = defaultRun, deployCommands } = {}) {
  const git = (args, opts) => run('git', [...GIT, ...args], { cwd: root, ...opts });
  const commands = deployCommands || [
    ['建置網站與外掛產物', process.execPath, ['build.js']],
    ['產生發布包', process.execPath, ['build-dist.js']],
    ['上傳到 Cloudflare', 'npx', ['--yes', 'wrangler', 'deploy', '-c', 'wrangler.cloudflare.toml']]
  ];
  let wranglerCache = null;

  async function tools() {
    const g = await git(['--version']);
    if (wranglerCache === null) {
      const w = await run('npx', ['--no-install', 'wrangler', '--version'], { cwd: root, timeout: 25000 });
      wranglerCache = w.code === 0 ? (w.out.split('\n').pop() || 'ok') : '';
    }
    return { node: process.version, git: g.code === 0 ? g.out.replace(/^git version /, '') : '', wrangler: wranglerCache };
  }

  async function status({ fetch = true } = {}) {
    const branch = (await git(['branch', '--show-current'])).out;
    const head = short((await git(['log', '-1', '--format=%h%x09%s'])).out);
    let online = null;
    if (fetch) online = (await git(['fetch', '--quiet', 'origin', 'main'], { timeout: 40000 })).code === 0;
    const remoteRes = await git(['log', '-1', '--format=%h%x09%s', 'origin/main']);
    const remote = remoteRes.code === 0 ? short(remoteRes.out) : null;
    let ahead = 0, behind = 0;
    if (remote) {
      const c = await git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']);
      if (c.code === 0) [ahead, behind] = c.out.split(/\s+/).map(Number);
    }
    const rows = parsePorcelain((await git(['status', '--porcelain=v1', '--untracked-files=no'])).raw);
    const unmerged = rows.filter((r) => r.unmerged).map((r) => r.file);
    const blockers = rows.filter((r) => r.unmerged && !r.generated).map((r) => r.file);
    const localChanges = rows.filter((r) => !r.generated && !r.unmerged).map((r) => r.file);
    const t = await tools();
    const out = { branch, head, remote, online, ahead, behind, localChanges, unmerged, blockers, tools: t };
    out.canUpdate = !!t.git && blockers.length === 0;
    const why = deployBlock(out);
    out.canDeploy = !why;
    out.deployReason = why;
    return out;
  }

  function deployBlock(s) {
    if (!s.tools.git) return '找不到 git';
    if (s.branch !== 'main') return '目前不在 main 分支，請先按「更新」';
    if (s.unmerged.length) return '有未解決的合併衝突，請先按「修復並更新」';
    if (!s.remote) return '讀不到遠端 main，請先按「更新」';
    if (s.behind > 0) return `你落後遠端 ${s.behind} 個提交，請先按「更新」`;
    if (s.ahead > 0) return `本機 main 有 ${s.ahead} 個還沒推上遠端的提交，部署的內容會和遠端不同，請先處理`;
    return '';
  }

  // 更新程式碼到 main：還原建置產物 → 暫存本機設定 → fetch → 切到 main → 只允許快轉合併 → 還原本機設定
  async function update(log = () => {}) {
    const step = async (args, opts) => { log('$ git ' + args.join(' ')); return git(args, { onLine: log, ...opts }); };
    const rows = parsePorcelain((await git(['status', '--porcelain=v1', '--untracked-files=no'])).raw);
    const blockers = rows.filter((r) => r.unmerged && !r.generated).map((r) => r.file);
    if (blockers.length) return { ok: false, message: `有無法自動處理的合併衝突：${blockers.join('、')}。請先手動解決，或貼給 Claude。` };
    const gen = [...new Set(rows.filter((r) => r.generated).map((r) => r.file))];
    if (gen.length) {
      log('還原建置產物（部署時會重新產生）：' + gen.join('、'));
      const r = await step(['checkout', 'HEAD', '--', ...gen]);
      if (r.code !== 0) return { ok: false, message: '還原建置產物失敗，沒有做任何更動。' };
    }
    const dirty = parsePorcelain((await git(['status', '--porcelain=v1', '--untracked-files=no'])).raw).length > 0;
    let stashed = false;
    if (dirty) {
      const top = async () => (await git(['rev-parse', '-q', '--verify', 'refs/stash'])).out;
      const before = await top();
      log('暫存你的本機設定檔…');
      const r = await step(['stash', 'push', '-m', 'deploy-helper 自動暫存']);
      if (r.code !== 0) return { ok: false, message: '暫存本機設定失敗，沒有做任何更動。' };
      stashed = (await top()) !== before;
    }
    let failure = '';
    const fail = (m) => { failure = failure || m; };
    const fetched = await step(['fetch', 'origin', 'main'], { timeout: 60000 });
    if (fetched.code !== 0) fail('連不上遠端，沒有更新（請確認網路）。');
    if (!failure && (await git(['branch', '--show-current'])).out !== 'main') {
      const c = await step(['checkout', 'main']);
      if (c.code !== 0) fail('切換到 main 失敗。');
    }
    if (!failure) {
      const m = await step(['merge', '--ff-only', 'origin/main']);
      if (m.code !== 0) fail('本機 main 和遠端不是單純的前後關係（本機有自己的提交），沒有合併。請把這個畫面貼給 Claude。');
    }
    let restoreMessage = '';
    if (stashed) {
      log('還原你的本機設定檔…');
      const p = await step(['stash', 'pop']);
      if (p.code !== 0) restoreMessage = '還原本機設定檔時發生衝突：你的設定仍保存在 git stash（用 git stash list 可以看到），沒有遺失。請把這個畫面貼給 Claude。';
    }
    if (failure || restoreMessage) return { ok: false, message: [failure, restoreMessage].filter(Boolean).join(' ') };
    const head = short((await git(['log', '-1', '--format=%h%x09%s'])).out);
    return { ok: true, message: `更新完成，目前在 main 的 ${head ? head.sha : ''}${stashed ? '，本機設定檔已還原' : ''}。` };
  }

  // 部署：伺服器端再檢查一次條件，並要求確認碼＝畫面上顯示的那個提交
  async function deploy(log = () => {}, { confirmSha = '' } = {}) {
    const s = await status();
    const why = deployBlock(s);
    if (why) return { ok: false, message: why };
    if (!confirmSha || confirmSha !== (s.head && s.head.sha)) return { ok: false, message: '確認的提交和目前的不一致，請重新整理後再按一次。' };
    if (!fs.existsSync(path.join(root, 'wrangler.cloudflare.toml'))) return { ok: false, message: '找不到 wrangler.cloudflare.toml（本機設定檔）。' };
    let url = '';
    for (const [label, cmd, args] of commands) {
      log(`▶ ${label}`);
      log('$ ' + [cmd === process.execPath ? 'node' : cmd, ...args].join(' '));
      const r = await run(cmd, args, { cwd: root, onLine: (line) => { const m = /https:\/\/[^\s]+\.workers\.dev[^\s]*/.exec(line); if (m && !url) url = m[0]; log(line); } });
      if (r.code !== 0) {
        const hint = /login|authenticat|CLOUDFLARE_API_TOKEN/i.test(r.out) ? '（看起來還沒登入 Cloudflare，請在終端機執行 npx wrangler login）' : '';
        return { ok: false, message: `「${label}」失敗（結束碼 ${r.code}）${hint}，沒有部署完成。` };
      }
    }
    return { ok: true, message: '部署完成' + (url ? '：' + url : '') + '。', url };
  }

  return { status, update, deploy, GENERATED };
}

module.exports = { createHelper, parsePorcelain, defaultRun, GENERATED };
