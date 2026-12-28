// 手冊「工具連結」能開哪些工具：前台白名單與管理頁選單共用一份，名稱要和工具目錄一致
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../tools/registry.json');

test('手冊工具連結：都是已註冊的工具，名稱一致，涵蓋手冊流程用到的既有工具', async () => {
  const { TOOL_LINKS } = await import('../tools/handbook/links.js');
  assert.deepEqual(Object.keys(TOOL_LINKS), ['livereq', 'fbpost', 'fbvideo', 'ytdl', 'linepush']);
  for (const [id, name] of Object.entries(TOOL_LINKS)) {
    assert.ok(registry.includes(id), id);
    assert.equal(require(`../tools/${id}/tool.json`).name, name);
  }
});
