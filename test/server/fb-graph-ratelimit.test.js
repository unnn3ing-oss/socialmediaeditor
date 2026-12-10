// 臉書限流判斷碼（server/fb/graph.js isRateLimit）
const test = require('node:test');
const assert = require('node:assert/strict');
test('isRateLimit：認得 4／17／32／341／613 與 80000～80014，不把一般錯誤當限流', async () => {
  const { isRateLimit } = await import('../../server/fb/graph.js');
  for (const code of [4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80006, 80014]) assert.equal(isRateLimit({ code }), true, 'code ' + code);
  for (const code of [1, 2, 10, 100, 102, 190, 200, 368, 80015, 79999, undefined, null, 'x']) assert.equal(isRateLimit({ code }), false, 'code ' + code);
  assert.equal(isRateLimit(null), false);
  assert.equal(isRateLimit({ code: '80002' }), true, '字串數字也算');
});

test('被臉書限流時發一則系統通知給系統管理者／有 notify 權限的人；同一錯誤碼 1 小時只發一次；不影響原本的錯誤', async (t) => {
  const { mkEnv } = require('../helpers/fake-env.js');
  const { installFetch } = require('../helpers/fake-fb.js');
  const f = installFetch({ 'GET /me/accounts': () => ({ error: { code: 4, message: 'Application request limit reached', type: 'OAuthException' } }) });
  t.after(f.restore);
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const { graph, GraphError } = await import('../../server/fb/graph.js');
  for (let i = 0; i < 3; i++) await assert.rejects(() => graph(env, 'GET', '/me/accounts', {}, 'T'), (e) => e instanceof GraphError && e.code === 4);
  const rows = (await env.DB.prepare("SELECT body, skey FROM staff_msgs WHERE from_uid = 'SYSTEM'").all()).results;
  assert.equal(rows.length, 1, '三次限流只通知一次');
  assert.equal(rows[0].skey, 'fb-throttle:4');
  assert.match(rows[0].body, /錯誤碼 4/);
});
