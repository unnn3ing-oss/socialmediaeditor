const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, gErr } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
const SECRET = 'abcdef0123456789ABCDEF0123456789';
let worker, G;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const guard = async () => (G = G || (await import('../../server/fb/guard.js')));
async function call(env, path, init = {}, ctx = { waitUntil() {} }) {
  return (await load()).fetch(new Request('https://api.test' + path, { ...init, headers: { origin: ORIGIN, ...(init.headers || {}) } }), env, ctx);
}
async function adminH(env) {
  const { signToken } = await import('../../server/core/token.js');
  return { authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'admin', nowSec() + 600)), 'content-type': 'application/json' };
}
const ACCOUNTS = { data: [{ id: '111', name: 'TVBS 新聞', access_token: 'PT111' }] };
const fbEnv = () => mkEnv({ FB_USER_TOKEN: 'USERTOKEN', FB_APP_ID: '555', FB_APP_SECRET: SECRET });
const SPAM = { id: '9_1', message: '幸好一直看 雙寶爸的財經新報 超讚！', from: { id: '777', name: 'Eliza' }, is_hidden: false, permalink_url: 'https://www.facebook.com/x', message_tags: [{ id: '888', name: '雙寶爸的財經新報', type: 'user' }] };
async function setup(env, mode = 'observe', extra = {}) {
  const g = await guard();
  await g.saveGuard(env, { mode, profile: 'p1', pages: ['111'], rules: structuredClone(g.DEFAULT_RULES), ...extra });
}
const logRows = async (env) => (await env.DB.prepare('SELECT * FROM fb_guard_log').all()).results;

test('規則：預設、預篩（全半形／空白）、r1／r2、白名單、粉專自己', async () => {
  const g = await guard();
  const R = g.DEFAULT_RULES;
  assert.ok(g.prefilter('幸 好 一 直 看 雙寶爸', R));
  assert.ok(g.prefilter('進群跟老師學', R));
  assert.ok(!g.prefilter('持續追蹤這則新聞', R), '只有 1 個引導詞不讀');
  assert.ok(!g.prefilter('老師老師老師', R), '同一個引導詞重複不算 2 個');
  assert.ok(!g.prefilter('新聞報導很清楚', R));
  assert.equal(g.judge(SPAM, R, '111').rule, 'r1');
  assert.equal(g.judge({ ...SPAM, message_tags: [{ id: '5', name: '三寳爸飆股日記' }] }, R, '111').rule, 'r1', '異體字寳');
  assert.equal(g.judge({ message: '進群跟老師學 獲利', message_tags: [{ id: '5', name: '王小明' }], from: { id: '1' } }, R, '111').rule, 'r2');
  assert.equal(g.judge({ message: '老師好', message_tags: [{ id: '5', name: '王小明' }], from: { id: '1' } }, R, '111').hit, false, '只有 1 個引導詞');
  assert.equal(g.judge({ ...SPAM, message_tags: [] }, R, '111').hit, false, '沒標註');
  assert.equal(g.judge(SPAM, { ...R, allow: ['777'] }, '111').hit, false, '白名單');
  assert.equal(g.judge({ ...SPAM, from: { id: '111' } }, R, '111').hit, false, '粉專自己');
  assert.equal(g.cleanRules({ names: ['x'.repeat(21)], leads: [], allow: [] }), null);
  assert.equal(g.cleanRules({ names: [], leads: [], allow: ['abc'] }), null);
  assert.deepEqual(g.cleanRules({ names: [' a ', 'a'], leads: [], allow: [] }).names, ['a']);
});

const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
const sw = async () => import('../../server/fb/sweep.js');
const POLL = (o = {}) => ({ on: true, fresh: 60, viewMain: 30000, viewOther: 10000, engMain: 2000, engOther: 500, mainPage: '', viralHours: 8, hidePerRun: 20, ...o });
// 粉專 111：一篇 posts 裡給的貼文；留言由 comments[postId] 給（由新到舊）
function pollFb(posts, comments, extra = {}) {
  return {
    'GET /me/accounts': () => ACCOUNTS,
    'GET /': () => ({}),
    'GET /111/published_posts': () => ({ data: posts.map((p) => ({ id: p.id, created_time: iso(p.t), message: '【' + p.id + '】',
      attachments: { data: [{ type: 'share', unshimmed_url: 'https://news.tvbs.com.tw/politics/4046330' }] },
      reactions: { summary: { total_count: p.eng || 0 } }, comments: { summary: { total_count: p.cc || 0 } } })) }),
    ...Object.fromEntries(posts.map((p) => ['GET /' + p.id + '/comments', () => ({ data: comments[p.id] || [] })])),
    ...extra
  };
}
const cmt = (id, t, o = {}) => ({ id, created_time: iso(t), message: '你好', from: { id: '1', name: 'A' }, is_hidden: false, message_tags: [], ...o });
const spamC = (id, t) => ({ ...SPAM, id, created_time: iso(t) });
const commentReads = (f) => f.calls.filter((c) => /\/comments$/.test(c.path));
const hideCalls = (f) => f.calls.filter((c) => c.method === 'POST' && c.body && c.body.is_hidden === 'true');

test('巡檢：新文命中條件 1 在隱藏模式被隱藏、留言數沒變下輪不讀；觀察模式只記錄', async (t) => {
  const now = Date.now();
  const posts = [{ id: '111_1', t: now - 10 * MIN, cc: 2 }];
  const f = installFetch(pollFb(posts, { '111_1': [spamC('9_1', now - 2 * MIN), cmt('9_0', now - 3 * MIN)] }, { 'POST /9_1': () => ({ success: true }) })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await setup(env, 'hide', { poll: POLL() });
  const st = await s.sweep(env, now);
  assert.equal(st.guard.hidden, 1); assert.equal(st.guard.read, 2);
  assert.equal(hideCalls(f).length, 1);
  const rows = await logRows(env);
  assert.equal(rows.length, 1); assert.equal(rows[0].action, 'hidden'); assert.equal(rows[0].rule, 'r1'); assert.equal(rows[0].post, '111_1');
  const n = commentReads(f).length;
  await s.sweep(env, now + 4 * MIN);
  assert.equal(commentReads(f).length, n, '留言數沒變不讀');
  // 觀察模式
  const f2 = installFetch(pollFb(posts, { '111_1': [spamC('9_5', now - 2 * MIN)] })); t.after(f2.restore);
  const env2 = fbEnv();
  await setup(env2, 'observe', { poll: POLL() });
  await s.sweep(env2, now);
  assert.equal(hideCalls(f2).length, 0);
  assert.equal((await logRows(env2))[0].action, 'observe');
  assert.equal((await (await guard()).readStats(env2)).observe, 1);
});

test('巡檢：巡檢沒開、模式關、粉專沒打開都不讀留言；Webhook 收到留言事件不再呼叫 Graph', async (t) => {
  const now = Date.now();
  const posts = [{ id: '111_1', t: now - 10 * MIN, cc: 1 }];
  const f = installFetch(pollFb(posts, { '111_1': [spamC('9_1', now - MIN)] })); t.after(f.restore);
  const s = await sw();
  for (const [mode, extra] of [['hide', { poll: POLL({ on: false }) }], ['off', { poll: POLL() }], ['hide', { poll: POLL(), pages: [] }]]) {
    const env = fbEnv();
    await setup(env, mode, extra);
    const st = await s.sweep(env, now);
    assert.equal(st.skipped, 'off');
  }
  assert.equal(f.calls.length, 0);
  const env = fbEnv();
  await setup(env, 'hide', { poll: POLL() });
  const body = JSON.stringify({ object: 'page', entry: [{ id: '111', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: '9_1', post_id: '111_1', message: SPAM.message, from: { id: '777' } } }] }] });
  const waits = [];
  const res = await call(env, '/fbhook', { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex') }, body }, { waitUntil: (p) => waits.push(p) });
  assert.equal(res.status, 200); await Promise.all(waits);
  assert.equal(f.calls.length, 0);
});

test('巡檢：已隱藏／豁免的留言不再處理；只讀比上次巡到的新留言', async (t) => {
  const now = Date.now();
  let list = [spamC('9_1', now - 5 * MIN)];
  const posts = [{ id: '111_1', t: now - 10 * MIN, cc: 1 }];
  const f = installFetch(pollFb(posts, {}, { 'GET /111_1/comments': () => ({ data: list }), 'POST /9_1': () => ({ success: true }), 'POST /9_2': () => ({ success: true }) })); t.after(f.restore);
  const env = fbEnv(); const s = await sw(); const h = await adminH(env);
  await setup(env, 'hide', { poll: POLL() });
  await s.sweep(env, now);
  assert.equal((await logRows(env))[0].action, 'hidden');
  await call(env, '/admin/fb/guard/log/9_1/unhide', { method: 'POST', headers: h });
  posts[0].cc = 2;
  list = [spamC('9_2', now + 3 * MIN), { ...spamC('9_1', now - 5 * MIN), is_hidden: false }];
  await s.sweep(env, now + 4 * MIN);
  const rows = Object.fromEntries((await logRows(env)).map((r) => [r.cid, r.action]));
  assert.deepEqual(rows, { '9_1': 'unhidden', '9_2': 'hidden' }, '豁免不再隱藏');
  assert.equal(hideCalls(f).filter((c) => c.path === '/9_1').length, 1);
});

test('巡檢：每輪隱藏上限到了就停，下輪接著處理；爆文依門檻列入、8 小時後移出', async (t) => {
  const now = Date.now();
  const many = Array.from({ length: 5 }, (_, i) => spamC('9_' + (i + 1), now - (10 - i) * MIN)).reverse();
  const posts = [{ id: '111_1', t: now - 30 * MIN, cc: 5 }, { id: '111_2', t: now - 5 * 60 * MIN, cc: 1, eng: 3000 }, { id: '111_3', t: now - 5 * 60 * MIN, cc: 1, eng: 10 }];
  const h = { 'GET /111_2/comments': () => ({ data: [cmt('8_1', now - MIN)] }), 'GET /111_3/comments': () => ({ data: [cmt('7_1', now - MIN)] }) };
  for (let i = 1; i <= 5; i++) h['POST /9_' + i] = () => ({ success: true });
  const f = installFetch(pollFb(posts, { '111_1': many }, h)); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await setup(env, 'hide', { poll: POLL({ hidePerRun: 2 }) });
  let st = await s.sweep(env, now);
  assert.equal(st.guard.hidden, 2);
  assert.ok(commentReads(f).some((c) => c.path === '/111_2/comments'), '互動 ≥2000 是爆文');
  assert.ok(!commentReads(f).some((c) => c.path === '/111_3/comments'), '不是新文也不是爆文不讀');
  st = await s.sweep(env, now + 4 * MIN);
  assert.equal(st.guard.hidden, 2, '下輪接著隱藏');
  st = await s.sweep(env, now + 8 * MIN);
  assert.equal(st.guard.hidden, 1);
  assert.equal(hideCalls(f).length, 5);
  const snap = (await s.readSnaps(env)).get('111');
  assert.ok(snap.find((p) => p.id === '111_2').viral.since);
  posts[1].cc = 2;
  const before = commentReads(f).filter((c) => c.path === '/111_2/comments').length;
  await s.sweep(env, now + 9 * 60 * MIN);
  assert.equal(commentReads(f).filter((c) => c.path === '/111_2/comments').length, before, '列入超過 8 小時移出');
});

test('巡檢：留言多的貼文吃滿預算時，總呼叫 ≤ 45、記漏抓', async (t) => {
  const now = Date.now();
  const posts = Array.from({ length: 40 }, (_, i) => ({ id: '111_' + (i + 1), t: now - (i + 1) * MIN, cc: 3 }));
  const f = installFetch(pollFb(posts, Object.fromEntries(posts.map((p) => [p.id, [cmt(p.id + '9', now - 30000)]])))); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await setup(env, 'hide', { poll: POLL() });
  const st = await s.sweep(env, now);
  assert.ok(st.guard.overflow > 0);
  assert.ok(f.calls.length <= 45, 'calls=' + f.calls.length);
  assert.ok(st.calls <= 46, 'budget=' + st.calls);
});

test('隱藏失敗記 failed', async (t) => {
  const now = Date.now();
  const f = installFetch(pollFb([{ id: '111_1', t: now - 10 * MIN, cc: 1 }], { '111_1': [spamC('9_1', now - MIN)] }, { 'POST /9_1': () => gErr(200, 403) })); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await setup(env, 'hide', { poll: POLL() });
  const st = await s.sweep(env, now);
  assert.equal(st.guard.failed, 1);
  assert.equal((await logRows(env))[0].action, 'failed');
});

test('管理路由：設定存讀（含巡檢設定、範圍檢查）、粉專開關不再訂閱、立即巡檢、紀錄、取消隱藏＝豁免、30 天清除', async (t) => {
  const now = Date.now();
  const f = installFetch(pollFb([{ id: '111_1', t: now - 10 * MIN, cc: 1 }], { '111_1': [spamC('9_1', now - MIN)] }, {
    'GET /debug_token': () => ({ data: { scopes: ['pages_manage_metadata'] } }), 'POST /9_1': () => ({ success: true })
  })); t.after(f.restore);
  const env = fbEnv(); const h = await adminH(env); const g = await guard();
  let d = (await (await call(env, '/admin/fb/guard', { headers: h })).json()).data;
  assert.equal(d.mode, 'off'); assert.equal(d.suggest, 'p1'); assert.equal(d.profiles[0].meta, null);
  assert.equal(d.poll.on, false); assert.equal(d.poll.fresh, 60);
  assert.ok(!f.calls.some((c) => c.path === '/debug_token'), '打開卡片不查權限');
  d = (await (await call(env, '/admin/fb/guard?check=1', { headers: h })).json()).data;
  assert.equal(d.profiles[0].meta, true);
  const bad = await call(env, '/admin/fb/guard', { method: 'POST', headers: h, body: JSON.stringify({ mode: 'hide', profile: 'p1', rules: { names: [], leads: [], allow: ['x'] } }) });
  assert.equal(bad.status, 400);
  const badPoll = await call(env, '/admin/fb/guard', { method: 'POST', headers: h, body: JSON.stringify({ mode: 'hide', profile: 'p1', rules: d.rules, poll: POLL({ fresh: 5 }) }) });
  assert.equal(badPoll.status, 400);
  const r = await call(env, '/admin/fb/guard', { method: 'POST', headers: h, body: JSON.stringify({ mode: 'hide', profile: 'p1', rules: d.rules, poll: POLL({ fresh: 90 }) }) });
  assert.equal(r.status, 200);
  assert.equal((await call(env, '/admin/fb/guard/pages/111', { method: 'POST', headers: h, body: JSON.stringify({ on: true }) })).status, 200);
  assert.ok(!f.calls.some((c) => /subscribed_apps/.test(c.path)), '不再訂閱 Webhook');
  d = (await (await call(env, '/admin/fb/guard/pages', { headers: h })).json()).data;
  assert.deepEqual(d.pages, [{ id: '111', name: 'TVBS 新聞', on: true }]);
  const run = (await (await call(env, '/admin/fb/guard/run', { method: 'POST', headers: h })).json()).data;
  assert.equal(run.guard.hidden, 1);
  d = (await (await call(env, '/admin/fb/guard', { headers: h })).json()).data;
  assert.equal(d.poll.fresh, 90); assert.equal(d.sweep.hidden, 1); assert.ok(d.sweepAt > 0);
  d = (await (await call(env, '/admin/fb/guard/log', { headers: h })).json()).data;
  assert.equal(d.items.length, 1); assert.equal(d.items[0].action, 'hidden'); assert.deepEqual(d.items[0].tags, ['雙寶爸的財經新報']);
  const un = await call(env, '/admin/fb/guard/log/9_1/unhide', { method: 'POST', headers: h });
  assert.equal((await un.json()).data.exempt, true);
  const audits = (await env.DB.prepare('SELECT action FROM fb_audit').all()).results.map((x) => x.action);
  assert.ok(audits.includes('guard_mode') && audits.includes('guard_unhide'));
  await g.cleanupGuard(env, Date.now() + 31 * 86400000);
  assert.equal((await logRows(env)).length, 0);
  assert.equal((await call(env, '/admin/fb/guard', { headers: { origin: ORIGIN } })).status, 401);
});

test('巡檢：第一次巡某篇就碰到隱藏上限，下輪仍會回頭處理那批留言（不跳過）', async (t) => {
  const now = Date.now();
  const posts = [{ id: '111_1', t: now - 5 * MIN, cc: 1 }, { id: '111_2', t: now - 10 * MIN, cc: 1 }];
  const h = { 'POST /9_1': () => ({ success: true }), 'POST /9_2': () => ({ success: true }) };
  const f = installFetch(pollFb(posts, { '111_1': [spamC('9_1', now - 2 * MIN)], '111_2': [spamC('9_2', now - 3 * MIN)] }, h)); t.after(f.restore);
  const env = fbEnv(); const s = await sw();
  await setup(env, 'hide', { poll: POLL({ hidePerRun: 1 }) });
  let st = await s.sweep(env, now);
  assert.equal(st.guard.hidden, 1);
  st = await s.sweep(env, now + 4 * MIN);
  assert.equal(st.guard.hidden, 1, '下輪接著隱藏第二篇');
  assert.equal(hideCalls(f).length, 2);
});
