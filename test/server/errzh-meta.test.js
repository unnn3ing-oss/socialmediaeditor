// Threads／Instagram 錯誤中文化（server/fb/errzh.js zhMeta、zhContainer）：中文在前，碼與原文保留供追查
const test = require('node:test');
const assert = require('node:assert/strict');

test('常見錯誤碼與文字給中文，保留碼與原文；不認得的保留原文', async () => {
  const { zhMeta } = await import('../../server/fb/errzh.js');
  assert.equal(zhMeta('Threads', 190, 'Error validating access token'), 'Threads：權杖失效或過期，請到管理頁重新連結（碼 190：Error validating access token）');
  assert.equal(zhMeta('Instagram', 4, 'Application request limit reached'), 'Instagram：呼叫太頻繁，暫時限流，請稍後再試（碼 4：Application request limit reached）');
  assert.equal(zhMeta('Threads', 200, 'Permissions error'), 'Threads：權限不足，請重新連結帳號並同意全部權限（碼 200：Permissions error）');
  assert.equal(zhMeta('Threads', undefined, 'Fatal'), 'Threads：平台內部錯誤，未提供原因（Fatal）');
  assert.equal(zhMeta('Threads', 100, 'Param text must be at most 500 characters long'), 'Threads：內容太長（碼 100：Param text must be at most 500 characters long）');
  assert.equal(zhMeta('Threads', 100, 'gone'), 'Threads：參數不正確或找不到物件（碼 100：gone）');
  assert.equal(zhMeta('Threads', 999, 'Something new'), 'Threads：回應錯誤（碼 999：Something new）');
  assert.equal(zhMeta('Threads', undefined, 'HTTP 502'), 'Threads：平台暫時沒有回應，請稍後再試（HTTP 502）');
  assert.ok(zhMeta('Threads', 1, 'x'.repeat(500)).length <= 200);
});

test('Threads 容器錯誤代碼給中文並保留代碼；不認得的原樣', async () => {
  const { zhContainer } = await import('../../server/fb/errzh.js');
  assert.equal(zhContainer('FAILED_DOWNLOADING_VIDEO'), '影片下載失敗（FAILED_DOWNLOADING_VIDEO）');
  assert.equal(zhContainer('INVALID_ASPEC_RATIO'), '影片長寬比不符（INVALID_ASPEC_RATIO）');
  assert.equal(zhContainer('UNKNOWN'), '平台未說明原因（UNKNOWN）');
  assert.equal(zhContainer('NEW_ONE'), 'NEW_ONE');
  assert.equal(zhContainer(''), '');
});
