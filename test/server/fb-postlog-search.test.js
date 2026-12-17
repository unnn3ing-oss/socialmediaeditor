// 發文紀錄查詢：搜尋路由、查詢驗證、發文者對照、記憶體快取、全站開關、設定
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const GAS = 'https://script.google.com/macros/s/AKfy_log-456/exec';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod, aclMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));
const acl = async () => (aclMod = aclMod || (await import('../../server/fb/access.js')));

const Q = (o = {}) => ({ dayFrom: '2026-12-11', dayTo: '2026-12-11', timeFrom: '13:00', timeTo: '13:59', ...o });
const R = (o = {}) => ({ sn: '工具箱-0001', id: '4063754', page: '主粉', t: 1796966400, title: '標題', msg: '小編文', link: 'https://news.tvbs.com.tw/money/4063754', post: 'https://www.facebook.com/1_2', rd: '2026.12!F1', by: '10823', ...o });

async function req(env, headers, method, path, body) {
  const w = await load();
  const r = await w.fetch(new Request('https://api.test' + path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
}
// 建立環境：系統管理者 SYS1、一般使用者 U1（權限組 perms）、U2（權限組只有 view）
async function setup(t, gas, extra = {}, perms = ['postlog']) {
  const f = installFetch({ [GAS]: gas }); t.after(f.restore);
  const env = mkEnv({ POSTLOG_URL: GAS, POSTLOG_TOKEN: 'log-token-123456', SYS_STAFF_ID: 'SYS1', ...extra });
  const { signToken } = await tok();
  const { setAccessState } = await acl();
  await setAccessState(env, { mode: 'company', reason: '' });
  const admH = { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600)) };
  const g1 = await req(env, admH, 'POST', '/admin/staff-groups', { name: '查詢組', perms });
  const g2 = await req(env, admH, 'POST', '/admin/staff-groups', { name: '只看', perms: ['view'] });
  const gid = (r, n) => r.body.data.groups.find((g) => g.name === n).id;
  await req(env, admH, 'POST', '/admin/staff', { id: 'U1', name: '小編甲', group: gid(g1, '查詢組') });
  await req(env, admH, 'POST', '/admin/staff', { id: 'U2', name: '小編乙', group: gid(g2, '只看') });
  await req(env, admH, 'POST', '/admin/staff', { id: '10823', name: '王小明', group: gid(g2, '只看') });
  const hdr = async (id) => ({ authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, id, 1)) });
  const H = { sys: await hdr('SYS1'), u1: await hdr('U1'), u2: await hdr('U2') };
  const search = (b, who = 'u1') => req(env, H[who], 'POST', '/fb/postlog/search', b);
  return { f, env, H, search, req: (who, m, p, b) => req(env, H[who], m, p, b), setCfg: (v) => env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('postlog_cfg', JSON.stringify(v), 1).run() };
}
const okGas = (rows = [R()], extra = {}) => () => ({ ok: true, rows, truncated: false, ...extra });

test('search：沒有 postlog 權限 → fb_no_perm；沒登入 → 401', async (t) => {
  const { f, env, search } = await setup(t, okGas());
  const r = await search(Q(), 'u2');
  assert.equal(r.status, 403); assert.equal(r.body.code, 'fb_no_perm');
  const anon = await req(env, {}, 'POST', '/fb/postlog/search', Q());
  assert.equal(anon.status, 401);
  assert.equal(f.calls.length, 0);
});

test('search：查詢驗證', async (t) => {
  const { f, search } = await setup(t, okGas());
  const bad = [
    Q({ dayFrom: '2026-12-12', dayTo: '2026-12-11' }), Q({ dayFrom: '2026-09-01', dayTo: '2026-12-02' }),   // 日期反了、93 天
    Q({ dayFrom: '2026-02-30' }), Q({ timeFrom: '14:00', timeTo: '13:00' }), Q({ timeFrom: '25:00' }),
    Q({ articleId: 'ab' }), Q({ url: 'http://x' }), Q({ url: 'https://' + 'a'.repeat(500) }), Q({ kw: 'k'.repeat(51) }),
    Q({ poster: 'p'.repeat(41) }), Q({ poster: 123 }), null, 'x'
  ];
  for (const b of bad) assert.equal((await search(b)).status, 400, JSON.stringify(b).slice(0, 80));
  assert.equal(f.calls.length, 0);
  // 92 天剛好可以
  assert.equal((await search(Q({ dayFrom: '2026-09-01', dayTo: '2026-12-01' }))).status, 200);
});

test('search：轉給 Apps Script 的本文', async (t) => {
  const { f, search, setCfg } = await setup(t, okGas());
  await setCfg({ posters: { ab12345: '陳大文' }, pages: {} });
  const r = await search(Q({ poster: ' 陳 ', url: 'https://news.tvbs.com.tw/money/4063754/?utm=1#x', kw: ' 崩盤 ', articleId: '4063754' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = f.calls[0].body;
  assert.equal(b.action, 'search'); assert.equal(b.token, 'log-token-123456');
  assert.deepEqual(b.codes, ['ab12345']);
  assert.equal(b.poster, '陳'); assert.equal(b.limit, 201);
  assert.equal(b.url, 'https://news.tvbs.com.tw/money/4063754'); assert.equal(b.kw, '崩盤'); assert.equal(b.articleId, '4063754');
  assert.deepEqual([b.dayFrom, b.dayTo, b.timeFrom, b.timeTo], ['2026-12-11', '2026-12-11', '13:00', '13:59']);
  // 授權名單姓名也會對到員工編號
  await search(Q({ poster: '王小' }));
  assert.deepEqual(f.calls[1].body.codes, ['10823']);
});

test('search：poster 只有空白＝沒填，不送 poster 與空代碼', async (t) => {
  const { f, search } = await setup(t, okGas());
  assert.equal((await search(Q({ poster: '   ' }))).status, 200);
  const b = f.calls[0].body;
  assert.equal('poster' in b, false);
  assert.deepEqual(b.codes, []);
  const { posterCodes } = await import('../../server/fb/postlog-search.js');
  assert.deepEqual(await posterCodes({ DB: null }, '   '), []);
});

test('search：poster 含 % 或 _ 只當字面字元', async (t) => {
  const { f, search } = await setup(t, okGas());
  await search(Q({ poster: '%' }));
  assert.deepEqual(f.calls[0].body.codes, []);
  assert.equal(f.calls[0].body.poster, '%', '原值照送，Apps Script 以子字串比對');
  await search(Q({ poster: '小_' }));
  assert.deepEqual(f.calls[1].body.codes, []);
  const { escapeLike } = await import('../../server/fb/postlog-search.js');
  assert.equal(escapeLike('a%b_c\\d'), 'a\\%b\\_c\\\\d');
});

test('search：顯示名順序與來源', async (t) => {
  const rows = [
    R({ sn: '工具箱-0003', by: '10823', page: '主粉' }),
    R({ sn: '辛酸人-2635', by: 'AB12345', page: '少康' }),
    R({ sn: '手填-1', by: 'zz999', page: '國際' }),
    R({ sn: 'x', by: '' })
  ];
  const { search, setCfg } = await setup(t, okGas(rows));
  await setCfg({ posters: { '10823': '別名王', ab12345: '陳大文' }, pages: { 主粉: '新聞' } });
  const r = (await search(Q())).body.data;
  assert.deepEqual(r.rows.map((x) => [x.source, x.byName, x.pageName, x.page]), [
    ['工具箱', '別名王', '新聞', '主粉'], ['辛酸人', '陳大文', '少康', '少康'], ['其他', 'zz999', '國際', '國際'], ['其他', '', '新聞', '主粉']
  ]);
  assert.equal(r.truncated, false);
});

test('search：沒存過設定時粉專預設主粉→新聞；授權名單對姓名', async (t) => {
  const { search } = await setup(t, okGas([R()]));
  const r = (await search(Q())).body.data.rows[0];
  assert.equal(r.pageName, '新聞'); assert.equal(r.page, '主粉'); assert.equal(r.byName, '王小明');
});

// 仿真 Apps Script：依 limit 截斷，多於 limit 列時 truncated:true
const gasLimit = (all) => (body) => ({ ok: true, rows: all.slice(0, body.limit), truncated: all.length > body.limit });
test('search：截斷與 200 列上限（Apps Script 最多回 201 列）', async (t) => {
  const mk = (n) => Array.from({ length: n }, (_, i) => R({ sn: '工具箱-' + i }));
  const a = await setup(t, gasLimit(mk(250)));
  const r = (await a.search(Q())).body.data;
  assert.equal(r.rows.length, 200); assert.equal(r.truncated, true);
  const b = await setup(t, gasLimit(mk(201)));
  const r2 = (await b.search(Q())).body.data;
  assert.equal(r2.rows.length, 200); assert.equal(r2.truncated, true);
  const c = await setup(t, gasLimit(mk(200)));
  const r3 = (await c.search(Q())).body.data;
  assert.equal(r3.rows.length, 200); assert.equal(r3.truncated, false);
});

test('search：同條件 60 秒內第二次不再呼叫 Apps Script；fresh:true 略過；不碰 KV', async (t) => {
  const boom = { get() { throw new Error('KV get'); }, put() { throw new Error('KV put'); }, delete() { throw new Error('KV delete'); }, getWithMetadata() { throw new Error('KV gwm'); }, list() { throw new Error('KV list'); } };
  const { f, search } = await setup(t, okGas(), { CACHE: boom });
  assert.equal((await search(Q())).status, 200);
  assert.equal((await search(Q())).status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal((await search(Q({ fresh: true }))).status, 200);
  assert.equal(f.calls.length, 2);
  assert.equal((await search(Q({ kw: '別的' }))).status, 200);
  assert.equal(f.calls.length, 3);
});

test('search：Apps Script 失敗回 postlog_failed；未設定回 postlog_off', async (t) => {
  const bad = await setup(t, () => ({ ok: false, error: '金鑰不符' }));
  const r = await bad.search(Q());
  assert.equal(r.status, 502); assert.equal(r.body.code, 'postlog_failed'); assert.match(r.body.error, /金鑰不符/);
  const off = await setup(t, okGas(), { POSTLOG_URL: '', POSTLOG_TOKEN: '' });
  const r2 = await off.search(Q());
  assert.equal(r2.status, 503); assert.equal(r2.body.code, 'postlog_off');
});

test('search：全站開關關閉 → 一般使用者 403 postlog_closed、系統管理者仍可', async (t) => {
  const { f, env, search, req: call } = await setup(t, okGas());
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?)').bind('postlog_on', '0', 1).run();
  const r = await search(Q());
  assert.equal(r.status, 403); assert.equal(r.body.code, 'postlog_closed'); assert.match(r.body.error, /已關閉/);
  assert.equal(f.calls.length, 0);
  assert.equal((await search(Q(), 'sys')).status, 200);
  assert.equal((await call('u1', 'GET', '/fb/postlog/config')).body.code, 'postlog_closed');
  assert.equal((await call('sys', 'GET', '/fb/postlog/config')).status, 200);
});

test('config：postlog_set 才能 POST；cleanCfg 拒絕壞資料；存檔後 GET 立即生效', async (t) => {
  const s = await setup(t, okGas());
  const g = await s.req('u1', 'GET', '/fb/postlog/config');
  assert.equal(g.status, 200);
  assert.deepEqual(g.body.data, { posters: {}, pages: { 主粉: '新聞' }, canEdit: false });
  assert.equal((await s.req('u1', 'POST', '/fb/postlog/config', { posters: {}, pages: {} })).body.code, 'fb_no_perm');
  assert.equal((await s.req('u2', 'GET', '/fb/postlog/config')).body.code, 'fb_no_perm');
  // 有 postlog_set 的人（這裡用系統管理者）
  const sg = await s.req('sys', 'GET', '/fb/postlog/config');
  assert.equal(sg.body.data.canEdit, true);
  assert.equal(sg.body.data.staff['10823'], '王小明');
  const { cleanCfg } = await import('../../server/fb/postlog-search.js');
  const tooMany = Object.fromEntries(Array.from({ length: 201 }, (_, i) => ['c' + i, 'n']));
  for (const bad of [null, [], { posters: [] }, { posters: { 'a b': 'x' } }, { posters: { a: '' } }, { posters: { a: '字'.repeat(21) } }, { posters: tooMany }, { pages: Object.fromEntries(Array.from({ length: 51 }, (_, i) => ['p' + i, 'n'])) }, { pages: { 主粉: 5 } }]) {
    assert.equal(cleanCfg(bad), null, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await s.req('sys', 'POST', '/fb/postlog/config', { posters: { a: '' }, pages: {} })).status, 400);
  const sv = await s.req('sys', 'POST', '/fb/postlog/config', { posters: { AB1: ' 陳大文 ' }, pages: { 少康: '少康線' } });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  const g2 = await s.req('u1', 'GET', '/fb/postlog/config');
  assert.deepEqual(g2.body.data, { posters: { AB1: '陳大文' }, pages: { 少康: '少康線' }, canEdit: false });
});

test('config：存設定後搜尋結果的顯示名立即更新（清掉記憶體快取）', async (t) => {
  const s = await setup(t, okGas([R({ by: 'ab1' })]));
  assert.equal((await s.search(Q())).body.data.rows[0].byName, 'ab1');
  await s.req('sys', 'POST', '/fb/postlog/config', { posters: { AB1: '陳大文' }, pages: {} });
  assert.equal((await s.search(Q())).body.data.rows[0].byName, '陳大文');
});

test('管理頁開關：解鎖系統管理者可讀寫；關閉後一般使用者 postlog_closed、auth/status 隱藏', async (t) => {
  const { env, H, search, req: rq } = await setup(t, okGas());
  const { signToken } = await tok();
  const sys = { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600)) };
  const adm = H.sys;   // company 身分的 SYS1：未解鎖
  const P = '/admin/postlog/switch';
  assert.equal((await req(env, {}, 'GET', P)).status, 401);
  assert.equal((await req(env, adm, 'GET', P)).status, 403);
  assert.equal((await req(env, adm, 'POST', P, { on: false })).status, 403);
  assert.deepEqual((await req(env, sys, 'GET', P)).body.data, { on: true });
  for (const bad of [{ on: 'no' }, {}, null]) assert.equal((await req(env, sys, 'POST', P, bad)).status, 400);
  assert.equal((await search(Q())).status, 200);
  assert.deepEqual((await req(env, sys, 'POST', P, { on: false })).body.data, { on: false });
  assert.deepEqual((await req(env, sys, 'GET', P)).body.data, { on: false });
  const r = await search(Q());
  assert.equal(r.status, 403); assert.equal(r.body.code, 'postlog_closed');
  const st = await rq('u1', 'GET', '/auth/status');
  assert.ok(JSON.stringify(st.body).includes('postlog'), 'hide 含 postlog');
  await req(env, sys, 'POST', P, { on: true });
  assert.equal((await search(Q())).status, 200);
});

test('cardFor：/admin/postlog/switch → postlog', async () => {
  const { cardFor } = await import('../../server/core/adminperm.js');
  assert.equal(cardFor('/admin/postlog/switch'), 'postlog');
});

// ---- I-1：D1 讀設定失敗不可當成「沒設定」 ----
function failCfgRead(env, on) {
  const db = env.DB, orig = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (on.fail && /SELECT v FROM fb_settings/.test(sql)) return { bind: (k) => ({ first: async () => { if (k === 'postlog_cfg') throw new Error('D1 down'); return orig(sql).bind(k).first(); } }) };
    return orig(sql);
  };
}
test('config：D1 讀失敗 → GET 回 502、不快取；恢復後回真正的設定', async (t) => {
  const s = await setup(t, okGas());
  await s.setCfg({ posters: { ab1: '陳大文' }, pages: { 主粉: '新聞' } });
  const on = { fail: true }; failCfgRead(s.env, on);
  const g = await s.req('u1', 'GET', '/fb/postlog/config');
  assert.equal(g.status, 502); assert.equal(g.body.code, 'postlog_cfg_failed');
  on.fail = false;
  const g2 = await s.req('sys', 'GET', '/fb/postlog/config');
  assert.equal(g2.status, 200); assert.deepEqual(g2.body.data.posters, { ab1: '陳大文' });
});

test('search：D1 讀設定失敗仍可查（預設顯示），且不快取預設值', async (t) => {
  const s = await setup(t, okGas([R({ by: 'ab1' })]));
  await s.setCfg({ posters: { ab1: '陳大文' }, pages: {} });
  const on = { fail: true }; failCfgRead(s.env, on);
  const r = await s.search(Q({ fresh: true }));
  assert.equal(r.status, 200); assert.equal(r.body.data.rows[0].byName, 'ab1');
  on.fail = false;
  const g = await s.req('sys', 'GET', '/fb/postlog/config');
  assert.deepEqual(g.body.data.posters, { ab1: '陳大文' });
});

test('config：POST 整份覆寫、不先讀舊設定（讀失敗時仍寫入，回覆失敗不影響已存的值）', async (t) => {
  const s = await setup(t, okGas());
  const on = { fail: true }; failCfgRead(s.env, on);
  const p = await s.req('sys', 'POST', '/fb/postlog/config', { posters: { x1: '甲' }, pages: {} });
  assert.equal(p.status, 502);
  on.fail = false;
  const g = await s.req('sys', 'GET', '/fb/postlog/config');
  assert.deepEqual(g.body.data.posters, { x1: '甲' });
});

// ---- I-2：發文紀錄不看排程發布的開放／關閉 ----
test('排程發布關閉時：有 postlog 權限仍可查／讀設定；沒權限 403；自行註冊待審 403；發文紀錄開關關閉 403', async (t) => {
  const s = await setup(t, okGas());
  const { setAccessState } = await acl();
  await setAccessState(s.env, { mode: 'admin', reason: '維護' });
  assert.equal((await s.search(Q())).status, 200);
  assert.equal((await s.req('u1', 'GET', '/fb/postlog/config')).status, 200);
  assert.equal((await s.search(Q(), 'u2')).body.code, 'fb_no_perm');
  // 其他排程發布路由仍受開關限制
  assert.equal((await s.req('u1', 'GET', '/fb/pages')).body.code, 'fb_forbidden');
  // 自行註冊、尚未指派權限組（grp=0）
  await s.env.DB.prepare("UPDATE staff SET grp = 0 WHERE id = 'U1'").run();
  const self = await s.search(Q());
  assert.equal(self.status, 403); assert.equal(self.body.code, 'fb_self_pending');
});

test('發文紀錄開關關閉（排程發布關閉時亦同）→ postlog_closed', async (t) => {
  const s = await setup(t, okGas());
  const { setAccessState } = await acl();
  await setAccessState(s.env, { mode: 'admin', reason: '' });
  await s.env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?)').bind('postlog_on', '0', 1).run();
  assert.equal((await s.search(Q())).body.code, 'postlog_closed');
});
