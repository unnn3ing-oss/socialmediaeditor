// 新聞批次排程的純規則（node --test 直接測）
import { charWidth } from '../../sdk/news-rules.js';
import { pickTags } from '../../sdk/news-article.js';
import { titleRows } from '../../ui/compose/render.js';

export const DEF_WINDOW = { open: '08:00', close: '16:00' };   // 發布時段預設（本機時間）；各帳號可在管理後台改
export const TH_TEXT_MAX = 500;
const mins = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
// 和 server/fb/threads.js threadsLen 同算法：emoji 以 UTF-8 位元組計
export const threadsLen = (text) => [...String(text || '')].reduce((n, ch) => n + (/\p{Extended_Pictographic}/u.test(ch) ? new TextEncoder().encode(ch).length : 1), 0);
export const DEF_LEAD = '【看更多新聞內容】';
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
  return [String(lead || '').trim() || DEF_LEAD, head ? `【${head}】` : '', caption || '', pickTags(tags).map((t) => '#' + t).join(' ')].filter(Boolean).join('\n');
}

export function titleProblems(title, ack) {
  const lines = titleRows(String(title || '')).lines;
  if (!lines.some((l) => l.trim())) return ['缺標題'];
  if (lines.length > LINES_MAX) return ['標題超過 4 行'];
  if (!ack && lines.some((l) => charWidth(l) > LINE_MAX)) return ['字數待確認'];
  return [];
}
