// 工具使用紀錄 /usage：只記員工編號登入、白名單、detail 由後端組、進入 30 分鐘只記一次、操作紀錄「使用」類別篩選
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));
async function call(env, path, init = {}) {
  const w = await load();
  const r = await w.fetch(new Request('https://api.test' + path, { ...init, headers: { origin: ORIGIN, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) } }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}
const bearer = (t) => ({ authorization: 'Bearer ' + t });
const post = (env, h, path, body) => call(env, path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
async function adminH(env) {
  const { signToken } = await tok();
  return bearer(await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600));
}
const PW = 'password-123';
async function tokenOf(env, staffId) {
  const r = await call(env, '/admin/staff/' + staffId + '/reset', { method: 'POST', headers: await adminH(env) });
  const l = await call(env, '/auth', { method: 'POST', body: JSON.stringify({ staffId, code: r.body.data.setup.code, newPassword: PW }) });
  return bearer(l.body.data.token);
}
async function setup() {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const adm = await adminH(env);
  const d = (await call(env, '/admin/staff', { headers: adm })).body.data;
  const g = d.groups.find((x) => x.name === '發文').id;
  await post(env, adm, '/admin/staff', { id: 'A1', name: '甲', group: g });
  return { env, adm, a1: await tokenOf(env, 'A1') };
}
const rows = (env) => env.DB.raw.prepare("SELECT uid, name, action, detail FROM fb_audit WHERE action LIKE 'use_%' ORDER BY id").all().map((r) => ({ ...r }));

test('未登入不記、白名單外 400、登入後記到操作紀錄（detail 由後端組）', async () => {
  const { env, a1 } = await setup();
  const r0 = await post(env, {}, '/usage', { tool: 'pattern', act: 'download', n: 2 });
  assert.equal(r0.status, 200); assert.equal(r0.body.data.logged, false);
  assert.equal((await post(env, a1, '/usage', { tool: 'fbpost', act: 'download' })).status, 400, '不在白名單的工具');
  assert.equal((await post(env, a1, '/usage', { tool: 'pattern', act: 'open' })).status, 400, '不在白名單的動作');
  assert.equal((await post(env, a1, '/usage', { tool: 'pattern', act: 'download', n: 0 })).status, 400);
  assert.equal((await post(env, a1, '/usage', { tool: 'pattern', act: 'download', n: 1000 })).status, 400);
  assert.equal((await post(env, a1, '/usage', { tool: 'linepush', act: 'super8', mode: 'x' })).status, 400);
  assert.equal((await post(env, a1, '/usage', { tool: 'pattern', act: 'download', n: 3 })).body.data.logged, true);
  assert.equal((await post(env, a1, '/usage', { tool: 'linepush', act: 'super8', n: 2, mode: 'news', title: '不該被存' })).body.data.logged, true);
  assert.deepEqual(rows(env), [
    { uid: 'A1', name: '甲', action: 'use_pattern_download', detail: 'n=3' },
    { uid: 'A1', name: '甲', action: 'use_linepush_super8', detail: 'n=2 mode=news' }
  ]);
});

test('進入同一人同一工具 30 分鐘只記一次；下載每次都記', async () => {
  const { env, a1 } = await setup();
  assert.equal((await post(env, a1, '/usage', { tool: 'fbreports', act: 'open' })).body.data.logged, true);
  const dup = await post(env, a1, '/usage', { tool: 'fbreports', act: 'open' });
  assert.equal(dup.body.data.logged, false); assert.equal(dup.body.data.dup, true);
  assert.equal((await post(env, a1, '/usage', { tool: 'livereq', act: 'open' })).body.data.logged, true, '不同工具分開算');
  env.DB.raw.prepare("UPDATE fb_audit SET at = at - 31 * 60000 WHERE action = 'use_fbreports_open'").run();
  assert.equal((await post(env, a1, '/usage', { tool: 'fbreports', act: 'open' })).body.data.logged, true, '超過 30 分鐘再記');
  await post(env, a1, '/usage', { tool: 'resize', act: 'download', n: 1 });
  await post(env, a1, '/usage', { tool: 'resize', act: 'download', n: 1 });
  assert.equal(rows(env).filter((r) => r.action === 'use_resize_download').length, 2);
});

test('操作紀錄類別：use 只列使用紀錄，tool／admin 不含使用紀錄', async () => {
  const { env, adm, a1 } = await setup();
  const { audit } = await import('../../server/core/staff.js');
  await audit(env, { uid: 'A1', name: '甲' }, 'publish', '111', '111_1');
  await post(env, a1, '/usage', { tool: 'collage', act: 'download', n: 1 });
  const list = async (src) => (await call(env, '/admin/audit?days=1&src=' + src, { headers: adm })).body.data.map((r) => r.action);
  assert.deepEqual(await list('use'), ['use_collage_download']);
  assert.deepEqual(await list('tool'), ['publish']);
  const admin = await list('admin');
  assert.ok(!admin.includes('use_collage_download') && !admin.includes('publish'));
});
