// 工作手冊 Phase 2：閱讀權限、發布版本、搜尋、個人偏好。全部用虛構資料
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod, hb;
const load = async () => {
  worker = worker || (await import('../../server/index.js')).default;
  tokenMod = tokenMod || (await import('../../server/core/token.js'));
  hb = hb || (await import('../../server/core/handbook.js'));
};
const env0 = () => mkEnv({ FAIL_DELAY_MS: '0', SYS_STAFF_ID: 'SYS1' });
async function call(env, path, { token, body, method } = {}) {
  await load();
  const headers = { origin: ORIGIN, ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const r = await worker.fetch(new Request('https://api.test' + path, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
  return { status: r.status, ...(await r.json()) };
}
const adminToken = async (env) => { await load(); return tokenMod.signToken(env.SESSION_SECRET, 'admin', nowSec() + 600); };
// 建一個指定權限的權限組＋員工，回員工憑證
async function staff(env, id, perms) {
  const at = await adminToken(env);
  const g = await call(env, '/admin/staff-groups', { token: at, body: { name: '組' + id, perms } });
  assert.equal(g.ok, true, g.error);
  const list = await call(env, '/admin/staff', { token: at });
  const group = list.data.groups.find((x) => x.name === '組' + id).id;
  const r = await call(env, '/admin/staff', { token: at, body: { id, name: '測試員', group } });
  const login = await call(env, '/auth', { body: { staffId: id, code: r.data.setup.code, newPassword: 'password-1' } });
  return { token: login.data.token, login: login.data, group, at };
}
const art = (id, extra = {}) => ({
  id, cat: '工作流程', nav: id, title: '文章' + id, aliases: [], owner: '示例', review: '2026-12-01', audience: '早班', pub: '已發布', work: '現行', done: '已驗證',
  blocks: [{ id: id + '-a', type: 'text', title: '段落', text: '一般內容', quick: true }], ...extra,
});
const content = (articles) => ({ cats: [{ name: '工作流程', items: articles.map((a) => a.nav) }], quick: [], rules: {}, articles });

test('沒登入 401；沒有 hb_read 權限 403；有權限才讀得到', async () => {
  const env = env0();
  for (const p of ['/handbook/index', '/handbook/article/sot', '/handbook/search?q=a']) {
    assert.equal((await call(env, p)).status, 401, p);
  }
  const no = await staff(env, 'N1', ['view', 'post']);
  for (const p of ['/handbook/index', '/handbook/article/sot', '/handbook/search?q=a']) {
    assert.equal((await call(env, p, { token: no.token })).status, 403, p);
  }
  assert.equal((await call(env, '/handbook/prefs', { token: no.token, body: { fav: { id: 'sot', on: true } } })).status, 403);
  const yes = await staff(env, 'Y1', ['hb_read']);
  const r = await call(env, '/handbook/index', { token: yes.token });
  assert.equal(r.status, 200);
  assert.equal(r.data.demo, true);
  assert.equal(r.data.version, 0);
  assert.ok(r.data.articles.some((a) => a.id === 'sot'));
});

test('系統管理者不用勾也能讀；管理密碼憑證（沒有員工編號）不能讀', async () => {
  const env = env0();
  const at = await adminToken(env);
  await call(env, '/admin/staff', { token: at });
  assert.equal((await call(env, '/handbook/index', { token: at })).status, 401);
  const reset = await call(env, '/admin/staff/SYS1/reset', { token: at, method: 'POST' });
  const login = await call(env, '/auth', { body: { staffId: 'SYS1', code: reset.data.setup.code, newPassword: 'password-1' } });
  assert.equal((await call(env, '/handbook/index', { token: login.data.token })).status, 200);
});

test('撤權立即生效（同一張憑證下一次請求就被擋）', async () => {
  const env = env0();
  const a = await staff(env, 'A1', ['hb_read']);
  assert.equal((await call(env, '/handbook/index', { token: a.token })).status, 200);
  await call(env, '/admin/staff-groups', { token: a.at, body: { id: a.group, name: '組A1', perms: ['view'] } });
  assert.equal((await call(env, '/handbook/index', { token: a.token })).status, 403);
  assert.equal((await call(env, '/handbook/article/sot', { token: a.token })).status, 403);
});

test('登入回應的 hide：沒有 hb_read 時含 handbook，有就不含', async () => {
  const env = env0();
  const no = await staff(env, 'N2', ['view']);
  const yes = await staff(env, 'Y2', ['view', 'hb_read']);
  assert.ok(no.login.hide.includes('handbook'));
  assert.ok(!yes.login.hide.includes('handbook'));
});

test('權限組畫面有「工作手冊」區；既有預設組「發文」「檢視」不含 hb_read', async () => {
  const s = await import('../../server/core/staff.js');
  assert.ok(s.PERM_SECTIONS.some((x) => x.name === '工作手冊' && x.keys.includes('hb_read')));
  assert.equal(s.PERM_LABELS.hb_read, '閱讀工作手冊');
  for (const g of s.DEFAULT_GROUPS.filter((x) => x.name !== '管理')) assert.ok(!g.perms.includes('hb_read'), g.name);
});

test('發布版本：版本遞增、基底不符時拒絕且保留舊版；文章記得最後一次異動的版本', async () => {
  await load();
  const env = env0();
  const v1 = await hb.publishVersion(env, { base: 0, data: content([art('x'), art('y')]), by: 'SYS1', note: '初版' });
  assert.deepEqual(v1, { ok: true, v: 1 });
  const v2 = await hb.publishVersion(env, { base: 1, data: content([art('x', { title: '改過' }), art('y')]), by: 'SYS1', note: '改 x' });
  assert.equal(v2.v, 2);
  const stale = await hb.publishVersion(env, { base: 1, data: content([art('x', { title: '蓋掉' })]), by: 'SYS1', note: '舊基底' });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'conflict');
  const cur = await hb.current(env);
  assert.equal(cur.v, 2);
  assert.deepEqual(cur.data.articles.map((a) => [a.id, a.title, a.ver]), [['x', '改過', 2], ['y', '文章y', 1]]);
});

test('發布版本：內容不合格（重複 ID、未知區塊類型、缺標題）不寫入', async () => {
  await load();
  const env = env0();
  const bad = [
    content([art('x'), art('x')]),
    content([art('x', { blocks: [{ id: 'b', type: 'script', title: 't' }] })]),
    content([art('x', { title: '' })]),
    { articles: 'no' },
  ];
  for (const data of bad) assert.equal((await hb.publishVersion(env, { base: 0, data, by: 'SYS1', note: '' })).code, 'bad_content');
  assert.equal((await hb.current(env)).v, 0);
});

test('讀者看不到未發布的文章：清單、單篇、搜尋都一樣', async () => {
  await load();
  const env = env0();
  await hb.publishVersion(env, { base: 0, data: content([art('x'), art('d', { pub: '草稿' }), art('w', { pub: '待審' })]), by: 'SYS1', note: '' });
  const a = await staff(env, 'A2', ['hb_read']);
  const idx = await call(env, '/handbook/index', { token: a.token });
  assert.deepEqual(idx.data.articles.map((x) => x.id), ['x']);
  assert.equal(idx.data.demo, false);
  assert.equal((await call(env, '/handbook/article/d', { token: a.token })).status, 404);
  const s = await call(env, '/handbook/search?q=' + encodeURIComponent('一般'), { token: a.token });
  assert.deepEqual(s.data.items.map((x) => x.id), ['x']);
});

test('搜尋：別名、內文、同義詞；停用項目預設排除，勾選才包含', async () => {
  const env = env0();
  const a = await staff(env, 'A3', ['hb_read']);
  const q = async (s, old) => (await call(env, '/handbook/search?q=' + encodeURIComponent(s) + (old ? '&old=1' : ''), { token: a.token })).data.items;
  assert.equal((await q('SOT'))[0].id, 'sot');
  assert.equal((await q('純影'))[0].id, 'sot');
  assert.ok((await q('rundown')).some((x) => x.id === 'rd'), 'RD／RunDown 同義');
  assert.ok((await q('脆')).some((x) => x.id === 'threads'), '脆／Threads 同義');
  assert.equal((await q('手動在內文')).length, 0);
  const withOld = await q('手動在內文', true);
  assert.equal(withOld[0].off, true);
  assert.equal(withOld[0].blockId, 'sot-old1');
  assert.equal((await q('   ')).length, 0);
  assert.equal((await q('找不到的詞zzz')).length, 0);
});

test('單篇：帶出停用區塊與引用到的規則', async () => {
  const env = env0();
  const a = await staff(env, 'A4', ['hb_read']);
  const r = await call(env, '/handbook/article/sot', { token: a.token });
  assert.equal(r.status, 200);
  assert.ok(r.data.article.blocks.some((b) => b.off && b.off.reason));
  const ref = r.data.article.blocks.find((b) => b.type === 'rule');
  assert.ok(r.data.rules[ref.rule].text);
  assert.equal((await call(env, '/handbook/article/nope', { token: a.token })).status, 404);
});

test('個人偏好：收藏、最近閱讀、已讀版本各帳號分開，不存文章內容', async () => {
  const env = env0();
  const a = await staff(env, 'P1', ['hb_read']);
  const b = await staff(env, 'P2', ['hb_read']);
  const post = (who, body) => call(env, '/handbook/prefs', { token: who.token, body });
  await post(a, { fav: { id: 'sot', on: true } });
  await post(a, { read: 'sot' });
  await post(a, { read: 'live' });
  await post(a, { read: 'sot' });
  const pa = (await call(env, '/handbook/index', { token: a.token })).data.prefs;
  assert.deepEqual(pa.fav, ['sot']);
  assert.deepEqual(pa.recent, ['sot', 'live']);
  assert.ok('sot' in pa.read);
  const pb = (await call(env, '/handbook/index', { token: b.token })).data.prefs;
  assert.deepEqual(pb, { fav: [], recent: [], read: {}, step: {} });
  await post(a, { fav: { id: 'sot', on: false } });
  assert.deepEqual((await call(env, '/handbook/index', { token: a.token })).data.prefs.fav, []);
  assert.equal((await post(a, { fav: { id: 'nope', on: true } })).status, 404, '不存在或看不到的文章不能收藏');
  assert.equal((await post(a, { junk: 1 })).status, 400);
  const raw = env.DB.raw.prepare('SELECT data FROM hb_prefs').all().map((x) => x.data).join();
  assert.ok(!raw.includes('一般內容') && !raw.includes('示例'));
});

test('示例資料不含停用排除項目', async () => {
  const { SEED } = await import('../../server/core/handbook-seed.js');
  assert.ok(!/voom/i.test(JSON.stringify(SEED)));
});
