// KV 免費額度（每天讀 10 萬、寫／刪／列表 1,000）相關：KV 丟例外時功能照常、記憶體快取不跨權杖／不回傳過期值
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const GAS = 'https://script.google.com/macros/s/AKfy_abc-123/exec';
const ACCOUNTS = { data: [{ id: '111', name: 'TVBS 新聞', access_token: 'PT111' }, { id: '222', name: '少康', access_token: 'PT222' }] };

// 把假 KV 包起來：計次；broken=true 時每個操作都丟例外（模擬額度用完 429）
function metered(kv) {
  const n = { get: 0, put: 0, delete: 0 };
  const st = { broken: false };
  const wrap = (name) => async (...a) => { n[name]++; if (st.broken) throw new Error('KV ' + name + ' failed: 429 Too Many Requests'); return kv[name](...a); };
  return { n, st, store: kv.store, get: wrap('get'), put: wrap('put'), delete: wrap('delete'), getWithMetadata: kv.getWithMetadata };
}
const mk = (extra = {}) => { const env = mkEnv({ FB_USER_TOKEN: 'USERTOKEN', ...extra }); const kv = metered(env.CACHE); env.CACHE = kv; return { env, kv }; };
const withNow = (t, ms) => { const real = Date.now; Date.now = () => real() + ms; t.after(() => { Date.now = real; }); };

test('pages：KV 寫入丟例外時，剛讀到的粉專清單照用（原本整個請求會失敗）', async (t) => {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS }); t.after(f.restore);
  const { activePageTokens } = await import('../../server/fb/pages.js');
  const { env, kv } = mk(); kv.st.broken = true;
  const m = await activePageTokens(env);
  assert.deepEqual([...m.keys()], ['111', '222']);
  assert.equal(m.get('111').token, 'PT111');
});

test('pages：KV 讀取丟例外時退回臉書、行為與正常相同', async (t) => {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS }); t.after(f.restore);
  const { pageTokens } = await import('../../server/fb/pages.js');
  const { env, kv } = mk(); kv.st.broken = true;
  const m = await pageTokens(env);
  assert.equal(m.get('222').token, 'PT222');
});

test('pages：60 秒內不重讀 KV；不同 KV／環境不互通；clearPageCache 立刻清；過期重讀', async (t) => {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS }); t.after(f.restore);
  const { activePageTokens, clearPageCache } = await import('../../server/fb/pages.js');
  const { env, kv } = mk();
  await activePageTokens(env);
  const g0 = kv.n.get, p0 = kv.n.put;
  for (let i = 0; i < 5; i++) await activePageTokens(env);
  assert.equal(kv.n.get, g0); assert.equal(kv.n.put, p0);   // 記憶體命中，KV 零操作
  const other = mk({ FB_USER_TOKEN: 'OTHER' });             // 另一套環境不會拿到這份清單
  const m2 = await activePageTokens(other.env);
  assert.ok(other.kv.n.get > 0);
  assert.equal(m2.size, 2);
  await clearPageCache(env);
  const before = f.calls.length;
  await activePageTokens(env);
  assert.ok(f.calls.length > before);                       // 清掉後重打臉書
  const g1 = kv.n.get;
  withNow(t, 61000);
  await activePageTokens(env);
  assert.ok(kv.n.get > g1);                                 // 過期後重讀 KV
});

test('pages：clearPageCache 在 KV 刪除丟例外時不失敗，記憶體仍清掉', async (t) => {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS }); t.after(f.restore);
  const { activePageTokens, clearPageCache } = await import('../../server/fb/pages.js');
  const { env, kv } = mk();
  await activePageTokens(env);
  kv.st.broken = true;
  await clearPageCache(env);
  kv.st.broken = false;
  kv.store.clear();
  const before = f.calls.length;
  await activePageTokens(env);
  assert.ok(f.calls.length > before);
});

test('pagePictures：KV 壞了照常回頭貼；60 秒內不重讀 KV', async (t) => {
  const f = installFetch({ 'GET /111': () => ({ picture: { data: { url: 'https://img/1.jpg' } } }) }); t.after(f.restore);
  const { pagePictures } = await import('../../server/fb/pages.js');
  const pages = [{ id: '111', token: 'PT111' }];
  const a = mk(); a.kv.st.broken = true;
  assert.deepEqual(await pagePictures(a.env, pages), { 111: 'https://img/1.jpg' });
  const b = mk();
  await pagePictures(b.env, pages);
  const g = b.kv.n.get;
  await pagePictures(b.env, pages); await pagePictures(b.env, pages);
  assert.equal(b.kv.n.get, g);
});

test('rundown readRdDay：kv=false 不碰 KV；60 秒記憶體快取；fresh 略過；過期重打；不同日期／粉專不互通', async (t) => {
  let hits = 0;
  const f = installFetch({ [GAS]: () => { hits++; return { ok: true, rows: [{ t: '09:00', text: '4050001/圖文/x' }] }; } }); t.after(f.restore);
  const { readRdDay } = await import('../../server/fb/rundown.js');
  const { env, kv } = mk({ RUNDOWN_URL: GAS, RUNDOWN_TOKEN: 'rd-token-123456' });
  const o = { kv: false };
  assert.equal((await readRdDay(env, '2026-12-09', 'news', false, o)).rows.length, 1);
  await readRdDay(env, '2026-12-09', 'news', false, o);
  assert.equal(hits, 1);
  assert.deepEqual(kv.n, { get: 0, put: 0, delete: 0 });
  await readRdDay(env, '2026-12-09', 'ent', false, o);
  await readRdDay(env, '2026-12-10', 'news', false, o);
  assert.equal(hits, 3);
  await readRdDay(env, '2026-12-09', 'news', true, o);
  assert.equal(hits, 4);
  withNow(t, 61000);
  await readRdDay(env, '2026-12-09', 'news', false, o);
  assert.equal(hits, 5);
});

test('rundown readRdDay：預設路徑 KV 讀寫丟例外時照樣回稿子（退回讀來源）', async (t) => {
  let hits = 0;
  const f = installFetch({ [GAS]: () => { hits++; return { ok: true, rows: [{ t: '09:00', text: 'a' }] }; } }); t.after(f.restore);
  const { readRdDay } = await import('../../server/fb/rundown.js');
  const { env, kv } = mk({ RUNDOWN_URL: GAS, RUNDOWN_TOKEN: 'rd-token-123456' }); kv.st.broken = true;
  assert.equal((await readRdDay(env, '2026-12-09', 'news')).rows.length, 1);
  assert.equal(hits, 1);
  await readRdDay(env, '2026-12-09', 'news');
  assert.equal(hits, 1);
});

test('/fetch：KV 讀寫丟例外時照常抓網頁並回結果', async (t) => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html><head><meta property="og:title" content="標題"></head></html>', { headers: { 'content-type': 'text/html' } });
  t.after(() => { globalThis.fetch = real; });
  const w = (await import('../../server/index.js')).default;
  const { env, kv } = mk(); kv.st.broken = true;
  const res = await w.fetch(new Request('https://api.test/fetch?url=' + encodeURIComponent('https://news.tvbs.com.tw/x'), { headers: { origin: ORIGIN } }), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.title, '標題');
});

test('systemMsg：同一執行個體記憶體去重不再讀 KV；KV 壞了仍照發', async () => {
  const { systemMsg } = await import('../../server/core/msgs.js');
  const { env, kv } = mk();
  assert.notEqual(await systemMsg(env, '測試通知', 'k1', 3600000), null);
  const g = kv.n.get;
  assert.equal(await systemMsg(env, '測試通知', 'k1', 3600000), null);
  assert.equal(kv.n.get, g);
  const b = mk(); b.kv.st.broken = true;
  assert.notEqual(await systemMsg(b.env, '測試通知', 'k2', 3600000), null);
});
