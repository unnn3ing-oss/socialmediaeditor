const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../shell/handoff.js');
const OPENER = { name: 'opener' };
const good = (over = {}) => ({ source: OPENER, origin: 'https://unnn3ing-oss.github.io', data: { source: 'hottopic', type: 'handoff', v: 1, nonce: 'n1', url: 'https://news.tvbs.com.tw/a/1', title: '標題\r\n第二行', ...over } });
const ctx = { opener: OPENER, nonce: 'n1' };

test('acceptHandoff：來源、origin、nonce 都對 → 通過，標題換行正規化', async () => {
  const { acceptHandoff } = await load();
  assert.deepEqual(acceptHandoff(good(), ctx), { url: 'https://news.tvbs.com.tw/a/1', title: '標題\n第二行' });
});

test('acceptHandoff：origin 不是熱門新聞庫 → 拒絕（偽裝成別的網站）', async () => {
  const { acceptHandoff } = await load();
  for (const origin of ['https://evil.example', 'https://unnn3ing-oss.github.io.evil.example', 'http://unnn3ing-oss.github.io', 'https://other-user.github.io', 'null', '']) {
    assert.equal(acceptHandoff({ ...good(), origin }, ctx), null, origin);
  }
});

test('acceptHandoff：寄件視窗不是 opener（例如被嵌入的 iframe、別的視窗）→ 拒絕', async () => {
  const { acceptHandoff } = await load();
  assert.equal(acceptHandoff({ ...good(), source: { name: 'other' } }, ctx), null);
  assert.equal(acceptHandoff({ ...good(), source: null }, ctx), null);
  assert.equal(acceptHandoff(good(), { opener: null, nonce: 'n1' }), null);
});

test('acceptHandoff：nonce 錯誤、已作廢（空）或缺少 → 拒絕', async () => {
  const { acceptHandoff } = await load();
  assert.equal(acceptHandoff(good({ nonce: 'x' }), ctx), null);
  assert.equal(acceptHandoff(good({ nonce: undefined }), ctx), null);
  assert.equal(acceptHandoff(good({ nonce: '' }), { opener: OPENER, nonce: '' }), null);
  assert.equal(acceptHandoff(good(), { opener: OPENER, nonce: '' }), null);
});

test('acceptHandoff：訊息格式不對 → 拒絕', async () => {
  const { acceptHandoff } = await load();
  for (const over of [{ source: 'x' }, { type: 'other' }, { v: 2 }, { url: 5 }, { url: '' }]) {
    assert.equal(acceptHandoff(good(over), ctx), null, JSON.stringify(over));
  }
  assert.equal(acceptHandoff({ ...good(), data: null }, ctx), null);
  assert.equal(acceptHandoff({ ...good(), data: 'hottopic' }, ctx), null);
  assert.equal(acceptHandoff(null, ctx), null);
});

test('acceptHandoff：網址必須是 https、無帳密、不過長；標題不是字串就當沒有，過長截斷', async () => {
  const { acceptHandoff } = await load();
  for (const url of ['http://news.tvbs.com.tw/a', 'javascript:alert(1)', 'not-a-url', 'https://u:p@news.tvbs.com.tw/a', 'https://a.com/' + 'x'.repeat(2100)]) {
    assert.equal(acceptHandoff(good({ url }), ctx), null, url);
  }
  assert.equal(acceptHandoff(good({ title: 5 }), ctx).title, '');
  assert.equal(acceptHandoff(good({ title: '字'.repeat(600) }), ctx).title.length, 500);
});

test('newNonce：32 個十六進位字元，每次不同', async () => {
  const { newNonce } = await load();
  const a = newNonce(), b = newNonce();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});
