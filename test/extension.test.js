// 外掛核心：固定 ID、橋接、背景路由（chrome.* 一律 stub）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const url = (rel) => 'file://' + path.join(ROOT, rel) + '?t=' + Math.random();
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/core/manifest.base.json'), 'utf8'));
const SITE = 'https://unnn3ing-oss.github.io';

function setGlobal(name, value) { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); }
function delGlobal(...names) { for (const n of names) delete globalThis[n]; }

test('固定 ID：由 key 算出的 ID 等於 EXT_ID，且為 32 個 a-p 字元', async () => {
  const { extensionIdFromKey, EXT_ID } = await import(url('extension/core/id.js'));
  assert.match(EXT_ID, /^[a-p]{32}$/);
  assert.equal(extensionIdFromKey(base.key), EXT_ID);
  assert.ok(fs.readFileSync(path.join(ROOT, 'docs/extension-id.md'), 'utf8').includes(EXT_ID));
});

test('manifest.base：欄位齊全且不含私鑰', () => {
  assert.equal(base.manifest_version, 3);
  assert.equal(base.name, '小編工具箱');
  assert.equal(base.background.service_worker, 'core/background.js');
  assert.deepEqual(base.content_scripts[0].js, ['core/bridge.js']);
  assert.equal(base.content_scripts[0].all_frames, true);
  assert.equal(base.side_panel.default_path, 'core/sidepanel.html');
  for (const s of [16, 32, 48, 128]) {
    assert.ok(fs.existsSync(path.join(ROOT, 'extension', base.icons[s])), `icon-${s}.png`);
  }
  assert.ok(!JSON.stringify(base).includes('PRIVATE KEY'));
});

test('build() 後 extension/manifest.json 的 key 與 base 相同', async () => {
  const { build } = require('../build.js');
  const r = await build(ROOT, { write: false });
  assert.deepEqual(r.errors, []);
  assert.equal(JSON.parse(r.outputs['extension/manifest.json']).key, base.key);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8')).key, base.key);
});

// ---- bridge ----
function setupBridge() {
  const listeners = [];
  const posted = [];
  const win = {
    addEventListener: (t, fn) => { if (t === 'message') listeners.push(fn); },
    postMessage: (data, origin) => posted.push({ data, origin }),
  };
  const sent = [];
  let respond = (msg, cb) => cb({ ok: true, data: { echo: msg.op } });
  setGlobal('window', win);
  setGlobal('location', { origin: SITE });
  setGlobal('chrome', {
    runtime: {
      id: 'self',
      lastError: null,
      getManifest: () => ({ version: '1.00' }),
      sendMessage: (msg, cb) => { sent.push(msg); respond(msg, cb); },
    },
  });
  return { win, listeners, posted, sent, setRespond: (f) => { respond = f; } };
}

test('bridge：只接受 source=tbx-web 且來自同一個 window 的訊息', async () => {
  const h = setupBridge();
  try {
    await import(url('extension/core/bridge.js'));
    assert.equal(h.listeners.length, 1);
    const fire = (ev) => h.listeners[0](ev);
    const good = { source: 'tbx-web', nonce: 'n1', op: 'ping', payload: {} };
    fire({ source: {}, origin: SITE, data: good });                       // 來自其他 window
    fire({ source: h.win, origin: SITE, data: { ...good, source: 'x' } }); // source 錯
    fire({ source: h.win, origin: 'https://evil.example', data: good });   // origin 錯
    fire({ source: h.win, origin: SITE, data: { ...good, nonce: 5 } });    // 沒有 nonce
    assert.equal(h.sent.length, 0);
    fire({ source: h.win, origin: SITE, data: good });
    assert.deepEqual(h.sent, [{ op: 'ping', payload: {} }]);
  } finally { delGlobal('window', 'location', 'chrome'); }
});

test('bridge：回覆帶原 nonce 貼回', async () => {
  const h = setupBridge();
  try {
    await import(url('extension/core/bridge.js'));
    h.listeners[0]({ source: h.win, origin: SITE, data: { source: 'tbx-web', nonce: 'abc', op: 'ping' } });
    const reply = h.posted.find((p) => p.data.nonce === 'abc');
    assert.ok(reply);
    assert.equal(reply.data.source, 'tbx-ext');
    assert.equal(reply.data.ok, true);
    assert.equal(reply.origin, SITE);
  } finally { delGlobal('window', 'location', 'chrome'); }
});

test('bridge：背景出錯時回 ok:false 並帶 nonce', async () => {
  const h = setupBridge();
  try {
    await import(url('extension/core/bridge.js'));
    h.setRespond((msg, cb) => { chrome.runtime.lastError = { message: 'boom' }; cb(undefined); });
    h.listeners[0]({ source: h.win, origin: SITE, data: { source: 'tbx-web', nonce: 'z', op: 'ping' } });
    const reply = h.posted.find((p) => p.data.nonce === 'z');
    assert.equal(reply.data.ok, false);
    assert.equal(reply.data.source, 'tbx-ext');
  } finally { delGlobal('window', 'location', 'chrome'); }
});

// ---- background ----
function setupBackground() {
  const state = { onMessage: null, panelBehavior: null };
  const noop = () => {};
  setGlobal('self', globalThis);   // updater.js 是給瀏覽器用的，用 self 掛全域
  setGlobal('chrome', {
    runtime: {
      id: 'self',
      getManifest: () => ({ version: '1.0', version_name: '1.00', name: '小編工具箱' }),
      onMessage: { addListener: (fn) => { state.onMessage = fn; } },
      onConnect: { addListener: (fn) => { state.onConnect = fn; } },
      onInstalled: { addListener: noop },
      onStartup: { addListener: noop },
    },
    sidePanel: { setPanelBehavior: (o) => { state.panelBehavior = o; return Promise.resolve(); } },
    alarms: { get: (n, cb) => cb(undefined), create: noop, onAlarm: { addListener: noop } },
    action: { setBadgeText: () => Promise.resolve(), setBadgeBackgroundColor: () => Promise.resolve() },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  });
  return state;
}

test('background：ping 回版本 1.00；點圖示開側邊欄', async () => {
  const st = setupBackground();
  try {
    const bg = await import(url('extension/core/background.js'));
    assert.deepEqual(await bg.handle({ op: 'ping' }), { ok: true, data: { version: '1.00' } });
    assert.deepEqual(st.panelBehavior, { openPanelOnActionClick: true });
    assert.equal(typeof st.onMessage, 'function');
  } finally { delGlobal('chrome', 'self'); }
});

test('background：未知 op 回 unknown_op', async () => {
  setupBackground();
  try {
    const bg = await import(url('extension/core/background.js'));
    const r = await bg.handle({ op: 'nope.nothing' });
    assert.deepEqual(r, { ok: false, code: 'unknown_op', error: '外掛不支援這個動作' });
    assert.equal((await bg.handle({})).code, 'unknown_op');
    assert.equal((await bg.handle({ op: 'toString' })).code, 'unknown_op');
  } finally { delGlobal('chrome', 'self'); }
});

test('background：只接受自己的內容腳本；onMessage 回傳非同步結果', async () => {
  const st = setupBackground();
  try {
    await import(url('extension/core/background.js'));
    assert.equal(st.onMessage({ op: 'ping' }, { id: 'other' }, () => {}), false);
    const got = await new Promise((resolve) => {
      const keep = st.onMessage({ op: 'ping' }, { id: 'self' }, resolve);
      assert.equal(keep, true);
    });
    assert.equal(got.ok, true);
  } finally { delGlobal('chrome', 'self'); }
});

test('bridge：subscribe 後才開推播 port，背景推來的轉成 type=push；外掛失效時回 ok:false', async () => {
  const h = setupBridge();
  const ports = [];
  chrome.runtime.connect = ({ name }) => {
    const port = { name, msg: [], disc: [], onMessage: { addListener: (f) => port.msg.push(f) }, onDisconnect: { addListener: (f) => port.disc.push(f) }, disconnect() {} };
    ports.push(port);
    return port;
  };
  try {
    await import(url('extension/core/bridge.js') + '&push');
    assert.equal(ports.length, 0);
    const fire = (data) => h.listeners[0]({ source: h.win, origin: SITE, data });
    fire({ source: 'tbx-web', type: 'subscribe' });
    assert.equal(ports.length, 1);
    assert.equal(ports[0].name, 'tbx-push');
    ports[0].msg[0]({ tool: 'ytdl', data: { n: 1 } });
    assert.deepEqual(h.posted.at(-1).data, { source: 'tbx-ext', type: 'push', tool: 'ytdl', data: { n: 1 } });
    delete chrome.runtime.id;   // 外掛重新載入：這份內容腳本失效
    fire({ source: 'tbx-web', nonce: 'q', op: 'ping' });
    assert.equal(h.posted.find((p) => p.data.nonce === 'q').data.ok, false);
    assert.equal(h.sent.length, 0);
  } finally { delGlobal('window', 'location', 'chrome'); }
});

test('background：工具 init(ctx) 的 push 只送到 tbx-push port；onSubscribe 在新連線時送快照；別的 port 斷開', async () => {
  const st = setupBackground();
  try {
    const bg = await import(url('extension/core/background.js') + '&push');
    const mk = (name, id) => {
      const p = { name, sender: { id }, posted: [], closed: false, onDisconnect: { addListener() {} } };
      p.postMessage = (m) => p.posted.push(m);
      p.disconnect = () => { p.closed = true; };
      return p;
    };
    const other = mk('other', 'self');
    st.onConnect(other);
    assert.equal(other.closed, true);
    const evil = mk('tbx-push', 'evil');
    st.onConnect(evil);
    assert.equal(evil.closed, true);
    const good = mk('tbx-push', 'self');
    st.onConnect(good);
    // ytdl 的 onSubscribe：新連線先送連線狀態快照
    assert.equal(good.posted[0].tool, 'ytdl');
    assert.equal(good.posted[0].data.type, 'status');
    bg.push('ytdl', { a: 1 });
    assert.deepEqual(good.posted.at(-1), { tool: 'ytdl', data: { a: 1 } });
    assert.deepEqual(evil.posted, []);
    assert.deepEqual(other.posted, []);
  } finally { delGlobal('chrome', 'self'); }
});

test('v2 側邊欄：可讀網站（嵌入發文頁共用公司憑證）；panel.html 認得的外掛來源等於固定 ID', async () => {
  assert.ok(base.host_permissions.includes(`${SITE}/*`));
  const { EXT_ID } = await import(url('extension/core/id.js'));
  const { EXT_ORIGIN } = await import(url('shell/config.js'));
  assert.equal(EXT_ORIGIN, `chrome-extension://${EXT_ID}`);
  const html = fs.readFileSync(path.join(ROOT, 'extension/core/sidepanel.html'), 'utf8');
  assert.match(html, /id="tabPost"/);
  assert.match(html, /id="tabInfo"/);
  assert.ok(!/digi-social-post|queen_session|Rundown/i.test(html + fs.readFileSync(path.join(ROOT, 'extension/core/sidepanel.js'), 'utf8')), '不含網新後台功能');
  const cl = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/changelog.json'), 'utf8'));
  assert.ok(cl[base.version], 'changelog 有這一版');
});

test('側邊欄預設嵌入 Cloudflare 新站，tbx-site=github 可退回；「開啟網頁版」開新站（3.92）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'extension/core/sidepanel.js'), 'utf8');
  assert.match(src, /cloudflare: 'https:\/\/toolbox-site\.19jpz-3\.workers\.dev\/'/);
  assert.match(src, /getItem\('tbx-site'\) === 'github' \? 'github' : 'cloudflare'/, '預設 cloudflare，只有明確設 github 才退回');
  assert.match(src, /catch \(e\) \{ return 'cloudflare'; \}/, '讀不到 localStorage 也用新站');
  assert.match(src, /chrome\.tabs\.create\(\{ url: SITES\.cloudflare \}\)/);
});
