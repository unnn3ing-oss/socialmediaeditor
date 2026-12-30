// 新聞批次排程的純規則（node --test 直接測）
import { charWidth } from '../../sdk/news-rules.js';
import { pickTags } from '../../sdk/news-article.js';
import { titleRows } from '../../ui/compose/render.js';

export const OPEN_MIN = 8 * 60, CLOSE_MIN = 16 * 60;   // 發布時段 08:00–16:00（本機時間）
export const DEF_LEAD = '【看更多新聞內容】';
export const LINE_MAX = 15, LINES_MAX = 4;

export function inWindow(ms) {
  const d = new Date(ms), m = d.getHours() * 60 + d.getMinutes();
  if (m >= OPEN_MIN && m <= CLOSE_MIN) return ms;
  if (m > CLOSE_MIN) d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
}

// busy：已占用的時間（毫秒，整分）。回每一則的 { at, skipped（避開占用）, moved（移進時段） }
export function schedule(count, { start, gap, busy = new Set() }) {
  const out = [];
  let t = start;
  for (let i = 0; i < count; i++) {
    let skipped = false, moved = false;
    const fit = () => { const f = inWindow(t); if (f !== t) { t = f; moved = true; } };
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
