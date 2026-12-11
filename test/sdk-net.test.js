const test = require('node:test');
const assert = require('node:assert/strict');

function fakeWindow() {
  const listeners = new Set();
  const posted = [];
  return {
    posted,
    addEventListener: (t, fn) => { if (t === 'message') listeners.add(fn); },
    removeEventListener: (t, fn) => { listeners.delete(fn); },
    postMessage: (m) => { posted.push(m); },
    dispatch: (data) => { for (const fn of [...listeners]) fn({ data }); },
    count: () => listeners.size,
  };
}
function fakeTimers() {
  const t = { pending: [], cleared: 0 };
  t.set = (fn, ms) => { t.pending.push({ fn, ms }); return t.pending.length - 1; };
  t.clear = () => { t.cleared++; };
  return t;
}
function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), raw: m };
}
const jsonRes = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });

test('resolveAsset picks company, upload and public', async () => {
  const { resolveAsset } = await import('../sdk/assets.js');
  assert.deepEqual(resolveAsset({ company: 'tvbs-logo', public: 'upload' }, { company: true }), { source: 'company', key: 'tvbs-logo' });
  assert.deepEqual(resolveAsset({ company: 'tvbs-logo', public: 'upload' }, { company: false }), { source: 'upload' });
  assert.deepEqual(resolveAsset({ public: 'frame.svg' }, { company: true }), { source: 'public', path: 'frame.svg' });
  assert.equal(resolveAsset({ public: null }, { company: false }), null);
});

test('makeRequest shape', async () => {
  const { makeRequest } = await import('../sdk/bridge.js');
  assert.deepEqual(makeRequest('ping', { a: 1 }, 'n1'), { source: 'tbx-web', nonce: 'n1', op: 'ping', payload: { a: 1 } });
});

test('ext.call rejects with no_extension', async () => {
  const { createExt } = await import('../sdk/bridge.js');
  const win = fakeWindow();
  const timers = fakeTimers();
  const ext = createExt({ win, timers, nonce: () => 'n1' });
  const p = ext.call('ping', {}, { timeout: 3000 });
  assert.equal(timers.pending[0].ms, 3000);
  timers.pending[0].fn();
  await assert.rejects(p, (e) => e.code === 'no_extension' && e.message === '未偵測到外掛');
  assert.equal(win.count(), 0);
});

test('ext.call resolves matching nonce only', async () => {
  const { createExt } = await import('../sdk/bridge.js');
  const win = fakeWindow();
  const ext = createExt({ win, timers: fakeTimers(), nonce: () => 'n1' });
  const p = ext.call('ping', {});
  assert.equal(win.posted[0].nonce, 'n1');
  win.dispatch({ source: 'tbx-ext', nonce: 'other', ok: true, data: 'wrong' });
  win.dispatch({ source: 'tbx-web', nonce: 'n1', ok: true, data: 'echo' });
  win.dispatch({ source: 'tbx-ext', nonce: 'n1', ok: true, data: 'right' });
  assert.equal(await p, 'right');
});

test('ext.call rejects with code on ok:false', async () => {
  const { createExt } = await import('../sdk/bridge.js');
  const win = fakeWindow();
  const ext = createExt({ win, timers: fakeTimers(), nonce: () => 'n1' });
  const p = ext.call('x', {});
  win.dispatch({ source: 'tbx-ext', nonce: 'n1', ok: false, code: 'denied', error: '不行' });
  await assert.rejects(p, (e) => e.code === 'denied' && e.message === '不行');
});

test('ext.on：訂閱推播、只收自己工具、ready 時再訂閱、取消後不再收', async () => {
  const { createExt } = await import('../sdk/bridge.js');
  const win = fakeWindow();
  const ext = createExt({ win, timers: fakeTimers() });
  const got = [];
  const off = ext.on('ytdl', (d) => got.push(d));
  assert.deepEqual(win.posted[0], { source: 'tbx-web', type: 'subscribe' });
  win.dispatch({ source: 'tbx-ext', type: 'push', tool: 'ytdl', data: 1 });
  win.dispatch({ source: 'tbx-ext', type: 'push', tool: 'other', data: 2 });
  win.dispatch({ source: 'tbx-web', type: 'push', tool: 'ytdl', data: 3 });
  win.dispatch({ source: 'tbx-ext', type: 'ready', version: '3.0' });
  assert.deepEqual(got, [1]);
  assert.equal(win.posted.filter((m) => m.type === 'subscribe').length, 2);
  off();
  win.dispatch({ source: 'tbx-ext', type: 'push', tool: 'ytdl', data: 4 });
  assert.deepEqual(got, [1]);
});

test('api.call sends Bearer, skips expired token, saves renew', async () => {
  const { createApi } = await import('../sdk/api.js');
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push([url, init]);
    return jsonRes({ ok: true, data: { hello: 1, renew: { token: 'T2', exp: 9999999999 } } });
  };
  const storage = fakeStorage({ 'tbx.company': JSON.stringify({ token: 'T1', exp: 2000000000 }) });
  const api = createApi({ fetchFn, storage, base: 'https://x', now: () => 1_000_000_000_000 });
  const data = await api.call('/auth/status');
  assert.equal(data.hello, 1);
  assert.equal(calls[0][0], 'https://x/auth/status');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer T1');
  assert.deepEqual(JSON.parse(storage.getItem('tbx.company')), { token: 'T2', exp: 9999999999 });

  const expired = fakeStorage({ 'tbx.company': JSON.stringify({ token: 'OLD', exp: 1000 }) });
  const api2 = createApi({ fetchFn, storage: expired, base: 'https://x', now: () => 1_000_000_000_000 });
  await api2.call('/y');
  assert.equal(calls[1][1].headers.Authorization, undefined);
});

test('api.call ignores a renewal received after logout or switching accounts', async () => {
  const { createApi } = await import('../sdk/api.js');
  const exp = 2000000000;
  for (const replacement of [null, { token: 'other', exp }]) {
    const storage = fakeStorage({ 'tbx.company': JSON.stringify({ token: 'old', exp }) });
    let finish;
    const api = createApi({
      storage, base: 'https://x', now: () => 1_000_000_000_000,
      fetchFn: () => new Promise((resolve) => { finish = resolve; }),
    });
    const response = api.call('/auth/status');
    if (replacement) storage.setItem('tbx.company', JSON.stringify(replacement));
    else storage.removeItem('tbx.company');
    finish(jsonRes({ ok: true, data: { renew: { token: 'renewed-old', exp } } }));
    await response;
    assert.deepEqual(JSON.parse(storage.getItem('tbx.company')), replacement);
  }
});

test('api.call rejects with code when ok:false', async () => {
  const { createApi } = await import('../sdk/api.js');
  const api = createApi({ fetchFn: async () => jsonRes({ ok: false, code: 'unauthorized', error: '請登入' }, 401), storage: fakeStorage(), base: 'https://x' });
  await assert.rejects(api.call('/z', { method: 'POST', body: { a: 1 } }), (e) => e.code === 'unauthorized');
});

test('assets.get: public url, upload, company with fallback', async () => {
  const { createAssets } = await import('../sdk/assets.js');
  const specs = {
    frame: { public: 'frame.svg' },
    pic: { public: 'upload' },
    logo: { company: 'tvbs-logo', public: 'upload' },
  };
  let company = true;
  let fail = false;
  const api = { call: async (path) => { if (fail) throw new Error('x'); return { blob: async () => 'BLOB:' + path }; } };
  const a = createAssets({ api, getSpec: async (k) => specs[k], isCompany: () => company, base: 'https://s/tools/t/index.html', createObjectURL: (b) => 'blob:' + b });
  assert.deepEqual(await a.get('frame'), { url: 'https://s/tools/t/frame.svg' });
  assert.deepEqual(await a.get('pic'), { upload: true });
  assert.deepEqual(await a.get('logo'), { url: 'blob:BLOB:/assets/tvbs-logo' });
  fail = true;
  assert.deepEqual(await a.get('logo'), { upload: true });
  assert.equal(await a.get('nope'), null);
});

test('assets.getPublic 一律回通用版、admin() 依管理員登入', async () => {
  const { createAssets } = await import('../sdk/assets.js');
  const specs = { st: { company: 'tbao', public: 'st.webp' } };
  let admin = true;
  const api = { call: async (path) => ({ blob: async () => 'BLOB:' + path }) };
  const a = createAssets({ api, getSpec: async (k) => specs[k], isCompany: () => true, isAdmin: () => admin, base: 'https://s/tools/t/index.html', createObjectURL: (b) => 'blob:' + b });
  assert.deepEqual(await a.get('st'), { url: 'blob:BLOB:/assets/tbao' });
  assert.deepEqual(await a.getPublic('st'), { url: 'https://s/tools/t/st.webp' });
  assert.equal(a.admin(), true);
  admin = false;
  assert.equal(a.admin(), false);
  const b = createAssets({ api, getSpec: async (k) => specs[k], isCompany: () => true });
  assert.equal(b.admin(), false, '沒注入 isAdmin 時一律 false');
});

test('status standalone returns warn; with shell delegates', async () => {
  const { createStatus } = await import('../sdk/status.js');
  const alone = createStatus({ getShell: () => null });
  assert.deepEqual(alone.get('extension'), { state: 'warn', text: '請從小編工具箱開啟' });
  assert.equal(typeof alone.on(() => {}), 'function');
  const shell = { getStatus: (id) => ({ state: 'ok', text: id }), onStatus: () => () => 'off' };
  const s = createStatus({ getShell: () => shell });
  assert.deepEqual(s.get('extension'), { state: 'ok', text: 'extension' });
});

test('api.call：FormData 原樣送出（不轉 JSON、不設 content-type），回應照樣解析', async () => {
  const { createApi } = await import('../sdk/api.js');
  const calls = [];
  const api = createApi({ fetchFn: async (url, init) => { calls.push(init); return jsonRes({ ok: true, data: { id: 1 } }); }, storage: fakeStorage(), base: 'https://x' });
  const fd = new FormData();
  fd.append('page', '1');
  const data = await api.call('/fb/post', { method: 'POST', body: fd });
  assert.equal(data.id, 1);
  assert.equal(calls[0].body, fd);
  assert.equal(calls[0].headers['content-type'], undefined);
});

// ===== api.call 統一錯誤分類／逾時／重試／遙測（任務 #8）=====
const mkApi = async (fetchFn, extra = {}) => {
  const { createApi } = await import('../sdk/api.js');
  const events = [];
  const api = createApi({ fetchFn, storage: fakeStorage(), base: 'https://x', sleep: async () => {}, log: false, telemetry: (e) => events.push(e), ...extra });
  return { api, events };
};

test('classifyError：分類表', async () => {
  const { classifyError } = await import('../sdk/api.js');
  assert.equal(classifyError({ network: true }), 'network');
  assert.equal(classifyError({ timeout: true }), 'timeout');
  assert.equal(classifyError({ status: 401 }), 'auth');
  assert.equal(classifyError({ status: 403 }), 'auth');
  assert.equal(classifyError({ status: 200, code: 'unauthorized' }), 'auth');
  assert.equal(classifyError({ status: 429 }), 'rate_limit');
  assert.equal(classifyError({ status: 400 }), 'http_4xx');
  assert.equal(classifyError({ status: 200 }), 'http_4xx');
  assert.equal(classifyError({ status: 503 }), 'http_5xx');
  assert.equal(classifyError({}), 'unknown');
});

test('api.call：HTTP 錯誤帶 kind、status，code 維持原樣', async () => {
  for (const [status, code, kind] of [[401, 'unauthorized', 'auth'], [429, 'rate_limited', 'rate_limit'], [400, 'bad_request', 'http_4xx'], [500, undefined, 'http_5xx']]) {
    const { api } = await mkApi(async () => jsonRes({ ok: false, code, error: 'x' }, status), { retry: 0 });
    await assert.rejects(api.call('/z'), (e) => e.kind === kind && e.status === status && e.code === (code || `http_${status}`));
  }
});

test('api.call：GET 連不上預設重試 1 次；仍保留原 TypeError 與無 code（舊判斷相容）', async () => {
  let n = 0;
  const { api, events } = await mkApi(async () => { n++; throw new TypeError('Failed to fetch'); });
  await assert.rejects(api.call('/a'), (e) => e instanceof TypeError && e.kind === 'network' && !e.code && e.attempts === 2);
  assert.equal(n, 2);
  assert.deepEqual(events.map((e) => e.type), ['api_retry', 'api_error']);
  assert.equal(events[0].path, '/a');
});

test('api.call：GET 5xx 重試後成功；4xx 與 auth 不重試', async () => {
  let n = 0;
  const { api } = await mkApi(async () => (++n === 1 ? jsonRes({ ok: false }, 503) : jsonRes({ ok: true, data: 'ok' })));
  assert.equal(await api.call('/a'), 'ok');
  assert.equal(n, 2);
  for (const status of [400, 401, 404]) {
    n = 0;
    const r = await mkApi(async () => { n++; return jsonRes({ ok: false }, status); });
    await assert.rejects(r.api.call('/a'));
    assert.equal(n, 1);
  }
});

test('api.call：GET retry:0 可關閉；retry:2 可加次數', async () => {
  let n = 0;
  const f = async () => { n++; throw new TypeError('x'); };
  await assert.rejects((await mkApi(f)).api.call('/a', { retry: 0 }));
  assert.equal(n, 1);
  n = 0;
  await assert.rejects((await mkApi(f)).api.call('/a', { retry: 2 }));
  assert.equal(n, 3);
});

test('api.call：寫入類預設不重試，連不上／5xx／讀不出回應都是 unknown_state', async () => {
  for (const [f, cause] of [
    [async () => { throw new TypeError('Failed to fetch'); }, 'network'],
    [async () => jsonRes({ ok: false }, 502), 'http_5xx'],
    [async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } }), 'http_5xx'],
  ]) {
    let n = 0;
    const { api } = await mkApi(async (...a) => { n++; return f(...a); });
    await assert.rejects(api.call('/fb/post', { method: 'POST', body: { a: 1 } }), (e) => e.kind === 'unknown_state' && e.cause === cause);
    assert.equal(n, 1, '寫入不可自動重送');
  }
});

test('api.call：寫入帶 retry 但沒有 idempotent 時忽略；idempotent:true 才重試', async () => {
  let n = 0;
  const f = async () => { n++; throw new TypeError('x'); };
  const { api } = await mkApi(f);
  await assert.rejects(api.call('/w', { method: 'POST', body: {}, retry: 3 }));
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(api.call('/w', { method: 'POST', body: {}, retry: 2, idempotent: true }));
  assert.equal(n, 3);
});

test('api.call：寫入類後端明確拒絕（4xx）不是 unknown_state', async () => {
  const { api } = await mkApi(async () => jsonRes({ ok: false, code: 'bad_request', error: 'no' }, 400));
  await assert.rejects(api.call('/w', { method: 'POST', body: {} }), (e) => e.kind === 'http_4xx' && e.code === 'bad_request');
});

test('api.call：逾時（opt-in）→ timeout；寫入類為 unknown_state；沒設就不逾時', async () => {
  const hang = (_u, init) => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
  const g = await mkApi(hang, { retry: 0 });
  await assert.rejects(g.api.call('/slow', { timeout: 20 }), (e) => e.kind === 'timeout' && e.code === 'timeout');
  const w = await mkApi(hang);
  await assert.rejects(w.api.call('/slow', { method: 'POST', body: {}, timeout: 20 }), (e) => e.kind === 'unknown_state' && e.cause === 'timeout' && e.code === 'timeout');
  // 不理會 abort 的 fetch 也要逾時
  const d = await mkApi(() => new Promise(() => {}), { retry: 0, timeoutMs: 20 });
  await assert.rejects(d.api.call('/slow'), (e) => e.kind === 'timeout');
  const ok = await mkApi(async () => jsonRes({ ok: true, data: 1 }));
  assert.equal(await ok.api.call('/fast', { timeout: 1000 }), 1);
});

test('isUnknownState：與 fbpost 舊判斷一致並涵蓋 timeout', async () => {
  const { isUnknownState } = await import('../sdk/api.js');
  assert.equal(isUnknownState(new TypeError('x')), true);
  assert.equal(isUnknownState(null), true);
  assert.equal(isUnknownState({ code: 'bad_response' }), true);
  assert.equal(isUnknownState({ code: 'http_502' }), true);
  assert.equal(isUnknownState({ code: 'timeout', kind: 'unknown_state' }), true);
  assert.equal(isUnknownState({ code: 'bad_request', kind: 'http_4xx' }), false);
  assert.equal(isUnknownState({ code: 'unauthorized', kind: 'auth' }), false);
});

test('遙測：預設 console.warn 結構化、不含 token 與 query；hook 出錯不影響結果', async () => {
  const { createApi } = await import('../sdk/api.js');
  const logs = [];
  const api = createApi({
    fetchFn: async () => jsonRes({ ok: false, code: 'bad_request' }, 400), base: 'https://x', sleep: async () => {},
    storage: fakeStorage({ 'tbx.company': JSON.stringify({ token: 'SECRET', exp: 9_999_999_999 }) }),
    logger: { warn: (...a) => logs.push(a) }, telemetry: () => { throw new Error('hook'); },
  });
  await assert.rejects(api.call('/fetch/article?url=https://secret.example'), (e) => e.code === 'bad_request');
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], '[tbx.api]');
  assert.equal(logs[0][1].path, '/fetch/article');
  assert.equal(JSON.stringify(logs).includes('SECRET'), false);
  assert.equal(JSON.stringify(logs).includes('secret.example'), false);
});
