// 外部帶入：熱門新聞庫的「直接產圖」會開 https://…/?url=<文章網址>&title=<要用的標題>。
// 這裡只做驗證與整理（純函式）：回傳給套版 iframe 的查詢字串 "qfurl=…&qftitle=…"，不合法就回 null。
// 只收 https 網址（真正的網域白名單由後端 /fetch/article 決定）；標題限 500 字，沒有就不帶。
export const HANDOFF_TOOL = 'pattern';
const MAX_TITLE = 500;
const MAX_URL = 2000;

export function parseHandoff(search) {
  let q;
  try { q = new URLSearchParams(search); } catch { return null; }
  const url = (q.get('url') || '').trim();
  if (!url || url.length > MAX_URL) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
  } catch { return null; }
  const title = (q.get('title') || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_TITLE);
  let out = 'qfurl=' + encodeURIComponent(url);
  if (title) out += '&qftitle=' + encodeURIComponent(title);
  return out;
}

// 網址列去掉 url／title（保留其他參數與 hash），避免重新整理又帶入一次
export function stripHandoff(search) {
  const q = new URLSearchParams(search);
  q.delete('url'); q.delete('title');
  const s = q.toString();
  return s ? '?' + s : '';
}
