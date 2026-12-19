// 在瀏覽器內把 MP4／MOV 整理成 Instagram 收得下的容器（不重新編碼、不讀整支影片進記憶體）：
//   1. moov 放到檔案最前面（等同 ffmpeg -movflags +faststart）
//   2. 移除 edit list（等同 ffmpeg -use_editlist 0）
// 影片本體（mdat）用 Blob.slice 原樣接上，只重寫幾 MB 以內的 moov，並同步修正 stco／co64 的位移。
// 任何一步看不懂、對不上或驗證失敗都回傳 { file: null }，呼叫端沿用原檔（編碼類問題仍只能提醒）。
import { topBoxes, analyzeMp4 } from './mp4check.js';

const MAX_MOOV = 32 * 1024 * 1024;
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
const ascii = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
const fail = (why) => { throw new Error(why); };

function children(bytes, start, end) {
  const list = [];
  let at = start;
  while (at < end) {
    if (at + 8 > end) fail('box header truncated');
    const size = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    if (size < 8) fail('unsupported box size');          // 0（到檔尾）與 1（64 位元）在 moov 內不處理
    if (at + size > end) fail('box overflows parent');
    list.push({ type: ascii(bytes, at + 4), start: at, end: at + size });
    at += size;
  }
  return list;
}

function concat(parts, size) {
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// 重建 [start,end) 這個方塊：丟掉 edts、依 patch 改 stco／co64
function build(bytes, start, end, patch, stats) {
  const type = ascii(bytes, start + 4);
  if (CONTAINERS.has(type)) {
    const pieces = [];
    let size = 8;
    for (const child of children(bytes, start + 8, end)) {
      if (child.type === 'edts') { stats.removedEdts++; continue; }
      const piece = build(bytes, child.start, child.end, patch, stats);
      pieces.push(piece);
      size += piece.length;
    }
    const out = concat([new Uint8Array(8), ...pieces], size);
    out.set(bytes.subarray(start + 4, start + 8), 4);
    new DataView(out.buffer).setUint32(0, size);
    return out;
  }
  if (type === 'stco' || type === 'co64') {
    const out = bytes.slice(start, end);
    const view = new DataView(out.buffer);
    const count = view.getUint32(12);
    const wide = type === 'co64';
    if (16 + count * (wide ? 8 : 4) > out.length) fail('chunk table truncated');
    for (let i = 0; i < count; i++) {
      const at = 16 + i * (wide ? 8 : 4);
      const old = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
      const next = patch(old, i, count);
      if (wide) view.setBigUint64(at, BigInt(next)); else if (next > 0xffffffff) fail('stco overflow'); else view.setUint32(at, next);
    }
    return out;
  }
  if (type === 'mvex') fail('fragmented mp4');
  return bytes.slice(start, end);
}

async function same(a, b) {
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  if (x.byteLength !== y.byteLength) return false;
  const p = new Uint8Array(x), q = new Uint8Array(y);
  for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false;
  return true;
}

// → { file: File | null, actions: string[] }；file 為 null 代表不用改或無法安全修正
export async function fixMp4(file) {
  const none = { file: null, actions: [] };
  try {
    const boxes = await topBoxes(file);
    if (!boxes.length || boxes.reduce((n, box) => n + box.size, 0) !== file.size) return none;   // 尾巴有看不懂的資料：不動
    if (!boxes.some((box) => box.type === 'ftyp') || boxes.some((box) => box.type === 'moof')) return none;
    const moov = boxes.find((box) => box.type === 'moov');
    const firstMdat = boxes.find((box) => box.type === 'mdat');
    if (!moov || !firstMdat || moov.size > MAX_MOOV) return none;
    const moovBytes = new Uint8Array(await file.slice(moov.offset, moov.offset + moov.size).arrayBuffer());
    if (new DataView(moovBytes.buffer).getUint32(0) !== moov.size) return none;           // 64 位元 moov 標頭不處理

    const trial = { removedEdts: 0 };
    const size = build(moovBytes, 0, moovBytes.length, (old) => old, trial).length;       // 先量新 moov 大小（與位移無關）
    const needMove = moov.offset > firstMdat.offset;
    if (!needMove && !trial.removedEdts) return none;

    const rest = boxes.filter((box) => box !== moov);
    const slot = needMove ? rest.indexOf(firstMdat) : boxes.indexOf(moov);
    const layout = [...rest.slice(0, slot), moov, ...rest.slice(slot)];
    const moved = new Map();
    let at = 0;
    for (const box of layout) {
      if (box === moov) { at += size; continue; }
      moved.set(box, at - box.offset);
      at += box.size;
    }
    const mdats = boxes.filter((box) => box.type === 'mdat');
    const samples = [];
    const patch = (old, i, count) => {
      const home = mdats.find((box) => old >= box.offset && old < box.offset + box.size);
      if (!home) fail('chunk offset outside mdat');
      const next = old + moved.get(home);
      if (i === 0 || i === count - 1 || i === count >> 1) samples.push([old, next]);
      return next;
    };
    const stats = { removedEdts: 0 };
    const fresh = build(moovBytes, 0, moovBytes.length, patch, stats);
    if (fresh.length !== size) fail('moov size changed');

    const parts = layout.map((box) => (box === moov ? fresh : file.slice(box.offset, box.offset + box.size)));
    const out = new File(parts, file.name, { type: file.type || 'video/mp4', lastModified: file.lastModified });
    if (out.size !== file.size - moov.size + size) fail('size mismatch');

    // 驗證：容器真的符合要求，且抽樣的影音區塊與原檔逐位元相同
    const check = await analyzeMp4(out);
    if (check.notes.moovFirst !== true || check.notes.editList) fail('still not compliant');
    for (const [old, next] of samples.slice(0, 24)) {
      if (!(await same(file.slice(old, old + 64), out.slice(next, next + 64)))) fail('sample mismatch');
    }
    const actions = [];
    if (needMove) actions.push('把影片資訊（moov）移到檔案最前面');
    if (stats.removedEdts) actions.push('移除 edit list');
    return { file: out, actions };
  } catch {
    return none;
  }
}
