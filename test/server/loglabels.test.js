// 管理頁錯誤紀錄：系統會寫入的每個錯誤代碼、工具代號都要有中文名稱
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../..');
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(ROOT, dir, f), 'utf8'));
const table = (js, name) => new Set([...new RegExp('var ' + name + ' = \\{([\\s\\S]*?)\\};').exec(js)[1].matchAll(/(?:^|[,{\n])\s*'?([\w-]+)'?:/g)].map((m) => m[1]));

test('後端與工具寫入的錯誤代碼、工具代號，管理頁都有中文', () => {
  const codes = new Set(), tools = new Set();
  for (const src of files('server')) {
    for (const line of src.split('\n')) {
      // logEvent(env, <工具>, <代碼>, …)：兩個參數可能是字串或三元式
      const m = /logEvent\((?:this\.)?env, ([^,]+), ('[\w.-]+'),/.exec(line);
      if (!m) continue;
      codes.add(m[2].slice(1, -1));
      for (const t of m[1].match(/'(fbpost|fbvideo|auth|sweep|duty)'/g) || []) if (!/===/.test(t)) tools.add(t.slice(1, -1));
    }
  }
  for (const src of files('tools')) for (const m of src.matchAll(/log\.error\('([\w.-]+)'\)/g)) codes.add(m[1]);
  assert.ok(codes.size >= 15, '掃到的代碼太少：' + [...codes]);
  const js = fs.readFileSync(path.join(ROOT, 'admin/admin.js'), 'utf8');
  const label = table(js, 'LG_CODE'), tool = table(js, 'LG_TOOL');
  assert.deepEqual([...codes].filter((c) => !label.has(c)), [], 'LG_CODE 缺');
  assert.deepEqual([...tools, ...require('../../tools/registry.json').filter((t) => typeof t === 'string')].filter((t) => !tool.has(t)), [], 'LG_TOOL 缺');
});
