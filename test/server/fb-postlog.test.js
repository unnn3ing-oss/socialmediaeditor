const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const GAS = 'https://script.google.com/macros/s/AKfy_log-456/exec';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));

async function setup(t, gas, extra = {}) {
  const f = installFetch({ [GAS]: gas }); t.after(f.restore);
  const env = mkEnv({ POSTLOG_URL: GAS, POSTLOG_TOKEN: 'log-token-123456', ...extra });
  const { signToken } = await tok();
  env.SYS_STAFF_ID = 'SYS1';
  const headers = { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  const w = await load();
  const call = async (body) => {
    const r = await w.fetch(new Request('https://api.test/fb/postlog', { method: 'POST', headers, body: JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  return { f, env, call };
}
const ROW = (o = {}) => ({ page: '少康', at: 1764925800, articleId: '4061147', title: '開票夜煙火燒毀工廠', message: '小編文\n【標題】\n#tag', link: 'https://news.tvbs.com.tw/local/4061147', postUrl: 'https://www.facebook.com/259369087577045_1625687319594682', rd: '2026.12!F1065', ...o });

test('發文紀錄：補 token 與送出者、只留已知欄位、回 results', async (t) => {
  const { f, call } = await setup(t, () => ({ ok: true, results: [{ ok: true, serial: '工具箱-0001', cell: '2026.12!A2' }] }));
  const r = await call({ rows: [ROW({ extra: 'x' })] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.results, [{ ok: true, serial: '工具箱-0001', cell: '2026.12!A2' }]);
  assert.equal(f.calls[0].path, GAS);
  assert.deepEqual(f.calls[0].body, { token: 'log-token-123456', action: 'log', rows: [{ ...ROW(), by: 'SYS1' }] });
});

test('發文紀錄：格式驗證；RD 格子不對只留空', async (t) => {
  const { f, call } = await setup(t, () => ({ ok: true, results: [] }));
  for (const rows of [[], Array(21).fill(ROW()), [ROW({ page: '' })], [ROW({ at: 'x' })], [ROW({ articleId: 'abc' })], [ROW({ postUrl: 'https://evil.test/x' })], [ROW({ link: 'javascript:alert(1)' })], [ROW({ message: 'x'.repeat(5001) })]]) {
    const r = await call({ rows });
    assert.equal(r.status, 400, JSON.stringify(rows).slice(0, 80));
  }
  assert.equal(f.calls.length, 0);
  const r = await call({ rows: [ROW({ rd: 'AE1370' }), ROW({ articleId: '', link: '', rd: undefined })] });
  assert.equal(r.status, 200);
  assert.deepEqual(f.calls[0].body.rows.map((x) => [x.rd, x.articleId, x.link]), [['', '4061147', 'https://news.tvbs.com.tw/local/4061147'], ['', '', '']]);
});

test('發文紀錄：沒設定回 postlog_off；Apps Script 失敗回 postlog_failed', async (t) => {
  const { call } = await setup(t, () => ({ ok: false, error: '金鑰不符' }), { POSTLOG_URL: '' , POSTLOG_TOKEN: '' });
  const off = await call({ rows: [ROW()] });
  assert.equal(off.body.code, 'postlog_off');
  const t2 = await setup(t, () => ({ ok: false, error: '金鑰不符' }));
  const bad = await t2.call({ rows: [ROW()] });
  assert.equal(bad.status, 502);
  assert.equal(bad.body.code, 'postlog_failed');
  assert.match(bad.body.error, /金鑰不符/);
});

test('發文紀錄：Threads 列帶 jobId 不轉給 Apps Script，記下格子等發布完成補連結；補連結核對序號', async (t) => {
  let calls = 0;
  const { f, env, call } = await setup(t, (c) => (++calls === 1
    ? { ok: true, results: [{ ok: true, serial: '工具箱-0007', cell: '2026.12!A8' }] }
    : { ok: true, results: [{ ok: true }] }));
  const r = await call({ rows: [ROW({ page: '新聞 Threads', postUrl: '', jobId: 'th-111-abc' })] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal('jobId' in f.calls[0].body.rows[0], false, '工作 ID 不寫進試算表');
  assert.deepEqual(JSON.parse(await env.CACHE.get('postlog:th:th-111-abc')), { cell: '2026.12!A8', serial: '工具箱-0007' });
  const { postlogLinkJob } = await import('../../server/fb/postlog.js');
  assert.equal(await postlogLinkJob(env, 'th-111-abc', 'https://evil.test/x'), false, '不是 Threads 網址不補');
  assert.equal(await postlogLinkJob(env, 'th-111-abc', 'https://www.threads.com/@tvbs/post/ABC123'), true);
  assert.deepEqual(f.calls.at(-1).body, { token: 'log-token-123456', action: 'link', rows: [{ cell: '2026.12!A8', serial: '工具箱-0007', postUrl: 'https://www.threads.com/@tvbs/post/ABC123' }] });
  assert.equal(await env.CACHE.get('postlog:th:th-111-abc'), null);
  // 已經有 Threads 網址（立即發布等到結果）：直接寫，不記
  const r2 = await call({ rows: [ROW({ page: '新聞 Threads', postUrl: 'https://www.threads.com/@tvbs/post/XYZ', jobId: 'th-111-def' })] });
  assert.equal(r2.status, 200);
  assert.equal(await env.CACHE.get('postlog:th:th-111-def'), null);
  const bad = await call({ rows: [ROW({ jobId: 'a b' })] });
  assert.equal(bad.status, 400);
});
