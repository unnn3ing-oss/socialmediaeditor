const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../shell/handoff.js');
const dec = (qs) => { const q = new URLSearchParams(qs); return { url: q.get('qfurl'), title: q.get('qftitle'), keys: [...q.keys()] }; };

test('parseHandoff：網址與標題轉成 qfurl／qftitle，標題保留換行與符號', async () => {
  const { parseHandoff } = await load();
  const r = dec(parseHandoff('?url=' + encodeURIComponent('https://news.tvbs.com.tw/a/1?x=1&y=2') + '&title=' + encodeURIComponent('第一行\r\n第二行 & #1')));
  assert.equal(r.url, 'https://news.tvbs.com.tw/a/1?x=1&y=2');
  assert.equal(r.title, '第一行\n第二行 & #1');
});

test('parseHandoff：沒有標題就不帶 qftitle；超過 500 字截斷', async () => {
  const { parseHandoff } = await load();
  assert.deepEqual(dec(parseHandoff('?url=https://news.tvbs.com.tw/a/1')).keys, ['qfurl']);
  assert.deepEqual(dec(parseHandoff('?url=https://news.tvbs.com.tw/a/1&title=%20%20')).keys, ['qfurl']);
  assert.equal(dec(parseHandoff('?url=https://news.tvbs.com.tw/a/1&title=' + '字'.repeat(600))).title.length, 500);
});

test('parseHandoff：沒有網址、非 https、帶帳密、亂碼、過長 → null', async () => {
  const { parseHandoff } = await load();
  for (const s of ['', '?title=x', '?url=', '?url=http://news.tvbs.com.tw/a', '?url=javascript:alert(1)', '?url=not-a-url',
    '?url=https://u:p@news.tvbs.com.tw/a', '?url=https://a.com/' + 'x'.repeat(2100)]) {
    assert.equal(parseHandoff(s), null, s);
  }
});

test('stripHandoff：只拿掉 url／title，保留其他參數', async () => {
  const { stripHandoff } = await load();
  assert.equal(stripHandoff('?url=https://a.com&title=x'), '');
  assert.equal(stripHandoff('?url=https://a.com&env=dev&title=x'), '?env=dev');
});
