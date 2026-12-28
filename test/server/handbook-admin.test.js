// 工作手冊 Phase 3：編輯與發布分權、送審、衝突、停用、回復。全部用虛構資料
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

let worker, tokenMod;
const load = async () => {
  worker = worker || (await import('../../server/index.js')).default;
  tokenMod = tokenMod || (await import('../../server/core/token.js'));
};
const env0 = () => mkEnv({ FAIL_DELAY_MS: '0', SYS_STAFF_ID: 'SYS1' });
async function call(env, path, { token, body, method } = {}) {
  await load();
  const headers = { origin: 'https://unnn3ing-oss.github.io', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const r = await worker.fetch(new Request('https://api.test' + path, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
  return { status: r.status, ...(await r.json()) };
}
const adminToken = async (env) => { await load(); return tokenMod.signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600); };
async function staff(env, id, perms) {
  const at = await adminToken(env);
  await call(env, '/admin/staff-groups', { token: at, body: { name: '組' + id, perms } });
  const group = (await call(env, '/admin/staff', { token: at })).data.groups.find((x) => x.name === '組' + id).id;
  const r = await call(env, '/admin/staff', { token: at, body: { id, name: '員' + id, group } });
  const login = await call(env, '/auth', { body: { staffId: id, code: r.data.setup.code, newPassword: 'password-1' } });
  return { token: login.data.token, login: login.data };
}
async function sys(env) {
  const at = await adminToken(env);
  await call(env, '/admin/staff', { token: at });
  const reset = await call(env, '/admin/staff/SYS1/reset', { token: at, method: 'POST' });
  return { token: (await call(env, '/auth', { body: { staffId: 'SYS1', code: reset.data.setup.code, newPassword: 'password-1' } })).data.token };
}
const art = (extra = {}) => ({
  id: 'a1', cat: '工作流程', nav: '直播', title: '示例文章', aliases: [], owner: '示例', review: '2026-12-01', audience: '早班', work: '現行', done: '已驗證',
  blocks: [{ id: 'a1-b1', type: 'text', title: '段落', text: '第一版', quick: true, off: null }], ...extra,
});
const E = '/handbook/admin';
const post = (env, who, what, body) => call(env, `${E}/${what}`, { token: who.token, body });
const open = async (env, who, id = 'a1') => (await call(env, `${E}/article/${id}`, { token: who.token })).data;
// 編輯存稿＋送審，回目前 rev
async function submit(env, editor, article = art(), rules = {}) {
  const cur = await call(env, `${E}/article/${article.id}`, { token: editor.token });
  const saved = await post(env, editor, 'draft', { id: article.id, rev: cur.ok ? cur.data.rev : 0, article, rules });
  assert.equal(saved.ok, true, saved.error);
  const s = await post(env, editor, 'submit', { id: article.id, rev: saved.data.rev, note: '示例修改' });
  assert.equal(s.ok, true, s.error);
  return s.data.rev;
}
async function trio() {
  const env = env0();
  return { env, ed: await staff(env, 'ED1', ['hb_read', 'hb_edit']), pub: await staff(env, 'PB1', ['hb_read', 'hb_publish']), rd: await staff(env, 'RD1', ['hb_read']) };
}

test('權限：沒有編輯或發布權限進不了後台；編輯不能發布、發布者不能存稿', async () => {
  const { env, ed, pub, rd } = await trio();
  assert.equal((await call(env, `${E}/list`)).status, 401);
  assert.equal((await call(env, `${E}/list`, { token: await adminToken(env) })).status, 401);
  assert.equal((await call(env, `${E}/list`, { token: rd.token })).status, 403);
  assert.deepEqual((await call(env, `${E}/list`, { token: ed.token })).data.me, { id: 'ED1', edit: true, publish: false, sys: false });
  assert.equal((await post(env, pub, 'draft', { id: 'a1', rev: 0, article: art(), rules: {} })).status, 403);
  const rev = await submit(env, ed);
  assert.equal((await post(env, ed, 'publish', { id: 'a1', rev })).status, 403);
  assert.equal((await post(env, rd, 'publish', { id: 'a1', rev })).status, 403);
});

test('只有編輯／發布權限的員工也進得了管理頁（看得到手冊分頁）', async () => {
  const { env, ed, rd } = await trio();
  assert.equal(ed.login.manage, true);
  assert.equal(rd.login.manage, false);
  assert.deepEqual((await call(env, '/admin/me', { token: ed.token })).data.cards, ['handbook']);
  const at = await adminToken(env);
  const groups = await call(env, '/admin/staff', { token: at });
  assert.deepEqual(groups.data.sections.find((s) => s.name === '工作手冊').keys, ['hb_read', 'hb_edit', 'hb_publish']);
});

test('送審 → 另一人發布；讀者才看得到，發布前讀者看不到草稿', async () => {
  const { env, ed, pub, rd } = await trio();
  const saved = await post(env, ed, 'draft', { id: 'a1', rev: 0, article: art(), rules: {} });
  assert.equal((await post(env, pub, 'publish', { id: 'a1', rev: saved.data.rev })).code, 'hb_not_submitted');
  const s = await post(env, ed, 'submit', { id: 'a1', rev: saved.data.rev, note: '新增示例' });
  assert.equal((await call(env, '/handbook/article/a1', { token: rd.token })).status, 404);
  const p = await post(env, pub, 'publish', { id: 'a1', rev: s.data.rev });
  assert.equal(p.ok, true, p.error);
  assert.equal(p.data.version, 1);
  const read = await call(env, '/handbook/article/a1', { token: rd.token });
  assert.equal(read.data.article.blocks[0].text, '第一版');
  assert.equal(read.data.demo, false);
  assert.equal((await call(env, '/handbook/index', { token: rd.token })).data.articles.length, 1, '虛構示例不混進正式版');
  assert.equal((await open(env, ed)).draft, null);
  const v = (await call(env, `${E}/versions?id=a1`, { token: ed.token })).data.items;
  assert.deepEqual(v.map((x) => [x.v, x.author, x.reviewer, x.note]), [[1, '員ED1', '員PB1', '新增示例']]);
});

test('作者不能核准自己的稿；系統管理者例外，可直接發布', async () => {
  const env = env0();
  const both = await staff(env, 'BO1', ['hb_read', 'hb_edit', 'hb_publish']);
  const rev = await submit(env, both);
  assert.equal((await post(env, both, 'publish', { id: 'a1', rev })).code, 'hb_own_draft');
  const root = await sys(env);
  assert.equal((await post(env, root, 'publish', { id: 'a1', rev })).ok, true);
  const mine = await post(env, root, 'draft', { id: 'a2', rev: 0, article: art({ id: 'a2', nav: '擠看看', blocks: [{ id: 'a2-b1', type: 'text', title: '段落', text: 'x' }] }), rules: {} });
  const p = await post(env, root, 'publish', { id: 'a2', rev: mine.data.rev });
  assert.equal(p.ok, true, p.error);
});

test('改過別人草稿的人也算作者，不能自己核准', async () => {
  const { env, ed } = await trio();
  const both = await staff(env, 'BO1', ['hb_read', 'hb_edit', 'hb_publish']);
  await submit(env, ed);
  const rev = await submit(env, both, art({ title: '另一人改過' }));
  assert.equal((await post(env, both, 'publish', { id: 'a1', rev })).code, 'hb_own_draft');
});

test('衝突：用舊的 rev 存稿會被擋，內容不被蓋掉', async () => {
  const { env, ed } = await trio();
  const first = await post(env, ed, 'draft', { id: 'a1', rev: 0, article: art(), rules: {} });
  const second = await post(env, ed, 'draft', { id: 'a1', rev: first.data.rev, article: art({ title: '第二次' }), rules: {} });
  const stale = await post(env, ed, 'draft', { id: 'a1', rev: first.data.rev, article: art({ title: '舊視窗' }), rules: {} });
  assert.equal(stale.status, 409);
  assert.equal(stale.code, 'hb_conflict');
  assert.equal((await post(env, ed, 'draft', { id: 'a1', rev: 0, article: art({ title: '另開新稿' }), rules: {} })).code, 'hb_conflict');
  assert.equal((await open(env, ed)).draft.title, '第二次');
  assert.equal((await open(env, ed)).rev, second.data.rev);
});

test('衝突：草稿開始後發布版已經變了 → 不能發布，確認過差異（rebase）後才可以', async () => {
  const { env, ed, pub } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed) });
  await submit(env, ed, art({ title: '草稿改的' }));
  // 期間有另一條路改了發布版（回復功能以外的直接發布）
  const hb = await import('../../server/core/handbook.js');
  const cur = await hb.current(env);
  const next = structuredClone(cur.data);
  next.articles[0].title = '別人先發布的';
  await hb.publishVersion(env, { base: cur.v, data: next, by: 'X' });
  const d = await open(env, ed);
  assert.equal(d.conflict, true);
  assert.equal(d.published.title, '別人先發布的');
  assert.equal((await post(env, pub, 'publish', { id: 'a1', rev: d.rev })).code, 'hb_conflict');
  const r = await post(env, ed, 'rebase', { id: 'a1', rev: d.rev });
  assert.equal((await open(env, ed)).conflict, false);
  assert.equal((await open(env, ed)).state, '草稿', 'rebase 後要重新送審');
  const s = await post(env, ed, 'submit', { id: 'a1', rev: r.data.rev, note: '' });
  assert.equal((await post(env, pub, 'publish', { id: 'a1', rev: s.data.rev })).ok, true);
});

test('退回要附原因，草稿回到可編輯；放棄草稿不影響發布版', async () => {
  const { env, ed, pub, rd } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed) });
  const rev = await submit(env, ed, art({ title: '要退回的' }));
  assert.equal((await post(env, pub, 'reject', { id: 'a1', rev, reason: ' ' })).status, 400);
  const back = await post(env, pub, 'reject', { id: 'a1', rev, reason: '來源未確認' });
  const d = await open(env, ed);
  assert.deepEqual([d.state, d.reason], ['草稿', '來源未確認']);
  assert.equal((await post(env, ed, 'discard', { id: 'a1', rev: back.data.rev })).ok, true);
  assert.equal((await open(env, ed)).draft, null);
  assert.equal((await call(env, '/handbook/article/a1', { token: rd.token })).data.article.title, '示例文章');
});

test('已發布的區塊不能刪除，只能停用；停用要有原因、日期、替代做法', async () => {
  const { env, ed, pub, rd } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed) });
  const gone = await post(env, ed, 'draft', { id: 'a1', rev: 0, article: art({ blocks: [{ id: 'other', type: 'text', title: '新的', text: 'y' }] }), rules: {} });
  assert.equal(gone.status, 400);
  const bad = art(); bad.blocks[0].off = { reason: '', date: '', replace: '' };
  assert.equal((await post(env, ed, 'draft', { id: 'a1', rev: 0, article: bad, rules: {} })).status, 400);
  const off = art(); off.blocks[0].off = { reason: '示例停用', date: '2026-12-28', replace: '未確認' };
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed, off) });
  assert.equal((await call(env, '/handbook/article/a1', { token: rd.token })).data.article.blocks[0].off.reason, '示例停用');
});

test('整篇停用：預設搜尋不出現，勾「包含已停用」才找得到', async () => {
  const { env, ed, pub, rd } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed, art({ work: '已停用' })) });
  assert.deepEqual((await call(env, '/handbook/search?q=%E7%AC%AC%E4%B8%80%E7%89%88', { token: rd.token })).data.items, []);
  const all = (await call(env, '/handbook/search?q=%E7%AC%AC%E4%B8%80%E7%89%88&old=1', { token: rd.token })).data.items;
  assert.deepEqual(all.map((x) => [x.id, x.off]), [['a1', true]]);
});

test('回復：審核者把文章回到舊版，建立新版本，舊紀錄保留', async () => {
  const { env, ed, pub, rd } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed) });
  const v2 = art({ title: '第二版標題' }); v2.blocks[0].text = '第二版';
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed, v2) });
  assert.equal((await call(env, `${E}/version/1/a1`, { token: ed.token })).data.article.blocks[0].text, '第一版');
  assert.equal((await post(env, ed, 'restore', { id: 'a1', v: 1 })).status, 403);
  const r = await post(env, pub, 'restore', { id: 'a1', v: 1 });
  assert.equal(r.data.version, 3);
  assert.equal((await call(env, '/handbook/article/a1', { token: rd.token })).data.article.blocks[0].text, '第一版');
  const items = (await call(env, `${E}/versions?id=a1`, { token: ed.token })).data.items;
  assert.deepEqual(items.map((x) => x.v), [3, 2, 1]);
  assert.equal(items[0].note, '回復成 v1');
  assert.equal((await post(env, pub, 'restore', { id: 'a1', v: 9 })).status, 404);
});

test('共用規則：改一次，引用的文章一起變並標成新版本；別人先改過就衝突', async () => {
  const { env, ed, pub, rd } = await trio();
  const ruled = (id, nav) => art({ id, nav, blocks: [{ id: id + '-r', type: 'rule', title: '規則', rule: 'r1' }] });
  const rules = { r1: { name: '示例規則', text: '舊內容' } };
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed, ruled('a1', '直播'), rules) });
  await post(env, pub, 'publish', { id: 'a2', rev: await submit(env, ed, ruled('a2', '擠看看'), {}) });
  assert.deepEqual((await open(env, ed)).usedBy.r1.sort(), ['示例文章', '示例文章']);
  const d1 = await submit(env, ed, ruled('a1', '直播'), { r1: { name: '示例規則', text: '甲改' } });
  const d2 = await submit(env, ed, ruled('a2', '擠看看'), { r1: { name: '示例規則', text: '乙改' } });
  const p = await post(env, pub, 'publish', { id: 'a1', rev: d1 });
  assert.equal((await post(env, pub, 'publish', { id: 'a2', rev: d2 })).code, 'hb_conflict');
  const other = await call(env, '/handbook/article/a2', { token: rd.token });
  assert.equal(other.data.rules.r1.text, '甲改');
  assert.equal(other.data.article.ver, p.data.version);
});

test('同一分類的選單位置不能放兩篇', async () => {
  const { env, ed, pub } = await trio();
  await post(env, pub, 'publish', { id: 'a1', rev: await submit(env, ed) });
  const r = await post(env, ed, 'draft', { id: 'a2', rev: 0, article: art({ id: 'a2', blocks: [{ id: 'z', type: 'text', title: '段落', text: 'x' }] }), rules: {} });
  assert.equal(r.code, 'hb_nav_taken');
});
