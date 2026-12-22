// 後台變更的操作紀錄（server/core/adminlog.js、staff.js）：誰改了什麼；密碼、權杖、密鑰不可寫進紀錄
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const SECRET = '0123456789abcdef0123456789abcdef';
let worker;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
async function call(env, h, method, path, body) {
  const w = await load();
  const r = await w.fetch(new Request('https://api.test' + path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...h }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, { waitUntil() {} });
  return r.json();
}
async function setup(t) {
  const f = installFetch({ 'GET /me/accounts': () => ({ data: [] }), 'GET /oauth/access_token': () => ({ access_token: 'APP' }) }); t.after(f.restore);
  const env = mkEnv({ FB_USER_TOKEN: 'U' });
  const { signToken } = await import('../../server/core/token.js');
  return { env, h: { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600)) } };
}
const rows = async (env, h) => (await call(env, h, 'GET', '/admin/audit?src=admin')).data.slice().reverse();
const brief = (list) => list.map((r) => [r.action, r.post, r.detail]);

test('停用、啟用、換權限組、移除帳號都有紀錄', async (t) => {
  const { env, h } = await setup(t);
  const st = (await call(env, h, 'GET', '/admin/staff')).data;
  const [g1, g2] = [st.groups.find((g) => g.name === '發文'), st.groups.find((g) => g.name === '檢視')];
  await call(env, h, 'POST', '/admin/staff', { id: 'A1', name: '甲', group: g1.id });
  await call(env, h, 'POST', '/admin/staff/A1', { enabled: false });
  await call(env, h, 'POST', '/admin/staff/A1', { enabled: true, group: g2.id });
  await call(env, h, 'POST', '/admin/staff/A1', { contact: '1234' });
  await call(env, h, 'DELETE', '/admin/staff/A1');
  const list = (await rows(env, h)).filter((r) => r.action !== 'add');
  assert.deepEqual(brief(list), [
    ['staff_edit', 'A1', '停用'],
    ['staff_edit', 'A1', '啟用、權限組 發文→檢視'],
    ['staff_edit', 'A1', '聯絡方式已改'],
    ['staff_delete', 'A1', '甲']
  ]);
  assert.equal(list[0].uid, 'ADMIN');
  assert.ok(!JSON.stringify(list).includes('1234'), '聯絡方式的內容不寫進紀錄');
});

test('沒有實際改變的帳號儲存不留紀錄', async (t) => {
  const { env, h } = await setup(t);
  const g = (await call(env, h, 'GET', '/admin/staff')).data.groups.find((x) => x.name === '發文');
  await call(env, h, 'POST', '/admin/staff', { id: 'A1', name: '甲', group: g.id });
  await call(env, h, 'POST', '/admin/staff/A1', { enabled: true, group: g.id });
  assert.deepEqual((await rows(env, h)).map((r) => r.action), ['add']);
});

test('權限組新增、改權限、刪除：寫出加了和拿掉哪些權限', async (t) => {
  const { env, h } = await setup(t);
  const made = (await call(env, h, 'POST', '/admin/staff-groups', { name: '小組', perms: ['view', 'post'] })).data.groups.find((g) => g.name === '小組');
  await call(env, h, 'POST', '/admin/staff-groups', { id: made.id, name: '大組', perms: ['view', 'delete'] });
  await call(env, h, 'DELETE', '/admin/staff-groups/' + made.id);
  const list = await rows(env, h);
  assert.deepEqual(list.map((r) => [r.action, r.post]), [['group_add', '小組'], ['group_edit', '大組'], ['group_del', '大組']]);
  assert.equal(list[1].detail, '改名 小組→大組；加：刪除貼文；拿掉：新增發文（含排入 Rundown）');
});

test('功能開關、權杖與密鑰、共用設定都有紀錄，且不含任何密鑰內容', async (t) => {
  const { env, h } = await setup(t);
  await call(env, h, 'POST', '/admin/fb/access', { mode: 'admin', reason: '換權杖' });
  await call(env, h, 'POST', '/admin/selfreg', { on: true, tools: ['pattern'] });
  const p = (await call(env, h, 'POST', '/admin/fb/profiles', { name: '備用' })).data.created;
  await call(env, h, 'DELETE', '/admin/fb/profiles/' + p);
  await call(env, h, 'POST', '/admin/fb/app', { appId: '123456', secret: SECRET });
  await call(env, h, 'DELETE', '/admin/fb/token');
  await call(env, h, 'POST', '/admin/fb/presets', { presets: [{ name: '訂閱', body: '歡迎訂閱' }] });
  const list = await rows(env, h);
  assert.deepEqual(brief(list), [
    ['sw_access', '', 'mode=admin'],
    ['sw_selfreg', '', 'on=開 tools=pattern'],
    ['tok_group_add', '', 'name=備用'],
    ['tok_group_del', p, ''],
    ['app_save', 'Facebook', 'appId=123456'],
    ['tok_clear', '', ''],
    ['set_presets', '', '']
  ]);
  assert.ok(!JSON.stringify(list).includes(SECRET), '密鑰不可寫進紀錄');
});

test('失敗、讀取、試跑不留紀錄', async (t) => {
  const { env, h } = await setup(t);
  await call(env, h, 'POST', '/admin/fb/access', { mode: 'bogus' });
  await call(env, h, 'POST', '/admin/fb/token', { token: 'has space' });
  await call(env, h, 'GET', '/admin/fb/presets');
  await call(env, h, 'DELETE', '/admin/staff-groups/99999');
  assert.deepEqual(await rows(env, h), []);
});
