// 多分頁共用唯讀請求（只放記憶體，不寫任何儲存空間）。
// 同一個瀏覽器開好幾個分頁時，同一份資料只由一個分頁去抓，結果用 BroadcastChannel 廣播給其他分頁：
//   1. 先看共用快取：別的分頁（或自己）在 maxAge 內抓過就直接用，不送請求。
//   2. 沒有就用 Web Locks 搶「這份資料」的鎖（ifAvailable，不排隊）：搶到的去抓、廣播；
//      沒搶到＝別的分頁正在抓，等它的廣播（最多 waitMs），對方失敗就收到同一個錯誤，不會 N 個分頁各打一次。
//   3. 等不到（對方分頁剛好關了）→ 自己抓。
// 瀏覽器不支援 Web Locks／BroadcastChannel、或 maxAge 設 0（手動重新整理）時照常自己抓（手動仍經過鎖，避免同時多抓）。
// 鎖在分頁關閉時由瀏覽器自動釋放，不需要選舉或心跳。
export const tokenScope = (token) => {   // 把憑證換成不可逆的短雜湊，只用來區分不同登入者；不廣播也不保存憑證本身
  if (typeof token !== 'string' || !token) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) { h ^= token.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
};

const NONE = Symbol('none');
const clone = (v) => (v !== null && typeof v === 'object' && typeof structuredClone === 'function' ? structuredClone(v) : v);

export function createTabShare({
  locks = globalThis.navigator && globalThis.navigator.locks,
  makeChannel = (n) => new BroadcastChannel(n),
  now = Date.now, waitMs = 6000, name = 'tbx-tabshare', maxEntries = 40,
  setT = (fn, ms) => setTimeout(fn, ms), clearT = (t) => clearTimeout(t),
} = {}) {
  const cache = new Map();      // key → { data, at }
  const waiters = new Map();    // key → Set<(msg) => void>
  let ch = null;
  try { ch = locks && typeof locks.request === 'function' ? makeChannel(name) : null; } catch { ch = null; }

  const put = (key, data, at) => {
    cache.delete(key); cache.set(key, { data, at });
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
  };
  const wake = (key, msg) => { const set = waiters.get(key); if (set) for (const fn of [...set]) fn(msg); };
  if (ch) {
    ch.addEventListener('message', (e) => {
      const m = e && e.data;
      if (!m || typeof m.key !== 'string') return;
      if (m.t === 'res') { put(m.key, m.data, m.at); wake(m.key, m); }
      else if (m.t === 'err') wake(m.key, m);
      else if (m.t === 'clear') cache.clear();
    });
  }

  const waitShared = (key, since) => new Promise((resolve) => {
    const set = waiters.get(key) || new Set();
    waiters.set(key, set);
    const done = (msg) => { clearT(timer); set.delete(fn); if (!set.size) waiters.delete(key); resolve(msg); };
    const fn = (msg) => { if (msg && msg.at >= since) done(msg); };
    const timer = setT(() => done(null), waitMs);
    set.add(fn);
  });

  async function get(key, fetcher, { maxAge = 0 } = {}) {
    if (!ch) return fetcher();
    const hit = cache.get(key);
    if (maxAge > 0 && hit && now() - hit.at < maxAge) return clone(hit.data);
    const since = now();
    const got = await locks.request('tbx:' + key, { ifAvailable: true }, async (lock) => {
      if (!lock) return NONE;
      const again = cache.get(key);   // 剛拿到鎖：可能別的分頁才剛抓完
      if (maxAge > 0 && again && now() - again.at < maxAge) return { data: again.data };
      try {
        const data = await fetcher();
        const at = now();
        put(key, data, at);
        try { ch.postMessage({ t: 'res', key, data, at }); } catch { /* 資料無法複製就只留自己用 */ }
        return { data };
      } catch (e) {
        try { ch.postMessage({ t: 'err', key, at: now(), message: e && e.message, code: e && e.code, kind: e && e.kind, status: e && e.status }); } catch { /* 靜默 */ }
        throw e;
      }
    });
    if (got !== NONE) return clone(got.data);
    const msg = await waitShared(key, since);   // 別的分頁正在抓
    if (!(maxAge > 0)) return fetcher();   // 手動重新整理：對方的請求可能比按下去更早送出，等它結束後自己再抓一次
    if (msg && msg.t === 'res') return clone(msg.data);
    if (msg && msg.t === 'err') throw Object.assign(new Error(msg.message || '讀取失敗'), { code: msg.code, kind: msg.kind, status: msg.status, shared: true });
    return fetcher();
  }
  // 登出或換帳號：清掉自己和其他分頁的共用快取
  function clear() { cache.clear(); if (ch) { try { ch.postMessage({ t: 'clear', key: '' }); } catch { /* 靜默 */ } } }
  return { get, clear, size: () => cache.size, enabled: !!ch };
}
