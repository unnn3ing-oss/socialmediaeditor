// 發文紀錄的計算口徑（純函式，不碰畫面；node 單元測試直接 import）
//   時間一律以台北時間（UTC+8，無夏令時）計算：先把 epoch 加 8 小時，再用 UTC getter 取出台北牆上時間。

const TW_MS = 8 * 3600e3;
const pad = (n) => String(n).padStart(2, '0');
// 把 epoch 毫秒轉成台北牆上時間的 UTC 表示（之後一律用 getUTC* 讀取）
const twDate = (ms) => new Date(ms + TW_MS);
const dayOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

// 台北時間的「前一個整點」區間。
// 例：14:30 → 當日 13:00–13:59；00:20 → 前一天 23:00–23:59（用 Date.UTC 讓日、月自動借位）。
export function prevHourRange(nowMs) {
  const now = twDate(nowMs);
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours() - 1));
  const day = dayOf(prev);
  const hh = pad(prev.getUTCHours());
  return { dayFrom: day, dayTo: day, timeFrom: `${hh}:00`, timeTo: `${hh}:59` };
}

// 列的分組鍵：id → 連結（去掉查詢參數、hash、尾斜線）→ 序號；都空則以序號獨立成組，避免誤併
const normLink = (u) => String(u || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
export function groupKey(row) {
  const id = String(row.id || '').trim();
  if (id) return id;
  const link = normLink(row.link);
  if (link) return link;
  return String(row.sn);
}

// 依文章歸組：組內舊→新，組間依最新一列的時間新→舊
export function groupRows(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = groupKey(r);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  const groups = [];
  for (const [key, list] of map) {
    list.sort((a, b) => a.t - b.t);
    const newest = list[list.length - 1];
    const withTitle = [...list].reverse().find((r) => r.title);
    const withLink = [...list].reverse().find((r) => r.link);
    groups.push({
      key,
      id: String(newest.id || ''),
      title: withTitle ? withTitle.title : '',
      link: withLink ? withLink.link : '',
      rows: list
    });
  }
  groups.sort((a, b) => b.rows[b.rows.length - 1].t - a.rows[a.rows.length - 1].t);
  return groups;
}

// 秒（epoch）→ 台北 'yyyy/M/d HH:mm'
export function fmtTime(sec) {
  const d = twDate(sec * 1000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 查詢條件的摘要文字，例：'2026-12-17 13:00–13:59'、'2026-12-01～2026-12-03'
export function rangeLabel(q) {
  const days = q.dayFrom === q.dayTo ? q.dayFrom : `${q.dayFrom}～${q.dayTo}`;
  return q.timeFrom && q.timeTo ? `${days} ${q.timeFrom}–${q.timeTo}` : days;
}

// 只放行 facebook 與 threads 的 https 網址；其餘（javascript:、http:、他站、look-alike 網域、非字串）回空字串
const SAFE_POST = /^https:\/\/(?:www\.facebook\.com|(?:www\.)?threads\.(?:com|net))\/[^\s"'<>\\]*$/;
export function safePostUrl(u) {
  return typeof u === 'string' && SAFE_POST.test(u) ? u : '';
}

// 同事的其他工具帳號：以逗號／頓號／空白分隔，去重（不分大小寫，保留第一個寫法），每個 ^[A-Za-z0-9_.-]{1,40}$、最多 5 個。
// 規則與後端 server/fb/postlog-search.js 一致；不合法時 list 為 []、error 為中文原因。
const ACCOUNT_RE = /^[A-Za-z0-9_.-]{1,40}$/;
export const MAX_ACCOUNTS = 5;
export function parseAccounts(text) {
  const seen = new Set(), list = [];
  for (const raw of String(text == null ? '' : text).split(/[,，、\s]+/)) {
    if (!raw) continue;
    if (!ACCOUNT_RE.test(raw)) return { list: [], error: `「${raw}」格式不對：只能用英文、數字、底線、點、減號，最長 40 字` };
    const k = raw.toLowerCase();
    if (!seen.has(k)) { seen.add(k); list.push(raw); }
  }
  if (list.length > MAX_ACCOUNTS) return { list: [], error: `一個人最多 ${MAX_ACCOUNTS} 個帳號` };
  return { list, error: '' };
}
