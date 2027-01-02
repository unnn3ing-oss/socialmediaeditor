// RD 區段的顯示名稱以管理後台的粉專簡稱為準（sdk/rdnames.js）
const test = require('node:test');
const assert = require('node:assert/strict');

test('區段名稱＝指到該區段的粉專簡稱；沒指定用預設；值班是否新聞看 RD 區段', async () => {
  const N = await import('../sdk/rdnames.js');
  assert.equal(N.rdLabel('news'), '主粉');
  assert.equal(N.rdLabel('threads'), '新聞脆');
  let changed = 0;
  N.onRdNames(() => { changed++; });
  N.setRdPages([{ id: '2', short: 'TVBS新聞B', order: 2, rd: 'news' }, { id: '1', short: '頭條', order: 1, rd: 'news' }, { id: '3', short: '追星', order: 3, rd: 'ent' }]);
  N.setRdThreads([{ id: '9', short: '頭條', rd: 'threads' }]);
  assert.equal(changed, 2);
  assert.deepEqual(['news', 'ent', 'shaokang', 'threads', 'x'].map(N.rdLabel), ['頭條', '追星', '少康粉', '頭條 Threads', 'x']);
  assert.deepEqual(['news', 'threads', 'x'].map(N.rdTab), ['頭條', '頭條', ''], '分頁名稱不加 Threads');
  const list = [{ short: '頭條', rd: 'news' }, { short: '舊聞新聞', rd: '' }];
  assert.equal(N.isNewsPage(list[0], list), true, '改名後仍是新聞');
  assert.equal(N.isNewsPage(list[1], list), false, '有設定 RD 區段時不看名稱');
  assert.equal(N.isNewsPage({ short: 'TVBS 新聞', rd: '' }, [{ short: 'TVBS 新聞', rd: '' }]), true, '後台都沒設主粉區段才看名稱');
});
