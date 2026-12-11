// 設計工具字型：分片選擇邏輯與仙人掌明體分片模式（node:test，不碰瀏覽器）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../tools/design/design-fonts.js');

const TABLE = {
  cactus: [
    { file: 'a.s00.woff2', ranges: '21-7E,3000-303F,4E00-4E02' },      // 核心
    { file: 'a.s01.woff2', ranges: '4E03-4E05' },
    { file: 'a.s02.woff2', ranges: '20000-2000F' },
  ],
};

function stubEnv() {
  const log = { faces: [], added: [], loads: [] };
  class FontFace {
    constructor(family, src, desc) { this.family = family; this.src = src; this.desc = desc; log.faces.push(this); }
    load() { log.loads.push(this.src); if (this.fail) return Promise.reject(new Error('x')); return Promise.resolve(this); }
  }
  const document = { fonts: { add: f => log.added.push(f), load: () => Promise.resolve([]) } };
  return { log, env: { document, FontFace, fontSlices: TABLE, setTimeout: null } };
}
const files = log => log.loads.map(s => /(a\.s\d+)/.exec(s)[1]);

test('parseRanges／toUnicodeRange：單點與範圍、大小寫、壞輸入', () => {
  assert.deepEqual(F.parseRanges('41-5a,3000, zz,'), [[0x41, 0x5a], [0x3000, 0x3000]]);
  assert.equal(F.toUnicodeRange('41-5a,3000'), 'U+41-5A,U+3000');
  assert.deepEqual(F.parseRanges(''), []);
});

test('buildSliceIndex.find：各片邊界、片外、補充平面', () => {
  const idx = F.buildSliceIndex(TABLE.cactus);
  assert.equal(idx.find(0x41), 0);
  assert.equal(idx.find(0x7e), 0);
  assert.equal(idx.find(0x7f), -1);
  assert.equal(idx.find(0x3000), 0);
  assert.equal(idx.find(0x4e02), 0);
  assert.equal(idx.find(0x4e03), 1);
  assert.equal(idx.find(0x4e05), 1);
  assert.equal(idx.find(0x4e06), -1);
  assert.equal(idx.find(0x20000), 2);
  assert.equal(idx.find(0x2000f), 2);
  assert.equal(idx.find(0x20010), -1);
  assert.equal(idx.find(0x1f600), -1);            // emoji：字型沒有 → 不屬於任何片
});

test('slicesForText：只回傳用到的片、略過空白與片外字、去重排序', () => {
  const idx = F.buildSliceIndex(TABLE.cactus);
  assert.deepEqual(F.slicesForText(idx, 'A 一\n二'), [0]);
  assert.deepEqual(F.slicesForText(idx, '\u{20001}\u4e03A'), [0, 1, 2]);
  assert.deepEqual(F.slicesForText(idx, '😀'), []);
  assert.deepEqual(F.slicesForText(idx, ''), []);
  assert.deepEqual(F.slicesForText(idx, null), []);
});

test('分片模式 load：註冊全部分片（帶 unicodeRange），只下載核心片', async () => {
  const { log, env } = stubEnv();
  const fonts = F.createFonts(env);
  assert.equal(await fonts.load('cactus'), true);
  assert.equal(log.faces.length, 3);
  assert.equal(log.added.length, 3);
  assert.equal(log.faces[0].desc.unicodeRange, 'U+21-7E,U+3000-303F,U+4E00-4E02');
  assert.deepEqual(files(log), ['a.s00']);
  assert.equal(fonts.state('cactus'), 'loaded');
});

test('分片模式 ensureText：常用字不再發請求；罕用字只補載對應片一次', async () => {
  const { log, env } = stubEnv();
  const fonts = F.createFonts(env);
  await fonts.load('cactus');
  assert.equal(await fonts.ensureText('cactus', 'Hello 一二'), true);
  assert.deepEqual(files(log), ['a.s00']);
  const g0 = fonts.gen();
  assert.equal(await fonts.ensureText('cactus', 'A\u4e03'), true);
  assert.deepEqual(files(log), ['a.s00', 'a.s01']);
  assert.ok(fonts.gen() > g0, '補載完成要 bump，讓畫面重畫');
  await fonts.ensureText('cactus', '\u4e04\u4e05');             // 同一片的其他字
  await fonts.ensureText('cactus', '😀 ');                       // 字型沒有的字
  assert.deepEqual(files(log), ['a.s00', 'a.s01']);
  await fonts.ensureText('cactus', '\u{20003}');
  assert.deepEqual(files(log), ['a.s00', 'a.s01', 'a.s02']);
});

test('分片模式：load 前出現的文字，載入時一起帶上對應片', async () => {
  const { log, env } = stubEnv();
  const fonts = F.createFonts(env);
  await fonts.ensureText('cactus', '\u4e03');
  assert.deepEqual(files(log).sort(), ['a.s00', 'a.s01']);
});

test('分片模式：罕用片載入失敗 → failed（可見提示），之後同一個字會重試', async () => {
  const { log, env } = stubEnv();
  const fonts = F.createFonts(env);
  await fonts.load('cactus');
  log.faces[1].fail = true;
  assert.equal(await fonts.ensureText('cactus', '\u4e03'), false);
  assert.equal(fonts.state('cactus'), 'failed');
  log.faces[1].fail = false;
  assert.equal(await fonts.ensureText('cactus', '\u4e03'), true);
  assert.equal(fonts.state('cactus'), 'loaded');
});

test('分片模式：ready() 會補載文件文字用到的分片；沒用到的片不載', async () => {
  const { log, env } = stubEnv();
  const fonts = F.createFonts(env);
  const doc = { pages: [{ objects: [{ type: 'text', font: 'cactus', text: '你\u4e03' }, { type: 'text', font: 'system', text: 'x' }] }] };
  assert.equal(await fonts.ready(doc), true);
  assert.deepEqual(files(log).sort(), ['a.s00', 'a.s01']);
});

test('沒有分片表時退回整檔（備援）', async () => {
  const { log, env } = stubEnv();
  env.fontSlices = {};
  const fonts = F.createFonts(env);
  assert.equal(await fonts.load('cactus'), true);
  assert.equal(log.faces.length, 1);
  assert.match(log.faces[0].src, /cactus-classical-serif\.woff2/);
  await fonts.ensureText('cactus', '\u4e03\u{20001}');
  assert.equal(log.loads.length, 1);
});

test('真實分片表：檔案都在、各片互不重疊、核心片含常用字與標點英數', () => {
  const T = require('../tools/design/design-font-slices.js').cactus;
  assert.ok(T.length >= 2);
  const dir = path.join(__dirname, '../tools/design/fonts');
  let total = 0;
  for (const s of T) {
    assert.ok(fs.existsSync(path.join(dir, s.file)), '缺分片檔：' + s.file);
    const head = fs.readFileSync(path.join(dir, s.file)).subarray(0, 4).toString('latin1');
    assert.equal(head, 'wOF2', s.file);
    total += s.count;
  }
  assert.ok(fs.existsSync(path.join(dir, 'cactus-classical-serif.woff2')), '原整檔要保留作備援');
  assert.ok(fs.existsSync(path.join(dir, 'OFL-CactusClassicalSerif.txt')));
  // 互不重疊：逐一碼位檢查太貴，改檢查「範圍兩兩不相交」
  const all = [];
  T.forEach((s, i) => { for (const [lo, hi] of F.parseRanges(s.ranges)) all.push([lo, hi, i]); });
  all.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < all.length; i++) assert.ok(all[i][0] > all[i - 1][1], `分片重疊 ${all[i - 1]} ${all[i]}`);
  const idx = F.buildSliceIndex(T);
  for (const ch of 'AZaz09，。、「」！？（）：；…—ＡＺ１中文字體排版臺灣') assert.equal(idx.find(ch.codePointAt(0)), 0, '核心片應含 ' + ch);
  let n = 0;
  for (const [lo, hi] of all.map(a => a)) n += hi - lo + 1;
  assert.equal(n, total, '範圍內碼位總數＝各片字數');
});
