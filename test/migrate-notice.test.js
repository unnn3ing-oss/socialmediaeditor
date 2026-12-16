// ui/migrate-notice.js 的純函式：只在舊站（github.io）最上層顯示（停用後一律跳、不可關閉）；網址換成新站同一頁
const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldShow, newUrlFor } = require('../ui/migrate-notice.js');

const base = { hostname: 'unnn3ing-oss.github.io', top: true, navType: 'navigate', referrerOrigin: '', origin: 'https://unnn3ing-oss.github.io' };

test('shouldShow：舊站任何進入方式都跳（不可關閉，所以上一頁、站內換頁也跳）', () => {
  assert.equal(shouldShow(base), true);
  assert.equal(shouldShow({ ...base, navType: 'reload' }), true);
  assert.equal(shouldShow({ ...base, referrerOrigin: 'https://www.google.com' }), true);
  assert.equal(shouldShow({ ...base, referrerOrigin: base.origin }), true);
  assert.equal(shouldShow({ ...base, navType: 'back_forward' }), true);
});

test('shouldShow：新站、本機、iframe（側邊欄）、空參數都不跳', () => {
  assert.equal(shouldShow({ ...base, hostname: 'toolbox-site.19jpz-3.workers.dev' }), false);
  assert.equal(shouldShow({ ...base, hostname: 'localhost' }), false);
  assert.equal(shouldShow({ ...base, top: false }), false);
  assert.equal(shouldShow(null), false);
});

test('newUrlFor：舊站路徑換成新站同一頁', () => {
  assert.equal(newUrlFor('/socialmediaeditor/'), 'https://toolbox-site.19jpz-3.workers.dev/');
  assert.equal(newUrlFor('/socialmediaeditor'), 'https://toolbox-site.19jpz-3.workers.dev/');
  assert.equal(newUrlFor('/socialmediaeditor/tools/fbpost/'), 'https://toolbox-site.19jpz-3.workers.dev/tools/fbpost/');
  assert.equal(newUrlFor('/other/'), 'https://toolbox-site.19jpz-3.workers.dev/other/');
  assert.equal(newUrlFor(''), 'https://toolbox-site.19jpz-3.workers.dev/');
});
