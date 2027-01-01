// 新聞批次排程的純規則（node --test 直接測）
import { autoLines, charWidth } from '../../sdk/news-rules.js';
import { pickTags } from '../../sdk/news-article.js';
import { titleRows } from '../../ui/compose/render.js';

export const DEF_WINDOW = { open: '08:00', close: '16:00' };   // 發布時段預設（本機時間）；各帳號可在管理後台改
export const TH_TEXT_MAX = 500;
const mins = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
// 和 server/fb/threads.js threadsLen 同算法：emoji 以 UTF-8 位元組計
export const threadsLen = (text) => [...String(text || '')].reduce((n, ch) => n + (/\p{Extended_Pictographic}/u.test(ch) ? new TextEncoder().encode(ch).length : 1), 0);
export const LINE_MAX = 15, LINES_MAX = 4;

export function inWindow(ms, { open, close } = DEF_WINDOW) {
  const d = new Date(ms), m = d.getHours() * 60 + d.getMinutes(), from = mins(open);
  if (m >= from && m <= mins(close)) return ms;
  if (m > mins(close)) d.setDate(d.getDate() + 1);
  d.setHours(Math.floor(from / 60), from % 60, 0, 0);
  return d.getTime();
}

// busy：已占用的時間（毫秒，整分）。回每一則的 { at, skipped（避開占用）, moved（移進時段） }
export function schedule(count, { start, gap, busy = new Set(), window = DEF_WINDOW }) {
  const out = [];
  let t = start;
  for (let i = 0; i < count; i++) {
    let skipped = false, moved = false;
    const fit = () => { const f = inWindow(t, window); if (f !== t) { t = f; moved = true; } };
    fit();
    while (busy.has(t)) { t += gap * 60000; skipped = true; fit(); }
    out.push({ at: t, skipped, moved });
    t += gap * 60000;
  }
  return out;
}

export const isVideoTitle = (t) => /^影音\s*[／/]/.test(String(t || ''));
// 系統挑稿：清單本來就是新到舊。排過（失敗的可再挑）、被取消過、RD 查到、影音稿都不挑
export const autoPick = (items, n) => items.filter((x) => !isVideoTitle(x.title) && !x.inRd && (!x.record || x.record.status === 'failed')).slice(0, n);

export function composeMessage({ lead, title, caption, tags }) {
  const head = titleRows(String(title || '')).lines.map((l) => l.trim()).filter(Boolean).join(' ');
  // 第一行留給小編文（沒填就是空行，送出時由 stripLead 拿掉，同排程發布）
  return [String(lead || '').trim(), ...[head ? `【${head}】` : '', caption || '', pickTags(tags).map((t) => '#' + t).join(' ')].filter(Boolean)].join('\n');
}

export function titleProblems(title, ack) {
  const lines = titleRows(String(title || '')).lines;
  if (!lines.some((l) => l.trim())) return ['缺標題'];
  if (lines.length > LINES_MAX) return ['標題超過 4 行'];
  if (!ack && lines.some((l) => charWidth(l) > LINE_MAX)) return ['字數待確認'];
  return [];
}

// ---- 圖上標題分行（只有本工具；共用的 autoLines 不動，排程發布與圖片套版照舊）----
const SHORT_LINE = 3.5;   // 3 個字以內不單獨成行
const MIN_PART = 4;       // 拆長行時，每一半至少 4 字
const ROWS = 4;           // 圖上最多畫 4 行

// 過了發布時間 2 小時就不再是快訊：去掉開頭的「快訊／」
export const BREAKING_MS = 2 * 3600000;
export function dropStaleBreaking(title, publishedAt, now = Date.now()) {
  const t = String(title || '');
  return publishedAt && now - publishedAt > BREAKING_MS ? t.replace(/^\s*快訊\s*[／/]\s*/, '') : t;
}

// 超過一行的長句：只在標點或引號邊界拆（不硬切詞），挑兩半最平均的位置
function splitLong(line) {
  if (charWidth(line) <= LINE_MAX) return [line];
  let best = null;
  for (let i = 1; i < line.length; i++) {
    if (!(/[，、；。：…]/.test(line[i - 1]) || /[「『《【]/.test(line[i]) || /[」』》】]/.test(line[i - 1]))) continue;
    if (/[，、；。：…」』》】！？!?]/.test(line[i])) continue;   // 標點不放行首
    const a = line.slice(0, i), b = line.slice(i), wa = charWidth(a), wb = charWidth(b);
    if (wa < MIN_PART || wb < MIN_PART) continue;
    if (!best || Math.max(wa, wb) < best.max) best = { a, b, max: Math.max(wa, wb) };
  }
  return best ? [...splitLong(best.a), ...splitLong(best.b)] : [line];
}

export function wrapTitle(title) {
  const source = String(title || '');
  const lines = autoLines(source).flatMap(splitLong);
  // 每兩行之間原本有沒有空格（併行時要不要補回）
  let at = 0;
  const spaced = lines.map((line) => {
    const i = source.indexOf(line, at);
    const gap = i >= 0 && /\s/.test(source.slice(at, i));
    if (i >= 0) at = i + line.length;
    return gap;
  });
  const joined = (i) => lines[i] + (spaced[i + 1] ? ' ' : '') + lines[i + 1];
  const merge = (i) => { lines.splice(i, 2, joined(i)); spaced.splice(i + 1, 1); };
  const narrowest = (pairs) => pairs.reduce((best, i) => (best < 0 || charWidth(joined(i)) < charWidth(joined(best)) ? i : best), -1);
  for (;;) {
    const pairs = [];
    lines.forEach((line, i) => {
      if (charWidth(line) > SHORT_LINE) return;
      for (const p of [i - 1, i]) if (p >= 0 && p + 1 < lines.length && charWidth(joined(p)) <= LINE_MAX) pairs.push(p);
    });
    if (!pairs.length) break;
    merge(narrowest(pairs));
  }
  while (lines.length > ROWS) merge(narrowest(lines.slice(1).map((_, i) => i)));
  return lines.join('\n');
}
