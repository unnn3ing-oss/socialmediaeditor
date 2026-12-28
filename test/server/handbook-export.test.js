// 工作手冊 Phase 6：匯出資料、受限備份、還原演練（只還原到空手冊）。全部用虛構資料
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
  const env = mkEnv({ FAIL_DELAY_MS: '0', SYS_STAFF_ID: 'SYS1' });
  const at = await tokenMod.signToken(env.SESSION_SECRET, 'admin', Math.floor(Date.now() / 1000) + 600);
  const staff = async (id, perms) => {
    await call(env, '/admin/staff-groups', { token: at, body: { name: '組' + id, perms } });
    const group = (await call(env, '/admin/staff', { token: at })).data.groups.find((x) => x.name === '組' + id).id;
    const r = await call(env, '/admin/staff', { token: at, body: { id, name: '員' + id, group } });
    const token = (await call(env, '/auth', { body: { staffId: id, code: r.data.setup.code, newPassword: 'password-1' } })).data.token;
    return { token, group, setPerms: (p) => call(env, '/admin/staff-groups', { token: at, body: { id: group, name: '組' + id, perms: p } }) };
  };
  const sys = async () => {
    await call(env, '/admin/staff', { token: at });
    const r = await call(env, '/admin/staff/SYS1/reset', { token: at, method: 'POST' });
    return { token: (await call(env, '/auth', { body: { staffId: 'SYS1', code: r.data.setup.code, newPassword: 'password-1' } })).data.token };
  };
  return { env, at, sys: await sys(), ed: await staff('ED1', ['hb_read', 'hb_edit']), pub: await staff('PB1', ['hb_read', 'hb_publish']), rd: await staff('RD1', ['hb_read']), no: await staff('NO1', ['view']) };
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


const E2 = '/handbook/admin';
const doc = (id, cat, extra, blocks) => ({ id, cat, nav: '', title: '示例' + id, aliases: [], owner: '', review: '', audience: '', work: '現行', done: '已驗證', blocks, ...extra });
const text = (id, t, extra) => ({ id, type: 'text', title: t, text: t + '內容', ...extra });
const off = { reason: '示例原因', date: '2026-12-01', replace: '新做法' };
async function put(env, ed, pub, article) {
  const cur = await call(env, `${E2}/article/${article.id}`, { token: ed.token });
  const s = await call(env, `${E2}/draft`, { token: ed.token, body: { id: article.id, rev: cur.ok ? cur.data.rev : 0, article, rules: {} } });
  assert.equal(s.ok, true, JSON.stringify(s));
  const sub = await call(env, `${E2}/submit`, { token: ed.token, body: { id: article.id, rev: s.data.rev } });
  const p = await call(env, `${E2}/publish`, { token: pub.token, body: { id: article.id, rev: sub.data.rev } });
  assert.equal(p.ok, true, JSON.stringify(p));
  return p.data.version;
}
const exp = (env, who, q = '') => call(env, `${E2}/export${q}`, { token: who.token });

test('匯出要審核與發布權限；只含已發布；歷史要勾選才有；版本鎖定', async () => {
  const { env, ed, pub, rd } = await setup();
  await put(env, ed, pub, doc('a1', '工作流程', {}, [text('b1', '現行段落'), text('b2', '舊段落', { off })]));
  const v2 = await put(env, ed, pub, doc('a2', '規範', {}, [text('c1', '規範段落')]));
  await put(env, ed, pub, doc('a3', '工作流程', { work: '已停用' }, [text('d1', '整篇停用')]));
  await call(env, `${E2}/draft`, { token: ed.token, body: { id: 'a9', rev: 0, article: doc('a9', '規範', {}, [text('z1', '草稿不匯出')]), rules: {} } });
  for (const who of [ed, rd]) assert.equal((await exp(env, who)).status, 403);
  assert.equal((await exp(env, { token: '' })).status, 401);
  const all = (await exp(env, pub)).data;
  assert.equal(all.version, 3);
  assert.deepEqual(all.articles.map((a) => a.id).sort(), ['a1', 'a2']);
  assert.deepEqual(all.articles.find((a) => a.id === 'a1').blocks.map((b) => b.id), ['b1']);
  const old = (await exp(env, pub, '?old=1')).data;
  assert.deepEqual(old.articles.map((a) => a.id).sort(), ['a1', 'a2', 'a3']);
  assert.equal(old.articles.find((a) => a.id === 'a1').blocks.length, 2);
  assert.deepEqual((await exp(env, pub, '?cat=' + encodeURIComponent('規範'))).data.articles.map((a) => a.id), ['a2']);
  assert.deepEqual((await exp(env, pub, '?ids=a1')).data.articles.map((a) => a.id), ['a1']);
  const locked = (await exp(env, pub, '?v=' + v2)).data;
  assert.equal(locked.version, v2);
  assert.ok(locked.at > 0);
  assert.equal((await exp(env, pub, '?v=99')).status, 404);
  await pub.setPerms(['hb_read']);
  assert.equal((await exp(env, pub)).status, 403, '撤權後立即擋');
});

test('還沒發布過：沒有可匯出的內容（示例資料不匯出）', async () => {
  const { env, pub } = await setup();
  const d = (await exp(env, pub)).data;
  assert.equal(d.version, 0);
  assert.deepEqual(d.articles, []);
});

const sha = async (bytes) => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
async function filled() {
  const s = await setup();
  const id = (await upload(s.env, s.ed)).data.id;
  await put(s.env, s.ed, s.pub, doc('a1', '工作流程', {}, [{ id: 'b1', type: 'anim', title: '教學', steps: [step({ image: 'img:' + id })] }, text('b2', '舊段落', { off })]));
  await call(s.env, `${E2}/draft`, { token: s.ed.token, body: { id: 'a9', rev: 0, article: doc('a9', '規範', {}, [text('z1', '草稿')]), rules: {} } });
  await call(s.env, '/handbook/prefs', { token: s.rd.token, body: { fav: { id: 'a1', on: true } } });
  return { ...s, id };
}

test('備份只給系統管理者；含版本、草稿、素材清單與雜湊，不含個人紀錄與憑證', async () => {
  const { env, sys, ed, pub, id } = await filled();
  for (const who of [ed, pub]) assert.equal((await call(env, `${E2}/backup`, { token: who.token })).status, 403);
  const b = (await call(env, `${E2}/backup`, { token: sys.token })).data;
  assert.equal(b.format, 'tbx-handbook-backup');
  assert.equal(b.versions.length, 1);
  assert.deepEqual(b.drafts.map((d) => d.id), ['a9']);
  assert.deepEqual(b.images.map((i) => i.id), [id]);
  assert.equal(b.images[0].sha256, await sha(PNG));
  const json = JSON.stringify(b);
  for (const secret of ['password', 'fav', env.SESSION_SECRET, sys.token]) assert.ok(!json.includes(secret), secret);
});

test('還原演練：空環境還原後內容與圖片一致；非空、缺圖、雜湊不符都擋', async () => {
  const src = await filled();
  const b = (await call(src.env, `${E2}/backup`, { token: src.sys.token })).data;
  const dst = await setup();
  const restore = (who, body) => call(dst.env, `${E2}/restore-backup`, { token: who.token, body: { id: 'backup', backup: body } });
  const image = async (who, meta, bytes) => { const r = await raw(dst.env, `${E2}/restore-image?id=${meta.id}&sha256=${meta.sha256}`, { token: who.token, body: bytes, type: 'application/octet-stream' }); return { status: r.status, ...(await r.json()) }; };
  assert.equal((await restore(dst.pub, b)).status, 403);
  assert.equal((await image(dst.pub, b.images[0], PNG)).status, 403);
  assert.equal((await restore(dst.sys, b)).status, 400, '圖片還沒放回去');
  const bad = PNG.slice(); bad[bad.length - 1] ^= 1;
  assert.equal((await image(dst.sys, b.images[0], bad)).status, 400);
  assert.equal((await image(dst.sys, b.images[0], PNG)).ok, true);
  assert.equal((await restore(dst.sys, { ...b, format: 'x' })).status, 400);
  assert.equal((await restore(dst.sys, { ...b, versions: [{ ...b.versions[0], data: { ...b.versions[0].data, articles: 1 } }] })).status, 400);
  assert.equal((await restore(dst.sys, b)).ok, true);
  const again = (await call(dst.env, `${E2}/backup`, { token: dst.sys.token })).data;
  for (const k of ['versions', 'drafts', 'images']) assert.deepEqual(again[k], b[k], k);
  const r = await raw(dst.env, `/handbook/image/${src.id}`, { token: dst.rd.token });
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  assert.equal((await restore(dst.sys, b)).status, 409, '已經有內容就不覆蓋');
  assert.equal((await image(dst.sys, b.images[0], PNG)).status, 409);
});
