const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const GAS = 'https://script.google.com/macros/s/AKfy_abc-123/exec';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));

async function setup(t, gas, extra = {}) {
  const f = installFetch({ [GAS]: gas }); t.after(f.restore);
  const env = mkEnv({ RUNDOWN_URL: GAS, RUNDOWN_TOKEN: 'rd-token-123456', ...extra });
  const { signToken } = await tok();
  const h = async (kind, adm) => (adm && (env.SYS_STAFF_ID = 'SYS1'), { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, kind, nowSec() + 600, false, adm ? 'SYS1' : '', adm ? 1 : 0)) });
  const w = await load();
  const call = async (path, headers, body) => {
    const r = await w.fetch(new Request('https://api.test' + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  return { f, env, h, call };
}
const E = (o = {}) => ({ page: 'news', date: '2026-11-16', time: '15:13', text: '4051394/圖文/秋冬衣櫃', ...o });

test('轉送：補 token、entries 原樣、回 results', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, results: [{ ok: true, page: 'news', cell: '2026/11!AE255', status: 'insert' }] }));
  const r = await call('/rundown', await h('company', true), { entries: [E({ extra: 'x' })] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.results[0].cell, '2026/11!AE255');
  const sent = f.calls[0];
  assert.equal(sent.path, GAS);
  assert.deepEqual(sent.body, { token: 'rd-token-123456', action: 'add', entries: [E()] });
});

test('格式驗證', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, results: [] }));
  const H = await h('company', true);
  for (const entries of [[E({ page: 'gkk' })], [E({ text: 'a\nb' })], [E({ text: 'x'.repeat(101) })], [E({ date: '2026/11/16' })], [E({ time: '9:30' })], [], Array(11).fill(E())]) {
    assert.equal((await call('/rundown', H, { entries })).status, 400, JSON.stringify(entries).slice(0, 60));
  }
  assert.equal(f.calls.length, 0);
});

test('權限：舊公司憑證 401、無憑證 401', async (t) => {
  const { h, call } = await setup(t, () => ({ ok: true, results: [] }));
  assert.equal((await call('/rundown', await h('company', false), { entries: [E()] })).status, 401);
  assert.equal((await call('/rundown', { origin: ORIGIN }, { entries: [E()] })).status, 401);
});

test('未設定或網址不對 → rundown_off；Apps Script 錯誤 → rundown_failed', async (t) => {
  const a = await setup(t, () => ({ ok: true }), { RUNDOWN_URL: 'https://evil.example/exec' });
  const r1 = await a.call('/rundown', await a.h('company', true), { entries: [E()] });
  assert.equal(r1.status, 503); assert.equal(r1.body.code, 'rundown_off');
  const b = await setup(t, () => ({ ok: false, error: '金鑰不對' }));
  const r2 = await b.call('/rundown', await b.h('company', true), { entries: [E()] });
  assert.equal(r2.status, 502); assert.equal(r2.body.code, 'rundown_failed'); assert.match(r2.body.error, /金鑰不對/);
  const c = await setup(t, () => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
  const r3 = await c.call('/rundown', await c.h('company', true), { entries: [E()] });
  assert.equal(r3.status, 502);
});

test('管理頁：GET /admin/rundown 不回網址；ping 只給管理憑證', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, title: 'FB RUNDOWN', sheets: ['2026/11'] }));
  const s = await call('/admin/rundown', await h('admin'));
  assert.deepEqual(s.body.data, { configured: true, state: 'ok' });
  assert.ok(!JSON.stringify(s.body).includes('script.google'));
  assert.equal((await call('/admin/rundown/ping', await h('company', false), {})).status, 401);
  const p = await call('/admin/rundown/ping', await h('admin'), {});
  assert.deepEqual(p.body.data, { title: 'FB RUNDOWN', sheets: ['2026/11'] });
  assert.deepEqual(f.calls[0].body, { token: 'rd-token-123456', action: 'ping' });
});

test('設定檢查：Workspace 網址可用、前後空白去掉、金鑰不限長度；狀態細分不回傳值', async () => {
  const { rundownState } = await import('../../server/fb/rundown.js');
  const U = 'https://script.google.com/macros/s/AKfy-123_x/exec';
  assert.equal(rundownState({}), 'missing');
  assert.equal(rundownState({ RUNDOWN_URL: U, RUNDOWN_TOKEN: 'abc' }), 'ok');
  assert.equal(rundownState({ RUNDOWN_URL: '  ' + U + '\n', RUNDOWN_TOKEN: ' abc\n' }), 'ok');
  assert.equal(rundownState({ RUNDOWN_URL: 'https://script.google.com/a/macros/tvbs.com.tw/s/AKfy123/exec', RUNDOWN_TOKEN: 'k' }), 'ok');
  assert.equal(rundownState({ RUNDOWN_URL: U + '?x=1', RUNDOWN_TOKEN: 'k' }), 'url');
  assert.equal(rundownState({ RUNDOWN_URL: 'https://evil.example/macros/s/a/exec', RUNDOWN_TOKEN: 'k' }), 'url');
  assert.equal(rundownState({ RUNDOWN_TOKEN: 'k' }), 'url');
  assert.equal(rundownState({ RUNDOWN_URL: U, RUNDOWN_TOKEN: '   ' }), 'token');
});

// ---- 讀取某天 RD（/rundown/day）與檢查時段設定（/admin/fb/rd-grid）----
const D = (o = {}) => ({ date: '2026-12-04', page: 'news', ...o });

test('rundown/day：轉送 action day、清洗 rows、回 range（預設 08:00～23:59）', async (t) => {
  const rows = [{ t: '08:05', text: '4051/圖文/a' }, { t: '8:5', text: 'bad' }, { t: '09:00', text: 'x'.repeat(150) }, { t: '10:00', text: 5 }];
  const { f, h, call } = await setup(t, () => ({ ok: true, rows }));
  const r = await call('/rundown/day', await h('company', true), D());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.range, { from: '08:00', to: '23:59' });
  assert.equal(r.body.data.rows.length, 2);
  assert.equal(r.body.data.rows[1].text.length, 100);
  assert.deepEqual(f.calls[0].body, { token: 'rd-token-123456', action: 'day', date: '2026-12-04', page: 'news' });
});

test('rundown/day：參數驗證（日期、page、fresh 型別、舊憑證 401）', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, rows: [] }));
  const H = await h('company', true);
  for (const b of [D({ date: '2026/12/04' }), D({ page: 'gkk' }), D({ fresh: 'yes' }), {}]) assert.equal((await call('/rundown/day', H, b)).status, 400, JSON.stringify(b));
  assert.equal(f.calls.length, 0);
  assert.equal((await call('/rundown/day', await h('company', false), D())).status, 401);
});

test('rundown/day：記憶體快取 60 秒命中不再打 Apps Script、不碰 KV；fresh 略過讀取但會更新', async (t) => {
  let n = 0;
  const { f, env, h, call } = await setup(t, () => ({ ok: true, rows: [{ t: '08:00', text: 'v' + ++n }] }));
  const H = await h('company', true);
  assert.equal((await call('/rundown/day', H, D())).body.data.rows[0].text, 'v1');
  assert.equal((await call('/rundown/day', H, D())).body.data.rows[0].text, 'v1');
  assert.equal(f.calls.length, 1);
  assert.equal((await call('/rundown/day', H, D({ page: 'ent' }))).body.data.rows[0].text, 'v2');   // 不同粉專各自快取
  assert.equal((await call('/rundown/day', H, D({ fresh: true }))).body.data.rows[0].text, 'v3');
  assert.equal((await call('/rundown/day', H, D())).body.data.rows[0].text, 'v3');
  assert.equal(await env.CACHE.get('rd:day:2026-12-04:news'), null, '不寫 KV');
});

test('rundown/day：沒綁 KV 也能用；未設定 → rundown_off', async (t) => {
  const a = await setup(t, () => ({ ok: true, rows: [] }));
  delete a.env.CACHE;
  assert.equal((await a.call('/rundown/day', await a.h('company', true), D())).status, 200);
  const b = await setup(t, () => ({ ok: true }), { RUNDOWN_URL: '' });
  const r = await b.call('/rundown/day', await b.h('company', true), D());
  assert.equal(r.status, 503); assert.equal(r.body.code, 'rundown_off');
});

test('rundown/day：Apps Script 還沒貼補丁（不支援的動作）→ rundown_noread；其他錯誤 rundown_failed', async (t) => {
  const a = await setup(t, () => ({ ok: false, error: '不支援的動作' }));
  const r = await a.call('/rundown/day', await a.h('company', true), D());
  assert.equal(r.status, 502); assert.equal(r.body.code, 'rundown_noread'); assert.match(r.body.error, /rdread|rundown-gs-read/);
  const b = await setup(t, () => ({ ok: false, error: '找不到 2026/12 分頁' }));
  const r2 = await b.call('/rundown/day', await b.h('company', true), D());
  assert.equal(r2.body.code, 'rundown_failed'); assert.match(r2.body.error, /分頁/);
});

test('管理頁 rd-grid：預設、存取、驗證（from<to、HH:MM）、只給管理憑證', async (t) => {
  const { h, call } = await setup(t, () => ({ ok: true, rows: [] }));
  const A = await h('admin');
  assert.deepEqual((await call('/admin/fb/rd-grid', A)).body.data, { from: '08:00', to: '23:59' });
  for (const b of [{ from: '9:00', to: '23:00' }, { from: '10:00', to: '10:00' }, { from: '12:00', to: '08:00' }, { from: '08:00', to: '24:00' }, { from: 8, to: 9 }, {}]) assert.equal((await call('/admin/fb/rd-grid', A, b)).status, 400, JSON.stringify(b));
  const s = await call('/admin/fb/rd-grid', A, { from: '07:30', to: '22:00' });
  assert.deepEqual(s.body.data, { from: '07:30', to: '22:00' });
  assert.deepEqual((await call('/admin/fb/rd-grid', A)).body.data, { from: '07:30', to: '22:00' });
  assert.equal((await call('/admin/fb/rd-grid', await h('company', false), { from: '07:30', to: '22:00' })).status, 401);
  // 之後 /rundown/day 的 range 跟著設定（設定快取 60 秒，同一執行個體存檔已清除）
  const d = await call('/rundown/day', await h('company', true), D());
  assert.deepEqual(d.body.data.range, { from: '07:30', to: '22:00' });
});

// ---- 改時間後搬移 RD（/rundown/move）----
const M = (o = {}) => ({ page: 'news', aid: '4050001', from: { date: '2026-12-04', time: '15:00' }, to: { date: '2026-12-05', time: '09:30' }, ...o });

test('rundown/move：轉送 action move（只帶需要的欄位）、回 result、清新舊兩天的記憶體讀取快取、不碰 KV', async (t) => {
  const { f, env, h, call } = await setup(t, () => ({ ok: true, result: { ok: true, page: 'news', from: '2026/12!B10', cell: '2026/12!C20', time: '09:30', status: 'insert', addedRow: false, junk: 1 } }));
  const r = await call('/rundown/move', await h('company', true), M({ extra: 'x', from: { date: '2026-12-04', time: '15:00', x: 1 } }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.result, { ok: true, page: 'news', from: '2026/12!B10', cell: '2026/12!C20', time: '09:30', status: 'insert', addedRow: false });
  assert.deepEqual(f.calls[0].body, { token: 'rd-token-123456', action: 'move', ...M() });
});

test('rundown/move：RD 沒有這篇 → 200 notFound；找到但失敗 → 200 ok:false 帶原因', async (t) => {
  const a = await setup(t, () => ({ ok: true, result: { ok: false, page: 'news', error: 'RD 這天沒有這篇', notFound: true } }));
  assert.deepEqual((await a.call('/rundown/move', await a.h('company', true), M())).body.data.result, { ok: false, page: 'news', notFound: true, error: 'RD 這天沒有這篇' });
  const b = await setup(t, () => ({ ok: true, result: { ok: false, error: '寫入新時間失敗，已還原：區塊滿了' } }));
  assert.deepEqual((await b.call('/rundown/move', await b.h('company', true), M())).body.data.result, { ok: false, page: 'news', notFound: false, error: '寫入新時間失敗，已還原：區塊滿了' });
  const c = await setup(t, () => ({ ok: true }));   // 舊版補丁沒回 result
  assert.match((await c.call('/rundown/move', await c.h('company', true), M())).body.data.result.error, /補丁/);
});

test('rundown/move：參數驗證、權限（要能改時間）、未貼補丁 → rundown_nomove', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: false, error: '不支援的動作' }));
  const H = await h('company', true);
  for (const b of [M({ page: 'gkk' }), M({ aid: '12345' }), M({ aid: 4050001 }), M({ from: { date: '2026/12/04', time: '15:00' } }), M({ to: { date: '2026-12-05', time: '9:30' } }), M({ to: null })]) {
    assert.equal((await call('/rundown/move', H, b)).status, 400, JSON.stringify(b));
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await call('/rundown/move', await h('company', false), M())).status, 401);
  const r = await call('/rundown/move', H, M());
  assert.equal(r.status, 502); assert.equal(r.body.code, 'rundown_nomove'); assert.match(r.body.error, /rundown-gs-move/);
});

test('發文類型：style hot（熱文）、ad（業配）原樣轉送；其他 style 擋掉', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, results: [] }));
  const H = await h('company', true);
  const r = await call('/rundown', H, { entries: [E({ text: '圖文/熱文', style: 'hot' }), E({ style: 'ad' })] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(f.calls[0].body.entries.map((e) => e.style), ['hot', 'ad']);
  assert.equal((await call('/rundown', H, { entries: [E({ style: 'red' })] })).status, 400);
});

test('熱文文章 ID（aid）：只有 hot 可帶 6～9 碼數字，原樣轉送；其他情況擋掉', async (t) => {
  const { f, h, call } = await setup(t, () => ({ ok: true, results: [] }));
  const H = await h('company', true);
  const r = await call('/rundown', H, { entries: [E({ text: '熱文/某某', style: 'hot', aid: '4042359' })] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(f.calls[0].body.entries[0].aid, '4042359');
  assert.equal((await call('/rundown', H, { entries: [E({ text: '業配/某', style: 'ad', aid: '4042359' })] })).status, 400);
  assert.equal((await call('/rundown', H, { entries: [E({ text: '熱文/某某', style: 'hot', aid: '12ab' })] })).status, 400);
  assert.equal((await call('/rundown', H, { entries: [E({ text: '熱文/某某', aid: '4042359' })] })).status, 400);
});

// ---- 2359 Reels 清單（/rundown/q2359）----
test('rundown/q2359：轉送 action q2359、清洗 blocks、記憶體快取 60 秒（不寫 KV）、fresh 略過', async (t) => {
  let n = 0;
  const blocks = () => [{ t: '18:00', items: [{ text: 'Reels/v' + ++n }, { text: 'Reels/' + 'x'.repeat(150) }, { text: 5 }] }, { t: '8:5', items: [] }, { t: '19:00' }, { t: '20:00', items: [] }];
  const { f, env, h, call } = await setup(t, () => ({ ok: true, blocks: blocks() }));
  const H = await h('company', true);
  const r = await call('/rundown/q2359', H, D());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.blocks.length, 1, '壞時間、沒有 items、items 清洗後是空的區塊被濾掉');
  assert.deepEqual(r.body.data.blocks[0].items.map((i) => i.text.length), [8, 100]);
  assert.deepEqual(f.calls[0].body, { token: 'rd-token-123456', action: 'q2359', date: '2026-12-04', page: 'news' });
  await call('/rundown/q2359', H, D());
  assert.equal(f.calls.length, 1, '60 秒內不重讀');
  assert.equal((await call('/rundown/q2359', H, D({ fresh: true }))).body.data.blocks[0].items[0].text, 'Reels/v2');
  assert.equal(await env.CACHE.get('rd:q2359:2026-12-04:news'), null, '不寫 KV');
});

test('rundown/q2359：參數驗證；Apps Script 還沒貼補丁 → rundown_noread', async (t) => {
  const { h, call } = await setup(t, () => ({ ok: true, blocks: [] }));
  const H = await h('company', true);
  for (const b of [D({ date: '12/04' }), D({ page: 'x' }), D({ fresh: 'y' })]) assert.equal((await call('/rundown/q2359', H, b)).status, 400);
  const a = await setup(t, () => ({ ok: false, error: '不支援的動作：q2359' }));
  const r = await a.call('/rundown/q2359', await a.h('company', true), D());
  assert.equal(r.status, 502); assert.equal(r.body.code, 'rundown_noread'); assert.match(r.body.error, /2359 清單尚未啟用/);
});

test('rundown/q2359：舊版 Apps Script 回的預留格與標記（reels/、網新/、網新已上傳）也被濾掉', async (t) => {
  const { h, call } = await setup(t, () => ({ ok: true, blocks: [{ t: '22:00', items: [{ text: 'reels/' }, { text: '網新已上傳' }, { text: '網新/' }, { text: '網新/長片' }] }, { t: '23:00', items: [{ text: 'reels/' }] }] }));
  const r = await call('/rundown/q2359', await h('company', true), D());
  assert.deepEqual(r.body.data.blocks, [{ t: '22:00', items: [{ text: '網新/長片' }] }]);
});

test('預留佔位：轉送 reserve、格式驗證、舊版 Apps Script 提示重貼', async (t) => {
  let old = false;
  const { f, h, call } = await setup(t, () => (old ? { ok: false, error: '不支援的動作' } : { ok: true, results: [{ page: 'news', ok: true, filled: 6 }] }));
  const H = await h('company', true);
  const body = { date: '2026-12-25', pages: ['news', 'news'], from: '19:00', to: '19:25' };
  const r = await call('/rundown/reserve', H, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.results[0].filled, 6);
  assert.deepEqual(f.calls[0].body, { token: 'rd-token-123456', action: 'reserve', date: '2026-12-25', pages: ['news'], from: '19:00', to: '19:25' });
  for (const bad of [{ pages: [] }, { pages: ['x'] }, { from: '19:03' }, { from: '20:00' }, { date: '12/25' }]) assert.equal((await call('/rundown/reserve', H, { ...body, ...bad })).status, 400, JSON.stringify(bad));
  old = true;
  const n = await call('/rundown/reserve', H, body);
  assert.match(JSON.stringify(n.body), /rundown\.gs/);
});
