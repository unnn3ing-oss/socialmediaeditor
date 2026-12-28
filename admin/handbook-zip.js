// 只儲存、不壓縮的 ZIP 寫入與讀回（DOCX 與手冊備份包用）。依各工具自備的慣例，不引用其他功能的版本。
let table = null;
function crc32(bytes) {
  if (!table) table = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
// 欄位表：[位元組數, 值]
const record = (...fields) => {
  const out = new Uint8Array(fields.reduce((n, [s]) => n + s, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, v] of fields) { if (size === 4) view.setUint32(at, v, true); else view.setUint16(at, v, true); at += size; }
  return out;
};

export function buildZip(entries, date = new Date()) {
  const enc = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.bytes), size = e.bytes.length;
    const common = [[2, 0x0800], [2, 0], [2, time], [2, day], [4, crc], [4, size], [4, size], [2, name.length], [2, 0]];   // 0x0800＝檔名 UTF-8
    local.push(record([4, 0x04034b50], [2, 20], ...common), name, e.bytes);
    central.push(record([4, 0x02014b50], [2, 20], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), name);
    offset += 30 + name.length + size;
  }
  const dir = concat(central);
  return concat([...local, dir, record([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, dir.length], [4, offset], [2, 0])]);
}

// 只讀本檔寫出的格式；任何不符（壓縮、截斷、CRC 錯）一律丟錯
export function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = () => new Error('檔案格式不對或已損壞。');
  const out = [];
  let at = 0;
  while (at + 4 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    if (at + 30 > bytes.length || view.getUint16(at + 8, true) !== 0) throw bad();
    const crc = view.getUint32(at + 14, true), size = view.getUint32(at + 18, true);
    const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    if (from + size > bytes.length) throw bad();
    const data = bytes.slice(from, from + size);
    if (crc32(data) !== crc) throw bad();
    out.push({ name: new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + view.getUint16(at + 26, true))), bytes: data });
    at = from + size;
  }
  if (!out.length || at + 4 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw bad();
  return out;
}
