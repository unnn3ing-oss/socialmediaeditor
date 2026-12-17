const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../shell/visible.js');
const pub = { id: 'a', tier: 'public' };
const co = { id: 'postlog', tier: 'company' };
const base = { unlocked: false, hide: [], guestHide: new Set(), authPending: false };

test('已登入但 hide 含該工具 → 不顯示', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(co, { ...base, unlocked: true, hide: ['postlog'] }), false);
});

test('未登入 → 不顯示公司工具；公開工具顯示', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(co, base), false);
  assert.equal(toolShown(pub, base), true);
});

test('已登入且不在 hide → 顯示', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(co, { ...base, unlocked: true, hide: ['other'] }), true);
});

test('hide 缺省視為空清單', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(co, { unlocked: true }), true);
  assert.equal(toolShown(co, { unlocked: true, hide: undefined }), true);
});

test('guestHide：未登入且已確認 → 隱藏公開工具', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(pub, { ...base, guestHide: new Set(['a']) }), false);
});

test('guestHide：確認登入狀態中（authPending）→ 仍顯示', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(pub, { ...base, guestHide: new Set(['a']), authPending: true }), true);
});

test('guestHide：已登入 → 不受影響', async () => {
  const { toolShown } = await load();
  assert.equal(toolShown(pub, { ...base, unlocked: true, guestHide: new Set(['a']) }), true);
});
