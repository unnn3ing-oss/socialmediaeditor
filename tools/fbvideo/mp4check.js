// Instagram Reels 對影片檔的要求（Meta 官方文件，IG User Media → Reel Specifications）：
//   容器 MOV／MP4、不能有 edit list、moov atom 要在檔案最前面；音訊 AAC（取樣率最高 48kHz）；影片 H.264 或 HEVC。
// 臉書收得下的檔案 Instagram 不一定收，所以在瀏覽器先讀檔頭（只讀方塊標頭與 moov，不讀整支影片）檢查，
// 發現可能被拒的地方先提醒，Instagram 回「Request processing failed」時才有線索。
const MAX_MOOV = 32 * 1024 * 1024;
const ascii = (bytes, at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
const VIDEO_OK = ['avc1', 'avc3', 'hvc1', 'hev1'];
const VIDEO_OTHER = ['vp09', 'vp08', 'av01', 'apch', 'apcn', 'apcs', 'apco', 'ap4h', 'mp4v', 'jpeg'];
const AUDIO_OTHER = ['ac-3', 'ec-3', 'alac', 'Opus', 'fLaC', '.mp3', 'samr', 'sowt', 'twos', 'lpcm'];

// 頂層方塊 [{ type, offset, size }]；size＝0 表示到檔尾
export async function topBoxes(file) {
  const boxes = [];
  let offset = 0;
  while (offset + 8 <= file.size && boxes.length < 64) {
    const head = new Uint8Array(await file.slice(offset, offset + 16).arrayBuffer());
    const view = new DataView(head.buffer);
    let size = view.getUint32(0);
    const type = ascii(head, 4, 4);
    if (size === 1 && head.length >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - offset;
    if (size < 8 || !/^[\x20-\x7e]{4}$/.test(type)) break;
    boxes.push({ type, offset, size });
    offset += size;
  }
  return boxes;
}

const indexesOf = (bytes, tag) => {
  const out = [];
  const a = tag.charCodeAt(0), b = tag.charCodeAt(1), c = tag.charCodeAt(2), d = tag.charCodeAt(3);
  for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === a && bytes[i + 1] === b && bytes[i + 2] === c && bytes[i + 3] === d) out.push(i);
  return out;
};

// 回傳 { problems: [人看得懂的原因], notes: { moovFirst, editList, videoCodec, audioCodec, audioRate } }
export async function analyzeMp4(file) {
  const problems = [];
  const notes = {};
  let boxes;
  try { boxes = await topBoxes(file); } catch { return { problems, notes }; }
  const moov = boxes.find((box) => box.type === 'moov');
  const mdat = boxes.find((box) => box.type === 'mdat');
  if (!moov || !boxes.some((box) => box.type === 'ftyp')) return { problems, notes };   // 不是一般 MP4／MOV：讓瀏覽器與 Instagram 自己判斷
  notes.moovFirst = !mdat || moov.offset < mdat.offset;
  if (!notes.moovFirst) problems.push('影片資訊（moov）在檔案最後面，Instagram 要求放在最前面（需用 ffmpeg 加 -movflags +faststart 重新封裝，不必重新編碼）');
  if (moov.size <= MAX_MOOV) {
    const bytes = new Uint8Array(await file.slice(moov.offset, moov.offset + moov.size).arrayBuffer());
    notes.editList = indexesOf(bytes, 'elst').length > 0;
    if (notes.editList) problems.push('影片帶有 edit list，Instagram 要求沒有（ffmpeg 重新封裝時加 -use_editlist 0）');
    const video = [...VIDEO_OK, ...VIDEO_OTHER].find((tag) => indexesOf(bytes, tag).length);
    if (video) {
      notes.videoCodec = video;
      if (!VIDEO_OK.includes(video)) problems.push(`影片編碼是 ${video}，Instagram 只收 H.264 或 HEVC`);
    }
    const aac = indexesOf(bytes, 'mp4a')[0];
    const otherAudio = AUDIO_OTHER.find((tag) => indexesOf(bytes, tag).length);
    if (otherAudio && aac === undefined) { notes.audioCodec = otherAudio; problems.push(`音訊編碼是 ${otherAudio}，Instagram 只收 AAC`); }
    if (aac !== undefined) {
      notes.audioCodec = 'mp4a';
      // AudioSampleEntry：4cc 前面是 4 位元組的方塊大小；取樣率是 16.16 固定小數，從 4cc 起算第 28 個位元組
      const at = aac + 28;
      if (at + 4 <= bytes.length) {
        notes.audioRate = new DataView(bytes.buffer).getUint16(at);
        if (notes.audioRate > 48000) problems.push(`音訊取樣率 ${notes.audioRate}Hz，Instagram 最高 48kHz`);
      }
    }
  }
  return { problems, notes };
}
