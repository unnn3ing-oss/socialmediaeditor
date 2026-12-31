// 影片發布的純規則（沒有 DOM，單元測試用）：檔名 → 標題、Reels 判斷、貼文大框的行位、RD 文字
export const BUILTIN_PREFIXES = ['Reels_', 'Shorts_'];
export const REEL_MAX_SEC = 90;
export const REEL_MIN_SEC = 3;
// 上傳方式（臉書 API）：Reels 專用（/video_reels）只收 3～90 秒；其他一律走一般影片（/videos），臉書後台一樣顯示成 Reels
//   kind＝使用者看到的類型（橫式／Reels，影響 RD、hashtag、排2359）；route＝實際用哪個 API 上傳
export const routeOf = (kind, duration) => (kind === 'reel' && Number.isFinite(duration) && duration >= REEL_MIN_SEC && duration <= REEL_MAX_SEC ? 'reel' : 'video');
export function routeText(kind, duration) {
  if (kind !== 'reel') return '上傳方式：一般影片';
  if (!Number.isFinite(duration)) return '上傳方式：一般影片（讀不到影片長度）';
  if (duration > REEL_MAX_SEC) return '上傳方式：一般影片（超過 90 秒，臉書後台一樣顯示為 Reels）';
  if (duration < REEL_MIN_SEC) return '上傳方式：一般影片（不到 3 秒）';
  return '上傳方式：Reels';
}

const lower = (s) => s.toLocaleLowerCase();
const startsI = (s, p) => lower(s).startsWith(lower(p));
const endsI = (s, p) => lower(s).endsWith(lower(p));

// 檔名開頭是 Reels_（只有這個才自動加 Reels hashtag）
export const isReelsName = (name) => /^reels_/i.test(String(name || ''));
// Reels 判斷：檔名開頭 Reels_／Shorts_，或影片高＞寬
export function autoKind(name, width, height) {
  if (/^(reels|shorts)_/i.test(String(name || ''))) return 'reel';
  return Number(height) > Number(width) && Number(width) > 0 ? 'reel' : 'video';
}

// 去掉自訂前綴／後綴（不分大小寫、反覆去，整個字串都是前後綴就不去）；空白差異不影響比對
const squash = (x) => String(x || '').replace(/\s+/g, ' ').trim();
export function stripAffixes(text, { prefixes = [], suffixes = [] } = {}) {
  let t = squash(text);
  const pre = prefixes.map(squash).filter(Boolean);
  const suf = suffixes.map(squash).filter(Boolean);
  for (let guard = 0, changed = true; changed && guard < 20; guard++) {
    changed = false;
    for (const p of pre) if (t.length > p.length && startsI(t, p)) { t = t.slice(p.length).trim(); changed = true; }
    for (const s of suf) if (t.length > s.length && endsI(t, s)) { t = t.slice(0, -s.length).trim(); changed = true; }
  }
  return t;
}
// 檔名 → 標題：去副檔名；反覆去掉內建（Reels_、Shorts_）與自訂前綴、自訂後綴
export function titleFromName(name, { prefixes = [], suffixes = [] } = {}) {
  const t = String(name || '').replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return stripAffixes(t, { prefixes: [...BUILTIN_PREFIXES, ...prefixes], suffixes });
}
// YouTube 片名 → 標題：只依管理頁「檔名與標籤」的後綴去尾巴（例：｜TVBS新聞 @TVBSNEWS01）
export const titleFromSource = (title, { suffixes = [] } = {}) => stripAffixes(title, { suffixes });

// ===== 貼文大框 =====
// 兩種排法（layout）：
//   Reels（預設）：第 1 行空白（小編文）／【標題】／hashtag 行／授權行
//   橫式（'video'）：【標題】／第 2 行空白（小編文）／hashtag 行／授權行
// 沒內容的行不放
const isVideo = (layout) => layout === 'video';
export function defaultText(title, tag = '', license = '', layout = 'reel') {
  const head = title ? `【${title}】` : '';
  const lines = isVideo(layout) ? [head, ''] : ['', head];
  if (tag) lines.push(tag);
  if (license) lines.push(license);
  return lines.join('\n');
}
const split = (text) => String(text || '').replace(/\r/g, '').split('\n');
// 標題行＝第一個「【…】」行
export const titleLine = (lines) => lines.findIndex((l) => /^【.*】$/.test(l.trim()));
const isTagLine = (l) => /^#/.test(String(l || '').trim());
const pad = (lines, n) => { while (lines.length < n) lines.push(''); };

// 換標題：有標題行就換那行；沒有且框是空的 → 預設排法；沒有但有內容 → Reels 插在第 2 行、橫式插在第 1 行
export function setTitle(text, title, layout = 'reel') {
  if (!String(text || '').trim()) return defaultText(title, '', '', layout);
  const lines = split(text);
  const i = titleLine(lines);
  if (i >= 0) lines[i] = `【${title}】`;
  else if (isVideo(layout)) lines.unshift(`【${title}】`);
  else { pad(lines, 1); lines.splice(1, 0, `【${title}】`); }
  return lines.join('\n');
}

// hashtag 行在哪：{ index, exists, fallback }
//   Reels：標題下一行；找不到標題改用固定第 3 行（index 2）
//   橫式：標題之後第一個 # 開頭的行；沒有就放在授權行前面，再沒有就放最後
function tagSlot(lines, layout, license = '') {
  const ti = titleLine(lines);
  if (!isVideo(layout)) {
    const index = ti >= 0 ? ti + 1 : 2;
    return { index, exists: isTagLine(lines[index]), fallback: ti < 0 };
  }
  const from = ti + 1;
  const at = lines.findIndex((l, i) => i >= from && isTagLine(l));
  if (at >= 0) return { index: at, exists: true, fallback: ti < 0 };
  const lic = String(license || '').trim();
  const li = lic ? lines.findIndex((l, i) => i >= from && l.trim() === lic) : -1;
  let end = lines.length;
  while (end > Math.max(from, 0) + 1 && !lines[end - 1].trim()) end--;   // 最後的空行不算（保留小編文那行）
  return { index: li >= 0 ? li : end, exists: false, fallback: ti < 0 };
}
export const tagsIn = (text, layout = 'reel') => {
  const lines = split(text);
  const s = tagSlot(lines, layout);
  return s.exists ? lines[s.index].trim().split(/\s+/) : [];
};
// 按 hashtag 按鈕：hashtag 行有就移除、沒有就加到行尾；行變空就刪掉；沒有 hashtag 行就插一行
export function toggleTag(text, tag, layout = 'reel', license = '') {
  const lines = split(text);
  const s = tagSlot(lines, layout, license);
  if (s.exists) {
    const tags = lines[s.index].trim().split(/\s+/);
    const at = tags.indexOf(tag);
    if (at >= 0) tags.splice(at, 1); else tags.push(tag);
    if (tags.length) lines[s.index] = tags.join(' '); else lines.splice(s.index, 1);
  } else {
    pad(lines, s.index);
    lines.splice(s.index, 0, tag);
  }
  return { text: lines.join('\n'), fallback: s.fallback };
}

// 影片授權：找到上次帶入的那行就原地換（清空＝刪那行）；找不到就插在 hashtag 行下一行
//   Reels：沒有 hashtag 行插在標題下一行；沒有標題用固定第 4 行（index 3）
//   橫式：沒有 hashtag 行放最後
export function setLicense(text, next, prev = '', layout = 'reel') {
  const lines = split(text);
  next = String(next || '').replace(/[\r\n]+/g, ' ').trim();
  prev = String(prev || '').trim();
  const at = prev ? lines.findIndex((l) => l.trim() === prev) : -1;
  if (at >= 0) {
    if (next) lines[at] = next; else lines.splice(at, 1);
    return { text: lines.join('\n'), fallback: false };
  }
  if (!next) return { text: lines.join('\n'), fallback: false };
  const ti = titleLine(lines);
  let index;
  if (isVideo(layout)) {
    const s = tagSlot(lines, layout);
    index = s.exists ? s.index + 1 : s.index;
  } else if (ti >= 0) index = isTagLine(lines[ti + 1]) ? ti + 2 : ti + 1;
  else index = 3;
  pad(lines, index);
  lines.splice(index, 0, next);
  return { text: lines.join('\n'), fallback: ti < 0 };
}

// 切換類型時改排法：小編文（Reels 在標題上方、橫式在標題下方到 hashtag／授權前）搬到另一邊，其他行照舊
export function relayout(text, layout, license = '') {
  const lines = split(text);
  const ti = titleLine(lines);
  if (ti < 0) return String(text || '');
  const title = lines[ti];
  let lead, tail;
  if (ti > 0) { lead = lines.slice(0, ti); tail = lines.slice(ti + 1); }
  else {
    const s = tagSlot(lines, 'video', license);
    lead = lines.slice(1, s.index); tail = lines.slice(s.index);
  }
  if (!lead.some((l) => l.trim())) lead = [''];
  const out = isVideo(layout) ? [title, ...lead, ...tail] : [...lead, title, ...tail];
  return out.join('\n');
}

// 送出的內文：去掉開頭空白行（沒寫小編文時不送空行）
export const stripLead = (t) => String(t).replace(/^(?:[ \t　]*\n)+/, '');
// 橫式：標題下方沒寫小編文時，送出不留那行空白
export const stripEmptyLead = (t) => String(t).replace(/^(【[^\n]*】)\n(?:[ \t　]*\n)+/, '$1\n');

// ===== RD =====
const LABELS = ['快訊', '最新', '新'];
const clean = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '');
// SLUG：手填優先；空白時取標題前 4 字（有斜線取斜線後；只剩「快訊／最新／新」改用下一行）
export function slugOf(manual, title) {
  const m = clean(manual);
  if (m) return m;
  for (const raw of String(title || '').replace(/\r/g, '').split('\n')) {
    let line = raw.trim();
    if (!clean(line)) continue;
    const at = line.search(/[/／]/);
    if (at >= 0 && clean(line.slice(at + 1))) line = line.slice(at + 1);
    const c = clean(line);
    if (LABELS.includes(c)) continue;
    return [...c].slice(0, 4).join('');
  }
  return '';
}
// 橫式：純影/SLUG；Reels：Reels/SLUG
export const rdText = (kind, slug) => `${kind === 'reel' ? 'Reels' : '純影'}/${slug}`;
// 排2359 的 RD 文字：檔名 Shorts_ 開頭 → Shorts/SLUG，其他直式 → Reels/SLUG
export const isShortsName = (name) => /^shorts_/i.test(String(name || ''));
export const rdTextQ = (name, slug) => `${isShortsName(name) ? 'Shorts' : 'Reels'}/${slug}`;
// RD 一筆的文字與樣式。業配：`業配/業配名稱`（洋紅，同排程發布），草稿／多文／排2359 都照一般時間排入，不填純影／Reels 預留格。
// q2359＝排2359 的檔名；draft／cross＝草稿、被多文的粉專
export function rdFields({ kind, slug, ad = false, draft = false, cross = false, q2359 = '' }) {
  if (ad) return { text: `業配/${slug}`, style: 'ad' };
  if (q2359) return { text: rdTextQ(q2359, slug), style: 'video', slot: 'q2359', kind: 'reel' };
  if (cross) return { text: rdText('video', slug), style: 'video', slot: 'cross', kind: 'video' };
  return { text: rdText(kind, slug), style: 'video', ...(draft ? { slot: 'draft', kind } : {}) };
}
// 排2359：今天（本機時間）23:59:00 的秒數；離現在不到 minS 秒（臉書排程至少提前 10 分鐘，即 23:49 之後）回 null
export function q2359At(nowMs, minS = 600) {
  const d = new Date(nowMs); d.setHours(23, 59, 0, 0);
  const at = Math.floor(d.getTime() / 1000);
  return at - Math.floor(nowMs / 1000) >= minS ? at : null;
}
// IG、Threads 的排程有上限（23 小時），凌晨時今天 23:59 還超過上限＝不能排
export function q2359Within(nowMs, minS, maxS) {
  const at = q2359At(nowMs, minS);
  return at !== null && at - Math.floor(nowMs / 1000) <= maxS ? at : null;
}
export const q2359Label = (why) => '排2359' + (why === 'late' ? '（已過 23:49）' : why === 'early' ? '（超過 23 小時）' : '');
