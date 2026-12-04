// Instagram（Reels）：和臉書粉專同一份「發布粉專」清單，多一列「〇〇 IG」（粉專有連結 IG 專業帳號才出現）。
//   送出臉書之後，瀏覽器再把同一支影片分段傳給後端的 IG 流程（/fb/ig/*，說明要在建立 Instagram 影片容器時就帶，所以要等內文確定）。
//   IG 只支援立即／排程（最多 23 小時內）；草稿、多文、放待排 2359、留言、RD 都沒有。封面沿用影片發布選的那張（只收 JPG）。
export const IG_PREFIX = 'ig:';
export const isIg = (id) => String(id).startsWith(IG_PREFIX);
export const IG_MIN_SEC = 3, IG_MAX_SEC = 15 * 60, IG_MAX_SIZE = 300 * 1024 * 1024;
export const IG_MIN_LEAD = 300, IG_MAX_LEAD = 23 * 3600;
const RETRY = 2;

// 這支影片能不能發 Instagram：回不能的原因，可以回 ''
export function igWhy(v) {
  if (Number.isFinite(v.duration) && (v.duration < IG_MIN_SEC || v.duration > IG_MAX_SEC)) return `影片 ${Math.round(v.duration)} 秒，Instagram Reels 要 3 秒到 15 分鐘`;
  if (v.size > IG_MAX_SIZE) return 'Instagram 影片最大 300MB';
  return '';
}
export const igRangeText = 'Instagram 排程最多 23 小時內（至少 5 分鐘後）';

// 讀有 IG 的粉專：回 { list: [{ id:'ig:111', short:'新聞 IG', page, igId, username, ig:true }], problems: [原因] }
export async function loadIgPages(tb, pages) {
  try {
    const d = await tb.api.call('/fb/ig/accounts');
    const list = [], problems = [];
    for (const a of d || []) {
      const p = pages.find((x) => x.id === a.page);
      if (!p) continue;
      if (a.igId) list.push({ id: IG_PREFIX + a.page, short: p.short + ' IG', page: a.page, igId: a.igId, username: a.username, ig: true });
      else if (a.error) problems.push(`${p.short}：${a.error}`);
    }
    return { list, problems };
  } catch { return { list: [], problems: [] }; }   // 讀不到（沒權限、舊後端）＝沒有 IG 選項，不影響臉書
}

// 送出臉書成功之後呼叫：依序把 items（[{ page:'ig:111', at }]）傳給 IG。進度寫在 v.ig（和臉書工作同欄位），onChange 通知重畫
//   結果：v.ig 每筆 { page, state, uploaded, size, error, permalink, cover, coverError, ... }
export async function runIg(tb, v, items, { caption, onChange }) {
  v.ig = items.map((x) => ({ page: x.page, igPage: x.page.slice(IG_PREFIX.length), kind: 'ig', state: 'uploading', uploaded: 0, size: v.size, error: '', permalink: '', at: x.at || null, sent: true }));
  onChange();
  const ref = v.sentRef || v.uploadId;
  for (const j of v.ig) {
    const set = (r) => { const n = (r && r.jobs && r.jobs[0]) || null; if (n) Object.assign(j, n, { page: j.page }); onChange(); return r; };
    try {
      let r = set(await tb.api.call('/fb/ig/start', { method: 'POST', body: { ref, page: j.igPage, name: v.name, size: v.size, caption, at: j.at, duration: Number.isFinite(v.duration) ? v.duration : undefined } }));
      let guard = 0;
      while (r.next && j.state === 'uploading') {
        if (++guard > 5000) throw new Error('上傳段數太多');
        const { start, end } = r.next;
        let err = null;
        for (let k = 0; k <= RETRY; k++) {
          try { r = set(await tb.api.call(`/fb/ig/chunk?u=${ref}&p=${j.igPage}&start=${start}`, { method: 'POST', body: v.file.slice(start, end), binary: true })); err = null; break; }
          catch (e) { err = e; if (e && /^(bad_request|forbidden|unauthorized)$/.test(e.code || '')) break; await new Promise((res) => setTimeout(res, 2000 * (k + 1))); }
        }
        if (err) throw err;
      }
    } catch (e) { j.state = 'failed'; j.error = (e && e.message) || '上傳失敗'; onChange(); }
  }
}
// 送出後追蹤：還在處理／排程的每 8 秒問一次（排程的只問到確定進入「已排程」為止，不一直等到發布）
export async function pollIg(tb, v, onChange) {
  const ref = v.sentRef || v.uploadId;
  const t0 = Date.now();
  while (v.ig && v.ig.some((j) => j.state === 'processing') && Date.now() - t0 < 20 * 60000) {
    await new Promise((res) => setTimeout(res, 8000));
    try { const r = await tb.api.call('/fb/ig/status?ids=' + ref); for (const n of r.jobs || []) { const j = v.ig.find((x) => x.igPage === n.igPage); if (j) Object.assign(j, n, { page: j.page }); } onChange(); } catch { /* 下次再問 */ }
  }
}
export const igBusy = (v) => !!(v.ig && v.ig.some((j) => j.state === 'uploading'));
