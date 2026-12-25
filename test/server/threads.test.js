// Threads 發文後端（server/fb/threads.js）：OAuth、續期、發文工作、回覆鏈、500 字、重跑不重複
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

let T, J;
const load = async () => { T = T || (await import('../../server/fb/threads.js')); J = J || (await import('../../server/fb/jobs.js')); return T; };

// 替身 fetch：記下每個呼叫；handler(method, url, params) 回 JSON 或 { status, body }
function stub(handler) {
  const calls = [], orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const params = Object.fromEntries(init.body ? new URLSearchParams(String(init.body)) : u.searchParams);
    const c = { method: init.method || 'GET', path: u.pathname, params };
    calls.push(c);
    let r; try { r = await handler(c); } catch (e) { if (process.env.DBG) console.log('STUB', c.method, c.path, e.message); throw e; }
    const status = (r && r.http) || 200;
    return new Response(JSON.stringify(r && r.body !== undefined ? r.body : r), { status });
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const addAccount = async (env, id = '111', token = 'LONGTOKEN') => { await load(); await T.upsertAccount(env, { id, username: 'tbx', token, expires: Date.now() + 60 * 86400000 }); };

test('threadsLen：emoji 以 UTF-8 位元組計', async () => {
  const { threadsLen } = await load();
  assert.equal(threadsLen('中文abc'), 5);
  assert.equal(threadsLen('😀'), 4);
  assert.equal(threadsLen('a'.repeat(500)), 500);
});

test('OAuth：state 簽章與逾時；callback 換短效→長效→讀 /me 並加密存帳號', async (t) => {
  const { makeState, checkState, handleThreadsCallback, readApp, listAccounts } = await load();
  const env = mkEnv();
  const now = Date.now();
  const st = await makeState(env, now);
  assert.equal(await checkState(env, st, now), true);
  assert.equal(await checkState(env, st, now + 11 * 60000), false, '10 分鐘過期');
  assert.equal(await checkState(env, st.slice(0, -1) + (st.endsWith('0') ? '1' : '0'), now), false, '簽章被改');
  // 先存 App
  const admin = await import('../../server/fb/threads.js').then((m) => m.adminThreads);
  const mk = (path, method, body) => new Request('https://api.test' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await admin(mk('/admin/threads/app', 'POST', { appId: '12345678', secret: 'abcdef0123456789abcdef' }), env, '/admin/threads/app', {})).status, 200);
  assert.equal((await admin(mk('/admin/threads/app', 'POST', { appId: 'x', secret: 'y' }), env, '/admin/threads/app', {})).status, 400);
  assert.deepEqual(await readApp(env), { appId: '12345678', secret: 'abcdef0123456789abcdef' });
  const raw = await env.DB.prepare("SELECT v FROM fb_settings WHERE k='threads_app'").first();
  assert.ok(!raw.v.includes('abcdef0123456789abcdef'), '密鑰加密存放');
  const conn = await (await admin(mk('/admin/threads/conn', 'GET'), env, '/admin/threads/conn', {})).json();
  assert.equal(conn.data.callback, 'https://api.test/threads/callback');
  assert.ok(!JSON.stringify(conn).includes('abcdef0123456789abcdef'), '永不回傳密鑰');
  const au = await (await admin(mk('/admin/threads/auth', 'GET'), env, '/admin/threads/auth', {})).json();
  const u = new URL(au.data.url);
  assert.equal(u.origin + u.pathname, 'https://threads.com/oauth/authorize');
  assert.equal(u.searchParams.get('client_id'), '12345678');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://api.test/threads/callback');
  // callback
  const f = stub((c) => {
    if (c.path === '/oauth/access_token') return { access_token: 'SHORT', user_id: 999 };
    if (c.path === '/access_token') return { access_token: 'LONG', expires_in: 5184000 };
    if (c.path === '/v1.0/me') return { id: '999', username: 'tbxnews' };
    throw new Error('unexpected ' + c.path);
  });
  t.after(f.restore);
  const res = await handleThreadsCallback(new Request('https://api.test/threads/callback?code=CODE%23_&state=' + au.data.url.split('state=')[1]), env, '/threads/callback');
  assert.equal(res.status, 200, await res.clone().text());
  assert.match(await res.text(), /@tbxnews/);
  assert.equal(f.calls[0].params.code, 'CODE');
  assert.equal(f.calls[0].params.grant_type, 'authorization_code');
  assert.equal(f.calls[1].params.grant_type, 'th_exchange_token');
  assert.equal(f.calls[1].params.access_token, 'SHORT');
  assert.equal(f.calls[2].params.access_token, 'LONG');
  const l = await listAccounts(env);
  assert.equal(l.length, 1); assert.equal(l[0].short, 'tbxnews'); assert.equal(l[0].broken, false);
  const row = await env.DB.prepare('SELECT token FROM threads_accounts').first();
  assert.ok(!row.token.includes('LONG'));
  // state 不對 → 不換權杖
  const bad = await handleThreadsCallback(new Request('https://api.test/threads/callback?code=C&state=bad'), env, '/threads/callback');
  assert.equal(bad.status, 400);
});

test('每日續期：剩不到 15 天才續，失效標記並記日誌', async (t) => {
  const { threadsCron, readApp, upsertAccount, listAccounts } = await load();
  const env = mkEnv();
  await (await import('../../server/fb/threads.js')).adminThreads(new Request('https://api.test/admin/threads/app', { method: 'POST', body: JSON.stringify({ appId: '12345678', secret: 'abcdef0123456789abcdef' }) }), env, '/admin/threads/app', {});
  assert.ok(await readApp(env));
  await upsertAccount(env, { id: '1', username: 'a', token: 'OLD1', expires: Date.now() + 5 * 86400000 });   // 該續
  await upsertAccount(env, { id: '2', username: 'b', token: 'OLD2', expires: Date.now() + 50 * 86400000 });  // 不用
  await upsertAccount(env, { id: '3', username: 'c', token: 'OLD3', expires: Date.now() + 2 * 86400000 });   // 續期失敗
  const f = stub((c) => (c.params.access_token === 'OLD3' ? { http: 400, body: { error: { message: 'bad', code: 190 } } } : { access_token: 'NEW', expires_in: 5184000 }));
  t.after(f.restore);
  await threadsCron(env, Date.now());
  assert.deepEqual(f.calls.map((c) => c.params.access_token).sort(), ['OLD1', 'OLD3']);
  assert.equal(f.calls[0].path, '/refresh_access_token');
  assert.equal(f.calls[0].params.grant_type, 'th_refresh_token');
  const l = Object.fromEntries((await listAccounts(env)).map((a) => [a.id, a]));
  assert.ok(l['1'].expires > Date.now() + 59 * 86400000, '續了 60 天');
  assert.equal(l['3'].broken, true);
  const log = await env.DB.prepare("SELECT code FROM logs WHERE code = 'threads_refresh_failed'").first();
  assert.ok(log);
});

// 跑 job 到結束（忽略 wait 的實際等待）
async function drive(env, job, max = 40) {
  const h = (await import('../../server/fb/jobs.js'));
  const st = { storage: { puts: [], async put(k, v) { job = v; }, async setAlarm() {}, async deleteAlarm() {}, async deleteAll() {}, async get() { return job; } } };
  for (let i = 0; i < max; i++) {
    await h.jobAlarm(st, env, job);
    if (['done', 'failed'].includes(job.status)) return job;
    job.state.readyAt = job.state.childAt = job.state.rcAt = 0;   // 跳過等待
  }
  throw new Error('job 沒結束 ' + JSON.stringify({ s: job.status, e: job.error, st: job.state }));
}
const mkJob = (payload) => ({ id: 'th-111-aaaaaaaaaaaa', kind: 'threads', at: 0, payload, state: {}, tries: 0, status: 'pending' });
const threadsFake = (extra = {}) => {
  let n = 0;
  return (c) => {
    if (extra[c.path + ':' + c.method]) { const r = extra[c.path + ':' + c.method](c); if (r !== undefined) return r; }
    if (c.method === 'POST' && c.path === '/v1.0/me/threads') return { id: 'C' + ++n };
    if (c.method === 'POST' && c.path === '/v1.0/me/threads_publish') return { id: 'P' + c.params.creation_id };
    if (c.method === 'GET' && /^\/v1\.0\/C/.test(c.path)) return { status: 'FINISHED' };
    if (c.method === 'GET' && /^\/v1\.0\/P/.test(c.path) && c.params.fields === 'permalink') return { permalink: 'https://www.threads.com/@tbx/post/' + c.path.slice(6) };
    throw new Error('unexpected ' + c.method + c.path);
  };
};

test('發文工作：文字貼文→連結回覆→警語→第 2 則，每則 reply_to_id 接在前一則', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  const f = stub(threadsFake()); t.after(f.restore);
  const job = await drive(env, mkJob({ account: '111', username: 'tbx', text: '你好', images: [], replies: [{ text: '看更多新聞內容\nhttps://a.b/x', n: 1 }, { text: '警語', n: 2 }, { text: '第三則', n: 3 }] }));
  assert.equal(job.status, 'done');
  assert.equal(job.result.postId, 'PC1');
  assert.equal(job.result.replies, 3);
  assert.equal(job.result.permalink, 'https://www.threads.com/@tbx/post/PC1', '完成時查貼文網址（發文紀錄用）');
  const creates = f.calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/me/threads');
  assert.equal(creates[0].params.media_type, 'TEXT'); assert.equal(creates[0].params.text, '你好');
  assert.equal(creates[0].params.reply_to_id, undefined);
  assert.deepEqual(creates.slice(1).map((c) => c.params.reply_to_id), ['PC1', 'PC2', 'PC3']);
  assert.equal(creates[1].params.text, '看更多新聞內容\nhttps://a.b/x');
  assert.equal(f.calls.filter((c) => c.path === '/v1.0/me/threads_publish').length, 4, '貼文＋3 則回覆各發布一次');
  assert.ok(f.calls.every((c) => c.params.access_token === 'LONGTOKEN'));
});

test('發文工作：單圖用 image_url；多圖＝輪播（子項 is_carousel_item、children 逗號串接）；完成刪暫存圖', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  const f = stub(threadsFake()); t.after(f.restore);
  await env.FILES.put('tmp/pub/' + 'a'.repeat(32) + '.jpg', new Uint8Array([1]));
  const imgs = [{ name: 'a'.repeat(32) + '.jpg', url: 'https://w/pub/a.jpg' }, { name: 'b'.repeat(32) + '.png', url: 'https://w/pub/b.png' }];
  const job = await drive(env, mkJob({ account: '111', text: '圖', images: imgs, replies: [] }));
  assert.equal(job.status, 'done');
  const cs = f.calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/me/threads');
  assert.equal(cs.length, 3);
  assert.deepEqual([cs[0].params.media_type, cs[0].params.is_carousel_item, cs[0].params.image_url], ['IMAGE', 'true', 'https://w/pub/a.jpg']);
  assert.equal(cs[2].params.media_type, 'CAROUSEL'); assert.equal(cs[2].params.children, 'C1,C2'); assert.equal(cs[2].params.text, '圖');
  const h = await import('../../server/fb/jobs.js');
  // ended 掛點刪圖（jobAlarm 會呼叫 handler.ended）
  assert.equal(env.FILES.store.has('tmp/pub/' + 'a'.repeat(32) + '.jpg'), false);
  // 單圖
  const f2 = stub(threadsFake()); t.after(f2.restore);
  await drive(env, mkJob({ account: '111', text: '', images: [imgs[0]], replies: [] }));
  const c1 = f2.calls.find((c) => c.method === 'POST' && c.path === '/v1.0/me/threads');
  assert.deepEqual([c1.params.media_type, c1.params.image_url, c1.params.text], ['IMAGE', 'https://w/pub/a.jpg', undefined]);
});

test('發文工作：container 還在處理就等、ERROR 就失敗；限流長等待', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  let n = 0;
  const f = stub(threadsFake({ '/v1.0/C1:GET': () => (++n < 3 ? { status: 'IN_PROGRESS' } : { status: 'FINISHED' }) })); t.after(f.restore);
  const j = await drive(env, mkJob({ account: '111', text: 'x', images: [], replies: [] }));
  assert.equal(j.status, 'done'); assert.ok(n >= 3);
  const f2 = stub(threadsFake({ '/v1.0/C1:GET': () => ({ status: 'ERROR', error_message: 'bad image' }) })); t.after(f2.restore);
  const j2 = await drive(env, mkJob({ account: '111', text: 'x', images: [], replies: [] }));
  assert.equal(j2.status, 'failed'); assert.match(j2.error, /bad image/);
  // 限流：wait 900、不算失敗
  const f3 = stub(() => ({ http: 429, body: { error: { message: 'limit', code: 4 } } })); t.after(f3.restore);
  const h = await import('../../server/fb/jobs.js');
  const job = mkJob({ account: '111', text: 'x', images: [], replies: [] });
  let alarm = 0; const st = { storage: { async put(k, v) { Object.assign(job, v); }, async setAlarm(ts) { alarm = ts; }, async deleteAlarm() {}, async deleteAll() {}, async get() { return job; } } };
  await h.jobAlarm(st, env, job);
  assert.equal(job.status, 'running'); assert.ok(alarm - Date.now() > 800000);
});

test('發文工作：發布結果不明→下次先查最近貼文，查到就不重發；回覆失敗不影響貼文', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  let pubs = 0;
  const f = stub(threadsFake({
    '/v1.0/me/threads_publish:POST': (c) => { if (c.params.creation_id === 'C1' && ++pubs === 1) throw new TypeError('network'); },
    '/v1.0/me/threads:GET': () => ({ data: [{ id: 'EXIST', text: '你好', timestamp: new Date().toISOString() }] })
  })); t.after(f.restore);
  const j = await drive(env, mkJob({ account: '111', text: '你好', images: [], replies: [] }));
  assert.equal(j.status, 'done'); assert.equal(j.result.postId, 'EXIST'); assert.equal(pubs, 1, '沒有重發');
  // 回覆建立失敗（definitive）：記下來、貼文仍成功
  const f2 = stub(threadsFake({ '/v1.0/me/threads:POST': (c) => (c.params.reply_to_id ? { http: 400, body: { error: { message: 'no reply', code: 100 } } } : undefined) })); t.after(f2.restore);
  const j2 = await drive(env, mkJob({ account: '111', text: 'ok', images: [], replies: [{ text: 'r', n: 1 }] }));
  assert.equal(j2.status, 'done'); assert.equal(j2.result.replyErrors.length, 1); assert.equal(j2.result.replies, 0);
});

// ---- 路由 ----
function routes() {
  const rs = {};
  return import('../../server/fb/threads.js').then((m) => { m.registerThreads((method, re, h, need) => { rs[method + ' ' + re.source] = { re, h, need }; }); return rs; });
}
const find = (rs, method, path) => Object.entries(rs).map(([k, v]) => v).find((v) => v.re.test(path) && Object.keys(rs).find((k) => rs[k] === v).startsWith(method));
const mkForm = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v); return fd; };
const postReq = (fd) => new Request('https://api.test/fb/threads/post', { method: 'POST', body: fd });
function fakeTimer() {
  const calls = [];
  return { calls, FB_TIMER: { idFromName: (n) => n, get: (id) => ({ fetch: async (u, init) => { calls.push({ id, u, body: JSON.parse(init.body) }); return Response.json({ ok: true }); } }) } };
}
const J_ME = { who: { uid: 'U1', name: '小編' } };

test('路由：>500 字擋下；正常送出建立排程工作（圖片進 R2 公開網址、回覆鏈含 UTM）、sendId 防重複', async (t) => {
  await load();
  const ft = fakeTimer(); const env = mkEnv(ft);
  await addAccount(env);
  await env.DB.prepare('UPDATE threads_accounts SET utm = ? WHERE id = ?').bind('utm_source=th', '111').run();
  // jobs.js 的 handlers 需要有 'threads'（import threads.js 時已 registerJob）
  const rs = await routes();
  const post = find(rs, 'POST', '/fb/threads/post');
  assert.equal(post.need, 'post');
  const long = await post.h(postReq(mkForm({ account: '111', text: 'a'.repeat(501), link: 'https://a.b/x' })), env, {}, [], J_ME);
  assert.equal(long.status, 400); assert.match((await long.json()).error, /500/);
  assert.equal(ft.calls.length, 0);
  const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
  const fd = mkForm({ account: '111', text: '貼文', link: 'https://a.b/x', warn: '警語', sendId: 'send-0001-xx', kind: 'photo' });
  fd.append('image', png, 'a.png'); fd.append('image', png, 'b.png');
  const r = await (await post.h(postReq(fd), env, {}, [], J_ME)).json();
  assert.equal(r.data.ok, true, JSON.stringify(r));
  assert.match(r.data.jobId, /^th-111-[0-9a-f]{12}$/);
  const arm = ft.calls[0];
  assert.equal(arm.body.kind, 'threads');
  const p = arm.body.payload;
  assert.equal(p.images.length, 2); assert.match(p.images[0].url, /^https:\/\/api\.test\/pub\/[0-9a-f]{32}\.png$/);
  assert.deepEqual(p.replies.map((x) => x.n), [1, 2]);
  assert.equal(p.replies[0].text, '看更多新聞內容\nhttps://a.b/x?&utm_source=th');
  assert.equal([...env.FILES.store.keys()].filter((k) => k.startsWith('tmp/pub/')).length, 2);
  const a = await env.DB.prepare("SELECT action, detail FROM fb_audit").first();
  assert.deepEqual([a.action, a.detail], ['threads_publish', 'kind=photo']);
  // 同 sendId 再送＝dup，不再建工作
  const fd2 = mkForm({ account: '111', text: '貼文', link: 'https://a.b/x', sendId: 'send-0001-xx' });
  const r2 = await (await post.h(postReq(fd2), env, {}, [], J_ME)).json();
  assert.equal(r2.data.dup, true); assert.equal(ft.calls.length, 1);
  // 排程時間太近
  const r3 = await post.h(postReq(mkForm({ account: '111', text: 'x', at: String(Math.floor(Date.now() / 1000) + 60) })), env, {}, [], J_ME);
  assert.equal(r3.status, 400);
  const r4 = await (await post.h(postReq(mkForm({ account: '111', text: 'x', at: String(Math.floor(Date.now() / 1000) + 7200) })), env, {}, [], J_ME)).json();
  assert.equal(r4.data.scheduled, true);
  assert.equal(ft.calls[1].body.at, r4.data.at - 180, '排程提早 3 分鐘開始準備');
  assert.equal(ft.calls[1].body.payload.pubAt, r4.data.at, '發布時間＝使用者設定的時間');
});

test('排程準時：內容準備好後等到 pubAt 才發布，到點立刻發布', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  const f = stub(threadsFake()); t.after(f.restore);
  const h = await import('../../server/fb/jobs.js');
  let job = mkJob({ account: '111', username: 'tbx', text: '準時', images: [], replies: [], pubAt: Math.floor(Date.now() / 1000) + 120 });
  let alarm = 0;
  const st = { storage: { async put(k, v) { job = v; }, async setAlarm(ms) { alarm = ms; }, async deleteAlarm() {}, async deleteAll() {}, async get() { return job; } } };
  await h.jobAlarm(st, env, job);                       // 建 container
  job.state.readyAt = 0;
  await h.jobAlarm(st, env, job);                       // 處理完，但還沒到時間
  assert.equal(f.calls.filter((c) => c.path === '/v1.0/me/threads_publish').length, 0, '還沒到時間不發布');
  assert.ok(Math.abs(alarm - job.payload.pubAt * 1000) < 2000, '下次叫醒＝設定時間');
  job.payload.pubAt = Math.floor(Date.now() / 1000) - 1;  // 時間到
  await h.jobAlarm(st, env, job);
  assert.equal(f.calls.filter((c) => c.path === '/v1.0/me/threads_publish').length, 1);
  assert.equal(job.state.postId, 'PC1');
});

test('路由：帳號清單只回顯示中的、不含權杖；管理設定驗證與排序', async () => {
  await load();
  const env = mkEnv(); await addAccount(env, '1'); await addAccount(env, '2');
  const rs = await routes();
  const acc = find(rs, 'GET', '/fb/threads/accounts');
  const body = await (await acc.h(new Request('https://api.test/x'), env)).json();
  assert.equal(body.data.length, 2); assert.ok(!JSON.stringify(body).includes('LONGTOKEN'));
  const { adminThreads } = T;
  const mk = (b) => new Request('https://api.test/admin/threads/settings', { method: 'POST', body: JSON.stringify(b) });
  assert.equal((await adminThreads(mk({ accounts: [{ id: '2', short: '新聞', utm: '?&utm_a=1', show: true }, { id: '1', short: '隱藏', utm: '', show: false }] }), env, '/admin/threads/settings', {})).status, 200);
  const b2 = await (await acc.h(new Request('https://api.test/x'), env)).json();
  assert.deepEqual(b2.data.map((x) => x.short), ['新聞']);
  assert.equal((await adminThreads(mk({ accounts: [{ id: '2', short: '新聞', utm: '', rd: 'threads', show: true }] }), env, '/admin/threads/settings', {})).status, 200);
  const b3 = await (await acc.h(new Request('https://api.test/x'), env)).json();
  assert.equal(b3.data.find((x) => x.id === '2').rd, 'threads', 'RD 區段＝新聞脆');
  assert.equal((await adminThreads(mk({ accounts: [{ id: '2', short: '新聞', utm: '', rd: 'news', show: true }] }), env, '/admin/threads/settings', {})).status, 400, 'Threads 只能選新聞脆');
  const { rundownBody } = await import('../../server/fb/rundown.js');
  assert.equal(rundownBody({ entries: [{ page: 'threads', date: '2026-12-04', time: '08:00', text: '4059358/文字/巴菲特' }] }).entries[0].page, 'threads');
  assert.equal((await adminThreads(mk({ accounts: [{ id: '2', short: '', utm: '', show: true }] }), env, '/admin/threads/settings', {})).status, 400);
  assert.equal((await adminThreads(mk({ accounts: [{ id: '2', short: 'a', utm: '<script>', show: true }] }), env, '/admin/threads/settings', {})).status, 400);
});

test('權限卡片：thconn 敏感、thacct 可勾給權限組', async () => {
  const { cardFor } = await import('../../server/core/adminperm.js');
  const { SENSITIVE, GRANTABLE } = await import('../../server/core/levels.js');
  for (const p of ['/admin/threads/conn', '/admin/threads/app', '/admin/threads/auth', '/admin/threads/accounts/99']) assert.equal(cardFor(p), 'thconn', p);
  assert.equal(cardFor('/admin/threads/settings'), 'thacct');
  assert.ok(SENSITIVE.includes('thconn') && GRANTABLE.includes('thacct'));
});

// Threads 解除安裝／刪除回呼：signed_request 驗簽
test('解除安裝／刪除回呼：簽章對才刪帳號；刪除回 url＋confirmation_code；簽章錯 400 不刪', async () => {
  const { handleThreadsCallback, listAccounts } = await load();
  const env = mkEnv();
  const T2 = T;
  await env.DB.prepare('SELECT 1').first().catch(() => {});
  // 存 App 密鑰
  const { adminThreads } = T2;
  const sec = 'abcdef0123456789abcdef0123456789';
  await adminThreads(new Request('https://api.test/admin/threads/app', { method: 'POST', body: JSON.stringify({ appId: '1234567', secret: sec }) }), env, '/admin/threads/app', {});
  await addAccount(env, '555');
  const b64 = (u8) => Buffer.from(u8).toString('base64url');
  const payload = b64(Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: '555' })));
  const sig = require('node:crypto').createHmac('sha256', sec).update(payload).digest('base64url');
  const post = (path, sr) => handleThreadsCallback(new Request('https://api.test' + path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'signed_request=' + sr }), env, path);
  const bad = await post('/threads/delete', sig.slice(0, -2) + 'AA' + '.' + payload);
  assert.equal(bad.status, 400);
  assert.equal((await listAccounts(env)).length, 1, '簽章錯不刪');
  const res = await post('/threads/delete', sig + '.' + payload);
  const d = await res.json();
  assert.match(d.confirmation_code, /^[0-9a-f]{16}$/);
  assert.match(d.url, /data-deletion/);
  assert.equal((await listAccounts(env)).length, 0);
  await addAccount(env, '555');
  assert.equal((await post('/threads/uninstall', sig + '.' + payload)).status, 200);
  assert.equal((await listAccounts(env)).length, 0);
});

test('發文紀錄：Threads 發布完成時補上送出時寫的那一列的貼文連結；沒有紀錄不呼叫', async (t) => {
  await load();
  const GAS = 'https://script.google.com/macros/s/AKfy_log-456/exec';
  const env = mkEnv({ POSTLOG_URL: GAS, POSTLOG_TOKEN: 'log-token' }); await addAccount(env);
  const links = [];
  const f = stub((c) => (c.path.includes('/macros/') ? (links.push(c), { ok: true, results: [{ ok: true }] }) : threadsFake()(c)));
  t.after(f.restore);
  const job0 = mkJob({ account: '111', username: 'tbx', text: '你好', images: [], replies: [] });
  await env.CACHE.put('postlog:th:' + job0.id, JSON.stringify({ cell: '2026.12!A9', serial: '工具箱-0009' }));
  const job = await drive(env, job0);
  assert.equal(job.status, 'done');
  assert.equal(links.length, 1);
  assert.equal(await env.CACHE.get('postlog:th:' + job0.id), null, '補完清掉');
  const again = await drive(env, mkJob({ account: '111', username: 'tbx', text: '再一則', images: [], replies: [] }));
  assert.equal(again.status, 'done');
  assert.equal(links.length, 1, '沒有紀錄就不補');
});

// ---- 回覆重試（2026-12-25 正式站：回覆偶發 Fatal，原本不重試就漏掉連結）----
const fatal = { http: 400, body: { error: { message: 'Fatal', code: 1 } } };
const oneReply = (over = {}) => mkJob({ account: '111', username: 'tbx', text: '主文', images: [], replies: [{ text: 'r', n: 1 }], ...over });
const replyCreates = (f) => f.calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/me/threads' && c.params.reply_to_id);
const replyPublishes = (f) => f.calls.filter((c) => c.path === '/v1.0/me/threads_publish' && c.params.creation_id === 'C2');

test('回覆重試：建立回覆偶發 Fatal → 等一下再建，最後補上並記下重試原因', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  let n = 0;
  const f = stub(threadsFake({ '/v1.0/me/threads:POST': (c) => (c.params.reply_to_id && ++n <= 2 ? fatal : undefined) })); t.after(f.restore);
  const j = await drive(env, oneReply());
  assert.equal(j.status, 'done');
  assert.equal(j.result.replies, 1);
  assert.equal(j.result.replyErrors, undefined);
  assert.equal(replyCreates(f).length, 3);
  const log = await env.DB.prepare("SELECT detail FROM logs WHERE code = 'threads_reply_retried'").first();
  assert.match(log.detail, /第1則 建立回覆.*Fatal.*code 1.*HTTP 400/);
});

test('回覆重試：發布回覆出錯 → 用同一個容器重送（官方：不會重複發），狀態 PUBLISHED 也照送拿回 ID', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  let n = 0;
  const f = stub(threadsFake({
    '/v1.0/me/threads_publish:POST': (c) => (c.params.creation_id === 'C2' && ++n === 1 ? { http: 500, body: { error: { message: 'Fatal', code: 1 } } } : undefined),
    '/v1.0/C2:GET': () => ({ status: n ? 'PUBLISHED' : 'FINISHED' })
  })); t.after(f.restore);
  const j = await drive(env, oneReply());
  assert.equal(j.result.replies, 1);
  assert.equal(replyCreates(f).length, 1, '沒有另建容器');
  assert.equal(replyPublishes(f).length, 2);
});

test('回覆重試：一直失敗 → 共試 4 次後放棄，錯誤帶步驟、錯誤碼、次數；下一則照發', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  const f = stub(threadsFake({ '/v1.0/me/threads:POST': (c) => (c.params.text === 'r' ? fatal : undefined) })); t.after(f.restore);
  const j = await drive(env, oneReply({ replies: [{ text: 'r', n: 1 }, { text: '警語', n: 2 }] }));
  assert.equal(j.status, 'done');
  assert.equal(replyCreates(f).filter((c) => c.params.text === 'r').length, 4);
  assert.equal(j.result.replies, 1);
  assert.match(j.result.replyErrors[0].error, /建立回覆.*Fatal.*code 1.*HTTP 400.*試 4 次/);
});

test('回覆重試：查回覆狀態出錯不會讓整個工作失敗', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  let n = 0;
  const f = stub(threadsFake({ '/v1.0/C2:GET': () => (++n === 1 ? fatal : undefined) })); t.after(f.restore);
  const j = await drive(env, oneReply());
  assert.equal(j.status, 'done'); assert.equal(j.result.replies, 1);
});

test('回覆時間：主貼文發布後先等 10 秒才建回覆，回覆容器等 30 秒才發布', async (t) => {
  await load();
  const env = mkEnv(); await addAccount(env);
  const f = stub(threadsFake()); t.after(f.restore);
  const job = oneReply();
  const waits = []; let now = 0;
  const st = { storage: { async put() {}, async setAlarm(ts) { waits.push({ sec: Math.round((ts - Date.now()) / 1000), replies: replyCreates(f).length }); }, async deleteAlarm() {}, async deleteAll() {}, async get() { return job; } } };
  const h = await import('../../server/fb/jobs.js');
  while (job.status !== 'done' && now++ < 10) { await h.jobAlarm(st, env, job); job.state.readyAt = job.state.rcAt = 0; }
  assert.ok(waits.some((w) => w.sec === 10 && w.replies === 0), JSON.stringify(waits));
  assert.ok(waits.some((w) => w.sec === 30 && w.replies === 1), JSON.stringify(waits));
});

// ---- 操作紀錄「開啟貼文」：Threads 的紀錄要連到 Threads，不是臉書（2026-12-25）----
test('紀錄的 Threads 貼文網址：用紀錄裡的 @帳號查 permalink；非 Threads 紀錄、查不到都不給網址', async (t) => {
  await load();
  const { adminLogs } = await import('../../server/core/logs.js');
  const { logEvent } = await import('../../server/core/logs.js');
  const { cardFor } = await import('../../server/core/adminperm.js');
  assert.equal(cardFor('/admin/logs/link'), 'logs');
  const env = mkEnv(); await addAccount(env);
  await logEvent(env, 'fbpost', 'threads_reply_failed', '', '@tbx：第1則 Threads：Fatal', { post: '18001143825061212' });
  await logEvent(env, 'fbpost', 'comment_failed:100', '1', 'x', { post: '1_2' });
  const ids = (await env.DB.prepare('SELECT id FROM logs ORDER BY id').all()).results.map((r) => r.id);
  const ask = async (id) => (await adminLogs(new Request('https://api.test/admin/logs/link?id=' + id), env, '/admin/logs/link', {})).json();
  const f = stub(() => ({ permalink: 'https://www.threads.com/@tbx/post/AbC' })); t.after(f.restore);
  const good = await ask(ids[0]);
  assert.equal(good.data.url, 'https://www.threads.com/@tbx/post/AbC');
  assert.equal(f.calls[0].path, '/v1.0/18001143825061212');
  assert.equal(f.calls[0].params.fields, 'permalink');
  assert.equal(f.calls[0].params.access_token, 'LONGTOKEN');
  assert.equal((await ask(ids[1])).ok, false, '臉書紀錄不走這支');
  const f2 = stub(() => ({ http: 400, body: { error: { message: 'gone', code: 100 } } })); t.after(f2.restore);
  assert.equal((await ask(ids[0])).ok, false);
  assert.equal(f.calls.length, 1);
});

test('路由：排程清單、改時間、刪除（清單只列該帳號未發布的）', async () => {
  await load();
  const jobs = new Map();
  const FB_TIMER = { idFromName: (n) => n, get: (id) => {
    if (!jobs.has(id)) { const m = new Map(); jobs.set(id, { storage: { get: async (k) => m.get(k), put: async (k, v) => { m.set(k, structuredClone(v)); }, setAlarm: async () => {}, deleteAlarm: async () => {}, deleteAll: async () => m.clear() } }); }
    return { fetch: async (u, init) => J.jobFetch(jobs.get(id), new URL(u).pathname.slice(1), JSON.parse(init.body)) };
  } };
  const env = mkEnv({ FB_TIMER });
  await addAccount(env);
  const rs = await routes();
  const now = Math.floor(Date.now() / 1000);
  const fd = mkForm({ account: '111', text: '排程貼文', link: 'https://news.tvbs.com.tw/life/4059358', at: String(now + 3600) });
  fd.append('image', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'a.png');
  const sent = await (await find(rs, 'POST', '/fb/threads/post').h(postReq(fd), env, {}, [], J_ME)).json();
  const jobId = sent.data.jobId;
  const list = find(rs, 'GET', '/fb/threads/scheduled');
  assert.equal(list.need, 'view');
  const read = async (acc = '111') => (await (await list.h(new Request('https://api.test/fb/threads/scheduled?account=' + acc), env, {}, [], J_ME)).json()).data.items;
  let items = await read();
  assert.equal(items.length, 1);
  assert.equal(items[0].id, jobId); assert.equal(items[0].at, now + 3600); assert.equal(items[0].message, '排程貼文');
  assert.equal(items[0].aid, '4059358'); assert.equal(items[0].kind, 'photo'); assert.match(items[0].picture, /\/pub\//);
  assert.deepEqual(await read('222'), []);
  const call = (path, b) => find(rs, 'POST', path).h(new Request('https://api.test' + path, { method: 'POST', body: JSON.stringify(b) }), env, {}, [], J_ME);
  const re = find(rs, 'POST', '/fb/threads/reschedule');
  assert.equal(re.need, 'edit');
  assert.equal((await call('/fb/threads/reschedule', { jobId, at: now + 60 })).status, 400, '少於 10 分鐘');
  assert.equal((await call('/fb/threads/reschedule', { jobId, at: now + 90000 })).status, 200);
  items = await read();
  assert.equal(items.length, 1); assert.equal(items[0].at, now + 90000);
  assert.equal((await call('/fb/threads/cancel', { jobId })).status, 200);
  assert.deepEqual(await read(), []);
  assert.equal((await call('/fb/threads/reschedule', { jobId, at: now + 7200 })).status, 400, '已刪除不能改');
});
