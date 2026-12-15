// docs/rundown-gs/rundown.gs 必須是 rdcore＋補丁組出來的最新版；組好的整份要能載入並通過語法
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { assemble } = require('../docs/rundown-gs/build.js');

test('已提交的 rundown.gs 是最新組出來的（改了來源要跑 node docs/rundown-gs/build.js）', () => {
  assert.equal(fs.readFileSync(path.join(__dirname, '../docs/rundown-gs/rundown.gs'), 'utf8'), assemble());
});

test('整份 rundown.gs 可載入，主要函式都在，且不含試算表 ID', () => {
  const ctx = vm.createContext({});
  vm.runInContext(assemble(), ctx);
  for (const fn of ['doPost', 'rdAddOne', 'rdPlan', 'rdDay', 'rdMove', 'rdSlotPlan', 'rdQ2359List', 'rdTimeMark']) assert.equal(typeof ctx[fn], 'function', fn);
  assert.equal(ctx.RD_DEFAULT_SHEET, '');
});
