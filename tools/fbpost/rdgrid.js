// 排程發布左欄：把 RD 某天某粉專的稿子（[{t:'HH:MM', text}]）整理成每 5 分鐘一格的檢查表（純函式，不碰畫面）
const pad = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '')); return m ? +m[1] * 60 + +m[2] : NaN; };
const fmtMin = (min) => pad(Math.floor(min / 60)) + ':' + pad(min % 60);

// 這格有沒有稿：空白、預留格 /文字/ /圖文/、純分鐘碼都不算
export function isFilled(text) {
  const s = String(text == null ? '' : text).replace(/\s+/g, '');
  if (!s || s === '/文字/' || s === '/圖文/') return false;
  return !/^(-?[1-9]|[0-5]|[1-5]\d)$/.test(s);
}

// 「4051394/圖文/SLUG」開頭的文章 ID（至少 5 碼數字）；沒有回 null
export function articleId(text) {
  const m = /^(\d{5,})\//.exec(String(text == null ? '' : text).trim());
  return m ? m[1] : null;
}

// rows：[{t,text}]；opts：{ now:Date, date:'YYYY-MM-DD', range:{from,to}, step=5 }（日期與時間都用本機時間）
// 回 { hours:[{h,slots:[{m,min,items,filled,gap,past,inRange,isNow}],gaps,past,count}], total, gapsAhead, nextGap, ids }
export function buildGrid(rows, { now, date, range, step = 5 } = {}) {
  now = now instanceof Date ? now : new Date();
  const from = toMin(range && range.from), to = toMin(range && range.to);
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // nowMin：今天＝現在的分鐘數；過去日期＝無限大（全部已過）；未來日期＝負無限大（都還沒到）
  const nowMin = date === today ? now.getHours() * 60 + now.getMinutes() : date < today ? Infinity : -Infinity;
  const isToday = date === today;

  const bySlot = new Map();   // 格起點分鐘 → items
  const ids = new Set();
  let total = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const min = toMin(r && r.t);
    if (!Number.isFinite(min) || min > 1439) continue;
    const text = String((r && r.text) == null ? '' : r.text);
    const filled = isFilled(text);
    const id = articleId(text);
    if (id) ids.add(id);
    if (filled) total++;
    const k = Math.floor(min / step) * step;
    if (!bySlot.has(k)) bySlot.set(k, []);
    bySlot.get(k).push({ t: r.t, text, filled });
  }

  const inRangeMin = (min) => Number.isFinite(from) && Number.isFinite(to) && min >= from && min <= to;
  const hourSet = new Set();
  for (let min = 0; min < 1440; min += step) if (inRangeMin(min) || (bySlot.get(min) || []).length) hourSet.add(Math.floor(min / 60));

  let gapsAhead = 0, nextGap = null;
  const hours = [...hourSet].sort((a, b) => a - b).map((h) => {
    const slots = [];
    let gaps = 0, count = 0;
    for (let min = h * 60; min < h * 60 + 60; min += step) {
      const items = (bySlot.get(min) || []).slice().sort((a, b) => a.t.localeCompare(b.t));
      const filled = items.some((x) => x.filled);
      const inRange = inRangeMin(min);
      const past = min + step <= nowMin;
      // 空格只看「剛好排在這一分鐘」：:03 的稿照實際時間列在 :00 空格下面，不吃掉 :00
      const gap = inRange && !items.some((x) => x.filled && x.t === fmtMin(min));
      if (gap && !past) { gaps++; gapsAhead++; if (nextGap == null) nextGap = fmtMin(min); }
      count += items.filter((x) => x.filled).length;
      slots.push({ m: fmtMin(min), min, items, filled, gap, past, inRange, isNow: isToday && min <= nowMin && nowMin < min + step });
    }
    return { h, slots, gaps, past: slots.every((s) => s.past), count };
  });
  return { hours, total, gapsAhead, nextGap, ids };
}

// 2359／網新 清單：從整天的標記區塊挑「現在前後 2 小時」的，依時間由早到晚（nowMin＝今天的現在分鐘，其他日期給 null＝全列）
// blocks：[{ t:'HH:MM', items:[{ text }] }]（只有已填 SLUG 的格子）；回 { groups:[{ t, state:'now'|'next'|'past'|'', items }], count }
export function pickQ2359(blocks, nowMin, spanMin = 120) {
  const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const groups = [];
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const m = mins(b.t);
    const items = (b.items || []).filter((i) => i && typeof i.text === 'string' && /\/\s*\S/.test(i.text) && i.text.indexOf('/') > 0);   // 只留已填 SLUG（標記、預留格濾掉）
    if (!items.length) continue;
    if (nowMin != null && (m + 59 < nowMin - spanMin || m > nowMin + spanMin)) continue;
    const state = nowMin == null ? '' : m <= nowMin && nowMin < m + 60 ? 'now' : m > nowMin ? 'next' : 'past';
    groups.push({ t: b.t, m, state, items });
  }
  groups.sort((a, b) => a.m - b.m);
  return { groups, count: groups.reduce((n, g) => n + g.items.length, 0) };
}

// RD 稿子的種類標籤（[顯示字, 顏色 class]）；新聞圖文不標
const KIND = [[/^\d{5,}\/(?:圖文|文字)\//, '', ''], [/^\d{5,}\/SEO\//i, 'SEO', 'blu'],
  [/^reels\//i, 'Reels', 'grn'], [/^shorts\//i, 'Shorts', 'grn'], [/純影/, '純影', 'grn'], [/^熱文\//, '熱文', 'yel'], [/^業配\//, '業配', 'yel']];
export const kindOf = (text) => { for (const [re, label, c] of KIND) if (re.test(text)) return [label, c]; return ['其他', 'gry']; };
