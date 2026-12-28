// 工作手冊 Phase 5：截圖上傳、逐次驗權限讀取、待複核擋發布。全部用虛構資料
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkEnv } = require('../helpers/fake-env.js');

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
let worker, tokenMod;
const load = async () => { worker = worker || (await import('../../server/index.js')).default; tokenMod = tokenMod || (await import('../../server/core/token.js')); };
async function raw(env, path, { token, body, method, type } = {}) {
  await load();
  const headers = { origin: 'https://unnn3ing-oss.github.io', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(type ? { 'content-type': type } : {}) };
  return worker.fetch(new Request('https://api.test' + path, { method: method || (body ? 'POST' : 'GET'), headers, body }), env, { waitUntil() {} });
}
const call = async (env, path, o = {}) => { const r = await raw(env, path, { ...o, body: o.body && JSON.stringify(o.body), type: o.body && 'application/json' }); return { status: r.status, ...(await r.json()) }; };
const upload = async (env, who, bytes = PNG, q = '?name=a.png&w=1280&h=720') => { const r = await raw(env, '/handbook/admin/image' + q, { token: who.token, body: bytes, type: 'application/octet-stream' }); return { status: r.status, ...(await r.json()) }; };

async function setup() {
  await load();
  const env = mkEnv({ FAIL_DELAY_MS: '0' });
  const at = await tokenMod.signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const staff = async (id, perms) => {
    await call(env, '/admin/staff-groups', { token: at, body: { name: '組' + id, perms } });
    const group = (await call(env, '/admin/staff', { token: at })).data.groups.find((x) => x.name === '組' + id).id;
    const r = await call(env, '/admin/staff', { token: at, body: { id, name: '員' + id, group } });
    const token = (await call(env, '/auth', { body: { staffId: id, code: r.data.setup.code, newPassword: 'password-1' } })).data.token;
    return { token, group, setPerms: (p) => call(env, '/admin/staff-groups', { token: at, body: { id: group, name: '組' + id, perms: p } }) };
  };
  return { env, at, ed: await staff('ED1', ['hb_read', 'hb_edit']), pub: await staff('PB1', ['hb_read', 'hb_publish']), rd: await staff('RD1', ['hb_read']), no: await staff('NO1', ['view']) };
}
const E = '/handbook/admin';
const step = (extra) => ({ id: 's1', title: '步驟', note: '說明', kind: 'none', ...extra });
const art = (steps) => ({ id: 'a1', cat: '工作流程', nav: '', title: '示例教學', aliases: [], owner: '', review: '', audience: '', work: '現行', done: '已驗證', blocks: [{ id: 'b1', type: 'anim', title: '教學', steps }] });
async function save(env, who, steps) {
  const cur = await call(env, `${E}/article/a1`, { token: who.token });
  return call(env, `${E}/draft`, { token: who.token, body: { id: 'a1', rev: cur.ok ? cur.data.rev : 0, article: art(steps), rules: {} } });
}
async function publish(env, ed, pub, rev) {
  const s = await call(env, `${E}/submit`, { token: ed.token, body: { id: 'a1', rev } });
  return call(env, `${E}/publish`, { token: pub.token, body: { id: 'a1', rev: s.data.rev } });
}

test('上傳只給編輯者；只收 PNG／JPEG／WebP；太大不收', async () => {
  const { env, ed, pub, rd, no } = await setup();
  for (const who of [pub, rd, no]) assert.equal((await upload(env, who)).status, 403);
  assert.equal((await upload(env, { token: '' })).status, 401);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  assert.equal((await upload(env, ed, svg)).status, 400);
  assert.equal((await upload(env, ed, new TextEncoder().encode('not an image'))).status, 400);
  const big = new Uint8Array(5 * 1024 * 1024 + 1); big.set(PNG);
  assert.equal((await upload(env, ed, big)).status, 413);
  const ok = await upload(env, ed);
  assert.match(ok.data.id, /^[a-z0-9]{8,40}$/);
});

test('讀圖逐次驗權限：讀者只看得到已發布引用的圖；撤權立即擋', async () => {
  const { env, at, ed, pub, rd, no } = await setup();
  const id = (await upload(env, ed)).data.id;
  const url = `/handbook/image/${id}`;
  assert.equal((await raw(env, url)).status, 401);
  assert.equal((await raw(env, url, { token: at })).status, 401);
  assert.equal((await raw(env, url, { token: no.token })).status, 403);
  assert.equal((await raw(env, url, { token: rd.token })).status, 404, '還沒發布：讀者看不到');
  assert.equal((await raw(env, url, { token: ed.token })).status, 200);
  const saved = await save(env, ed, [step({ image: 'img:' + id })]);
  await publish(env, ed, pub, saved.data.rev);
  const r = await raw(env, url, { token: rd.token });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  await rd.setPerms(['view']);
  assert.equal((await raw(env, url, { token: rd.token })).status, 403);
  assert.equal((await raw(env, '/handbook/image/zzzzzzzzzzzz', { token: ed.token })).status, 404);
});

test('草稿不能引用不存在的圖；待複核的步驟擋發布；素材清單列出使用處', async () => {
  const { env, ed, pub, rd } = await setup();
  assert.equal((await save(env, ed, [step({ image: 'img:deadbeefdeadbeef' })])).status, 400);
  const id = (await upload(env, ed)).data.id;
  const stale = await save(env, ed, [step({ image: 'img:' + id, stale: true })]);
  assert.equal(stale.ok, true, stale.error);
  assert.equal((await publish(env, ed, pub, stale.data.rev)).code, 'hb_stale');
  const fixed = await save(env, ed, [step({ image: 'img:' + id, still: '靜態說明', fx: { spotlight: true, zoom: false } })]);
  assert.equal((await publish(env, ed, pub, fixed.data.rev)).ok, true);
  const list = (await call(env, `${E}/images`, { token: ed.token })).data.items;
  assert.deepEqual(list.map((x) => [x.id, x.name, x.by, x.w, x.h, x.used]), [[id, 'a.png', '員ED1', 1280, 720, ['示例教學']]]);
  assert.equal((await call(env, `${E}/images`, { token: rd.token })).status, 403);
});

test('步驟的效果與靜態說明格式不對就不收', async () => {
  const { env, ed } = await setup();
  const id = (await upload(env, ed)).data.id;
  for (const bad of [{ fx: { eval: true } }, { fx: { zoom: 'yes' } }, { fx: [] }, { still: 5 }, { stale: 'x' }]) {
    assert.equal((await save(env, ed, [step({ image: 'img:' + id, ...bad })])).status, 400, JSON.stringify(bad));
  }
});
