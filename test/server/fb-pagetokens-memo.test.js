// pageTokens 短記憶體快取：影片每一段上傳都會呼叫，60 秒內不重讀 D1；權杖有變就立刻失效
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

test('pageTokens：第二次不再讀 D1；存新粉專權杖、清快取後重新讀', async () => {
  const { pageTokens, clearPageCache } = await import('../../server/fb/pages.js');
  const { savePageTokens } = await import('../../server/fb/tokenstore.js');
  const env = mkEnv({});
  await savePageTokens(env, { pages: [{ id: '111', name: 'A', token: 'T1' }], expires: 0 });
  const realPrepare = env.DB.prepare.bind(env.DB);
  let reads = 0;
  env.DB.prepare = (...a) => { reads++; return realPrepare(...a); };
  let m = await pageTokens(env);
  assert.equal(m.get('111').token, 'T1');
  const first = reads;
  assert.ok(first > 0);
  m.set('999', { id: '999' });   // 呼叫端改拿到的 Map 不會污染快取
  m = await pageTokens(env);
  assert.equal(reads, first, '60 秒內直接用記憶體，不查 D1');
  assert.equal(m.has('999'), false);
  await savePageTokens(env, { pages: [{ id: '111', name: 'A', token: 'T2' }], expires: 0 });
  assert.equal((await pageTokens(env)).get('111').token, 'T2', '存新權杖立刻生效');
  const before = reads;
  await pageTokens(env);
  assert.equal(reads, before);
  await clearPageCache(env);
  await pageTokens(env);
  assert.ok(reads > before, '清快取後重新讀');
});
