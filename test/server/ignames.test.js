// Instagram 帳號簡稱（管理頁 /admin/ig/settings、/fb/ig/accounts 的 label）
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, gErr, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
const UID = 'b'.repeat(32);
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }, { id: '222', name: '少康', access_token: 'PT222' }] };
const RU = 'https://rupload.facebook.com/ig-api-upload/v27.0/5551';
let worker, tokenMod, jobsMod, igMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const jobs = async () => (jobsMod = jobsMod || (await import('../../server/fb/jobs.js')));

async function setup(t, handlers) {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS, ...handlers }); t.after(f.restore);
  igMod = igMod || (await import('../../server/fb/ig.js')); igMod.clearIgCache();
  const { FbCommentTimer } = await import('../../server/index.js');
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(FbCommentTimer, () => env) });
  tokenMod = tokenMod || (await import('../../server/core/token.js'));
  env.SYS_STAFF_ID = 'SYS1';
  const headers = { authorization: 'Bearer ' + (await tokenMod.signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  return { f, env, headers };
}
async function call(env, headers, path, body, raw) {
  const w = await load();
  const init = { method: body === undefined && !raw ? 'GET' : 'POST', headers: { origin: ORIGIN, ...headers } };
  if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await w.fetch(new Request('https://api.test' + path, init), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}
const bytes = (n, v = 7) => new Uint8Array(n).fill(v);
const IGACCT = { 'GET /111': () => ({ id: '111', instagram_business_account: { id: '9001', username: 'tvbs_news' } }), 'GET /222': () => ({ id: '222' }) };
const START = { ref: UID, page: '111', name: 'a.mp4', size: 8, caption: '內文 #tag', at: null, duration: 30 };
// 跑一輪 DO alarm（模擬到點）
async function tick(env, id) {
  const { jobAlarm } = await jobs();
  const inst = env.FB_TIMER.instances.get('job:' + id);
  await jobAlarm(inst.state, env, await inst.state.storage.get('job'));
  return inst.state.storage.get('job');
}
const JID = 'ig:' + UID + ':111';

test('IG 簡稱：管理頁讀寫，/fb/ig/accounts 帶 label；沒設定或清空就不帶', async (t) => {
  const { env, headers } = await setup(t, { ...IGACCT });
  const admin = { authorization: 'Bearer ' + await tokenMod.signToken(env.SESSION_SECRET, 'admin', nowSec() + 600) };
  const { upsertAccount } = await import('../../server/fb/iglogin.js');
  await upsertAccount(env, { id: '777', username: 'tvbs_wealth', token: 'BISU', expires: 0, via: 'unified' });
  assert.notEqual((await call(env, {}, '/admin/ig/settings')).status, 200, '沒登入不能讀');
  let r = await call(env, admin, '/admin/ig/settings');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.accounts, [{ id: '9001', username: 'tvbs_news', page: '新聞', short: '' }, { id: '777', username: 'tvbs_wealth', page: '', short: '' }]);
  r = await call(env, admin, '/admin/ig/settings', { accounts: [{ id: '9001', short: ' 新聞  IG脆 ' }, { id: '777', short: '財經' }] });
  assert.deepEqual(r.body.data.accounts.map((a) => a.short), ['新聞 IG脆', '財經']);
  assert.deepEqual((await call(env, headers, '/fb/ig/accounts')).body.data.map((a) => a.label), ['新聞 IG脆', '財經']);
  r = await call(env, admin, '/admin/ig/settings', { accounts: [{ id: '9001', short: '' }] });
  assert.deepEqual(r.body.data.accounts.map((a) => a.short), ['', '財經'], '空白＝清掉，沒送的保留');
  assert.ok(!('label' in (await call(env, headers, '/fb/ig/accounts')).body.data[0]));
  assert.equal((await call(env, admin, '/admin/ig/settings', { accounts: [{ id: '9001', short: '字'.repeat(21) }] })).status, 400);
});
