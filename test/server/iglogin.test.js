// Instagram 登入連線（server/fb/iglogin.js）：OAuth（短效→長效→/me）、密鑰加密、每日續期、權限卡片
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

let M;
const load = async () => (M = M || (await import('../../server/fb/iglogin.js')));

// 替身 fetch：handler({ method, host, path, params }) 回 JSON 或 { http, body }
function stub(handler) {
  const calls = [], orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const params = Object.fromEntries(init.body ? new URLSearchParams(String(init.body)) : u.searchParams);
    const c = { method: init.method || 'GET', host: u.host, path: u.pathname, params };
    calls.push(c);
    const r = await handler(c);
    return new Response(JSON.stringify(r && r.body !== undefined ? r.body : r), { status: (r && r.http) || 200 });
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const mk = (path, method, body) => new Request('https://api.test' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const SECRET = 'abcdef0123456789abcdef';
async function setApp(env) {
  const { adminIgLogin } = await load();
  return adminIgLogin(mk('/admin/iglogin/app', 'POST', { appId: '12345678', secret: SECRET }), env, '/admin/iglogin/app', {});
}

test('App 設定：格式驗證、密鑰加密存放、永不回傳密鑰；授權網址參數正確', async () => {
  const { adminIgLogin, readApp, IGL_SCOPE } = await load();
  const env = mkEnv();
  assert.equal((await adminIgLogin(mk('/admin/iglogin/app', 'POST', { appId: 'x', secret: 'y' }), env, '/admin/iglogin/app', {})).status, 400);
  assert.equal((await setApp(env)).status, 200);
  assert.deepEqual(await readApp(env), { appId: '12345678', secret: SECRET });
  const raw = await env.DB.prepare("SELECT v FROM fb_settings WHERE k='ig_login_app'").first();
  assert.ok(!raw.v.includes(SECRET), '密鑰加密存放');
  const conn = await (await adminIgLogin(mk('/admin/iglogin/conn', 'GET'), env, '/admin/iglogin/conn', {})).json();
  assert.equal(conn.data.callback, 'https://api.test/ig-login/callback');
  assert.equal(conn.data.scope, IGL_SCOPE);
  assert.ok(!JSON.stringify(conn).includes(SECRET), '永不回傳密鑰');
  const au = await (await adminIgLogin(mk('/admin/iglogin/auth', 'GET'), env, '/admin/iglogin/auth', {})).json();
  const u = new URL(au.data.url);
  assert.equal(u.origin + u.pathname, 'https://www.instagram.com/oauth/authorize');
  assert.equal(u.searchParams.get('client_id'), '12345678');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://api.test/ig-login/callback');
  assert.equal(u.searchParams.get('scope'), 'instagram_business_basic,instagram_business_content_publish');
  // 沒設 App 不能產生授權網址
  const env2 = mkEnv();
  assert.equal((await adminIgLogin(mk('/admin/iglogin/auth', 'GET'), env2, '/admin/iglogin/auth', {})).status, 400);
  assert.equal(await adminIgLogin(mk('/admin/threads/auth', 'GET'), env, '/admin/threads/auth', {}), null, '不是自己的路徑回 null');
});

test('state：簽章、逾時、與 Threads 的 state 不通用', async () => {
  const { makeState, checkState } = await load();
  const T = await import('../../server/fb/threads.js');
  const env = mkEnv(), now = Date.now();
  const st = await makeState(env, now);
  assert.equal(await checkState(env, st, now), true);
  assert.equal(await checkState(env, st, now + 11 * 60000), false, '10 分鐘過期');
  assert.equal(await checkState(env, st.slice(0, -1) + (st.endsWith('0') ? '1' : '0'), now), false, '簽章被改');
  assert.equal(await checkState(env, await T.makeState(env, now), now), false, 'Threads 的 state 不能用在這裡');
});

test('OAuth 回呼：換短效（api.instagram.com）→ 長效（graph.instagram.com）→ /me 取 user_id，權杖加密存', async (t) => {
  const { handleIgLoginCallback, makeState, listAccounts, getAccount } = await load();
  const env = mkEnv();
  await setApp(env);
  const f = stub((c) => {
    if (c.host === 'api.instagram.com' && c.path === '/oauth/access_token') return { data: [{ access_token: 'SHORT', user_id: 'app-scoped-1', permissions: 'instagram_business_basic,instagram_business_content_publish' }] };
    if (c.host === 'graph.instagram.com' && c.path === '/access_token') return { access_token: 'LONG', token_type: 'bearer', expires_in: 5184000 };
    if (c.host === 'graph.instagram.com' && c.path === '/v27.0/me') return { user_id: '17841424759427268', username: 'tvbs_wealth', account_type: 'MEDIA_CREATOR' };
    throw new Error('unexpected ' + c.host + c.path);
  });
  t.after(f.restore);
  const state = await makeState(env);
  const res = await handleIgLoginCallback(new Request('https://api.test/ig-login/callback?code=CODE%23_&state=' + state), env, '/ig-login/callback');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /已連結 @tvbs_wealth/);
  const [a, b, c] = f.calls;
  assert.equal(a.method, 'POST');
  assert.deepEqual({ ...a.params }, { client_id: '12345678', client_secret: SECRET, code: 'CODE', grant_type: 'authorization_code', redirect_uri: 'https://api.test/ig-login/callback' }, '尾端 #_ 要去掉');
  assert.deepEqual({ ...b.params }, { grant_type: 'ig_exchange_token', client_secret: SECRET, access_token: 'SHORT' });
  assert.equal(c.params.access_token, 'LONG');
  assert.equal(c.params.fields, 'user_id,username,account_type');
  const list = await listAccounts(env);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, '17841424759427268', '用 /me 的 user_id（IG 專業帳號 ID），不是 app-scoped id');
  assert.equal(list[0].username, 'tvbs_wealth');
  assert.ok(!JSON.stringify(list).includes('LONG'), '清單不含權杖');
  const raw = await env.DB.prepare('SELECT token FROM igl_accounts').first();
  assert.ok(!raw.token.includes('LONG'), '權杖加密存放');
  assert.equal((await getAccount(env, '17841424759427268')).token, 'LONG');
  // 扁平格式的短效回應也收
  const f2 = stub((c) => (c.host === 'api.instagram.com' ? { access_token: 'S2', user_id: '1' } : c.path === '/access_token' ? { access_token: 'L2', expires_in: 100 } : { user_id: '5', username: 'x' }));
  t.after(f2.restore);
  const ok2 = await handleIgLoginCallback(new Request('https://api.test/ig-login/callback?code=C&state=' + await makeState(env)), env, '/ig-login/callback');
  assert.equal(ok2.status, 200);
});

test('OAuth 回呼：取消、state 不對、沒設 App、換權杖失敗都回錯誤頁且不存帳號', async (t) => {
  const { handleIgLoginCallback, makeState, listAccounts } = await load();
  const env = mkEnv();
  const cb = (qs) => handleIgLoginCallback(new Request('https://api.test/ig-login/callback?' + qs), env, '/ig-login/callback');
  assert.equal((await cb('error=access_denied')).status, 400);
  assert.equal((await cb('code=C&state=bad')).status, 400);
  const noApp = await cb('code=C&state=' + await makeState(env));
  assert.match(await noApp.text(), /還沒有設定/);
  await setApp(env);
  const f = stub(() => ({ http: 400, body: { error_type: 'OAuthException', code: 400, error_message: 'Matching code was not found or was already used' } }));
  t.after(f.restore);
  const bad = await cb('code=C&state=' + await makeState(env));
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /already used/);
  assert.equal((await listAccounts(env)).length, 0);
  assert.equal(await handleIgLoginCallback(new Request('https://api.test/threads/callback'), env, '/threads/callback'), null);
  assert.equal((await handleIgLoginCallback(new Request('https://api.test/ig-login/callback', { method: 'POST' }), env, '/ig-login/callback')).status, 405);
});

test('每日續期：剩不到 15 天才續（ig_refresh_token），失效標記並記日誌', async (t) => {
  const { iglCron, upsertAccount, listAccounts } = await load();
  const env = mkEnv();
  await upsertAccount(env, { id: '1', username: 'a', token: 'OLD1', expires: Date.now() + 5 * 86400000 });   // 該續
  await upsertAccount(env, { id: '2', username: 'b', token: 'OLD2', expires: Date.now() + 50 * 86400000 });  // 不用
  await upsertAccount(env, { id: '3', username: 'c', token: 'OLD3', expires: Date.now() + 2 * 86400000 });   // 續期失敗
  const f = stub((c) => (c.params.access_token === 'OLD3' ? { http: 400, body: { error: { message: 'bad', code: 190 } } } : { access_token: 'NEW', token_type: 'bearer', expires_in: 5184000 }));
  t.after(f.restore);
  await iglCron(env, Date.now());
  assert.deepEqual(f.calls.map((c) => c.params.access_token).sort(), ['OLD1', 'OLD3']);
  assert.equal(f.calls[0].host, 'graph.instagram.com');
  assert.equal(f.calls[0].path, '/refresh_access_token');
  assert.equal(f.calls[0].params.grant_type, 'ig_refresh_token');
  const l = Object.fromEntries((await listAccounts(env)).map((a) => [a.id, a]));
  assert.ok(l['1'].expires > Date.now() + 59 * 86400000, '續了 60 天');
  assert.equal(l['3'].broken, true);
  assert.ok(await env.DB.prepare("SELECT code FROM logs WHERE code = 'igl_refresh_failed'").first());
});

test('移除帳號；失效帳號不能取用；權限卡片沿用 thconn（敏感）', async () => {
  const { adminIgLogin, upsertAccount, getAccount, listAccounts } = await load();
  const env = mkEnv();
  await upsertAccount(env, { id: '77', username: 'z', token: 'T', expires: Date.now() + 86400000 });
  assert.equal((await getAccount(env, '77')).token, 'T');
  await env.DB.prepare('UPDATE igl_accounts SET broken = 1 WHERE id = ?').bind('77').run();
  assert.equal(await getAccount(env, '77'), null, '失效不能取用');
  const res = await (await adminIgLogin(mk('/admin/iglogin/accounts/77', 'DELETE'), env, '/admin/iglogin/accounts/77', {})).json();
  assert.deepEqual(res.data.accounts, []);
  assert.equal((await listAccounts(env)).length, 0);
  const { cardFor } = await import('../../server/core/adminperm.js');
  const { SENSITIVE } = await import('../../server/core/levels.js');
  for (const p of ['/admin/iglogin/conn', '/admin/iglogin/app', '/admin/iglogin/auth', '/admin/iglogin/accounts/99']) assert.equal(cardFor(p), 'thconn', p);
  assert.ok(SENSITIVE.includes('thconn'));
});

// ---- 統一登入（Unified Login）：較新的 Meta App 只剩這條路（2026-12-12）----
const CFG = '1165391892744429';
async function setUnified(env, body) {
  const { adminIgLogin } = await load();
  return adminIgLogin(mk('/admin/iglogin/app', 'POST', body), env, '/admin/iglogin/app', {});
}

test('統一登入：設定編號格式；App 留空＝沿用臉書連線的 App；授權網址是 facebook.com/dialog/oauth 帶 config_id', async () => {
  const { adminIgLogin, readApp } = await load();
  const TS = await import('../../server/fb/tokenstore.js');
  const env = mkEnv();
  assert.equal((await setUnified(env, { configId: 'abc' })).status, 400, 'config_id 要純數字');
  assert.equal((await setUnified(env, { configId: CFG })).status, 400, '臉書連線沒存 App 時不能沿用');
  await TS.saveAppCred(env, '1144604654786048', 'a'.repeat(32));
  const r = await setUnified(env, { configId: CFG });
  assert.equal(r.status, 200);
  assert.deepEqual(await readApp(env), { appId: '1144604654786048', secret: 'a'.repeat(32), configId: CFG, useFb: true });
  const raw = await env.DB.prepare("SELECT v FROM fb_settings WHERE k='ig_login_app'").first();
  assert.ok(!raw.v.includes('a'.repeat(32)), '沿用時不另存密鑰');
  const conn = await (await adminIgLogin(mk('/admin/iglogin/conn', 'GET'), env, '/admin/iglogin/conn', {})).json();
  assert.equal(conn.data.mode, 'unified'); assert.equal(conn.data.configId, CFG); assert.ok(!JSON.stringify(conn).includes('a'.repeat(32)));
  const au = await (await adminIgLogin(mk('/admin/iglogin/auth', 'GET'), env, '/admin/iglogin/auth', {})).json();
  const u = new URL(au.data.url);
  assert.equal(u.origin + u.pathname, 'https://www.facebook.com/dialog/oauth');
  assert.equal(u.searchParams.get('client_id'), '1144604654786048');
  assert.equal(u.searchParams.get('config_id'), CFG);
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('override_default_response_type'), 'true', '系統用戶權杖設定必須帶，response_type 才會生效');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://api.test/ig-login/callback');
  assert.equal(u.searchParams.get('scope'), null, '統一登入的權限在設定裡，不帶 scope');
  // 自己填 Meta App ID／密鑰也行（不沿用）
  const env2 = mkEnv();
  assert.equal((await setUnified(env2, { configId: CFG, appId: '12345678', secret: SECRET })).status, 200);
  assert.deepEqual(await readApp(env2), { appId: '12345678', secret: SECRET, configId: CFG });
  assert.equal((await setUnified(env2, { configId: CFG, appId: '12345678' })).status, 400, 'App ID 與密鑰要成對');
});

test('統一登入回呼：code 換權杖（graph.facebook.com）→ 列出分享的 IG 帳號，一支權杖共用、標 via=unified，不續期', async (t) => {
  const { handleIgLoginCallback, makeState, listAccounts, getAccount, iglCron } = await load();
  const TS = await import('../../server/fb/tokenstore.js');
  const env = mkEnv();
  await TS.saveAppCred(env, '1144604654786048', 'a'.repeat(32));
  await setUnified(env, { configId: CFG });
  const f = stub((c) => {
    if (c.host === 'graph.facebook.com' && c.path === '/v27.0/oauth/access_token') return { access_token: 'BISU', token_type: 'bearer' };
    if (c.host === 'graph.facebook.com' && c.path === '/v27.0/me/assigned_instagram_accounts') return { data: [{ id: '17841424759427268', username: 'tvbs_wealth' }, { id: '17841407185294638', username: 'tvbslivenews' }] };
    throw new Error('unexpected ' + c.host + c.path);
  });
  t.after(f.restore);
  const st = await makeState(env);
  const res = await handleIgLoginCallback(new Request('https://api.test/ig-login/callback?code=CODE123&state=' + encodeURIComponent(st)), env, '/ig-login/callback');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /tvbs_wealth/); assert.match(html, /tvbslivenews/);
  const tokenCall = f.calls[0];
  assert.deepEqual({ ...tokenCall.params }, { client_id: '1144604654786048', client_secret: 'a'.repeat(32), code: 'CODE123' }, '照官方範例只帶三個參數');
  assert.equal(f.calls[1].params.access_token, 'BISU');
  const list = await listAccounts(env);
  assert.deepEqual(list.map((a) => [a.username, a.via]), [['tvbs_wealth', 'unified'], ['tvbslivenews', 'unified']].sort());
  const acc = await getAccount(env, '17841407185294638');
  assert.equal(acc.token, 'BISU'); assert.equal(acc.via, 'unified');
  const raw = await env.DB.prepare('SELECT token FROM igl_accounts').first();
  assert.ok(!raw.token.includes('BISU'), '權杖加密存');
  // 每日續期略過 unified（不會對 graph.instagram.com 呼叫）
  const n = f.calls.length;
  await iglCron(env, Date.now() + 365 * 86400000);
  assert.equal(f.calls.length, n, 'unified 帳號不續期');
});

test('統一登入回呼：Meta 要求 redirect_uri 時補帶再試一次；沒分享任何帳號時給中文提示', async (t) => {
  const { handleIgLoginCallback, makeState, listAccounts } = await load();
  const TS = await import('../../server/fb/tokenstore.js');
  const env = mkEnv();
  await TS.saveAppCred(env, '1144604654786048', 'a'.repeat(32));
  await setUnified(env, { configId: CFG });
  let empty = false;
  const f = stub((c) => {
    if (c.path === '/v27.0/oauth/access_token') return c.params.redirect_uri ? { access_token: 'BISU', expires_in: 5184000 } : { http: 400, body: { error: { message: 'Missing redirect_uri parameter.', code: 191 } } };
    if (c.path === '/v27.0/me/assigned_instagram_accounts') return empty ? { data: [] } : { data: [{ id: '17841424759427268', username: 'tvbs_wealth' }] };
    throw new Error('unexpected ' + c.path);
  });
  t.after(f.restore);
  const call = async () => handleIgLoginCallback(new Request('https://api.test/ig-login/callback?code=C&state=' + encodeURIComponent(await makeState(env))), env, '/ig-login/callback');
  const a = await call();
  assert.equal(a.status, 200);
  assert.equal(f.calls.filter((c) => c.path === '/v27.0/oauth/access_token').length, 2, '第一次沒帶 redirect_uri 被拒、補帶再試');
  const [acc] = await listAccounts(env);
  assert.ok(acc.expires > Date.now() + 50 * 86400000, '有 expires_in 就記到期時間');
  empty = true;
  const b = await call();
  assert.equal(b.status, 400); assert.match(await b.text(), /沒有分享任何 Instagram 帳號/);
});

test('回呼網址帶 /api 前綴（Cloudflare 單一 Worker 版）；沒有前綴的舊後端維持原樣', async () => {
  const { callbackUrl } = await load();
  const H = await import('../../server/core/http.js');
  const r1 = new Request('https://toolbox-site.example/api/ig-login/callback');
  H.setApiPrefix(r1, '/api');
  assert.equal(callbackUrl(r1), 'https://toolbox-site.example/api/ig-login/callback');
  assert.equal(callbackUrl(new Request('https://api.test/ig-login/callback')), 'https://api.test/ig-login/callback');
});
