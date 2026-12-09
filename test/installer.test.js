const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const I = require('../shell/installer.js');

// 用 python 的 zipfile 做一個和網頁同樣「不含最上層資料夾」的 ZIP
function zipOf(files) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'snn-zip-')), 'x.zip');
  execFileSync('python3', ['-I', '-c', 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor k,v in json.loads(sys.argv[2]).items(): z.writestr(k,v)\nz.close()', out, JSON.stringify(files)]);
  return new Uint8Array(fs.readFileSync(out));
}
const FILES = { 'manifest.json': `{"name": "${I.EXT_NAME}"}`, 'bridge.js': '// b', 'icons/icon16.png': 'png' };

test('base64 和 Node 的結果相同（含大於一個分段的長度）', () => {
  const bytes = new Uint8Array(70000).map((_, i) => (i * 7) & 255);
  assert.equal(I.base64(bytes), Buffer.from(bytes).toString('base64'));
});

test('Windows .cmd：CRLF、#PS-START 之後是 PowerShell，嵌入的 ZIP 原樣保留', () => {
  const zip = zipOf(FILES);
  const { name, text } = I.build('win', zip, '0.7.0');
  assert.equal(name, 'toolbox-install.cmd');
  assert(!/[^\r]\n/.test(text), '每一行都是 CRLF');
  const ps = text.slice(text.lastIndexOf('#PS-START') + '#PS-START'.length);
  assert.match(ps, /^\r\n\$ErrorActionPreference = 'Stop'/, '.cmd 用 LastIndexOf 找到的是 PowerShell 開頭');
  assert.equal(ps.match(/FromBase64String\('([^']+)'\)/)[1], Buffer.from(zip).toString('base64'));
  assert.match(ps, /\$Docs = \[Environment\]::GetFolderPath\('MyDocuments'\)/, '放在「文件」（跟著 OneDrive 重新導向）');
  assert.match(ps, /\$Dir = Join-Path \$Docs 'toolbox-ext'/);
  assert.match(ps, /\$OldDir = Join-Path \$env:USERPROFILE 'toolbox-ext'/, '舊位置只用來提醒');
  assert(!/Remove-Item[^\r\n]*\$OldDir/.test(ps), '不刪舊位置');
  assert.match(ps, /Start-Process 'chrome\.exe' 'chrome:\/\/extensions'/);
  assert.match(text, /安裝程式 0\.7\.0/);
  assert(!/\/schedule|\/publish/.test(text), '安裝檔不碰後台');
});

test('Windows .cmd：安裝視窗（WinForms）＋開不起來時退回文字模式', () => {
  const text = I.windows('QUJD', '0.8.1');
  const cmd = text.slice(0, text.lastIndexOf('#PS-START'));
  const ps = text.slice(text.lastIndexOf('#PS-START'));
  assert.match(cmd, /powershell -NoProfile -STA /, 'WinForms 要 STA');
  assert.match(cmd, /\r\nif errorlevel 1 pause\r\nexit \/b\r\n$/, '只有文字模式（結束碼 1）才停下來');
  assert.match(ps, /Add-Type -AssemblyName System\.Windows\.Forms, System\.Drawing/);
  for (const t of ['開始安裝', '檔案已經放好了！', '打開「開發人員模式」', '按「載入未封裝項目」', '再複製一次路徑', '重新打開 Chrome 擴充功能頁', '沒辦法安裝', '複製錯誤訊息', '重試', '你的電腦還有一份舊位置的外掛']) assert(ps.includes(t), t);
  assert.match(ps, /\} catch \{\r\n    Run-Text\r\n\}/, '視窗做不出來改用文字模式');
  assert.match(ps, /function Run-Text \{[\s\S]*安裝檔完成！[\s\S]*exit 1\r\n\}/);
  assert.match(ps, /exit 0\r\n$/);
  assert(!/\$\{|`|__(ZIP|NAME|VERSION|FOLDER)__/.test(ps), '佔位字都換掉、沒有 JS 樣板殘留');
  // 去掉字串和註解後括號要成對（本機沒有 PowerShell 可以實際跑，先擋最常見的打錯）
  const stack = []; let q = null;
  for (let i = 0; i < ps.length; i++) {
    const c = ps[i];
    if (q) { if (c === q) { if (ps[i + 1] === q) i++; else q = null; } continue; }
    if (c === "'" || c === '"') q = c;
    else if (c === '#') { while (i < ps.length && ps[i] !== '\n') i++; }
    else if ('([{'.includes(c)) stack.push(c);
    else if (')]}'.includes(c)) assert.equal(stack.pop(), { ')': '(', ']': '[', '}': '{' }[c]);
  }
  assert.equal(q, null); assert.deepEqual(stack, []);
});

test('嵌入內容與版本號格式不對就不產生', () => {
  assert.throws(() => I.windows("AAA'; rm", '1.0.0'), /格式不對/);
  for (const v of ['1', 'v1.0', "1.0'; rm", '1.0.0.0.0', '']) assert.throws(() => I.mac('QQ==', v), /版本號/, v);
});

test('工具箱兩段式版號（1.00）可以產生安裝檔', () => {
  for (const v of ['1.00', '1.2.3']) {
    assert.match(I.mac('QQ==', v), new RegExp(v.replace(/\./g, '\\.')));
    assert.match(I.windows('QQ==', v), new RegExp(v.replace(/\./g, '\\.')));
  }
});

test('Mac .sh：bash 執行後放到 ~/Documents/toolbox-ext；只覆蓋自己的資料夾', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  const { name, text } = I.build('mac', zipOf(FILES), '0.7.0');
  assert.equal(name, 'toolbox-install-mac.sh');
  assert.equal(I.macCommand, 'bash ~/Downloads/toolbox-install-mac.sh');
  fs.writeFileSync(script, text);
  // 沒有 pbcopy／open（Linux）也要完成，只是提示自己複製、自己開
  const env = { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8' };
  const run = () => spawnSync('bash', [script], { env, encoding: 'utf8' });
  let r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const dir = path.join(home, 'Documents', 'toolbox-ext');
  assert(!/提醒：舊位置/.test(r.stdout), '沒有舊位置就不提醒');
  assert.equal(fs.readFileSync(path.join(dir, 'bridge.js'), 'utf8'), '// b');
  assert(fs.existsSync(path.join(dir, 'icons/icon16.png')));
  assert.match(r.stdout, /安裝檔完成/);

  // 再跑一次：自己的資料夾整批換新（舊檔案不留）
  fs.writeFileSync(path.join(dir, 'old.js'), 'x');
  r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(!fs.existsSync(path.join(dir, 'old.js')));

  // 下載助手預設影片資料夾 ytdownload：重新安裝時保留，裡面的影片不刪
  fs.mkdirSync(path.join(dir, 'ytdownload'));
  fs.writeFileSync(path.join(dir, 'ytdownload', 'a.mp4'), 'video');
  r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'ytdownload', 'a.mp4'), 'utf8'), 'video');
  assert.equal(fs.readFileSync(path.join(dir, 'bridge.js'), 'utf8'), '// b');
  // 資料夾裡只有 ytdownload（助手先建的）：照常安裝
  for (const f of fs.readdirSync(dir)) if (f !== 'ytdownload') fs.rmSync(path.join(dir, f), { recursive: true });
  r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(fs.existsSync(path.join(dir, 'bridge.js')));
  assert(fs.existsSync(path.join(dir, 'ytdownload', 'a.mp4')));

  // 同名資料夾裝的是別的東西：停下，不動任何檔案
  fs.rmSync(dir, { recursive: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep');
  r = run();
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /裡面不是這個外掛/);
  assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
});

test('Mac .sh：舊位置（~/toolbox-ext）還有外掛就提醒移除，但不刪', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const old = path.join(home, 'toolbox-ext');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'manifest.json'), `{"name": "${I.EXT_NAME}"}`);
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0').text);
  const r = spawnSync('bash', [script], { env: { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(fs.existsSync(path.join(home, 'Documents', 'toolbox-ext', 'bridge.js')));
  assert.match(r.stdout, /提醒：舊位置還有一份外掛/);
  assert(fs.existsSync(path.join(old, 'manifest.json')), '舊位置不刪');
});

// 假的 osascript：照順序回答按鈕，並記下每個對話框的圖示、訊息和按鈕
function fakeDialogs(home, answers) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(home, 'answers'), answers.join('\n') + '\n');
  fs.writeFileSync(path.join(bin, 'osascript'), [
    '#!/bin/bash',
    'cat >/dev/null',
    'shift',
    'printf \'%s\\n\' "$*" | tr \'\\n\' \'|\' >> "$HOME/dialogs"; echo >> "$HOME/dialogs"',
    'head -n1 "$HOME/answers"; sed -i 1d "$HOME/answers"',
  ].join('\n'), { mode: 0o755 });
  return { PATH: `${bin}:/usr/bin:/bin`, HOME: home, LANG: 'C.UTF-8' };
}

test('Mac .sh：有 osascript 就跳系統對話框：開始 → 完成頁可再複製／重開，最後按完成', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0').text);
  const env = fakeDialogs(home, ['開始安裝', '再複製一次路徑', '重新打開擴充功能頁', '完成']);
  const r = spawnSync('bash', [script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(fs.existsSync(path.join(home, 'Documents', 'toolbox-ext', 'bridge.js')));
  const d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.equal(d.length, 4);
  assert.match(d[0], /^note 這個安裝程式會幫你把.*Documents\/toolbox-ext.* 取消 開始安裝\|$/);
  assert.match(d[1], /檔案已經放好了！.*開發人員模式.*載入未封裝項目.*再複製一次路徑 重新打開擴充功能頁 完成/);
  assert.match(d[1], /請在 Chrome 網址列輸入 chrome:\/\/extensions/, '沒有 open（Linux）就提示自己打開');
  assert.match(d[2], /路徑沒有複製成功/, '沒有 pbcopy 複製不了就照實說');
});

test('Mac .sh：開始時按取消就什麼都不裝', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0').text);
  const r = spawnSync('bash', [script], { env: fakeDialogs(home, ['取消']), encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /已取消/);
  assert(!fs.existsSync(path.join(home, 'Documents', 'toolbox-ext')));
});

test('Mac .sh：失敗跳錯誤對話框，重試會重跑一次，關閉就結束；舊位置先跳提醒', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0').text);
  const dir = path.join(home, 'Documents', 'toolbox-ext');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep');
  let r = spawnSync('bash', [script], { env: fakeDialogs(home, ['開始安裝', '重試', '開始安裝', '關閉']), encoding: 'utf8' });
  assert.equal(r.status, 1);
  let d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.equal(d.length, 4, '開始 → 錯誤（重試）→ 開始 → 錯誤（關閉）');
  assert.match(d[1], /^stop 沒辦法安裝.*裡面不是這個外掛.* 複製錯誤訊息 關閉 重試\|$/);
  assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);

  // 舊位置還有一份：先跳提醒再到完成頁
  fs.rmSync(dir, { recursive: true });
  fs.rmSync(path.join(home, 'dialogs'));
  fs.mkdirSync(path.join(home, 'toolbox-ext'));
  fs.writeFileSync(path.join(home, 'toolbox-ext', 'manifest.json'), `{"name": "${I.EXT_NAME}"}`);
  r = spawnSync('bash', [script], { env: fakeDialogs(home, ['開始安裝', '下一步', '完成']), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.match(d[1], /^caution .*你的電腦還有一份舊位置的外掛.* 下一步\|$/);
  assert.match(d[2], /^note .*檔案已經放好了！/);
});

// ---- 一併安裝 YT 下載助手（build 的第 4 個參數：tools/ytdl/installers 產生的助手安裝檔）----
// 假的助手安裝檔：記下每次執行，印一行「==>」進度；結束碼由 FAKE_HOST_EXIT 決定，FAKE_HOST_FAIL_FIRST=1 時只有第一次失敗
const FAKE_HOST = [
  '#!/bin/bash',
  'echo run >> "$HOME/host-runs"',
  'echo "==> 假的下載引擎"',
  'n=$(wc -l < "$HOME/host-runs")',
  'if [ "${FAKE_HOST_FAIL_FIRST:-}" = 1 ] && [ "$n" -gt 1 ]; then exit 0; fi',
  'if [ "${FAKE_HOST_EXIT:-0}" != 0 ]; then echo "安裝失敗：假的原因"; exit "$FAKE_HOST_EXIT"; fi',
  'echo "安裝完成！"',
].join('\n');
const hostBytes = () => new Uint8Array(Buffer.from(FAKE_HOST, 'utf8'));

test('Windows .cmd：有給助手安裝檔就嵌進去並多一步；沒給就維持原樣', () => {
  const zip = zipOf(FILES);
  const withHost = I.build('win', zip, '0.7.0', hostBytes()).text;
  assert.equal(withHost.match(/\$HostB64 = '([^']*)'/)[1], Buffer.from(FAKE_HOST, 'utf8').toString('base64'));
  assert.match(withHost, /安裝 YT 下載助手/);
  const without = I.build('win', zip, '0.7.0').text;
  assert.equal(without.match(/\$HostB64 = '([^']*)'/)[1], '', '沒給助手安裝檔：不嵌、也不多一步');
  assert(!/__HOST__|__ZIP__|__VERSION__/.test(withHost + without), '佔位字都換掉了');
});

test('助手安裝檔內容不是 base64 就拒絕（不讓壞字元打斷安裝檔的引號）', () => {
  assert.throws(() => I.windows('QQ==', '0.7.0', "x'y"), /下載助手安裝檔內容格式不對/);
  assert.throws(() => I.mac('QQ==', '0.7.0', 'a b'), /下載助手安裝檔內容格式不對/);
});

test('Mac .sh：有助手安裝檔就在放好外掛後執行它，成功時完成頁多一行', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0', hostBytes()).text);
  const env = fakeDialogs(home, ['開始安裝', '完成']);
  const r = spawnSync('bash', [script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(fs.existsSync(path.join(home, 'Documents', 'toolbox-ext', 'bridge.js')));
  assert.equal(fs.readFileSync(path.join(home, 'host-runs'), 'utf8').trim().split('\n').length, 1, '助手安裝檔只跑一次');
  assert.match(r.stdout, /==> 安裝 YT 下載助手/);
  assert.match(r.stdout, /假的下載引擎/, '助手的輸出即時顯示');
  const d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.match(d[0], /並一併安裝 YT 下載助手/);
  assert.match(d[1], /YT 下載助手也裝好了/);
});

test('Mac .sh：助手失敗不讓整個安裝停下來；對話框可略過，外掛照常放好、結束碼 0', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0', hostBytes()).text);
  const env = { ...fakeDialogs(home, ['開始安裝', '先略過，用外掛', '完成']), FAKE_HOST_EXIT: '3' };
  const r = spawnSync('bash', [script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert(fs.existsSync(path.join(home, 'Documents', 'toolbox-ext', 'bridge.js')), '外掛已經放好');
  const d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.equal(d.length, 3, '開始 → 助手失敗（略過）→ 完成');
  assert.match(d[1], /^caution 外掛已裝好，但下載助手沒裝成功.*假的原因.*複製錯誤訊息 先略過，用外掛 只重試下載助手\|$/);
  assert.match(d[2], /（YT 下載助手沒裝）/);
});

test('Mac .sh：助手失敗後「只重試下載助手」會再跑一次助手，成功就接著完成頁', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0', hostBytes()).text);
  const env = { ...fakeDialogs(home, ['開始安裝', '只重試下載助手', '完成']), FAKE_HOST_EXIT: '3', FAKE_HOST_FAIL_FIRST: '1' };
  const r = spawnSync('bash', [script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(home, 'host-runs'), 'utf8').trim().split('\n').length, 2, '助手安裝檔跑了兩次');
  const d = fs.readFileSync(path.join(home, 'dialogs'), 'utf8').trim().split('\n');
  assert.equal(d.length, 3, '開始 → 助手失敗（重試）→ 完成');
  assert.match(d[2], /YT 下載助手也裝好了/);
});

test('Mac .sh：沒有對話框（終端機文字）時，助手失敗只印出原因，仍然結束碼 0', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snn-home-'));
  const script = path.join(home, I.FILES.mac);
  fs.writeFileSync(script, I.build('mac', zipOf(FILES), '0.7.0', hostBytes()).text);
  const env = { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', FAKE_HOST_EXIT: '3' };
  const r = spawnSync('bash', [script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /外掛已裝好，但 YT 下載助手沒裝成功/);
  assert.match(r.stdout, /假的原因/);
});

test('Windows .cmd：PowerShell 起點標記只出現在外層（指令列一次、標記行一次），嵌入助手的那段程式不能再出現', () => {
  const text = I.build('win', zipOf(FILES), '0.7.0', hostBytes()).text;
  assert.equal(text.split('#PS-START').length - 1, 2);
  const last = text.lastIndexOf('#PS-START');
  assert.match(text.slice(last), /^#PS-START\r\n\$ErrorActionPreference = 'Stop'/, '最後一個標記之後才是 PowerShell 本體');
});
