// 操作紀錄的 Threads／IG 紀錄（server/core/auditsocial.js）：帳號顯示名稱、貼文網址；管理頁認得每個工具動作
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mkEnv } = require('../helpers/fake-env.js');

const JOB = 'th-111-0123456789ab';
// 假的排程工作（Durable Object）：job-status 回 jobs[名稱]
const timer = (jobs, asked) => ({
  idFromName: (n) => n,
  get: (n) => ({ fetch: async () => { asked.push(n); return Response.json({ ok: true, ...(jobs[n.slice(4)] || { status: 'none' }) }); } })
});
const load = async () => ({
  S: await import('../../server/core/auditsocial.js'),
  T: await import('../../server/fb/threads.js'),
  audit: (await import('../../server/core/staff.js')).audit
});
const rows = async (env) => (await env.DB.prepare('SELECT id, action, page, post, detail FROM fb_audit ORDER BY id').all()).results;

test('Threads 紀錄：帳號顯示簡稱；發布完成的給貼文網址並記回紀錄（工作清掉後仍有）', async () => {
  const { S, T, audit } = await load();
  const asked = [], jobs = { [JOB]: { status: 'done', result: { postId: '1', permalink: 'https://www.threads.com/@tbx/post/AbC' } } };
  const env = mkEnv({ FB_TIMER: timer(jobs, asked) });
  await T.upsertAccount(env, { id: '111', username: 'tbx', token: 'X', expires: Date.now() + 86400000 });
  await audit(env, { uid: 'A001', name: '甲' }, 'threads_publish', '111', JOB, 'kind=text');
  const [r] = await S.withSocial(env, await rows(env));
  assert.equal(r.account, 'tbx');
  assert.equal(r.accountTip, 'Threads @tbx');
  assert.equal(r.url, 'https://www.threads.com/@tbx/post/AbC');
  delete jobs[JOB]; asked.length = 0;
  const [again] = await S.withSocial(env, await rows(env));
  assert.equal(again.url, 'https://www.threads.com/@tbx/post/AbC');
  assert.equal(asked.length, 0, '已記下網址就不再問工作');
});

test('Threads 紀錄：還沒發布、失敗、已清除給狀態不給網址；帳號移除只剩 ID', async () => {
  const { S, audit } = await load();
  const ids = ['th-222-000000000001', 'th-222-000000000002', 'th-222-000000000003'];
  const env = mkEnv({ FB_TIMER: timer({ [ids[0]]: { status: 'pending' }, [ids[1]]: { status: 'failed' } }, []) });
  for (const id of ids) await audit(env, { uid: 'A001', name: '甲' }, 'threads_schedule', '222', id, 'at=1');
  const out = await S.withSocial(env, await rows(env));
  assert.deepEqual(out.map((r) => [r.url, r.linkState, r.account]), [[undefined, '尚未發布', undefined], [undefined, '發布失敗', undefined], [undefined, '查無連結', undefined]]);
});

test('IG 紀錄：帳號顯示 IG 帳號名，已發布給貼文網址', async () => {
  const { S, audit } = await load();
  const env = mkEnv();
  await env.DB.prepare('CREATE TABLE fb_ig_jobs (ref TEXT, page TEXT, container TEXT, username TEXT, permalink TEXT, state TEXT)').run();
  await env.DB.prepare("INSERT INTO fb_ig_jobs VALUES ('a', '999', '555', 'tvbs_ig', 'https://www.instagram.com/p/XyZ/', 'published')").run();
  await audit(env, { uid: 'A001', name: '甲' }, 'ig_publish', '999', '555', '');
  const [r] = await S.withSocial(env, await rows(env));
  assert.deepEqual([r.account, r.accountTip, r.url], ['@tvbs_ig', 'Instagram @tvbs_ig', 'https://www.instagram.com/p/XyZ/']);
});

test('管理頁認得每個工具動作：歸「工具」、有中文名稱', async () => {
  const { TOOL_ACTIONS } = await import('../../server/core/staff.js');
  const js = fs.readFileSync(path.join(__dirname, '../../admin/admin.js'), 'utf8');
  const keys = (name) => new Set([...new RegExp('var ' + name + ' = \\{([\\s\\S]*?)\\};').exec(js)[1].matchAll(/(\w+):/g)].map((m) => m[1]));
  const tool = keys('AU_TOOL'), label = keys('SF_ACT');
  assert.deepEqual(TOOL_ACTIONS.filter((a) => !tool.has(a)), [], 'AU_TOOL 缺');
  assert.deepEqual(TOOL_ACTIONS.filter((a) => !label.has(a)), [], 'SF_ACT 缺');
});
