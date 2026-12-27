// 錯誤紀錄的中英文說明與社群帳號（server/core/logexplain.js）、官方子碼中文（errzh.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

test('子碼優先於主碼：IG、Reels 代碼有中文', async () => {
  const { zhError } = await import('../../server/fb/errzh.js');
  assert.equal(zhError(9004, 2207052, 'x'), '平台無法讀取素材網址（臉書碼 9004-2207052）');
  assert.equal(zhError(100, 1363128, 'x'), 'Reels 長度需為 3～90 秒（臉書碼 100-1363128）');
  assert.match(zhError(80002, 0, 'x'), /Instagram 呼叫超過上限/);
});

test('中文與英文原文分開：臉書、舊 Threads、新 Threads、限流', async () => {
  const { explain } = await import('../../server/core/logexplain.js');
  assert.deepEqual(explain('comment_failed:100', '留言：找不到這個物件（臉書碼 100-33）\n臉書原文：Unsupported post request.'),
    [{ zh: '留言：找不到這個物件（臉書碼 100-33）', en: 'Unsupported post request.' }]);
  assert.deepEqual(explain('threads_reply_retried', '@tbx：第1則 建立回覆｜Threads：Fatal（code -1, HTTP 500）；第2則 Threads：An unknown error occurred'), [
    { label: '第1則・建立回覆', zh: 'Threads：平台內部錯誤，未提供原因', en: 'Fatal（code -1, HTTP 500）' },
    { label: '第2則', zh: 'Threads：平台發生未知錯誤', en: 'An unknown error occurred' }
  ]);
  assert.deepEqual(explain('threads_failed', '@tbx：Threads：權杖失效或過期，請到管理頁重新連結（碼 190：Error validating access token）'),
    [{ zh: 'Threads：權杖失效或過期，請到管理頁重新連結（碼 190）', en: 'Error validating access token' }]);
  assert.deepEqual(explain('threads_reply_failed', '@tbx：第1則 發布回覆｜Threads：平台內部錯誤，未提供原因（Fatal）（HTTP 500），試 4 次'),
    [{ label: '第1則・發布回覆', zh: 'Threads：平台內部錯誤，未提供原因', en: 'Fatal（HTTP 500，試 4 次）' }]);
  const [t] = explain('fb_throttle', 'code 4．使用者權杖．/:id/feed');
  assert.match(t.zh, /App 呼叫太頻繁[\s\S]*呼叫來源：使用者權杖・\/:id\/feed/);
  assert.equal(t.en, '');
});

test('page 空白的紀錄認得出社群帳號', async () => {
  const { withExplain } = await import('../../server/core/logexplain.js');
  const env = mkEnv();
  await (await import('../../server/fb/threads.js')).upsertAccount(env, { id: '1', username: 'tbx', token: 'X', expires: Date.now() + 86400000 });
  const out = await withExplain(env, [
    { code: 'threads_failed', page: '', detail: '@tbx：x' }, { code: 'igl_refresh_failed', page: '', detail: '@ig_a：x' },
    { code: 'fb_throttle', page: '', detail: 'code 4．粉專權杖．/x' }, { code: 'fb_code_1', page: '', detail: 'x @ /a page=999' }, { code: 'crash', page: '', detail: '' }]);
  assert.deepEqual(out.map((r) => [r.account, r.platform]), [['tbx', 'Threads'], ['@ig_a', 'Instagram'], ['未記錄', undefined], ['999', undefined], [undefined, undefined]]);
});
