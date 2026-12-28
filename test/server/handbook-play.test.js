// 工作手冊 Phase 4：教學步驟與直播檢查表的資料檢查、上次步驟
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

let hb, SEED;
test.before(async () => {
  hb = await import('../../server/core/handbook.js');
  ({ SEED } = await import('../../server/core/handbook-seed.js'));
});
const withBlock = (block) => ({ cats: [{ name: 'c', items: [] }], quick: [], rules: {}, articles: [{ id: 'a1', cat: 'c', title: 't', pub: '已發布', work: '現行', done: '已驗證', blocks: [block] }] });
const step = (extra) => ({ id: 's1', title: '步驟', note: '說明', image: 'demo:post-a', kind: 'none', ...extra });
const anim = (steps) => ({ id: 'b1', type: 'anim', title: '教學', steps });

test('示例資料通過檢查，教學有步驟、直播有檢查表', () => {
  assert.equal(hb.validContent(SEED), true);
  const blocks = SEED.articles.flatMap((a) => a.blocks);
  const steps = blocks.find((b) => b.type === 'anim').steps;
  assert.ok(steps.length >= 4);
  assert.ok(new Set(steps.map((s) => s.image).filter(Boolean)).size >= 2, '有換截圖的步驟');
  assert.ok(steps.some((s) => !s.image), '有沿用上一步截圖的步驟');
  assert.deepEqual(blocks.find((b) => b.type === 'drill').fields, ['新聞事件', '直播平台', '訊號來源', '值班小編', '社群標題', '社群內文或小編文']);
});

test('步驟只接受允許的動作、圖片代號與 0～1 的框', () => {
  assert.equal(hb.validContent(withBlock(anim([step(), step({ id: 's2', image: '', kind: 'type', value: '字', box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } })]))), true);
  for (const bad of [
    { kind: 'eval' }, { image: 'https://example.com/x.png' }, { image: 'demo:../x' }, { image: '' },
    { box: { x: 0.9, y: 0, w: 0.5, h: 0.1 } }, { box: { x: -0.1, y: 0, w: 0.1, h: 0.1 } }, { title: '' }, { ms: 99999 }, { value: 5 },
  ]) assert.equal(hb.validContent(withBlock(anim([step(bad)]))), false, JSON.stringify(bad));
  assert.equal(hb.validContent(withBlock(anim([step(), step()]))), false, '步驟 id 不能重複');
  assert.equal(hb.validContent(withBlock(anim([]))), false);
});

test('檢查表要有欄位與交接項目', () => {
  const drill = (extra) => withBlock({ id: 'b1', type: 'drill', title: '檢查', fields: ['甲'], hand: [{ label: '交接', who: '值班' }], ...extra });
  assert.equal(hb.validContent(drill()), true);
  assert.equal(hb.validContent(drill({ fields: [] })), false);
  assert.equal(hb.validContent(drill({ hand: [{ label: '', who: '' }] })), false);
});

test('步驟與檢查表的文字找得到', () => {
  assert.ok(hb.searchContent(SEED, '模擬確認', false).some((x) => x.id === 'sot'));
  assert.ok(hb.searchContent(SEED, '訊號來源', false).some((x) => x.blockId === 'live-six'));
});

test('記住上次看到第幾步；超出範圍或不是教學區塊不收', async () => {
  const worker = (await import('../../server/index.js')).default;
  const env = mkEnv({ FAIL_DELAY_MS: '0' });
  const { signToken } = await import('../../server/core/token.js');
  const admin = await signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const call = async (p, body, token = admin) => (await worker.fetch(new Request('https://api.test' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} })).json();
  await call('/admin/staff-groups', { name: '讀者', perms: ['hb_read'] });
  const group = (await call('/admin/staff')).data.groups.find((g) => g.name === '讀者').id;
  const code = (await call('/admin/staff', { id: 'R1', name: '讀者', group })).data.setup.code;
  const token = (await call('/auth', { staffId: 'R1', code, newPassword: 'password-1' }, '')).data.token;
  const r = await call('/handbook/prefs', { step: { id: 'sot', block: 'sot-anim', n: 2 } }, token);
  assert.equal(r.ok, true, r.error);
  assert.equal((await call('/handbook/index', null, token)).data.prefs.step['sot/sot-anim'], 2);
  for (const bad of [{ id: 'sot', block: 'sot-anim', n: 99 }, { id: 'sot', block: 'sot-anim', n: -1 }, { id: 'sot', block: 'sot-steps', n: 0 }, { id: 'nope', block: 'x', n: 0 }]) {
    assert.equal((await call('/handbook/prefs', { step: bad }, token)).ok, false, JSON.stringify(bad));
  }
});
