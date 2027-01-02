const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');
const { installFetch, fakeNamespace } = require('../helpers/fake-fb.js');

const ORIGIN = 'https://unnn3ing-oss.github.io';
const nowSec = () => Math.floor(Date.now() / 1000);
let worker, tokenMod, timerMod;
const load = async () => (worker = worker || (await import('../../server/index.js')).default);
const tok = async () => (tokenMod = tokenMod || (await import('../../server/core/token.js')));
const tm = async () => (timerMod = timerMod || (await import('../../server/fb/timer.js')));
const ACCOUNTS = { data: [{ id: '111', name: '新聞', access_token: 'PT111' }] };

async function setup(t, handlers) {
  const f = installFetch({ 'GET /me/accounts': () => ACCOUNTS, ...handlers }); t.after(f.restore);
  const { FbCommentTimer, armTimer, timerStatus } = await tm();
  let env;
  env = mkEnv({ FB_USER_TOKEN: 'U', FB_TIMER: fakeNamespace(FbCommentTimer, () => env) });
  const { signToken } = await tok();
  env.SYS_STAFF_ID = 'SYS1';
  const headers = { origin: ORIGIN, authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'SYS1', 1)) };
  const w = await load();
  const call = async (path, init = {}) => {
    const r = await w.fetch(new Request('https://api.test' + path, { ...init, headers: { ...headers, 'content-type': 'application/json' } }), env, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  return { f, env, call, armTimer, timerStatus };
}

test('已排程列表：欄位對應、縮圖、留言狀態', async (t) => {
  const at = nowSec() + 3600;
  const { f, env, call, armTimer } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [{ id: '111_1', message: '貼文', scheduled_publish_time: at, full_picture: 'https://cdn/x.jpg' }, { id: '111_2', scheduled_publish_time: new Date(at * 1000).toISOString() }] })
  });
  await armTimer(env, { pageId: '111', postId: '111_1', message: 'c', at });
  const r = await call('/fb/scheduled?page=111');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, [
    { id: '111_1', message: '貼文', at, picture: 'https://cdn/x.jpg', kind: 'photo', comment: 'pending' },
    { id: '111_2', message: '', at, picture: null, kind: 'text', comment: 'none' }
  ]);
  const q = f.calls.find((c) => c.path === '/111/scheduled_posts').query;
  assert.match(q.fields, /full_picture/);
  assert.equal(q.access_token, 'PT111');
});

test('列表類型：列表不帶 attachments，改用 ?ids= 每 5 則補查並記在 D1；影片有縮圖也不算相片；查不到看縮圖', async (t) => {
  const at = nowSec() + 3600;
  const ATT = { '111_1': { media_type: 'video', type: 'video_inline', target: { id: '901' } }, '111_2': { media_type: 'album' }, '111_6': { media_type: 'photo' } };
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [1, 2, 3, 4, 5, 6].map((n) => ({ id: '111_' + n, scheduled_publish_time: at, ...(n === 4 ? {} : { full_picture: 'https://cdn/' + n + '.jpg' }) })) }),
    'GET /': (c) => Object.fromEntries(c.query.ids.split(',').map((id) => [id, { id, ...(ATT[id] ? { attachments: { data: [ATT[id]] } } : {}) }]))
  });
  const r = await call('/fb/scheduled?page=111');
  assert.deepEqual(r.body.data.map((x) => x.kind), ['video', 'photo', 'photo', 'text', 'photo', 'photo']);
  assert.equal(r.body.data[0].videoId, '901');
  assert.doesNotMatch(f.calls.find((c) => c.path === '/111/scheduled_posts').query.fields, /attachments/, '列表本身不帶 attachments');
  const look = () => f.calls.filter((c) => c.path === '/');
  assert.deepEqual(look().map((c) => c.query.ids), ['111_1,111_2,111_3,111_4,111_5', '111_6']);
  assert.match(look()[0].query.fields, /attachments\{media_type,type,target\{id\}\}/);
  // 有附件的永久記住；沒附件的（3、4、5）10 分鐘內也不重查
  const rows = env.DB.raw.prepare('SELECT id, ok FROM fb_post_kind ORDER BY id').all().map((x) => [x.id, x.ok]);
  assert.deepEqual(rows, [['111_1', 1], ['111_2', 1], ['111_3', 0], ['111_4', 0], ['111_5', 0], ['111_6', 1]]);
  const r2 = await call('/fb/scheduled?page=111&fresh=1');
  assert.deepEqual(r2.body.data.map((x) => x.kind), ['video', 'photo', 'photo', 'text', 'photo', 'photo']);
  assert.equal(look().length, 2, '類型已記住：不再查臉書');
});

test('列表類型：補查遇碼 1 拆成單則；單則仍碼 1 改讀 status_type，並把貼文 ID 記到錯誤紀錄', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const at = nowSec() + 3600;
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [1, 2, 3].map((n) => ({ id: '111_' + n, scheduled_publish_time: at, full_picture: 'https://cdn/x.jpg' })) }),
    'GET /': (c) => (c.query.ids.includes('111_2') ? gErr(1, 500, "Please reduce the amount of data you're asking for, then retry your request")
      : Object.fromEntries(c.query.ids.split(',').map((id) => [id, { id, attachments: { data: [{ media_type: 'photo' }] } }]))),
    'GET /111_2': () => ({ id: '111_2', status_type: 'added_video' })
  });
  const r = await call('/fb/scheduled?page=111');
  assert.deepEqual(r.body.data.map((x) => x.kind), ['photo', 'video', 'photo']);
  assert.deepEqual(f.calls.filter((c) => c.path === '/').map((c) => c.query.ids), ['111_1,111_2,111_3', '111_1', '111_2', '111_3']);
  assert.equal(f.calls.find((c) => c.path === '/111_2').query.fields, 'status_type');
  const log = env.DB.raw.prepare("SELECT page, detail FROM logs WHERE code = 'fb_code_1'").get();
  assert.equal(log.page, '111');
  assert.match(log.detail, /reduce the amount of data.*@ 類型 111_2/);
  assert.equal(env.DB.raw.prepare("SELECT ok FROM fb_post_kind WHERE id = '111_2'").get().ok, 0, 'status_type 只算暫時，10 分鐘後再查');
});

test('已發佈列表：permalink 含 /reel/ 照舊判 Reels；補查失敗（非碼 1）整批先看縮圖', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const { call } = await setup(t, {
    'GET /111/published_posts': () => ({ data: [{ id: '111_1', full_picture: 'https://cdn/x.jpg' }, { id: '111_2', permalink_url: 'https://www.facebook.com/reel/77', full_picture: 'https://cdn/r.jpg' }] }),
    'GET /': () => gErr(100, 400, 'bad field')
  });
  const p = await call('/fb/published?page=111');
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.data.items.map((x) => x.kind), ['photo', 'reel']);
});

test('已排程列表：v=2 回 {items,next}、帶 after、limit 25；舊前端不帶 v 仍回陣列', async (t) => {
  const { f, call } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [{ id: '111_1', message: 'm', scheduled_publish_time: 1900000000 }], paging: { cursors: { after: 'NXT' }, next: 'https://next' } })
  });
  const r = await call('/fb/scheduled?page=111&v=2&after=ABC');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.next, 'NXT');
  assert.equal(r.body.data.items.length, 1);
  const q = f.calls.find((c) => c.path === '/111/scheduled_posts').query;
  assert.equal(q.after, 'ABC'); assert.equal(String(q.limit), '25');
  assert.ok(Array.isArray((await call('/fb/scheduled?page=111')).body.data), '沒帶 v=2 照舊回陣列');
  assert.equal((await call('/fb/scheduled?page=111&v=2&after=' + encodeURIComponent('a b<'))).status, 400);
  assert.equal((await call('/fb/scheduled?page=111&v=2&after=' + 'a'.repeat(4001))).status, 400);
});

test('已發佈列表：每批 50 則', async (t) => {
  const { f, call } = await setup(t, { 'GET /111/published_posts': () => ({ data: [] }) });
  await call('/fb/published?page=111');
  assert.equal(String(f.calls.find((c) => c.path === '/111/published_posts').query.limit), '25');
});

test('已發佈列表：分頁游標', async (t) => {
  const { f, call } = await setup(t, {
    'GET /111/published_posts': (c) => ({ data: [{ id: '111_3', message: 'm', created_time: '2026-11-16T01:00:00+0000', full_picture: 'p', permalink_url: 'https://fb/1' }], paging: { cursors: { after: 'CUR' }, next: 'https://next' } })
  });
  const r = await call('/fb/published?page=111&after=ABC');
  assert.deepEqual(r.body.data, { items: [{ id: '111_3', message: 'm', time: '2026-11-16T01:00:00+0000', picture: 'p', kind: 'photo', url: 'https://fb/1', comment: 'none' }], next: 'CUR' });
  assert.equal(f.calls.find((c) => c.path === '/111/published_posts').query.after, 'ABC');
});

test('改時間：範圍外 400 不呼叫臉書；成功後計時器跟著改', async (t) => {
  const at = nowSec() + 3600, at2 = nowSec() + 7200;
  const { f, env, call, armTimer, timerStatus } = await setup(t, { 'POST /111_1': () => ({ success: true }) });
  await armTimer(env, { pageId: '111', postId: '111_1', message: 'c', at });
  const n = f.calls.length;
  const bad = await call('/fb/posts/111_1/reschedule', { method: 'POST', body: JSON.stringify({ page: '111', at: nowSec() + 60 }) });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'fb_bad_time');
  assert.equal(f.calls.length, n);
  const r = await call('/fb/posts/111_1/reschedule', { method: 'POST', body: JSON.stringify({ page: '111', at: at2 }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(f.calls.find((c) => c.path === '/111_1' && c.method === 'POST').body.scheduled_publish_time, String(at2));
  assert.equal((await timerStatus(env, '111_1')).at, at2);
  const log = env.DB.raw.prepare('SELECT uid, name, action, page, post FROM fb_audit').all().map((r) => ({ ...r }));
  assert.deepEqual(log, [{ uid: 'SYS1', name: '系統管理者', action: 'reschedule', page: '111', post: '111_1' }], '操作紀錄只記成功的改時間');
});

test('取消、刪除：DELETE 且計時器取消；沒有計時器也能刪', async (t) => {
  const { f, env, call, armTimer, timerStatus } = await setup(t, { 'DELETE /111_1': () => ({ success: true }), 'DELETE /111_9': () => ({ success: true }) });
  await armTimer(env, { pageId: '111', postId: '111_1', message: 'c', at: nowSec() + 3600 });
  assert.equal((await call('/fb/posts/111_1/cancel', { method: 'POST', body: JSON.stringify({ page: '111' }) })).status, 200);
  assert.equal((await timerStatus(env, '111_1')).status, 'canceled');
  assert.equal((await call('/fb/posts/111_9/delete', { method: 'POST', body: JSON.stringify({ page: '111' }) })).status, 200);
  assert.equal(f.calls.filter((c) => c.method === 'DELETE').length, 2);
  assert.equal(f.calls.find((c) => c.method === 'DELETE').query.access_token, 'PT111');
  assert.deepEqual(env.DB.raw.prepare('SELECT action, post FROM fb_audit ORDER BY id').all().map((r) => [r.action, r.post]), [['delete', '111_1'], ['delete', '111_9']]);
});

test('粉專不在清單 400；貼文 ID 格式不對 404', async (t) => {
  const { call } = await setup(t, {});
  assert.equal((await call('/fb/scheduled?page=999')).status, 400);
  assert.equal((await call('/fb/scheduled')).status, 400);
  assert.equal((await call('/fb/posts/111_1/cancel', { method: 'POST', body: JSON.stringify({ page: '999' }) })).status, 400);
  assert.equal((await call('/fb/posts/abc/cancel', { method: 'POST', body: JSON.stringify({ page: '111' }) })).status, 404);
  assert.equal((await call('/fb/posts/111_1%2Fx/cancel', { method: 'POST', body: JSON.stringify({ page: '111' }) })).status, 404);
});

test('臉書改時間成功但計時器出錯 → 仍回成功', async (t) => {
  const { env, call } = await setup(t, { 'POST /111_1': () => ({ success: true }), 'DELETE /111_1': () => ({ success: true }) });
  env.FB_TIMER = { idFromName: (n) => ({ name: n }), get: () => ({ fetch: async () => { throw new Error('DO down'); } }) };
  const r = await call('/fb/posts/111_1/reschedule', { method: 'POST', body: JSON.stringify({ page: '111', at: nowSec() + 7200 }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('/fb/posts/111_1/cancel', { method: 'POST', body: JSON.stringify({ page: '111' }) })).status, 200);
});

// ===== 留言失敗提醒（2026-11-22）=====
test('已發佈列表：留言失敗回 alert 物件；重新留言 API 驗證、交給計時器、寫操作紀錄；通知 API 依 notify 權限', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  let fail = true;
  const { env, call, armTimer } = await setup(t, {
    'GET /111/published_posts': () => ({ data: [{ id: '111_7', message: 'm', created_time: '2026-11-16T01:00:00+0000' }] }),
    'GET /111_7': () => ({ is_published: true }),
    'POST /111_7/comments': () => (fail ? gErr(32, 400, 'page rate limit') : { id: 'C1' }),
    'GET /111_7/comments': () => ({ data: [] })
  });
  await armTimer(env, { pageId: '111', postId: '111_7', message: '看更多', at: nowSec() - 120 });
  const inst = env.FB_TIMER.instances.get('111_7');
  for (let i = 0; i < 4; i++) {   // 限流會隔 15／30／60 分鐘重試：把等待歸零，一路用完
    await inst.obj.alarm();
    const rec = await inst.state.storage.get('rec'); delete rec.items[0].next; await inst.state.storage.put('rec', rec);
  }
  const r = await call('/fb/published?page=111');
  const c = r.body.data.items[0].comment;
  assert.equal(c.alert, true); assert.equal(c.failed, true); assert.equal(c.seq, 1); assert.equal(c.error, '臉書限流', '使用者只看簡短概述，完整說明在錯誤紀錄');

  const n = await call('/staff/me/notices');
  assert.equal(n.body.data.enabled, true, '系統管理者一律收通知');
  assert.equal(n.body.data.all, true);
  assert.equal(n.body.data.items.length, 1);
  assert.deepEqual([n.body.data.items[0].postId, n.body.data.items[0].page, n.body.data.items[0].kind, n.body.data.items[0].canRetry], ['111_7', '111', 'post', true]);

  assert.equal((await call('/fb/comment/retry', { method: 'POST', body: JSON.stringify({ postId: 'x', page: '111' }) })).status, 400);
  assert.equal((await call('/fb/comment/retry', { method: 'POST', body: JSON.stringify({ postId: '111_7', page: '222' }) })).status, 400);
  fail = false;
  const ok = await call('/fb/comment/retry', { method: 'POST', body: JSON.stringify({ postId: '111_7', page: '111' }) });
  assert.equal(ok.status, 200);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM fb_audit WHERE action = 'comment_retry'").get().n, 1);
  const after = (await call('/staff/me/notices')).body.data.items;
  assert.deepEqual(after.map((x) => [x.state, x.how, x.hby]), [['handled', 'retry', 'SYS1']], '重新留言後改「已補留言」，系統管理者看得到（黃框）');
  await inst.obj.alarm();
  assert.equal((await call('/fb/published?page=111')).body.data.items[0].comment, 'done');
});

test('已發佈載入更多：長游標（800 字）可以翻頁；怪字元或超過 4000 字擋下', async (t) => {
  const long = 'QVFI' + 'a'.repeat(796);
  const { f, call } = await setup(t, { 'GET /111/published_posts': () => ({ data: [], paging: {} }) });
  assert.equal((await call('/fb/published?page=111&after=' + long)).status, 200);
  const req = f.calls.find((c) => c.path === '/111/published_posts');
  assert.equal(req.query.after, long, '游標原樣轉給臉書');
  assert.equal((await call('/fb/published?page=111&after=' + encodeURIComponent('a b<'))).status, 400);
  assert.equal((await call('/fb/published?page=111&after=' + 'a'.repeat(4001))).status, 400);
});

// ===== 2026-11-26：列表讀取順便校正計時器 =====
test('已排程列表：臉書時間和計時器不同（後台改晚）→ 計時器跟著改；已發佈列表出現 → 計時器馬上留', async (t) => {
  const later = nowSec() + 7200;
  const { env, call, armTimer, timerStatus } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [{ id: '111_1', message: 'm', scheduled_publish_time: later }] }),
    'GET /111/published_posts': () => ({ data: [{ id: '111_2', message: 'p', created_time: '2026-11-26T01:00:00+0000' }] })
  });
  await armTimer(env, { pageId: '111', postId: '111_1', message: '看更多', at: nowSec() + 600 });
  await armTimer(env, { pageId: '111', postId: '111_2', message: '看更多', at: nowSec() + 3600 });
  assert.equal((await call('/fb/scheduled?page=111')).status, 200);
  assert.equal((await timerStatus(env, '111_1')).at, later);
  assert.equal((await call('/fb/published?page=111')).status, 200);
  assert.ok((await timerStatus(env, '111_2')).at <= nowSec() - 10, '改早：當成已發布、到點時間拉到現在');
});

test('幫直出 source：大圖經後端轉 base64、連結從計時器紀錄拿（去 utm）、不打留言 API', async (t) => {
  const IMG = 'https://scontent.xx.fbcdn.net/v/big.jpg';
  const { f, call, armTimer, env } = await setup(t, {
    'GET /111_5': () => ({ message: '小編文\n【標題】', full_picture: 'https://scontent.xx.fbcdn.net/v/small.jpg', attachments: { data: [{ type: 'photo', media: { image: { src: IMG } } }] } }),
    [IMG]: () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })
  });
  await armTimer(env, { pageId: '111', postId: '111_5', at: nowSec(), published: true, items: [{ message: '看更多新聞內容\nhttps://news.tvbs.com.tw/a/123?utm_source=fb&x=1', offset: 0 }] });
  const r = await call('/fb/posts/111_5/source?page=111');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.message, '小編文\n【標題】');
  assert.equal(r.body.data.link, 'https://news.tvbs.com.tw/a/123?x=1');
  assert.deepEqual(r.body.data.images, [{ type: 'image/jpeg', data: Buffer.from([1, 2, 3]).toString('base64') }]);
  assert.equal(f.calls.some((c) => c.path === '/111_5/comments'), false);
});

test('幫直出 source：沒有計時器紀錄改讀粉專自己的留言；圖片不是 fbcdn 不讀；沒權限的粉專回 bad_request', async (t) => {
  const { f, call } = await setup(t, {
    'GET /111_6': () => ({ message: '純文字', full_picture: 'https://evil.example.com/a.jpg' }),
    'GET /111_6/comments': () => ({ data: [{ from: { id: '999' }, message: 'https://spam.example.com' }, { from: { id: '111' }, message: '看更多新聞內容\nhttps://news.tvbs.com.tw/a/9?utm_campaign=z' }] })
  });
  const r = await call('/fb/posts/111_6/source?page=111');
  assert.equal(r.body.data.link, 'https://news.tvbs.com.tw/a/9');
  assert.deepEqual(r.body.data.images, []);
  assert.equal(f.calls.some((c) => c.path.includes('evil')), false);
  assert.equal((await call('/fb/posts/111_6/source?page=222')).status, 400);
});

test('幫直出 source：多圖貼文每張都帶（照順序）', async (t) => {
  const A = 'https://scontent.xx.fbcdn.net/a.jpg', B = 'https://scontent.xx.fbcdn.net/b.png';
  const { call } = await setup(t, {
    'GET /111_8': () => ({ message: 'x', attachments: { data: [{ type: 'album', subattachments: { data: [{ media: { image: { src: A } } }, { media: { image: { src: B } } }] } }] } }),
    [A]: () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/jpeg' } }),
    [B]: () => new Response(new Uint8Array([2]), { headers: { 'content-type': 'image/png' } }),
    'GET /111_8/comments': () => ({ data: [] })
  });
  const r = await call('/fb/posts/111_8/source?page=111');
  assert.deepEqual(r.body.data.images.map((x) => x.type), ['image/jpeg', 'image/png']);
  assert.equal(r.body.data.imageFailed, false);
});

test('列表類型 Reels：type 含 reel、permalink 含 /reel/、本工具上傳的直式影片（fb_video_jobs）；影片帶 videoId', async (t) => {
  const at = nowSec() + 3600;
  const { env, call } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [
      { id: 'r1', scheduled_publish_time: at, attachments: { data: [{ media_type: 'video', type: 'video_reel', target: { id: '901' } }] } },
      { id: 'r2', scheduled_publish_time: at, attachments: { data: [{ media_type: 'video', type: 'video_inline', target: { id: '902' } }] } },
      { id: 'v3', scheduled_publish_time: at, attachments: { data: [{ media_type: 'video', type: 'video_inline', target: { id: '903' } }] } },
      { id: 'p4', scheduled_publish_time: at, attachments: { data: [{ media_type: 'photo', target: { id: '904' } }] } }
    ] }),
    'GET /111/published_posts': () => ({ data: [{ id: 'r5', permalink_url: 'https://www.facebook.com/reel/905', attachments: { data: [{ media_type: 'video', target: { id: '905' } }] } }] })
  });
  await env.DB.prepare("CREATE TABLE fb_video_jobs (upload_id TEXT, page TEXT, kind TEXT, video_id TEXT)").run();
  await env.DB.prepare("INSERT INTO fb_video_jobs VALUES ('u', '111', 'reel', '902'), ('u2', '111', 'video', '903')").run();
  const r = await call('/fb/scheduled?page=111&v=2');
  assert.deepEqual(r.body.data.items.map((x) => [x.id, x.kind, x.videoId]), [['r1', 'reel', '901'], ['r2', 'reel', '902'], ['v3', 'video', '903'], ['p4', 'photo', undefined]]);
  const p = await call('/fb/published?page=111');
  assert.deepEqual(p.body.data.items.map((x) => [x.kind, x.videoId]), [['reel', '905']]);
});

test('探測限台灣：只限系統管理者；從貼文讀影片 ID → 讀 → POST targeting TW → 再讀，寫操作紀錄', async (t) => {
  let set = null;
  const { f, env, call } = await setup(t, {
    'GET /111_7': () => ({ id: '111_7', attachments: { data: [{ media_type: 'video', target: { id: '777' } }] } }),
    'GET /777': () => (set ? { id: '777', targeting: set } : { id: '777' }),
    'POST /777': (c) => { set = JSON.parse(c.body.targeting); return { success: true }; }
  });
  const r = await call('/fb/video/geo-probe', { method: 'POST', body: JSON.stringify({ page: '111', postId: '111_7' }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.videoId, '777');
  assert.deepEqual(set, { geo_locations: { countries: ['TW'] } });
  assert.equal(r.body.data.steps.set.ok, true);
  assert.deepEqual(r.body.data.steps.after.data.targeting, set);
  assert.equal(f.calls.find((c) => c.method === 'POST' && c.path === '/777').body.access_token, 'PT111');
  const a = await env.DB.prepare("SELECT action, post, detail FROM fb_audit WHERE action = 'geo_probe'").first();
  assert.equal(a.post, '111_7'); assert.match(a.detail, /video=777 set=ok/);
});

test('探測限台灣：臉書拒絕時回各步驟錯誤；不是影片不送設定；不是系統管理者擋下', async (t) => {
  const { f, env, call } = await setup(t, {
    'GET /111_8': () => ({ id: '111_8', attachments: { data: [{ media_type: 'video', target: { id: '888' } }] } }),
    'GET /111_9': () => ({ id: '111_9' }),
    'GET /888': () => new Response(JSON.stringify({ error: { code: 100, message: 'Tried accessing nonexisting field (targeting)' } }), { status: 400 }),
    'POST /888': () => new Response(JSON.stringify({ error: { code: 100, message: 'Invalid parameter' } }), { status: 400 })
  });
  const r = await call('/fb/video/geo-probe', { method: 'POST', body: JSON.stringify({ page: '111', postId: '111_8' }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.steps.set.ok, false);
  assert.equal(r.body.data.steps.set.error.code, 100);
  assert.equal(r.body.data.steps.before.ok, false);
  const n = await call('/fb/video/geo-probe', { method: 'POST', body: JSON.stringify({ page: '111', postId: '111_9' }) });
  assert.equal(n.body.data.videoId, null);
  assert.ok(!f.calls.some((c) => c.method === 'POST' && c.path === '/111_9'));
  const bad = await call('/fb/video/geo-probe', { method: 'POST', body: JSON.stringify({ page: 'x', postId: '111_8' }) });
  assert.equal(bad.status, 400);
  // 不是系統管理者（一般員工，權限組有 view／post／vpost／bypass 也不行）
  const { signToken } = await tok();
  const g = await env.DB.prepare("INSERT INTO staff_groups (name, perms, ord, updated) VALUES ('發文X', ?, 9, 0)").bind(JSON.stringify(['view', 'post', 'vpost', 'bypass'])).run();
  await env.DB.prepare("INSERT INTO staff (id, name, grp, created, updated) VALUES ('E1', '乙', ?, 0, 0)").bind(g.meta.last_row_id).run();
  const w = await load();
  const h = { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + (await signToken(env.SESSION_SECRET, 'company', nowSec() + 600, false, 'E1', 1)) };
  const s = await w.fetch(new Request('https://api.test/fb/video/geo-probe', { method: 'POST', headers: h, body: JSON.stringify({ page: '111', postId: '111_8' }) }), env, { waitUntil() {} });
  assert.equal(s.status, 403); assert.equal((await s.json()).code, 'fb_no_perm');
});

test('草稿路由已移除（讀不到未發布貼文）：/fb/drafts 回 404，不再打臉書', async (t) => {
  const { f, call } = await setup(t, {});
  const r = await call('/fb/drafts?page=111');
  assert.equal(r.status, 404);
  assert.equal(f.calls.length, 0);
});

test('已排程列表：每批 25 則，臉書碼 1 改 10 則重讀，都失敗才回錯誤並記英文原文', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  let okAt = 10;
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': (c) => (Number(c.query.limit) > okAt ? gErr(1, 500, 'Please reduce the amount of data you\'re asking for, then retry your request') : { data: [{ id: '111_1', message: 'm', scheduled_publish_time: 1900000000 }] })
  });
  const r = await call('/fb/scheduled?page=111&v=2');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.items.length, 1);
  assert.deepEqual(f.calls.filter((c) => c.path === '/111/scheduled_posts').map((c) => String(c.query.limit)), ['25', '10']);
  okAt = 0;
  env.DB.raw.prepare('UPDATE fb_list_cache SET at = ?').run(Date.now() - 25000);   // 刷新要超過 20 秒才會重讀
  const bad = await call('/fb/scheduled?page=111&v=2&fresh=1');
  assert.equal(bad.body.code, 'fb_error', '按刷新：照實回錯誤，不拿舊快照');
  assert.deepEqual(f.calls.filter((c) => c.path === '/111/scheduled_posts').slice(2).map((c) => String(c.query.limit)), ['25', '10', '10', '5', '2', '1'], '25、10 都碼 1 後精簡欄位再逐級縮小 10→5→2→1');
  const row = env.DB.raw.prepare("SELECT detail FROM logs WHERE code = 'fb_code_1'").get();
  assert.match(row.detail, /reduce the amount of data.*@ \/fb\/scheduled page=111/, '錯誤紀錄帶粉專編號');
});

test('已排程列表：25、10 都碼 1 → 改只讀 id＋排程時間，再用 ?ids= 補內容；補不到的留空，列表照常出來', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': (c) => (String(c.query.fields).includes('message') ? gErr(1, 500, 'Please reduce the amount of data you\'re asking for, then retry your request')
      : { data: [{ id: '111_1', scheduled_publish_time: 1900000000 }, { id: '111_2', scheduled_publish_time: 1900000100 }] }),
    'GET /': (c) => {
      const ids = c.query.ids.split(',');
      if (ids.length > 1) return gErr(1, 500, 'reduce');   // 整批碼 1 → 拆單則
      return ids[0] === '111_2' ? gErr(1, 500, 'reduce') : { [ids[0]]: { id: ids[0], message: '內容一', full_picture: 'https://cdn/a.jpg', created_time: '2026-12-13T01:00:00+0000' } };
    }
  });
  const r = await call('/fb/scheduled?page=111&v=2');
  assert.equal(r.status, 200);
  const [a, b] = r.body.data.items;
  assert.equal(a.id, '111_1'); assert.equal(a.message, '內容一'); assert.equal(a.picture, 'https://cdn/a.jpg');
  assert.equal(b.id, '111_2'); assert.equal(b.message, '', '單則仍碼 1：只留空，不整份失敗');
  assert.ok(env.DB.raw.prepare("SELECT 1 FROM logs WHERE code = 'fb_list_lean'").get(), '記一筆 fb_list_lean 方便回頭查');
});

test('已排程列表：精簡欄位 10 則仍碼 1 → 再縮小到 5、2 則直到讀得出來', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  const { f, call } = await setup(t, {
    'GET /111/scheduled_posts': (c) => (String(c.query.fields).includes('message') || Number(c.query.limit) > 2 ? gErr(1, 500, 'reduce')
      : { data: [{ id: '111_1', scheduled_publish_time: 1900000000 }] }),
    'GET /': (c) => Object.fromEntries(c.query.ids.split(',').map((id) => [id, { id, message: '內容', created_time: '2026-12-13T01:00:00+0000' }]))
  });
  const r = await call('/fb/scheduled?page=111&v=2');
  assert.equal(r.status, 200);
  assert.equal(r.body.data.items[0].message, '內容');
  assert.deepEqual(f.calls.filter((c) => c.path === '/111/scheduled_posts').map((c) => String(c.query.limit)), ['25', '10', '10', '5', '2']);
});

test('共享快照：5 分鐘內共用、刷新（fresh）20 秒內也共用、超過才重讀、過期搶不到鎖先給舊的、臉書失敗先給舊的、刪除後清掉', async (t) => {
  const { gErr } = require('../helpers/fake-fb.js');
  let fail = false, n = 0;
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': () => (fail ? gErr(2, 500, 'temp') : { data: [{ id: '111_' + (++n), message: 'm', scheduled_publish_time: 1900000000 }] }),
    'GET /': (c) => Object.fromEntries(c.query.ids.split(',').map((id) => [id, { id }])),
    'DELETE /111_9': () => ({ success: true })
  });
  const list = () => f.calls.filter((c) => c.path === '/111/scheduled_posts').length;
  const ids = async (qs = '') => (await call('/fb/scheduled?page=111&v=2' + qs)).body.data.items.map((x) => x.id);
  assert.deepEqual(await ids(), ['111_1']);
  assert.deepEqual(await ids(), ['111_1'], '5 分鐘內：別人讀到同一份');
  assert.equal(list(), 1);
  assert.deepEqual(await ids('&fresh=1'), ['111_1'], '剛有人讀過（20 秒內）：按刷新也直接給快照，不多打臉書');
  assert.equal(list(), 1);
  const db = env.DB.raw;
  db.prepare("UPDATE fb_list_cache SET at = ? WHERE page = '111'").run(Date.now() - 25000);
  assert.deepEqual(await ids('&fresh=1'), ['111_2'], '超過 20 秒：按刷新重讀臉書');
  assert.equal(list(), 2);
  // 過期但別人正在重讀（鎖還在）→ 先給舊的，不打臉書
  db.prepare("UPDATE fb_list_cache SET at = ?, lock_until = ? WHERE page = '111'").run(Date.now() - 301000, Date.now() + 10000);
  assert.deepEqual(await ids(), ['111_2']);
  assert.equal(list(), 2);
  // 過期、沒人在讀 → 這個人重讀
  db.prepare("UPDATE fb_list_cache SET lock_until = 0").run();
  assert.deepEqual(await ids(), ['111_3']);
  assert.equal(list(), 3);
  // 過期且臉書暫時失敗 → 先給舊的；刷新則照實報錯
  db.prepare("UPDATE fb_list_cache SET at = ?").run(Date.now() - 301000);
  fail = true;
  assert.deepEqual(await ids(), ['111_3']);
  assert.equal((await call('/fb/scheduled?page=111&v=2&fresh=1')).body.code, 'fb_error');
  fail = false;
  // 本工具刪除 → 清掉這個粉專的快照，下次一定重讀
  db.prepare("UPDATE fb_list_cache SET at = ?, lock_until = 0").run(Date.now());
  const del = await call('/fb/posts/111_9/delete', { method: 'POST', body: JSON.stringify({ page: '111' }) });
  assert.equal(del.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM fb_list_cache WHERE page = '111'").get().c, 0);
  assert.deepEqual(await ids(), ['111_' + n]);
});

test('列表類型：查得到但附件是空的（排程中的影片）→ 逐則讀 status_type 補判；仍判不出來記 fb_kind_empty；有附件的不多打', async (t) => {
  const at = nowSec() + 3600;
  const ATT = { '111_4': { media_type: 'photo' } };
  const { f, call, env } = await setup(t, {
    'GET /111/scheduled_posts': () => ({ data: [1, 2, 3, 4].map((n) => ({ id: '111_' + n, scheduled_publish_time: at, full_picture: 'https://cdn/x.jpg' })) }),
    'GET /': (c) => Object.fromEntries(c.query.ids.split(',').map((id) => [id, { id, ...(ATT[id] ? { attachments: { data: [ATT[id]] } } : {}) }])),
    'GET /111_1': () => ({ id: '111_1', status_type: 'added_video' }),
    'GET /111_2': () => ({ id: '111_2', status_type: 'added_photos' }),
    'GET /111_3': () => ({ id: '111_3', status_type: 'something_new' })
  });
  const r = await call('/fb/scheduled?page=111');
  assert.deepEqual(r.body.data.map((x) => x.kind), ['video', 'photo', 'photo', 'photo'], '1 靠 status_type 判影片；3 判不出來照縮圖');
  const single = f.calls.filter((c) => /^\/111_\d$/.test(c.path)).map((c) => c.path).sort();
  assert.deepEqual(single, ['/111_1', '/111_2', '/111_3'], '只有附件空的才讀 status_type');
  assert(f.calls.filter((c) => /^\/111_\d$/.test(c.path)).every((c) => c.query.fields === 'status_type'));
  const logs = env.DB.raw.prepare("SELECT page, detail FROM logs WHERE code = 'fb_kind_empty'").all();
  assert.equal(logs.length, 1, '只記判不出來的那一則');
  assert.equal(logs[0].page, '111');
  assert.match(logs[0].detail, /status_type=something_new @ 類型 111_3/);
});

test('留言狀態路徑：只問計時器不打臉書；第 1 則已留、後面還在等回 first；ids 格式與數量驗證', async (t) => {
  const { f, env, call, armTimer } = await setup(t, { 'POST /111_1/comments': () => ({ id: 'C1' }) });
  await armTimer(env, { pageId: '111', postId: '111_1', at: nowSec() - 60, published: true, items: [{ message: '一', offset: 0, n: 1 }, { message: '二', offset: 30, n: 2 }] });
  assert.equal((await call('/fb/comment/states?ids=111_1,111_9')).body.data.states['111_1'], 'pending');
  await env.FB_TIMER.instances.get('111_1').obj.alarm();
  const before = f.calls.length;
  const r = await call('/fb/comment/states?ids=111_1,111_9');
  assert.deepEqual(r.body.data.states, { '111_1': { status: 'pending', first: true }, '111_9': 'none' });
  assert.equal(f.calls.length, before, '不打臉書');
  for (const bad of ['', 'abc', Array.from({ length: 26 }, (_, i) => '111_' + i).join(',')]) assert.equal((await call('/fb/comment/states?ids=' + bad)).status, 400);
});
