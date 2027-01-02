// 新聞批次排程後端：sitemap 解析、清單、認領去重、結果回寫、刪除回寫
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const SITEMAP = 'https://news.tvbs.com.tw/sitemap/news-sitemap';
const nowSec = () => Math.floor(Date.now() / 1000);
const item = (path, at, title) => `<url><loc>https://news.tvbs.com.tw/${path}</loc><news:news><news:publication_date>${at}</news:publication_date><news:title>${title}</news:title></news:news></url>`;
const XML = '<urlset>' + item('world/4000001', '2026-12-30T10:00:00+08:00', '舊的') + item('local/4000009', '2026-12-30T12:00:00+08:00', '社會')
  + item('world/4000002', '2026-12-30T11:00:00+08:00', '新的 &amp; 好的') + '</urlset>';

test('parseSitemap：只取指定分類、新到舊、解實體', async () => {
  const { parseSitemap } = await import('../../server/fb/newsbatch.js');
  const r = parseSitemap(XML, 'world');
  assert.deepEqual(r.map((x) => x.aid), ['4000002', '4000001']);
  assert.deepEqual(parseSitemap(XML, ['world', 'local']).map((x) => [x.aid, x.cat]), [['4000009', 'local'], ['4000002', 'world'], ['4000001', 'world']]);
  assert.deepEqual(parseSitemap(XML, ['不存在']), []);
  assert.deepEqual(r[0], { aid: '4000002', cat: 'world', url: 'https://news.tvbs.com.tw/world/4000002', title: '新的 & 好的', at: Date.parse('2026-12-30T11:00:00+08:00') });
  assert.deepEqual(parseSitemap('<html>改版了</html>', 'world'), []);
});

async function setup(t, pages = [{ id: '444', name: 'P', short: '國際＋', rd: 'intl', order: 1, shown: true }]) {
  const nb = await import('../../server/fb/newsbatch.js');
  nb.resetNewsCache();
  const worker = (await import('../../server/index.js')).default;
  const { signToken } = await import('../../server/core/token.js');
  const { setAccessState } = await import('../../server/fb/access.js');
  const f = installFetch({ [SITEMAP]: () => new Response(XML, { headers: { 'content-type': 'application/xml' } }) });
  t.after(f.restore);
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  await setAccessState(env, { mode: 'company', reason: '' });
  const req = async (who, method, path, body) => {
    const headers = { origin: ORIGIN, 'content-type': 'application/json', ...(who ? { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, who, 1)) } : {}) };
    const r = await worker.fetch(new Request('https://api.test' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  nb.setPagesForTest(async () => pages);
  t.after(() => nb.setPagesForTest(null));
  return { env, req, nb, f };
}

test('GET /fb/news：沒存過設定時＝國際 RD 的粉專抓國際；沒登入 401；沒有可用帳號給原因且不能認領', async (t) => {
  const { req } = await setup(t);
  assert.equal((await req(null, 'GET', '/fb/news')).status, 401);
  const r = await req('SYS1', 'GET', '/fb/news');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.account, '444');
  assert.deepEqual(r.body.data.accounts.map((a) => [a.id, a.platform, a.short, a.cfg.cats]), [['444', 'fb', '國際＋', ['world']]]);
  assert.deepEqual(r.body.data.items.map((x) => [x.aid, x.record]), [['4000002', null], ['4000001', null]]);
  for (const pages of [[], [{ id: '1', short: 'a', rd: 'intl' }, { id: '2', short: 'b', rd: 'intl' }]]) {
    const b = await setup(t, pages);
    const d = (await b.req('SYS1', 'GET', '/fb/news')).body.data;
    assert.equal(d.account, null);
    assert.ok(d.accountError);
    assert.equal((await b.req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '1' })).status, 400);
  }
});

test('GET /fb/news：帶社群頭貼；Graph 讀不到就不帶 pic，清單照常', async (t) => {
  const { req, f } = await setup(t, [{ id: '444', short: '國際＋', rd: 'intl', token: 'T' }]);
  f.restore();
  const g = installFetch({
    [SITEMAP]: () => new Response(XML, { headers: { 'content-type': 'application/xml' } }),
    'GET /444': () => ({ picture: { data: { url: 'https://scontent.example.fbcdn.net/p.jpg' } } })
  });
  t.after(g.restore);
  const d = (await req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(d.accounts[0].pic, 'https://scontent.example.fbcdn.net/p.jpg');
  const bad = await setup(t, [{ id: '444', short: '國際＋', rd: 'intl', token: 'T' }]);
  const b = (await bad.req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(b.accounts[0].pic, undefined);
  assert.equal(b.items.length, 2);
});

test('管理頁設定：各帳號各自的分類；停用的帳號抓不到也不能認領；壞格式拒收', async (t) => {
  const { env, req, nb } = await setup(t, [{ id: '444', short: '國際＋', rd: 'intl' }, { id: '555', short: '主粉', rd: 'news' }]);
  const cfg = { on: true, cats: ['local', 'world'], open: '09:00', close: '18:00', gap: 15, count: 3 };
  for (const bad of [{ ...cfg, cats: ['x'] }, { ...cfg, cats: [] }, { ...cfg, open: '18:00' }, { ...cfg, gap: 7 }]) assert.equal(nb.validConfig({ accounts: { 555: bad } }), null);
  for (const gap of [5, 10]) assert.equal(nb.validConfig({ accounts: { 555: { ...cfg, gap } } })['555'].gap, gap);
  await nb.saveNewsConfig(env, nb.validConfig({ accounts: { 555: cfg, 444: { ...cfg, on: false } } }));
  const state = await nb.newsAdminState(env);
  assert.deepEqual(state.accounts.map((a) => [a.id, a.cfg.on]), [['444', false], ['555', true]]);
  const d = (await req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(d.account, '555');
  assert.deepEqual(d.items.map((x) => x.cat), ['local', 'world', 'world']);
  assert.equal((await req('SYS1', 'GET', '/fb/news?account=444')).body.data.account, null);
  assert.equal((await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '444' })).status, 400);
  assert.equal((await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '555' })).body.data.claimed, true);
});

test('Threads 帳號：sendId 合法、取消排程工作後紀錄變 deleted', async (t) => {
  const { env, req, nb } = await setup(t);
  const { listAccounts } = await import('../../server/fb/threads.js');
  await listAccounts(env);   // 建表
  env.DB.raw.prepare("INSERT INTO threads_accounts (id, username, token, short) VALUES ('111', 'n', 'x', '新聞')").run();
  await nb.saveNewsConfig(env, { 'th:111': { on: true, cats: ['world'], open: '08:00', close: '16:00', gap: 30, count: 5 } });
  const c = (await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: 'th:111' })).body.data;
  assert.match(c.sendId, /^[A-Za-z0-9-]{8,64}$/);
  const jobId = 'th-111-0123456789ab';
  await req('SYS1', 'POST', '/fb/news/result', { aid: '4000001', page: 'th:111', status: 'scheduled', postId: jobId, at: nowSec() + 3600 });
  await nb.markNewsDeleted(env, jobId);
  const d = (await req('SYS1', 'GET', '/fb/news?account=th:111')).body.data;
  assert.equal(d.items.find((x) => x.aid === '4000001').record.status, 'deleted');
});

test('sitemap 讀不到＝錯誤', async (t) => {
  const { req, f } = await setup(t);
  f.restore();
  const g = installFetch({ [SITEMAP]: () => new Response('', { status: 500 }) });
  t.after(g.restore);
  const r = await req('SYS1', 'GET', '/fb/news?fresh=1');
  assert.equal(r.body.ok, false);
});

test('認領：只成功一次；failed 同 sendId 可再認領、deleted 換新 sendId、scheduled／unknown 不可', async (t) => {
  const { req } = await setup(t);
  const claim = async (aid = '4000001') => (await req('SYS1', 'POST', '/fb/news/claim', { aid, page: '444' })).body.data;
  const done = (status, extra = {}) => req('SYS1', 'POST', '/fb/news/result', { aid: '4000001', page: '444', status, ...extra });
  const both = await Promise.all([claim(), claim()]);
  assert.deepEqual(both.map((x) => x.claimed).sort(), [false, true]);
  const first = both.find((x) => x.claimed).sendId;
  assert.match(first, /^[A-Za-z0-9-]{8,64}$/);
  await done('failed');
  assert.deepEqual(await claim(), { claimed: true, sendId: first, status: 'claimed' });
  await done('unknown');
  assert.equal((await claim()).claimed, false);
  await done('scheduled', { postId: '444_9', at: nowSec() + 3600 });
  assert.equal((await claim()).claimed, false);
  await done('deleted');
  const again = await claim();
  assert.equal(again.claimed, true);
  assert.notEqual(again.sendId, first);
  assert.equal((await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '999' })).status, 400);
  assert.equal((await req('SYS1', 'POST', '/fb/news/claim', { aid: 'x', page: '444' })).status, 400);
});

test('排程發布取消貼文後，紀錄變 deleted 並顯示在清單', async (t) => {
  const { env, req, nb } = await setup(t);
  await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '444' });
  await req('SYS1', 'POST', '/fb/news/result', { aid: '4000001', page: '444', status: 'scheduled', postId: '444_9', at: nowSec() + 3600 });
  await nb.markNewsDeleted(env, '444_9');
  const d = (await req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(d.items.find((x) => x.aid === '4000001').record.status, 'deleted');
});

test('認領中斷超過 10 分鐘：清單顯示 failed，可再認領且 sendId 不變', async (t) => {
  const { env, req } = await setup(t);
  const claim = async () => (await req('SYS1', 'POST', '/fb/news/claim', { aid: '4000001', page: '444' })).body.data;
  const first = await claim();
  env.DB.raw.prepare('UPDATE autopost_items SET updated = ?').run(Date.now() - 11 * 60000);
  const d = (await req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(d.items.find((x) => x.aid === '4000001').record.status, 'failed');
  assert.deepEqual(await claim(), { claimed: true, sendId: first.sendId, status: 'claimed' });
});

test('回報只收認領中的自己那筆；unknown 只能解除成 deleted', async (t) => {
  const { env, req } = await setup(t);
  const item = { aid: '4000001', page: '444' };
  const report = async (status) => (await req('SYS1', 'POST', '/fb/news/result', { ...item, status })).body.data.ok;
  const status = () => env.DB.raw.prepare('SELECT status FROM autopost_items').get().status;
  await req('SYS1', 'POST', '/fb/news/claim', item);
  assert.equal(await report('unknown'), true);
  assert.equal(await report('failed'), false);
  assert.equal(status(), 'unknown');
  assert.equal(await report('deleted'), true);
  assert.equal(await report('scheduled'), false);
  assert.equal(status(), 'deleted');
});

test('合併儲存不清掉沒列到的帳號；隱藏的 Threads 帳號不列', async (t) => {
  const { env, nb } = await setup(t);
  const { listAccounts } = await import('../../server/fb/threads.js');
  await listAccounts(env);
  env.DB.raw.prepare("INSERT INTO threads_accounts (id, username, token, short, show) VALUES ('111', 'n', 'x', '新聞', 0)").run();
  const cfg = { on: true, cats: ['world'], open: '08:00', close: '16:00', gap: 30, count: 5 };
  await nb.saveNewsConfig(env, { 999: cfg });
  await nb.saveNewsConfig(env, { 444: cfg });
  const v = JSON.parse(env.DB.raw.prepare("SELECT v FROM fb_settings WHERE k = 'newsbatch'").get().v);
  assert.deepEqual(Object.keys(v.accounts).sort(), ['444', '999']);
  assert.deepEqual((await nb.newsAdminState(env)).accounts.map((a) => a.id), ['444']);
  assert.equal(nb.validConfig({ accounts: { 444: { ...cfg, open: '08:03' } } }), null);
});

test('分轉查重只回傳指定帳號及指定稿號的狀態', async t => {
  const { req } = await setup(t);
  await req('SYS1','POST','/fb/news/claim',{page:'444',aid:'4999999'});
  const result = (await req('SYS1','GET','/fb/news?account=444&include=4999999,4999998,abc')).body.data;
  assert.equal(result.extraRecords['4999999'].status,'claimed');
  assert.equal(result.extraRecords['4999998'],null);
  assert.equal(Object.keys(result.extraRecords).length,2);
});

test('GET /fb/news：Threads 帳號帶頭貼（/v1.0/me 的 threads_profile_picture_url）', async (t) => {
  const { env, req, nb, f } = await setup(t, []);
  f.restore();
  const T = await import('../../server/fb/threads.js');
  await T.upsertAccount(env, { id: '111', username: 'tbx', token: 'LONGTOKEN', expires: Date.now() + 86400000 });
  await nb.saveNewsConfig(env, nb.validConfig({ accounts: { 'th:111': { on: true, cats: ['world'], open: '08:00', close: '16:00', gap: 30, count: 5 } } }));
  const asked = [];
  const g = installFetch({
    [SITEMAP]: () => new Response(XML, { headers: { 'content-type': 'application/xml' } }),
    'GET https://graph.threads.com/v1.0/me': (c) => { asked.push(c); return { threads_profile_picture_url: 'https://scontent.example.cdninstagram.com/t.jpg' }; }
  });
  t.after(g.restore);
  const d = (await req('SYS1', 'GET', '/fb/news')).body.data;
  assert.equal(d.accounts[0].pic, 'https://scontent.example.cdninstagram.com/t.jpg');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].query.fields, 'threads_profile_picture_url');
});
