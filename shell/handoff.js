// 外部帶入（熱門新聞庫「直接產圖」）：只收「熱門新聞庫那個網站」用 postMessage 送來的文章網址與標題。
//
// 為什麼不用網址參數：任何人都能做出 ?url=…&title=… 的連結，沒辦法確認是誰送的。
// postMessage 的 event.origin 由瀏覽器填、網頁改不了，所以以它確認寄件者：
//   1. 熱門新聞庫用 window.open 開本站（不用 noopener），本站因此有 window.opener。
//   2. 本站只向「熱門新聞庫的 origin」發「準備好了」＋一次性 nonce（postMessage 的 targetOrigin 把關：
//      別的網站即使開了本站，也收不到這則）。
//   3. 熱門新聞庫回傳資料時必須帶同一個 nonce；本站再檢查 event.source 是 opener、event.origin 是白名單、nonce 相符。
// 這裡只放驗證的純函式（可單元測試），不碰 DOM。
export const HANDOFF_ORIGIN = 'https://unnn3ing-oss.github.io';
export const HANDOFF_TOOL = 'fbpost';   // 排程發布：帶入新增發文
export const NONCE_TTL_MS = 60000;
const MAX_TITLE = 500;
const MAX_URL = 2000;

export function newNonce() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => (b < 16 ? '0' : '') + b.toString(16)).join('');
}

// 通過就回 { url, title }，否則 null。ctx：{ opener（window.opener）, nonce（目前有效的一次性碼，空字串＝沒有）}
export function acceptHandoff(event, ctx) {
  if (!event || !ctx || !ctx.nonce || !ctx.opener) return null;
  if (event.source !== ctx.opener || event.origin !== HANDOFF_ORIGIN) return null;
  const d = event.data;
  if (!d || typeof d !== 'object' || d.source !== 'hottopic' || d.type !== 'handoff' || d.v !== 1) return null;
  if (typeof d.nonce !== 'string' || d.nonce !== ctx.nonce) return null;
  if (typeof d.url !== 'string') return null;
  const url = d.url.trim();
  if (!url || url.length > MAX_URL) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;   // 網域白名單由後端 /fetch/article 決定
  } catch { return null; }
  const title = typeof d.title === 'string' ? d.title.replace(/\r\n?/g, '\n').trim().slice(0, MAX_TITLE) : '';
  return { url, title };
}
