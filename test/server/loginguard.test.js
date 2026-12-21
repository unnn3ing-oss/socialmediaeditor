// 登入嘗試上限（管理密碼、員工帳號並行）與自行註冊關閉後的未分組帳號
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
const PW = 'password-123';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
let worker;
async function call(env, path, init = {}) {
  worker = worker || (await import('../../server/index.js')).default;
  const r = await worker.fetch(new Request('https://api.test' + path, { ...init, headers: { origin: ORIGIN, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) } }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const post = (env, path, body, h = {}) => call(env, path, { method: 'POST', headers: h, body: JSON.stringify(body) });
const bearerOf = async (env, kind, uid) => { const { signToken } = await import('../../server/core/token.js'); return { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, kind, nowSec() + 7200, false, uid, uid ? 1 : undefined)) }; };
const admin = (env, password, ip = '1.1.1.1') => post(env, '/admin/login', { password }, { 'cf-connecting-ip': ip });
const clock = (t) => { const real = Date.now; let add = 0; Date.now = () => real() + add; t.after(() => { Date.now = real; }); return (ms) => { add += ms; }; };
const MIN = 60000;

test('管理密碼：同一 IP 連錯 5 次鎖 15 分鐘，別的 IP 照常', async (t) => {
  const env = mkEnv(), pass = clock(t);
  for (let i = 0; i < 4; i++) assert.equal((await admin(env, 'no')).body.code, 'bad_password', String(i));
  const fifth = await admin(env, 'no');
  assert.equal(fifth.body.code, 'locked'); assert.equal(fifth.status, 429);
  assert.match(fifth.body.error, /15 分鐘/);
  assert.doesNotMatch(fifth.body.error, /重置密碼/, '管理密碼沒有後台重置');
  assert.equal((await admin(env, env.ADMIN_PASSWORD)).body.code, 'locked', '鎖定中正確密碼也擋');
  assert.ok((await admin(env, env.ADMIN_PASSWORD, '2.2.2.2')).body.ok);
  pass(15 * MIN + 1000);
  assert.ok((await admin(env, env.ADMIN_PASSWORD)).body.ok);
});

test('管理密碼：登入成功清掉該 IP 的錯誤次數', async () => {
  const env = mkEnv();
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 4; i++) assert.equal((await admin(env, 'no')).body.code, 'bad_password');
    assert.ok((await admin(env, env.ADMIN_PASSWORD)).body.ok);
  }
});

test('管理密碼：全站 1 小時累計錯 30 次，暫停 15 分鐘；成功登入不計入', async (t) => {
  const env = mkEnv(), pass = clock(t);
  for (let i = 0; i < 10; i++) assert.ok((await admin(env, env.ADMIN_PASSWORD, '8.8.8.' + i)).body.ok);
  for (let ip = 0; ip < 6; ip++) for (let i = 0; i < 5; i++) await admin(env, 'no', '7.7.7.' + ip);
  assert.equal((await admin(env, env.ADMIN_PASSWORD, '9.9.9.9')).body.code, 'locked');
  pass(15 * MIN + 1000);
  assert.ok((await admin(env, env.ADMIN_PASSWORD, '9.9.9.9')).body.ok);
});

test('管理密碼：同時送大量猜測，排在後面的正確密碼也進不來', async () => {
  const env = mkEnv();
  const rs = await Promise.all([...Array(40).fill('no'), env.ADMIN_PASSWORD].map((p) => admin(env, p)));
  assert.equal(rs[40].body.code, 'locked');
  assert.ok(rs.filter((r) => r.body.code === 'bad_password').length <= 4);
});

test('管理密碼：成功登入時清掉過期的次數紀錄', async (t) => {
  const env = mkEnv(), pass = clock(t);
  for (let i = 0; i < 3; i++) await admin(env, 'no', '5.5.5.' + i);
  pass(61 * MIN);
  assert.ok((await admin(env, env.ADMIN_PASSWORD, '6.6.6.6')).body.ok);
  const rows = (await env.DB.prepare('SELECT k FROM login_fails ORDER BY k').all()).results.map((r) => r.k);
  assert.deepEqual(rows, ['all']);
});

async function withStaff(env) {
  const adm = await bearerOf(env, 'admin');
  const groups = (await call(env, '/admin/staff', { headers: adm })).body.data.groups;
  const g = groups.find((x) => x.name === '檢視').id;
  const r = await post(env, '/admin/staff', { id: 'A1', name: '甲', group: g }, adm);
  const done = await post(env, '/auth', { staffId: 'A1', code: r.body.data.setup.code, newPassword: PW });
  assert.ok(done.body.ok, JSON.stringify(done.body));
  return { adm, g, me: { authorization: 'Bearer ' + done.body.data.token } };
}

test('員工登入：同時送 60 次猜測，只有前 5 次會比對密碼', async () => {
  const env = mkEnv();
  await withStaff(env);
  const rs = await Promise.all([...Array(60).fill('wrong-pass-1'), PW].map((password) => post(env, '/auth', { staffId: 'A1', password })));
  assert.equal(rs[60].body.code, 'locked', '排最後的正確密碼不能登入');
  assert.ok(rs.filter((r) => r.body.code === 'bad_password').length <= 4);
});

async function selfAccount(env) {
  const adm = await bearerOf(env, 'admin');
  assert.ok((await post(env, '/admin/selfreg', { on: true, tools: ['watermark'] }, adm)).body.ok);
  const r = await post(env, '/auth', { register: true, staffId: 'R1', staffId2: 'R1', name: '新人' }, { 'cf-connecting-ip': '3.3.3.3' });
  const done = await post(env, '/auth', { staffId: 'R1', code: r.body.data.code, newPassword: PW });
  return { adm, me: { authorization: 'Bearer ' + done.body.data.token } };
}

test('自行註冊：沒存過設定＝關閉', async () => {
  const env = mkEnv();
  assert.deepEqual((await post(env, '/auth', { staffId: 'N1' })).body.detail, { register: false });
  assert.equal((await post(env, '/auth', { register: true, staffId: 'N1', staffId2: 'N1', name: '甲' })).body.code, 'reg_closed');
});

test('自行註冊關閉後：未分組帳號拿不到公司素材、通知、LINE 設定；分組後恢復', async () => {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const { adm, me } = await selfAccount(env);
  assert.equal((await call(env, '/admin/assets/tvbs-news-logo', { method: 'PUT', headers: { ...adm, 'x-tier': 'company' }, body: PNG })).status, 200);
  assert.ok((await post(env, '/admin/msgs', { mode: 'all', body: '全體通知' }, adm)).body.ok);
  assert.ok((await post(env, '/admin/linepush/settings', { super8: { news: 'https://console.no8.io/broadcast/news01' } }, adm)).body.ok);
  const asset = async () => (await call(env, '/assets/tvbs-news-logo', { headers: me })).status;
  const keys = async () => (await call(env, '/assets/manifest', { headers: me })).body.data.map((x) => x.key);
  const msgs = async () => (await call(env, '/staff/me/msgs', { headers: me })).body.data.items;
  const line = async () => (await call(env, '/linepush/settings', { headers: me })).body.data.super8.news;
  // 註冊開放時照舊
  assert.equal(await asset(), 200);
  const id = (await msgs())[0].id;
  assert.notEqual(await line(), '');

  assert.ok((await post(env, '/admin/selfreg', { on: false, tools: ['watermark'] }, adm)).body.ok);
  assert.equal(await asset(), 403);
  assert.deepEqual(await keys(), []);
  assert.deepEqual(await msgs(), []);
  assert.equal((await post(env, '/staff/me/msgs/read', { id }, me)).status, 403);
  assert.equal(await line(), '');

  const g = (await call(env, '/admin/staff', { headers: adm })).body.data.groups.find((x) => x.name === '檢視').id;
  assert.ok((await post(env, '/admin/staff/R1', { group: g }, adm)).body.ok);
  assert.equal(await asset(), 200);
  assert.equal((await msgs()).length, 1);
  assert.notEqual(await line(), '');
});

test('解除管理密碼冷卻：系統管理者員工憑證可用（不用解鎖），一般員工與未登入不行', async () => {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const staff = (await withStaff(env)).me;
  const sys = await bearerOf(env, 'company', 'SYS1');
  for (let ip = 0; ip < 6; ip++) for (let i = 0; i < 5; i++) await admin(env, 'no', '7.7.7.' + ip);
  assert.equal((await admin(env, env.ADMIN_PASSWORD, '7.7.7.0')).body.code, 'locked');
  assert.equal((await call(env, '/admin/login/unlock', { method: 'POST' })).status, 401);
  assert.equal((await call(env, '/admin/login/unlock', { method: 'POST', headers: staff })).status, 403);
  assert.ok((await call(env, '/admin/login/unlock', { method: 'POST', headers: sys })).body.ok);
  assert.ok((await admin(env, env.ADMIN_PASSWORD, '7.7.7.0')).body.ok, '該 IP 與全站都解除');
  const aud = (await call(env, '/admin/audit?days=1', { headers: await bearerOf(env, 'admin') })).body.data;
  assert.ok(aud.some((r) => r.action === 'admin_unlock' && r.uid === 'SYS1'));
});

test('解除員工鎖定：只有系統管理者；密碼不變；寫操作紀錄', async () => {
  const env = mkEnv({ SYS_STAFF_ID: 'SYS1' });
  const { adm } = await withStaff(env);
  const groups = (await call(env, '/admin/staff', { headers: adm })).body.data.groups;
  const mgr = await post(env, '/admin/staff-groups', { name: '名單管理', perms: ['view', 'card:staff'] }, adm);
  const mg = mgr.body.data.groups.find((x) => x.name === '名單管理').id;
  assert.ok(groups.length);
  const r = await post(env, '/admin/staff', { id: 'M1', name: '管', group: mg }, adm);
  const m1 = await post(env, '/auth', { staffId: 'M1', code: r.body.data.setup.code, newPassword: PW });
  assert.ok(m1.body.ok);
  for (let i = 0; i < 5; i++) await post(env, '/auth', { staffId: 'A1', password: 'wrong-pass-1' });
  assert.equal((await post(env, '/auth', { staffId: 'A1', password: PW })).body.code, 'locked');
  const unlock = (h) => call(env, '/admin/staff/A1/unlock', { method: 'POST', headers: h });
  assert.equal((await unlock({ authorization: 'Bearer ' + m1.body.data.token })).status, 403, '有名單卡片但不是系統管理者');
  const done = await unlock(await bearerOf(env, 'company', 'SYS1'));
  assert.equal(done.body.data.staff.find((s) => s.id === 'A1').locked, false);
  assert.ok((await post(env, '/auth', { staffId: 'A1', password: PW })).body.ok, '原密碼照用');
  const aud = (await call(env, '/admin/audit?days=1', { headers: adm })).body.data;
  assert.ok(aud.some((x) => x.action === 'staff_unlock' && x.detail === 'A1'));
  assert.equal((await call(env, '/admin/staff/NOPE/unlock', { method: 'POST', headers: adm })).status, 404);
});
