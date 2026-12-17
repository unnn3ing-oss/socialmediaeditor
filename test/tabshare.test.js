// ui/tabshare.js（多分頁共用唯讀請求）與 ui/pollguard.js（輪詢節制）
const test = require('node:test');
const assert = require('node:assert/strict');

// 假的 Web Locks：同一把鎖同時只有一個持有者；ifAvailable 搶不到就給 null
function fakeLocks() {
  const held = new Set();
  return {
    async request(name, opts, cb) {
      if (held.has(name)) { if (opts && opts.ifAvailable) return cb(null); throw new Error('test: 不支援排隊'); }
      held.add(name);
      try { return await cb({ name }); } finally { held.delete(name); }
    }
  };
}
// 假的 BroadcastChannel：同一個 bus 上的其他頻道會收到（非同步），自己不會收到
function fakeBus() {
  const chans = new Set();
  return (name) => {
    const listeners = new Set();
    const c = {
      addEventListener: (t, fn) => { if (t === 'message') listeners.add(fn); },
      postMessage: (data) => { const copy = structuredClone(data); for (const o of chans) if (o !== c) setTimeout(() => o.deliver(copy), 0); },
      deliver: (data) => { for (const fn of listeners) fn({ data }); },
    };
    chans.add(c);
    return c;
  };
}
const tabs = async (n = 2, opts = {}) => {
  const { createTabShare } = await import('../ui/tabshare.js');
  const locks = fakeLocks(), bus = fakeBus();
  let t = 1000;
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  return { clock, list: Array.from({ length: n }, () => createTabShare({ locks, makeChannel: bus, now: clock.now, ...opts })) };
};
const gate = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };

test('兩個分頁同時要同一份資料：只有搶到鎖的抓一次，另一個等廣播拿到同樣的結果', async () => {
  const { list: [A, B] } = await tabs();
  const g = gate(); let calls = 0;
  const fetcher = async () => { calls++; await g.p; return { n: 1, list: [1, 2] }; };
  const a = A.get('k', fetcher, { maxAge: 40000 });
  const b = B.get('k', async () => { calls += 100; return { n: 99 }; }, { maxAge: 40000 });
  await new Promise((r) => setTimeout(r, 5));
  g.go();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(calls, 1);
  assert.deepEqual(ra, { n: 1, list: [1, 2] });
  assert.deepEqual(rb, { n: 1, list: [1, 2] });
  ra.list.push(3);
  assert.deepEqual(rb.list, [1, 2], '各分頁拿到的是各自的複本');
});

test('maxAge 內其他分頁抓過就直接用；超過才重抓；手動重新整理（maxAge 0）一定重抓', async () => {
  const { clock, list: [A, B] } = await tabs();
  let n = 0;
  const fetcher = async () => ({ n: ++n });
  assert.deepEqual(await A.get('k', fetcher, { maxAge: 40000 }), { n: 1 });
  await new Promise((r) => setTimeout(r, 5));   // 讓廣播送到
  clock.tick(30000);
  assert.deepEqual(await B.get('k', fetcher, { maxAge: 40000 }), { n: 1 }, '30 秒前抓過，直接用');
  assert.equal(n, 1);
  clock.tick(15000);
  assert.deepEqual(await B.get('k', fetcher, { maxAge: 40000 }), { n: 2 }, '45 秒前的資料已過期，重抓');
  assert.deepEqual(await B.get('k', fetcher, { maxAge: 0 }), { n: 3 }, '手動重新整理不用快取');
});

test('抓的分頁失敗：等待的分頁收到同樣的錯誤，不會每個都再打一次', async () => {
  const { list: [A, B, C] } = await tabs(3);
  const g = gate(); let calls = 0;
  const bad = async () => { calls++; await g.p; throw Object.assign(new Error('GA4 暫時無法讀取'), { code: 'ga4_error', kind: 'http_5xx', status: 503 }); };
  const a = A.get('k', bad, { maxAge: 40000 }).catch((e) => e);
  const b = B.get('k', async () => { calls += 100; return 1; }, { maxAge: 40000 }).catch((e) => e);
  const c = C.get('k', async () => { calls += 100; return 1; }, { maxAge: 40000 }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 5));
  g.go();
  const [ea, eb, ec] = await Promise.all([a, b, c]);
  assert.equal(calls, 1);
  for (const e of [eb, ec]) { assert.equal(e.code, 'ga4_error'); assert.equal(e.status, 503); assert.equal(e.kind, 'http_5xx'); assert.equal(e.shared, true); }
  assert.equal(ea.code, 'ga4_error');
});

test('等不到廣播（抓的分頁關了）：逾時後自己抓', async () => {
  const { list: [B] } = await tabs(1, { waitMs: 30 });
  // 另一個「分頁」只拿鎖不廣播（模擬剛好被關掉）
  const { createTabShare } = await import('../ui/tabshare.js');
  const locks = fakeLocks();
  const b = createTabShare({ locks, makeChannel: fakeBus(), waitMs: 30 });
  const g = gate();
  const holder = locks.request('tbx:k', { ifAvailable: true }, async () => { await g.p; });
  let calls = 0;
  const r = await b.get('k', async () => { calls++; return { self: true }; }, { maxAge: 40000 });
  g.go(); await holder;
  assert.deepEqual(r, { self: true });
  assert.equal(calls, 1);
  assert.ok(B);
});

test('不支援 Web Locks／BroadcastChannel：直接抓；clear 會清掉所有分頁的快取；快取有上限', async () => {
  const { createTabShare } = await import('../ui/tabshare.js');
  const none = createTabShare({ locks: null });
  assert.equal(none.enabled, false);
  assert.deepEqual(await none.get('k', async () => ({ a: 1 }), { maxAge: 1000 }), { a: 1 });
  const { clock, list: [A, B] } = await tabs(2, { maxEntries: 3 });
  let n = 0;
  await A.get('x', async () => ++n, { maxAge: 99999 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(B.size(), 1);
  A.clear();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(B.size(), 0, '清除會廣播到其他分頁');
  for (const k of ['a', 'b', 'c', 'd', 'e']) await A.get(k, async () => k, { maxAge: 99999 });
  assert.equal(A.size(), 3);
  assert.ok(clock);
});

test('tokenScope：同一憑證同一個值、不同憑證不同、空值為空字串，不含原文', async () => {
  const { tokenScope } = await import('../ui/tabshare.js');
  assert.equal(tokenScope('abc'), tokenScope('abc'));
  assert.notEqual(tokenScope('abc'), tokenScope('abd'));
  assert.equal(tokenScope(''), '');
  assert.equal(tokenScope(null), '');
  assert.ok(!tokenScope('secret-token-123').includes('secret'));
});

test('輪詢節制：退避 30 秒起每次加倍、上限 10 分鐘；429 判斷；閒置偵測與喚醒', async () => {
  const { backoffMs, isRateLimited, createIdle, BREAKER, IDLE_MS } = await import('../ui/pollguard.js');
  const mid = () => 0.5;   // 隨機因子 0.85＋0.3×0.5＝1
  assert.equal(backoffMs(0, 30000, 600000, mid), 0);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => backoffMs(n, 30000, 600000, mid)), [30000, 60000, 120000, 240000, 480000]);
  assert.equal(backoffMs(9, 30000, 600000, mid), 600000);
  assert.ok(backoffMs(3, 30000, 600000, () => 0) < backoffMs(3, 30000, 600000, () => 1), '有隨機抖動');
  assert.equal(BREAKER, 5);
  assert.equal(isRateLimited({ status: 429 }), true);
  assert.equal(isRateLimited({ kind: 'rate_limit' }), true);
  assert.equal(isRateLimited({ code: 'http_500' }), false);
  assert.equal(isRateLimited(null), false);

  const handlers = {};
  const win = { addEventListener: (t, fn) => { handlers[t] = fn; } };
  let t = 0, woke = 0;
  const idle = createIdle({ win, now: () => t, onWake: () => { woke++; } });
  assert.equal(idle.isIdle(), false);
  t = IDLE_MS - 1; assert.equal(idle.isIdle(), false);
  t = IDLE_MS; assert.equal(idle.isIdle(), true);
  handlers.pointerdown();
  assert.equal(woke, 1);
  assert.equal(idle.isIdle(), false);
  handlers.keydown();   // 沒閒置時操作不會觸發喚醒
  assert.equal(woke, 1);
  assert.deepEqual(Object.keys(handlers).sort(), ['keydown', 'pointerdown', 'touchstart', 'wheel']);
});
