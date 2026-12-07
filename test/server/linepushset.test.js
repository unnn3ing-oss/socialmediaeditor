// LINE 推播設定：管理頁卡片 linepush 讀寫 Super8 群發列表網址；工具要員工憑證才能讀
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));
async function call(env, path, init = {}) {
  const w = await load();
  const r = await w.fetch(new Request('https://api.test' + path, { ...init, headers: { origin: ORIGIN, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) } }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const sign = async (env, kind, uid = '') => { const { signToken } = await tok(); return { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, kind, nowSec() + 600, false, uid, 1)) }; };
const post = (env, h, body) => call(env, '/admin/linepush/settings', { method: 'POST', headers: h, body: JSON.stringify(body) });

test('Super8 群發列表網址：正規化與拒收', async () => {
  const { normalizeSuper8List } = await import('../../server/core/linepushset.js');
  assert.equal(normalizeSuper8List(' https://console.no8.io/broadcast/abc_123/ '), 'https://console.no8.io/broadcast/abc_123');
  assert.equal(normalizeSuper8List(''), '');
  for (const bad of ['https://console.no8.io/broadcast/abc_123/create', 'http://console.no8.io/broadcast/abc_123', 'https://evil.test/broadcast/abc_123',
    'https://console.no8.io/broadcast/abc?x=1', 'https://u:p@console.no8.io/broadcast/abcd', 'https://console.no8.io/broadcast/ab', 'x'.repeat(151), 1]) {
    assert.equal(normalizeSuper8List(bad), null, String(bad));
  }
});

test('LINE 推播設定：系統管理者可存，工具要員工憑證才讀得到，壞資料不存', async () => {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const sys = await sign(env, 'admin'), staff = await sign(env, 'company', 'SYS1');
  assert.equal((await call(env, '/linepush/settings')).status, 401, '未登入不能讀');
  assert.deepEqual((await call(env, '/admin/linepush/settings', { headers: sys })).body.data, { super8: { news: '', ent: '' }, orgName: { news: '', ent: '' } });
  assert.equal((await post(env, sys, { super8: { news: 'https://evil.test/broadcast/abcd' } })).status, 400);
  assert.equal((await post(env, sys, { super8: 'x' })).status, 400);
  assert.equal((await post(env, sys, { super8: {}, orgName: { news: 'a<b' } })).status, 400);
  assert.equal((await post(env, sys, { super8: {}, orgName: { news: '名'.repeat(41) } })).status, 400);
  const r = await post(env, sys, { super8: { news: 'https://console.no8.io/broadcast/news01/', ent: '' }, orgName: { news: '  測試  新聞 ' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { super8: { news: 'https://console.no8.io/broadcast/news01', ent: '' }, orgName: { news: '測試 新聞', ent: '' } });
  const read = await call(env, '/linepush/settings', { headers: staff });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.data.super8, { news: 'https://console.no8.io/broadcast/news01', ent: '' });
  assert.deepEqual(read.body.data.orgName, { news: '測試 新聞', ent: '' });
  assert.equal((await call(env, '/linepush/settings', { method: 'POST', headers: staff })).status, 404);
});

test('LINE 推播設定：權限組沒有 linepush 卡片不能讀寫，卡片可勾給權限組', async () => {
  const { GRANTABLE } = await import('../../server/core/levels.js');
  assert.ok(GRANTABLE.includes('linepush'));
  const { cardFor } = await import('../../server/core/adminperm.js');
  assert.equal(cardFor('/admin/linepush/settings'), 'linepush');
});
