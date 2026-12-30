// 工作手冊新版文件格式（format 2）：儲存、驗證、發布、搜尋、匯出。全部用虛構資料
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
const t = (text, extra) => ({ type: 'text', text, ...extra });
const doc = (blocks, extra = {}) => ({ id: 'd1', format: 2, cat: '工作流程', nav: '直播', title: '直播設定', platforms: ['youtube', 'facebook'], aliases: [], owner: '', review: '', audience: '', work: '現行', done: '待確認', blocks, ...extra });
const full = [
  { id: 'h1', type: 'heading', level: 2, content: [t('封面交接')] },
  { id: 'p1', type: 'paragraph', content: [t('將封面交給 '), { type: 'pill', label: 'YT 導播', tone: 'red', icon: 'youtube' }, t(' 確認', { marks: ['b'] })] },
  { id: 'c1', type: 'todo', indent: 0, content: [t('確認封面尺寸')] },
  { id: 'w1', type: 'callout', tone: 'warning', content: [t('重新確認直播預覽', { href: 'https://example.com/' })] },
  { id: 'r1', type: 'divider' },
  { id: 'p2', type: 'paragraph', content: [] },
];
async function save(env, who, article) {
  const cur = await call(env, `${E2}/article/${article.id}`, { token: who.token });
  return call(env, `${E2}/draft`, { token: who.token, body: { id: article.id, rev: cur.ok ? cur.data.rev : 0, article, rules: {} } });
}
async function publish(env, who, id = 'd1') {
  const cur = await call(env, `${E2}/article/${id}`, { token: who.token });
  return call(env, `${E2}/publish`, { token: who.token, body: { id, rev: cur.data.rev } });
}

test('各種區塊可存可發布；沒有標題可存草稿但不能發布', async () => {
  const { env, sys } = await setup();
  assert.equal((await save(env, sys, doc(full, { title: '' }))).ok, true);
  assert.equal((await publish(env, sys)).code, 'hb_no_title');
  assert.equal((await save(env, sys, doc(full))).ok, true);
  assert.equal((await publish(env, sys)).ok, true);
  const art = (await call(env, '/handbook/article/d1', { token: sys.token })).data.article;
  assert.equal(art.format, 2);
  assert.deepEqual(art.platforms, ['youtube', 'facebook']);
  assert.deepEqual(art.blocks, full);
});

test('不安全的連結、未知類型、亂的膠囊一律不收', async () => {
  const { env, sys } = await setup();
  const bad = [
    [{ id: 'x', type: 'paragraph', content: [t('a', { href: 'javascript:alert(1)' })] }],
    [{ id: 'x', type: 'paragraph', content: [{ type: 'pill', label: 'a', tone: 'red', href: 'data:x' }] }],
    [{ id: 'x', type: 'paragraph', content: [{ type: 'pill', label: '', tone: 'red' }] }],
    [{ id: 'x', type: 'paragraph', content: [{ type: 'pill', label: 'a', tone: 'neon' }] }],
    [{ id: 'x', type: 'paragraph', content: [{ type: 'html', html: '<b>' }] }],
    [{ id: 'x', type: 'iframe', content: [] }],
    [{ id: 'x', type: 'heading', level: 1, content: [] }],
    [{ id: 'x', type: 'bullet', indent: 9, content: [] }],
    [{ id: 'x', type: 'paragraph', content: [] }, { id: 'x', type: 'paragraph', content: [] }],
  ];
  for (const blocks of bad) assert.equal((await save(env, sys, doc(blocks))).status, 400, JSON.stringify(blocks));
});

test('已發布的段落可以刪掉（版本紀錄留著）；舊格式仍不行', async () => {
  const { env, sys } = await setup();
  await save(env, sys, doc(full)); await publish(env, sys);
  assert.equal((await save(env, sys, doc(full.slice(0, 2)))).ok, true);
  const v = (await publish(env, sys)).data.version;
  assert.equal(v, 2);
  const old = (await call(env, `${E2}/version/1/d1`, { token: sys.token })).data.article;
  assert.equal(old.blocks.length, full.length);
});

test('搜尋找得到內文與膠囊，段落標題取最近的小標；停用內容要勾選才出現', async () => {
  const { env, sys, rd } = await setup();
  const off = { id: 'o1', type: 'paragraph', content: [t('以前的示例做法')], off: { reason: '示例', date: '2026-12-01', replace: '新做法' } };
  await save(env, sys, doc([...full, off])); await publish(env, sys);
  const q = async (s, old) => (await call(env, `/handbook/search?q=${encodeURIComponent(s)}${old ? '&old=1' : ''}`, { token: rd.token })).data.items;
  assert.equal((await q('導播'))[0].blockTitle, '封面交接');
  assert.equal((await q('導播'))[0].blockId, 'p1');
  assert.equal((await q('以前的示例')).length, 0);
  assert.equal((await q('以前的示例', true)).length, 1);
});

const pic = (id, image, extra) => ({ id, type: 'image', image, ...extra });
const readImage = async (env, who, ref) => (await raw(env, '/handbook/image/' + ref, { token: who.token })).status;

test('圖片區塊：上傳中可存草稿但不能發布；發布後讀者只讀得到發布版引用的圖', async () => {
  const { env, sys, rd } = await setup();
  const a = (await upload(env, sys)).data.id, b = (await upload(env, sys)).data.id;
  assert.equal((await save(env, sys, doc([pic('i1', ''), pic('i2', 'img:' + a, { width: 50, caption: '交接畫面示例', alt: '示例' })]))).ok, true);
  assert.equal((await publish(env, sys)).code, 'hb_image_pending');
  assert.equal(await readImage(env, rd, a), 404, '還沒發布');
  assert.equal((await save(env, sys, doc([pic('i2', 'img:' + a, { width: 50, caption: '交接畫面示例', alt: '示例' })]))).ok, true);
  assert.equal((await publish(env, sys)).ok, true);
  assert.equal(await readImage(env, rd, a), 200);
  assert.equal(await readImage(env, rd, b), 404);
  const hit = (await call(env, '/handbook/search?q=' + encodeURIComponent('交接畫面'), { token: rd.token })).data.items;
  assert.equal(hit[0].blockId, 'i2');
});

test('圖片區塊：代號、寬度、不存在的圖一律不收', async () => {
  const { env, sys } = await setup();
  for (const block of [pic('x', 'https://example.com/a.png'), pic('x', 'img:abcdefgh12345678'), pic('x', '', { width: 5 }), pic('x', '', { width: 101 }), pic('x', '', { caption: 'a'.repeat(501) }), pic('x', undefined)]) {
    assert.equal((await save(env, sys, doc([block]))).status, 400, JSON.stringify(block));
  }
});

test('收合區與複製文字：可存可發布、搜尋得到；複製文字只收純文字', async () => {
  const { env, sys, rd } = await setup();
  const blocks = [{ id: 't1', type: 'toggle', content: [t('完整步驟')] }, { id: 'c1', type: 'paragraph', fold: true, content: [t('收在裡面的示例')] }, { id: 'k1', type: 'copy', content: [t('【直播】可複製範本\n第二行')] }];
  assert.equal((await save(env, sys, doc(blocks))).ok, true);
  assert.equal((await publish(env, sys)).ok, true);
  const q = async (s) => (await call(env, `/handbook/search?q=${encodeURIComponent(s)}`, { token: rd.token })).data.items[0]?.blockId;
  assert.equal(await q('收在裡面'), 'c1');
  assert.equal(await q('可複製範本'), 'k1');
  for (const bad of [
    { id: 'x', type: 'copy', content: [t('a', { marks: ['b'] })] }, { id: 'x', type: 'copy', content: [t('a', { href: 'https://example.com/' })] },
    { id: 'x', type: 'copy', content: [{ type: 'pill', label: 'a', tone: 'red' }] }, { id: 'x', type: 'paragraph', fold: 'yes', content: [] }, { id: 'x', type: 'toggle', fold: true, content: [] },
  ]) assert.equal((await save(env, sys, doc([bad]))).status, 400, JSON.stringify(bad));
});

const btnBlock = (extra) => ({ id: 'b1', type: 'button', label: '開啟示例後台', href: 'https://example.com/admin', ...extra });

test('按鈕區塊：只收 http／https／mailto 與 1～40 字的名稱；搜尋得到', async () => {
  const { env, sys, rd } = await setup();
  for (const bad of [{ href: 'javascript:alert(1)' }, { href: '' }, { href: 'example.com' }, { label: '' }, { label: 'a'.repeat(41) }]) {
    assert.equal((await save(env, sys, doc([btnBlock(bad)]))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await save(env, sys, doc([btnBlock()]))).ok, true);
  assert.equal((await publish(env, sys)).ok, true);
  assert.equal((await call(env, '/handbook/search?q=' + encodeURIComponent('示例後台'), { token: rd.token })).data.items[0].blockId, 'b1');
});

const cats = async (env, who) => (await call(env, `${E2}/list`, { token: who.token })).data;
const order = async (env, who, v, list) => call(env, `${E2}/order`, { token: who.token, body: { v, cats: list } });
const swapped = (list) => { const [a, b, ...rest] = list; return [b, a, ...rest].map((c) => ({ name: c.name, items: [...c.items].reverse() })); };

test('選單排序：只能重排、要有發布權限、版本要對；讀者看到新順序，草稿不算衝突', async () => {
  const { env, sys, rd, ed } = await setup();
  let before = await cats(env, sys);
  assert.equal((await order(env, sys, 0, swapped(before.cats))).code, 'hb_order_first', '還沒發布過');
  await save(env, sys, doc(full)); await publish(env, sys);
  await save(env, sys, doc(full.slice(0, 2)));   // 手上另有草稿
  before = await cats(env, sys);
  assert.equal((await order(env, ed, before.version, swapped(before.cats))).code, 'fb_no_perm');
  assert.equal((await order(env, sys, before.version - 1, swapped(before.cats))).code, 'hb_conflict');
  for (const bad of [before.cats.slice(1), [...before.cats.slice(1), before.cats[1]], before.cats.map((c, i) => (i ? c : { ...c, items: [...c.items, '新的'] })), 'x']) {
    assert.equal((await order(env, sys, before.version, bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  }
  const r = await order(env, sys, before.version, swapped(before.cats));
  assert.equal(r.data.version, before.version + 1);
  const home = (await call(env, '/handbook/index', { token: rd.token })).data;
  assert.deepEqual(home.cats, swapped(before.cats));
  assert.equal(home.articles[0].ver, before.version, '文章本身沒變，版本號不動');
  assert.equal((await cats(env, sys)).articles[0].draft.conflict, false);
});

test('後台搜尋：草稿與發布版的標題、內文都找得到；沒有編輯或發布權限不行', async () => {
  const { env, sys, rd } = await setup();
  await save(env, sys, doc(full)); await publish(env, sys);
  await save(env, sys, doc([{ id: 'p9', type: 'paragraph', content: [t('只在草稿裡的示例句')] }]));
  const q = async (who, s) => call(env, `${E2}/search?q=${encodeURIComponent(s)}`, { token: who.token });
  assert.equal((await q(sys, '只在草稿')).data.items[0].id, 'd1');
  assert.equal((await q(sys, '直播設定')).data.items[0].id, 'd1');
  assert.equal((await q(rd, '直播')).status, 403);
});
