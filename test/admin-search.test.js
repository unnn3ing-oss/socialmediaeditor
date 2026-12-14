// 後台設定搜尋（admin/search.js）：關鍵字比對
const test = require('node:test');
const assert = require('node:assert/strict');

const items = [
  { label: 'Webhook', group: '連線與權杖', text: 'webhook 連線與權杖 回呼 驗證' },
  { label: '權杖組別', group: '連線與權杖', text: '權杖組別 連線與權杖 token 切換' },
  { label: '警語', group: '發文設定', text: '警語 發文設定 warning 提醒' }
];

test('matchItems：所有關鍵字都要符合（不分大小寫）；空白回前幾筆；沒有符合回空陣列', async () => {
  const { matchItems } = await import('../admin/search.js');
  assert.deepEqual(matchItems(items, 'WEBHOOK').map((x) => x.label), ['Webhook']);
  assert.deepEqual(matchItems(items, '權杖 token').map((x) => x.label), ['權杖組別']);
  assert.deepEqual(matchItems(items, '連線與權杖').map((x) => x.label), ['Webhook', '權杖組別']);
  assert.deepEqual(matchItems(items, '').map((x) => x.label), ['Webhook', '權杖組別', '警語']);
  assert.deepEqual(matchItems(items, 'xyz'), []);
  assert.equal(matchItems(items, '', 2).length, 2);
});
