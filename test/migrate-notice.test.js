// ui/migrate-notice.js 的純函式：只在舊站（github.io）最上層顯示；站內換頁與上一頁不跳；網址換成新站同一頁
const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldShow, newUrlFor } = require('../ui/migrate-notice.js');

const base = { hostname: 'unnn3ing-oss.github.io', top: true, navType: 'navigate', referrerOrigin: '', origin: 'https://unnn3ing-oss.github.io' };

test('shouldShow：舊站從外面進來、重新整理都跳', () => {
  assert.equal(shouldShow(base), true);
  assert.equal(shouldShow({ ...base, navType: 'reload' }), true);
  assert.equal(shouldShow({ ...base, referrerOrigin: 'https://www.google.com' }), true);
});

test('shouldShow：新站、本機、iframe（側邊欄）、站內換頁、上一頁都不跳', () => {
  assert.equal(shouldShow({ ...base, hostname: 'toolbox-site.19jpz-3.workers.dev' }), false);
  assert.equal(shouldShow({ ...base, hostname: 'localhost' }), false);
  assert.equal(shouldShow({ ...base, top: false }), false);
  assert.equal(shouldShow({ ...base, referrerOrigin: base.origin }), false);
  assert.equal(shouldShow({ ...base, navType: 'back_forward' }), false);
  assert.equal(shouldShow({ ...base, navType: 'reload', referrerOrigin: base.origin }), true, '站內頁重新整理仍要跳');
  assert.equal(shouldShow(null), false);
});

test('newUrlFor：舊站路徑換成新站同一頁', () => {
  assert.equal(newUrlFor('/socialmediaeditor/'), 'https://toolbox-site.19jpz-3.workers.dev/');
  assert.equal(newUrlFor('/socialmediaeditor'), 'https://toolbox-site.19jpz-3.workers.dev/');
  assert.equal(newUrlFor('/socialmediaeditor/tools/fbpost/'), 'https://toolbox-site.19jpz-3.workers.dev/tools/fbpost/');
  assert.equal(newUrlFor('/other/'), 'https://toolbox-site.19jpz-3.workers.dev/other/');
  assert.equal(newUrlFor(''), 'https://toolbox-site.19jpz-3.workers.dev/');
});
