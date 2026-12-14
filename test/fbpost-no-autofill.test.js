// 排程發布的文字輸入欄不讓瀏覽器記住或顯示曾輸入的內容（SLUG 欄原本會跳出「陸沒GTA」這類歷史建議）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('SLUG 欄 autocomplete="off"（不顯示曾發過的內容）', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'tools', 'fbpost', 'index.html'), 'utf8');
  const tag = /<input[^>]*id="rdSlug"[^>]*>/.exec(html);
  assert.ok(tag, '找得到 SLUG 欄');
  assert.match(tag[0], /autocomplete="off"/);
});
