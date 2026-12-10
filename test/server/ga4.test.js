const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA = 'https://analyticsdata.googleapis.com/v1beta/properties/123456789';
let W, G;
const worker = async () => (W = W || (await import('../../server/index.js')).default);
const ga = async () => (G = G || (await import('../../server/core/ga4.js')));
const nowSec = () => Math.floor(Date.now() / 1000);
async function req(env, path, { method = 'GET', body, h = {} } = {}) {
  const w = await worker();
  const r = await w.fetch(new Request('https://api.test' + path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text };
}
async function sysH(env) { const { signToken } = await import('../../server/core/token.js'); return { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600)) }; }
const idToken = (email) => 'x.' + Buffer.from(JSON.stringify({ email })).toString('base64url') + '.y';

async function linked(t, tokenResp) {
  let tokenCalls = 0;
  const f = installFetch({
    [TOKEN_URL]: (c) => { tokenCalls++; if (c.body.grant_type === 'authorization_code') return { access_token: 'AT1', expires_in: 3600, refresh_token: 'RT1', id_token: idToken('jean@tvbs.com.tw') }; return tokenResp ? tokenResp(c) : { access_token: 'AT2', expires_in: 3600 }; },
    [DATA + ':runRealtimeReport']: () => ({ rows: [{ metricValues: [{ value: '1234' }] }] }),
    [DATA + ':runReport']: () => ({ rows: [] })
  });
  t.after(f.restore);
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const h = await sysH(env);
  assert.equal((await req(env, '/admin/ga4/app', { method: 'POST', h, body: { clientId: '111-abc.apps.googleusercontent.com', secret: 'GOCSPX-secret_123', property: '123456789' } })).status, 200);
  const auth = (await req(env, '/admin/ga4/auth', { h })).json.data.url;
  const state = new URL(auth).searchParams.get('state');
  return { env, h, f, state, tokenCalls: () => tokenCalls, auth };
}

test('存 OAuth 用戶端：讀取不回密鑰；資源 ID 要純數字；非系統管理者 403', async (t) => {
  const { env, h } = await linked(t);
  const d = (await req(env, '/admin/ga4/conn', { h })).json.data;
  assert.equal(d.clientId, '111-abc.apps.googleusercontent.com');
  assert.equal(d.hasSecret, true);
  assert.equal(d.property, '123456789');
  assert.ok(!JSON.stringify(d).includes('GOCSPX'));
  assert.equal(d.callback, 'https://api.test/ga4/callback');
  assert.equal((await req(env, '/admin/ga4/app', { method: 'POST', h, body: { clientId: 'x.apps.googleusercontent.com', secret: 'abcdefgh', property: 'G-123' } })).status, 400);
  const { signToken } = await import('../../server/core/token.js');
  const staff = { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'U1', 1)) };
  assert.equal((await req(env, '/admin/ga4/conn', { h: staff })).status, 401);
});

test('授權網址帶 offline／consent／唯讀範圍；state 驗得過、竄改驗不過', async (t) => {
  const { env, auth } = await linked(t);
  const state = new URL(auth).searchParams.get('state');
  const u = new URL(auth);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('prompt'), 'consent');
  assert.ok(u.searchParams.get('scope').includes('analytics.readonly'));
  assert.equal(u.searchParams.get('redirect_uri'), 'https://api.test/ga4/callback');
  const m = await ga();
  assert.equal(await m.checkState(env, state), true);
  assert.equal(await m.checkState(env, state), false, 'state 只能用一次');
  assert.equal(await m.checkState(env, state.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))), false);
});

test('回呼：換到 refresh token 加密存起來、記帳號信箱、試讀一次即時報表', async (t) => {
  const { env, h, state, f } = await linked(t);
  const r = await req(env, '/ga4/callback?code=C1&state=' + encodeURIComponent(state));
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('1,234') || r.text.includes('1234'));
  const row = await env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'ga4'").first();
  assert.ok(!row.v.includes('RT1'), 'refresh token 加密');
  const d = (await req(env, '/admin/ga4/conn', { h })).json.data;
  assert.equal(d.email, 'jean@tvbs.com.tw');
  assert.ok(d.linkedAt > 0);
  assert.equal((await req(env, '/ga4/callback?code=C1&state=bad')).status, 400);
  assert.ok(f.calls.some((c) => c.path === TOKEN_URL && c.body.code === 'C1'));
});

test('accessToken：記憶體快取不重換；invalid_grant 標記需要重新連結', async (t) => {
  let bad = false;
  const { env, state, tokenCalls } = await linked(t, () => (bad ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : { access_token: 'AT2', expires_in: 3600 }));
  await req(env, '/ga4/callback?code=C1&state=' + encodeURIComponent(state));
  const m = await ga();
  m.forgetToken(env);
  const n0 = tokenCalls();
  assert.equal(await m.accessToken(env), 'AT2');
  assert.equal(await m.accessToken(env), 'AT2');
  assert.equal(tokenCalls() - n0, 1);
  m.forgetToken(env); bad = true;
  await assert.rejects(m.accessToken(env), (e) => e.code === 'ga4_relink');
  assert.equal((await m.readGa4(env)).error, 'relink');
});

test('ga4Run 沒連結回 ga4_off；中斷連結清掉 refresh token', async (t) => {
  const { env, h, state } = await linked(t);
  const m = await ga();
  await assert.rejects(m.ga4Run(env, 'realtime', {}), (e) => e.code === 'ga4_off');
  await req(env, '/ga4/callback?code=C1&state=' + encodeURIComponent(state));
  const d = await m.ga4Run(env, 'realtime', { metrics: [{ name: 'activeUsers' }] });
  assert.equal(d.rows[0].metricValues[0].value, '1234');
  assert.equal((await req(env, '/admin/ga4/disconnect', { method: 'POST', h })).status, 200);
  await assert.rejects(m.ga4Run(env, 'realtime', {}), (e) => e.code === 'ga4_off');
});

test('ga4Run：429 等一下重試一次就成功；一直 429 回帶 Google 原文的錯誤；同時最多 3 支', async (t) => {
  const { env, f, state } = await linked(t);
  await req(env, '/ga4/callback?code=C1&state=' + encodeURIComponent(state));
  const { ga4Run, GA4_PARALLEL } = await ga();
  assert.equal(GA4_PARALLEL, 3);
  let n = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (!u.includes(':runRealtimeReport')) return orig(input, init);
    n++;
    if (n === 1) return Response.json({ error: { code: 429, message: 'Exhausted concurrent requests quota.', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
    return Response.json({ rows: [{ metricValues: [{ value: '7' }] }] });
  };
  t.after(() => { globalThis.fetch = orig; });
  const d = await ga4Run(env, 'realtime', {});
  assert.equal(d.rows[0].metricValues[0].value, '7');
  assert.equal(n, 2, '第一次 429、重試成功');
  // 一直 429：重試 2 次後丟出，訊息含 Google 回的原文
  n = -100;
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (!u.includes(':runRealtimeReport')) return orig(input, init);
    n++;
    return Response.json({ error: { code: 429, message: 'Exhausted concurrent requests quota.', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
  };
  await assert.rejects(() => ga4Run(env, 'realtime', {}), (e) => e.code === 'ga4_error' && /HTTP 429：Exhausted concurrent requests quota/.test(e.message));
  assert.equal(n, -97, '共 3 次（1＋重試 2）');
  // 同時最多 3 支
  let live = 0, peak = 0;
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (!u.includes(':runRealtimeReport')) return orig(input, init);
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 40));
    live--;
    return Response.json({ rows: [] });
  };
  await Promise.all(Array.from({ length: 8 }, () => ga4Run(env, 'realtime', {})));
  assert.equal(peak, 3);
  assert.ok(f);
});

test('權限卡片：ga4conn 是敏感卡片', async () => {
  const { cardFor } = await import('../../server/core/adminperm.js');
  const { SENSITIVE } = await import('../../server/core/levels.js');
  for (const p of ['/admin/ga4/conn', '/admin/ga4/app', '/admin/ga4/auth', '/admin/ga4/disconnect']) assert.equal(cardFor(p), 'ga4conn', p);
  assert.ok(SENSITIVE.includes('ga4conn'));
});

test('ga4Run：額度用完（每小時／每天）的 429 不重試、直接回 Google 原文；回應附額度只記低水位、不進回傳資料；請求帶 returnPropertyQuota', async (t) => {
  const { env, state } = await linked(t);
  await req(env, '/ga4/callback?code=C1&state=' + encodeURIComponent(state));
  const { ga4Run, quotaExhausted } = await ga();
  assert.equal(quotaExhausted('Exhausted property tokens per hour quota'), true);
  assert.equal(quotaExhausted('Exhausted concurrent requests quota.'), false, '並發太多等一下就好');
  assert.equal(quotaExhausted('<html>Too Many Requests</html>'), false);
  let n = 0, last = null;
  const orig = globalThis.fetch;
  const warns = []; const w0 = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  t.after(() => { globalThis.fetch = orig; console.warn = w0; });
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (!u.includes(':runRealtimeReport')) return orig(input, init);
    n++; last = JSON.parse(init.body);
    return Response.json({ error: { code: 429, message: 'Exhausted property tokens per hour quota.', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
  };
  await assert.rejects(() => ga4Run(env, 'realtime', {}), (e) => e.code === 'ga4_error' && /tokens per hour/.test(e.message));
  assert.equal(n, 1, '額度用完不重試');
  assert.equal(last.returnPropertyQuota, true);
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (!u.includes(':runRealtimeReport')) return orig(input, init);
    return Response.json({ rows: [], propertyQuota: { tokensPerHour: { consumed: 35000, remaining: 5000 }, tokensPerDay: { consumed: 100, remaining: 199900 } } });
  };
  const d = await ga4Run(env, 'realtime', {});
  assert.equal(d.propertyQuota, undefined, '額度資訊不進回傳（快取不變大）');
  assert.ok(warns.some((x) => /ga4 quota low/.test(x) && /tokensPerHour/.test(x)), '剩不到 20% 才記');
  assert.ok(!warns.some((x) => /tokensPerDay/.test(x)));
});
