// sdk/api.js：同時進行中的相同 GET 只送一次（結果不留存、後面的呼叫拿複本）
const test = require('node:test');
const assert = require('node:assert/strict');

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const res = (data, status = 200) => ({ ok: status < 400, status, json: async () => (status < 400 ? { ok: true, data } : { ok: false, code: 'x', error: 'bad' }) });
async function setup(handler) {
  const { createApi } = await import('../sdk/api.js');
  const calls = [];
  const gate = { release: null };
  const fetchFn = async (url, init) => { calls.push({ url, method: init.method }); if (gate.wait) await gate.wait; return handler(url, init, calls.length); };
  const api = createApi({ fetchFn, storage: mem(), retry: 0, log: false, base: 'http://api' });
  return { api, calls, gate };
}
const hold = () => { let release; const wait = new Promise((r) => { release = r; }); return { wait, release }; };

test('同時兩個相同 GET 只送一次，兩邊都拿到結果；結果是各自的複本', async () => {
  const { api, calls, gate } = await setup(() => res({ pages: [1, 2, 3] }));
  const h = hold(); gate.wait = h.wait;
  const a = api.call('/fb/me'), b = api.call('/fb/me');
  h.release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(calls.length, 1);
  assert.deepEqual(ra, { pages: [1, 2, 3] });
  assert.deepEqual(rb, { pages: [1, 2, 3] });
  ra.pages.push(4);
  assert.deepEqual(rb.pages, [1, 2, 3], '改動一份不影響另一份');
});

test('請求結束後不留存：之後再讀會重新送出（不會拿到過期資料）', async () => {
  let n = 0;
  const { api, calls } = await setup(() => res({ n: ++n }));
  assert.deepEqual(await api.call('/x'), { n: 1 });
  assert.deepEqual(await api.call('/x'), { n: 2 });
  assert.equal(calls.length, 2);
});

test('不同路徑、不同查詢、寫入類（POST）都不合併', async () => {
  const { api, calls, gate } = await setup(() => res({}));
  const h = hold(); gate.wait = h.wait;
  const ps = [api.call('/a'), api.call('/a?v=1'), api.call('/b'), api.call('/a', { method: 'POST', body: { x: 1 } }), api.call('/a', { method: 'POST', body: { x: 1 } })];
  h.release();
  await Promise.all(ps);
  assert.equal(calls.length, 5);
});

test('進行中的請求失敗：所有等待的呼叫都收到同一個錯誤，之後可重新送出', async () => {
  let fail = true;
  const { api, calls, gate } = await setup(() => (fail ? res(null, 500) : res({ ok: 1 })));
  const h = hold(); gate.wait = h.wait;
  const a = api.call('/e').catch((e) => e), b = api.call('/e').catch((e) => e);
  h.release();
  const [ea, eb] = await Promise.all([a, b]);
  assert.equal(calls.length, 1);
  assert.ok(ea instanceof Error && eb instanceof Error);
  assert.equal(ea.code, eb.code);
  fail = false; gate.wait = null;
  assert.deepEqual(await api.call('/e'), { ok: 1 });
  assert.equal(calls.length, 2);
});

test('不同憑證不合併', async () => {
  const { createApi, companyKey } = await import('../sdk/api.js');
  const storage = mem();
  const calls = [];
  const h = hold();
  const api = createApi({ fetchFn: async (u, i) => { calls.push(i.headers.Authorization || ''); await h.wait; return res({}); }, storage, retry: 0, log: false, base: 'http://api' });
  const { COMPANY_KEY } = await import('../sdk/api.js');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  storage.setItem(COMPANY_KEY, JSON.stringify({ token: 'A', exp }));
  const a = api.call('/me');
  storage.setItem(COMPANY_KEY, JSON.stringify({ token: 'B', exp }));
  const b = api.call('/me');
  h.release();
  await Promise.all([a, b]);
  assert.deepEqual(calls.sort(), ['Bearer A', 'Bearer B']);
});
