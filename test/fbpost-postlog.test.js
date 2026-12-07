const test = require('node:test');
const assert = require('node:assert/strict');
let M;
const load = async () => (M = M || (await import('../tools/fbpost/postlog.js')));
const pages = { 111: { short: '新聞', rd: 'news' }, 222: { short: '娛樂', rd: 'ent' } };
const args = (results) => ({ results, pageOf: (id) => pages[id] || null, link: 'https://news.tvbs.com.tw/local/4061147?utm=a#x', title: '第一行\n第二行', msg: '內文', sentAt: Date.UTC(2026, 11, 7, 1, 0, 0), cells: { news: '2026.12!F10' } });

test('發文紀錄列：排程用排程時間、立即用送出時間；失敗、先前已送出、Threads 不記', async () => {
  const { postlogRows } = await load();
  const rows = postlogRows(args([
    { page: '111', ok: true, postId: '111_9', scheduled: true, at: 1765100000 },
    { page: '222', ok: true, postId: '222_9', scheduled: false },
    { page: '222', ok: false, error: 'x' },
    { page: '111', ok: true, dup: true, postId: '111_8' },
    { page: 'th:1', ok: true, threads: true },
  ]));
  assert.deepEqual(rows, [
    { page: '新聞', at: 1765100000, articleId: '4061147', title: '第一行 第二行', message: '內文', link: 'https://news.tvbs.com.tw/local/4061147', postUrl: 'https://www.facebook.com/111_9', rd: '2026.12!F10' },
    { page: '娛樂', at: Math.floor(Date.UTC(2026, 11, 7, 1, 0, 0) / 1000), articleId: '4061147', title: '第一行 第二行', message: '內文', link: 'https://news.tvbs.com.tw/local/4061147', postUrl: 'https://www.facebook.com/222_9', rd: '' },
  ]);
});

test('沒有成功的臉書粉專：不呼叫後端', async () => {
  const { writePostlog } = await load();
  let called = 0;
  const out = await writePostlog({ api: { call: async () => { called++; return {}; } } }, args([{ page: '111', ok: false }]));
  assert.deepEqual(out, []);
  assert.equal(called, 0);
});

test('Threads：有工作 ID 才記，帶 jobId；立即發布完成帶 Threads 網址，排程留空等後端補', async () => {
  const { postlogRows } = await load();
  const pg = { 'th:9': { short: '新聞 Threads', rd: 'threads' } };
  const rows = postlogRows({ ...args([
    { page: 'th:9', threads: true, ok: true, jobId: 'th-9-a', scheduled: true, at: 1765100000, th: 'queued' },
    { page: 'th:9', threads: true, ok: true, jobId: 'th-9-b', th: 'done', permalink: 'https://www.threads.com/@tvbs/post/ABC' },
    { page: 'th:9', threads: true, ok: true, dup: true },
    { page: 'th:9', threads: true, ok: false, jobId: 'th-9-c' },
  ]), pageOf: (id) => pg[id], cells: { threads: '2026.12!X5' } });
  assert.deepEqual(rows.map((r) => [r.page, r.at, r.postUrl, r.rd, r.jobId]), [
    ['新聞 Threads', 1765100000, '', '2026.12!X5', 'th-9-a'],
    ['新聞 Threads', Math.floor(Date.UTC(2026, 11, 7, 1, 0, 0) / 1000), 'https://www.threads.com/@tvbs/post/ABC', '2026.12!X5', 'th-9-b'],
  ]);
});
