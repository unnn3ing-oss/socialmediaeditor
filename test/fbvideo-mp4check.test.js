const test = require('node:test');
const assert = require('node:assert/strict');
let M;
const load = async () => (M = M || (await import('../tools/fbvideo/mp4check.js')));

const u32 = (n) => Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const cc = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const box = (type, ...payload) => { const body = cat(...payload); return cat(u32(8 + body.length), cc(type), body); };
// mp4a 方塊：reserved 6、dref 2、保留 8、聲道 2、位元深度 2、預留 4，再來是 16.16 的取樣率
const mp4a = (rate) => box('mp4a', new Uint8Array(6), Uint8Array.of(0, 1), new Uint8Array(8), Uint8Array.of(0, 2, 0, 16), new Uint8Array(4), Uint8Array.of(rate >> 8, rate & 255, 0, 0));
const moov = ({ elst = false, video = 'avc1', audio = mp4a(48000) } = {}) => box('moov', box('trak', elst ? box('edts', box('elst', new Uint8Array(20))) : new Uint8Array(0), box(video, new Uint8Array(8)), audio));
const file = (...boxes) => new File([cat(...boxes)], 'a.mp4');
const ftyp = box('ftyp', cc('isom'), new Uint8Array(4));
const mdat = box('mdat', new Uint8Array(100));

test('moov 在最前面、沒有 edit list、H.264＋AAC 48kHz：沒有問題', async () => {
  const { analyzeMp4 } = await load();
  const r = await analyzeMp4(file(ftyp, moov(), mdat));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.notes, { moovFirst: true, editList: false, videoCodec: 'avc1', audioCodec: 'mp4a', audioRate: 48000 });
});

test('moov 在檔案最後面：提醒用 faststart 重新封裝', async () => {
  const { analyzeMp4 } = await load();
  const r = await analyzeMp4(file(ftyp, mdat, moov()));
  assert.equal(r.notes.moovFirst, false);
  assert.match(r.problems[0], /moov.*最後面.*faststart/);
});

test('edit list、非 H.264／HEVC、非 AAC、取樣率超過 48kHz 都會被指出', async () => {
  const { analyzeMp4 } = await load();
  let r = await analyzeMp4(file(ftyp, moov({ elst: true }), mdat));
  assert.match(r.problems.join(), /edit list/);
  r = await analyzeMp4(file(ftyp, moov({ video: 'vp09' }), mdat));
  assert.match(r.problems.join(), /vp09/);
  r = await analyzeMp4(file(ftyp, moov({ audio: box('ac-3', new Uint8Array(30)) }), mdat));
  assert.match(r.problems.join(), /ac-3.*AAC/);
  r = await analyzeMp4(file(ftyp, moov({ audio: mp4a(64000) }), mdat));
  assert.match(r.problems.join(), /64000Hz.*48kHz/);
});

test('不是 MP4（沒有 ftyp／moov）或讀不出來：不亂報問題', async () => {
  const { analyzeMp4 } = await load();
  assert.deepEqual((await analyzeMp4(new File([new Uint8Array(50).fill(7)], 'x.mp4'))).problems, []);
  assert.deepEqual((await analyzeMp4(new File([], 'x.mp4'))).problems, []);
});

test('64 位元大小的 mdat（size=1）也能走到後面的 moov', async () => {
  const { analyzeMp4 } = await load();
  const big = cat(u32(1), cc('mdat'), Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 16 + 40), new Uint8Array(40));
  const r = await analyzeMp4(file(ftyp, big, moov()));
  assert.equal(r.notes.moovFirst, false);
});
