// 單一 Worker 版：/api 前綴、ASSETS 分流、Worker 自己的網址帶前綴、每分鐘 cron 內的每日清理
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const ORIGIN = 'https://site.test';
let W;
const worker = async () => (W = W || (await import('../../server/index.js')).default);
const nowSec = () => Math.floor(Date.now() / 1000);

function siteEnv(extra = {}) {
  const assetCalls = [];
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1', ALLOWED_ORIGIN: ORIGIN, ...extra });
  env.ASSETS = { fetch: async (req) => { assetCalls.push(new URL(req.url).pathname); return new Response('asset:' + new URL(req.url).pathname, { status: 200 }); } };
  return { env, assetCalls };
}
async function call(env, path, { method = 'GET', headers = {}, body } = {}) {
  const w = await worker();
  const r = await w.fetch(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, ...headers }, body }), env, { waitUntil() {} });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, text, json, headers: r.headers };
}
async function sysH(env) {
  const { signToken } = await import('../../server/core/token.js');
  return { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600, false, 'SYS1', 1)) };
}

test('http.js：stripApiPrefix 只認 /api 與 /api/…，selfBase 帶前綴、沒設就是原網址', async () => {
  const { stripApiPrefix, selfBase, setApiPrefix } = await import('../../server/core/http.js');
  assert.equal(stripApiPrefix('/api'), '/');
  assert.equal(stripApiPrefix('/api/'), '/');
  assert.equal(stripApiPrefix('/api/fb/trends/site'), '/fb/trends/site');
  for (const p of ['/apix', '/apis/x', '/', '/admin/', '/x/api/y', '/API/x']) assert.equal(stripApiPrefix(p), null, p);
  const a = new Request('https://h.test/api/x'), b = new Request('https://h.test/x');
  setApiPrefix(a, '/api');
  assert.equal(selfBase(a), 'https://h.test/api');
  assert.equal(selfBase(b), 'https://h.test');
  assert.equal(selfBase(new Request('https://h.test/api/x')), 'https://h.test', '沒有登記就不帶前綴（不信任請求內容）');
});

test('有 ASSETS：/api/* 進 API，其餘路徑（含舊的根路徑 API）全部交給靜態網站', async () => {
  const { env, assetCalls } = siteEnv();
  const vis = await call(env, '/api/site/vis');
  assert.equal(vis.status, 200);
  assert.equal(vis.json.ok, true);
  assert.deepEqual(assetCalls, [], 'API 請求不碰靜態資源');
  for (const p of ['/', '/index.html', '/admin/', '/tools/fbpost/index.html', '/site/vis', '/fb/trends/site', '/apix']) {
    const r = await call(env, p);
    assert.equal(r.text, 'asset:' + p, p);
  }
  assert.ok(assetCalls.includes('/site/vis'), '沒有 /api 的 /site/vis 不再是 API，由靜態資源回應');
});

test('有 ASSETS：/api 前綴與舊路徑回應一致；未知的 /api 路徑回 404 JSON', async () => {
  const { env } = siteEnv();
  const legacy = mkEnv({ SYS_STAFF_ID: 'SYS1', ALLOWED_ORIGIN: ORIGIN });
  const a = await call(env, '/api/site/vis'), b = await call(legacy, '/site/vis');
  assert.deepEqual(a.json, b.json);
  const nf = await call(env, '/api/nope');
  assert.equal(nf.status, 404);
  assert.equal(nf.json.ok, false);
  const root = await call(env, '/api');
  assert.equal(root.status, 404);
});

test('沒有 ASSETS（舊部署）：根路徑照舊，/api 前綴也容許', async () => {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1', ALLOWED_ORIGIN: ORIGIN });
  assert.equal((await call(env, '/site/vis')).json.ok, true);
  assert.equal((await call(env, '/api/site/vis')).json.ok, true);
});

test('CORS：同網域的 API 請求，Origin 等於 ALLOWED_ORIGIN 就放行；預檢請求只對 /api 回應', async () => {
  const { env, assetCalls } = siteEnv();
  const r = await call(env, '/api/site/vis');
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  const pre = await call(env, '/api/admin/login', { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.deepEqual(assetCalls, []);
  const pre2 = await call(env, '/index.html', { method: 'OPTIONS' });
  assert.equal(pre2.text, 'asset:/index.html', '非 /api 的 OPTIONS 交給靜態資源');
});

test('Worker 自己的網址帶 /api：GA4 回呼、Threads 回呼與解除安裝／刪除、Webhook；舊部署不帶', async () => {
  const { env } = siteEnv();
  const h = await sysH(env);
  const ga = await call(env, '/api/admin/ga4/conn', { headers: h });
  assert.equal(ga.json.data.callback, ORIGIN + '/api/ga4/callback');
  const th = await call(env, '/api/admin/threads/conn', { headers: h });
  assert.equal(th.json.data.callback, ORIGIN + '/api/threads/callback');
  assert.equal(th.json.data.uninstall, ORIGIN + '/api/threads/uninstall');
  assert.equal(th.json.data.delete, ORIGIN + '/api/threads/delete');
  const hook = await call(env, '/api/admin/fb/webhook', { headers: h });
  assert.equal(hook.json.data.url, ORIGIN + '/api/fbhook');
  const legacy = mkEnv({ SYS_STAFF_ID: 'SYS1', ALLOWED_ORIGIN: ORIGIN });
  const lh = await sysH(legacy);
  assert.equal((await call(legacy, '/admin/fb/webhook', { headers: lh })).json.data.url, ORIGIN + '/fbhook');
  assert.equal((await call(legacy, '/admin/ga4/conn', { headers: lh })).json.data.callback, ORIGIN + '/ga4/callback');
  assert.equal((await call(legacy, '/admin/threads/conn', { headers: lh })).json.data.uninstall, ORIGIN + '/threads/uninstall');
});

test('GET /api/admin 轉到同網站的 /admin/；舊部署轉到 GitHub Pages', async () => {
  const { env } = siteEnv();
  const w = await worker();
  const r = await w.fetch(new Request(ORIGIN + '/api/admin'), env, { waitUntil() {} });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), ORIGIN + '/admin/');
  const legacy = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const r2 = await w.fetch(new Request(ORIGIN + '/admin'), legacy, { waitUntil() {} });
  assert.equal(r2.headers.get('location'), 'https://unnn3ing-oss.github.io/socialmediaeditor/admin/');
});

test('每分鐘 cron：UTC 19:17 那一分鐘才做每日清理（一天一次），其他分鐘不做', async () => {
  const idx = await import('../../server/index.js');
  const at = (h, m, day = 9) => ({ scheduledTime: Date.UTC(2026, 11, day, h, m) });
  assert.equal(idx.dailyDue(at(19, 17)), true);
  for (const [h, m] of [[19, 16], [19, 18], [3, 17], [0, 0]]) assert.equal(idx.dailyDue(at(h, m)), false, `${h}:${m}`);
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const w = await worker();
  const run = async (e) => { let p; await w.scheduled({ cron: idx.POLL_CRON, ...e }, env, { waitUntil: (x) => { p = x; } }); await p; };
  const dailyRow = () => env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'daily_run'").first().catch(() => null);
  await run(at(12, 1));
  assert.equal(await dailyRow(), null, '非 19:17 不清理');
  await run(at(19, 17));
  const today = new Date().toISOString().slice(0, 10);   // 每日清理記的是執行當下的 UTC 日期（dailyOnce 用 Date.now）
  assert.equal((await dailyRow()).v, today);
  await env.DB.prepare("UPDATE fb_settings SET updated = 1 WHERE k = 'daily_run'").run();
  await run(at(19, 17));
  const row = await env.DB.prepare("SELECT updated FROM fb_settings WHERE k = 'daily_run'").first();
  assert.equal(row.updated, 1, '同一天再觸發不會再記一次（dailyOnce 擋掉）');
});

// 缺檔請求會進 Worker；_headers 的 /_v/* 一年長快取連 404 也套用，部署切換瞬間抓到缺檔會讓瀏覽器一直拿到壞結果（2026-12-28）
test('有 ASSETS：缺檔（4xx／5xx）不可長快取；正常檔案與 304 的快取標頭不動', async () => {
  const { default: worker } = await import('../../server/index.js');
  const cc = 'public, max-age=31536000, immutable';
  const get = async (status) => {
    const env = mkEnv();
    env.ASSETS = { fetch: async () => new Response(status === 304 ? null : 'x', { status, headers: { 'cache-control': cc, 'x-content-type-options': 'nosniff' } }) };
    return worker.fetch(new Request('https://site.test/_v/abc/admin/admin.js'), env, {});
  };
  for (const status of [404, 500]) {
    const res = await get(status);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', '其他標頭保留');
    assert.equal(await res.text(), 'x');
  }
  for (const status of [200, 304]) assert.equal((await get(status)).headers.get('cache-control'), cc);
});
