// 省 D1 讀寫：建表只跑一次、設定快取、Webhook 最後收到時間節流、巡檢沒命中不讀紀錄表
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { mkEnv } = require('../helpers/fake-env.js');

// 包一層計數：記下每句 SQL 被 prepare 幾次
function countSql(env) {
  const seen = [];
  const db = env.DB, orig = db.prepare.bind(db);
  db.prepare = (sql) => { seen.push(sql); return orig(sql); };
  return { seen, count: (re) => seen.filter((s) => re.test(s)).length, reset: () => { seen.length = 0; } };
}
const once = () => import('../../server/core/once.js');

test('ensureOnce：同一個 D1 綁定同一句只跑一次；失敗不記；不同綁定各自跑', async () => {
  const { ensureOnce } = await once();
  const env = mkEnv(); const c = countSql(env);
  const sql = 'CREATE TABLE IF NOT EXISTS t_once (a TEXT)';
  await ensureOnce(env.DB, sql); await ensureOnce(env.DB, sql); await ensureOnce(env.DB, sql);
  assert.equal(c.count(/t_once/), 1);
  await assert.rejects(ensureOnce(env.DB, 'CREATE TABLE oops ('));
  await assert.rejects(ensureOnce(env.DB, 'CREATE TABLE oops ('), '失敗不記，下次再跑');
  const env2 = mkEnv(); const c2 = countSql(env2);
  await ensureOnce(env2.DB, sql);
  assert.equal(c2.count(/t_once/), 1);
});

test('cached：期限內只讀一次（只存結果、不跨請求共用 Promise）、過期重讀、forget 立即重讀、失敗不快取', async () => {
  const { cached, forget } = await once();
  const db = {}; let n = 0;
  const load = async () => ++n;
  assert.equal(await cached(db, 'k', 1000, load, 0), 1);
  assert.equal(await cached(db, 'k', 1000, load, 10), 1, '期限內讀快取');
  assert.equal(await cached(db, 'k', 1000, load, 999), 1);
  assert.equal(await cached(db, 'k', 1000, load, 1000), 2, '過期重讀');
  forget(db, 'k');
  assert.equal(await cached(db, 'k', 1000, load, 1001), 3, 'forget 後重讀');
  let fail = true;
  const bad = async () => { if (fail) throw new Error('x'); return 'ok'; };
  await assert.rejects(cached(db, 'b', 1000, bad, 0));
  fail = false;
  assert.equal(await cached(db, 'b', 1000, bad, 1), 'ok', '失敗不快取');
});

test('cached：讀取途中被 forget，舊結果不寫回快取', async () => {
  const { cached, forget } = await once();
  const db = {}; let v = 'old', release;
  const gate = new Promise((r) => { release = r; });
  const slow = cached(db, 'g', 1000, async () => { const x = v; await gate; return x; }, 0);
  v = 'new'; forget(db, 'g'); release();
  assert.equal(await slow, 'old', '這次呼叫仍拿到它讀到的值');
  assert.equal(await cached(db, 'g', 1000, async () => v, 1), 'new', '舊值沒被寫進快取，下一次重讀');
});

const SECRET = 'abcdef0123456789ABCDEF0123456789';
const sign = (body) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex');
const EVENT = JSON.stringify({ object: 'page', entry: [{ id: '111', time: 1, changes: [{ field: 'feed', value: { item: 'reaction', verb: 'add' } }] }] });

test('POST /fbhook 連續 20 則：最後收到時間只寫 1 次、建表 1 次、App 密鑰與留言設定各讀 1 次', async () => {
  const worker = (await import('../../server/index.js')).default;
  const env = mkEnv({ FB_APP_ID: '555', FB_APP_SECRET: SECRET });
  const c = countSql(env);
  for (let i = 0; i < 20; i++) {
    const r = await worker.fetch(new Request('https://api.test/fbhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(EVENT) }, body: EVENT }), env, { waitUntil() {} });
    assert.equal(r.status, 200);
  }
  assert.equal(c.count(/^INSERT INTO fb_settings/), 1, '最後收到時間節流');
  assert.equal(c.count(/CREATE TABLE IF NOT EXISTS fb_settings/), 1, '建表一次');
  const reads = c.count(/^SELECT v FROM fb_settings/);
  assert.ok(reads <= 4, '設定讀取有快取（實際 ' + reads + ' 次）');
  const row = await env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'webhook_last'").first();
  assert.ok(row && JSON.parse(row.v).at > 0);
});

test('留言管理巡檢：沒命中的留言不碰紀錄表；存設定立即生效（不用等快取）', async (t) => {
  const g = await import('../../server/fb/guard.js');
  const { sweep } = await import('../../server/fb/sweep.js');
  const { installFetch } = require('../helpers/fake-fb.js');
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
  const f = installFetch({
    'GET /me/accounts': () => ({ data: [{ id: '111', name: '新聞', access_token: 'PT' }] }), 'GET /': () => ({}),
    'GET /111/published_posts': () => ({ data: [{ id: '111_1', created_time: iso(now - 600000), message: 'x', comments: { summary: { total_count: 1 } } }] }),
    'GET /111_1/comments': () => ({ data: [{ id: '9_1', created_time: iso(now - 60000), message: '今天天氣很好', from: { id: '777' }, message_tags: [] }] })
  }); t.after(f.restore);
  const env = mkEnv({ FB_USER_TOKEN: 'USERTOKEN', FB_APP_ID: '555', FB_APP_SECRET: SECRET });
  const poll = { ...g.GUARD_POLL, on: true };
  await g.saveGuard(env, { mode: 'observe', profile: 'p1', pages: ['111'], rules: structuredClone(g.DEFAULT_RULES), poll });
  const c = countSql(env);
  const st = await sweep(env, now);
  assert.equal(st.guard.read, 1);
  assert.equal(c.count(/fb_guard_log/), 0, '沒命中：不碰紀錄表');
  // 改成關閉：同一執行個體立即生效
  await g.saveGuard(env, { mode: 'off', profile: 'p1', pages: ['111'], rules: structuredClone(g.DEFAULT_RULES), poll });
  assert.equal(await g.guardPollEnabled(env), false, '關閉後不巡');
});

test('ensureStaff／touchSeen：建好後不再檢查；並發只寫一次最後使用時間（不跨請求共用 Promise）', async () => {
  const { ensureStaff, touchSeen } = await import('../../server/core/staff.js');
  const env = mkEnv(); const c = countSql(env);
  // 不共用進行中的 Promise（Workers 跨請求 await 會被拒絕）：並發時各自跑也可以，但結果要一致、不報錯
  await Promise.all(Array.from({ length: 10 }, () => ensureStaff(env)));
  const after = c.count(/CREATE TABLE IF NOT EXISTS staff \(/);
  assert.ok(after >= 1 && after <= 10, '並發各自建表（IF NOT EXISTS，可重複）：' + after);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM staff_groups').get().n, 3, '預設權限組只放一份');
  await ensureStaff(env);
  assert.equal(c.count(/CREATE TABLE IF NOT EXISTS staff \(/), after, '建好後不再跑');
  env.DB.raw.prepare("INSERT INTO staff (id, name, grp, created, updated) VALUES ('S9', '甲', 1, 0, 0)").run();
  c.reset();
  await Promise.all(Array.from({ length: 10 }, () => touchSeen(env, { id: 'S9', lastSeen: 0 })));
  assert.equal(c.count(/UPDATE staff SET last_seen/), 1, '並發只寫一次');
});
