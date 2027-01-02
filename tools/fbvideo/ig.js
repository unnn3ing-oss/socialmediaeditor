// Instagram（Reels）：和臉書粉專同一份「發布粉專」清單，多一列「〇〇 IG」（粉專有連結 IG 專業帳號才出現）；
//   沒有粉專、在管理頁用「統一登入」連結的 IG 也列在後面（2026-12-25，後端回 direct，page＝IG 帳號 ID）。
//   送出臉書之後，瀏覽器再把同一支影片分段傳給後端的 IG 流程（/fb/ig/*，說明要在建立 Instagram 影片容器時就帶，所以要等內文確定）。
//   IG 只支援立即／排程（最多 23 小時內）；排2359＝排程到今天 23:59。草稿、多文、留言、RD 都沒有。封面沿用影片發布選的那張（只收 JPG）。
import { newTiming, addChunk, chunkTimeout } from './timing.js';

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
export const igUsernames = (value) => value.split(/[\s,，、]+/).filter(Boolean).map((s) => s.replace(/^@/, '').toLowerCase());

export function igCollaborators(host, guests, input) {
  if (!host.username || guests.some((p) => !p.username)) return { error: '有勾選的 IG 未取得帳號名稱，請到進階設定重新讀取粉專與 IG。' };
  const names = [...new Set(guests.map((p) => p.username.toLowerCase()).concat(igUsernames(input)))];
  if (names.some((s) => !/^[a-z0-9_.]{1,30}$/.test(s))) return { error: 'IG 協作者帳號限 1～30 個英數字、底線或句點。' };
  if (names.includes(host.username.toLowerCase()) || guests.some((p) => p.igId === host.igId)) return { error: 'IG 發布主帳號不能邀請自己協作。' };
  if (names.length < 1 || names.length > 3) return { error: '請指定 1～3 位 IG 協作者。' };
  return { collaborators: names };
}

// 讀有 IG 的粉專：回 { list: [{ id:'ig:111', short:'新聞 IG', page, igId, username, ig:true }], problems: [原因] }
export async function loadIgPages(tb, pages) {
  try {
    const d = await tb.api.call('/fb/ig/accounts');
    const list = [], problems = [];
    for (const a of d || []) {
      // name＝勾選項目顯示的字（管理頁「Instagram 帳號」的簡稱，沒設定＝短名）；short 帶「 IG」給訊息、紀錄分辨平台
      const row = (base) => ({ id: IG_PREFIX + a.page, short: (a.label || base) + ' IG', name: a.label || base + ' IG', page: a.page, igId: a.igId, username: a.username, ig: true });
      if (a.direct) { list.push(row(a.name)); continue; }
      const p = pages.find((x) => x.id === a.page);
      if (!p) continue;
      if (a.igId) list.push(row(p.short));
      else if (a.error) problems.push(`${p.short}：${a.error}`);
    }
    return { list, problems };
  } catch { return { list: [], problems: [] }; }   // 讀不到（沒權限、舊後端）＝沒有 IG 選項，不影響臉書
}

// 送出臉書成功之後呼叫：依序把 items（[{ page:'ig:111', at }]）傳給 IG。進度寫在 v.ig（和臉書工作同欄位），onChange 通知重畫
//   結果：v.ig 每筆 { page, state, uploaded, size, error, permalink, cover, coverError, ... }
//   waitFb：影片只傳一次（2026-12-05）——先等臉書那份傳完（後端同時存一份），Instagram 再從伺服器抓，瀏覽器不用傳第二次；
//   後端沒有完整暫存或網址上傳失敗，會自動改回瀏覽器分段（回 next）
export async function runIg(tb, v, items, { caption, onChange, waitFb }) {
  v.igCaption = caption;
  const before = v.ig || [];   // 補送出：先前送過的帳號狀態保留，預傳也已處理過
  const draft = before.length ? null : v.igDraft;
  // 預傳時帶的封面（draft.coverBlob）和現在要用的一樣才沿用，否則重傳
  const reuse = draft && draft.caption === caption && (draft.coverBlob || null) === (v.cover?.blob || null);
  const added = items.map((x) => {
    const source = reuse && !x.collaborators?.length && draft.jobs.find((j) => j.page === x.page && j.state === 'uploaded');
    return { ...igJob(v, x.page), at: x.at || null, collaborators: x.collaborators, sent: true, waiting: !!waitFb,
      releaseRef: source ? draft.ref : null };
  });
  v.ig = [...before.filter((j) => !items.some((x) => x.page === j.page)), ...added];
  onChange();
  if (waitFb) { await waitFb(); for (const j of added) j.waiting = false; onChange(); }
  const keep = new Set(added.filter((j) => j.releaseRef).map((j) => j.page));
  for (const j of draft?.jobs || []) if (!keep.has(j.page)) await discardIgDraft(tb, draft, j);
  for (const j of added) await publishOne(tb, v, j, onChange);
}
// 重新上傳 IG：只重跑失敗的。後端還在上傳階段（或上傳到一半失敗）就從斷掉的位置接著傳，不重發臉書
export async function retryIg(tb, v, onChange) {
  const list = (v.ig || []).filter((j) => j.state === 'failed');
  for (const j of list) {
    Object.assign(j, { state: 'uploading', error: '', failedAt: null, t: null, via: '', urlError: '' });   // 計時重新算
    // 排程時間已經過了：改成立即發布（後端不收過去的時間）
    if (!j.releaseRef && j.at && j.at * 1000 < Date.now() + IG_MIN_LEAD * 1000) j.at = null;
    onChange();
    await publishOne(tb, v, j, onChange, { noUrl: true });
  }
}
export const igRetryable = (v) => !!(v.ig && v.igCaption && v.ig.some((j) => j.state === 'failed'));

// 暫時性錯誤（伺服器忙碌、網路斷、5xx）重試；權限／內容錯誤不重試
const hardErr = (e) => e && /^(bad_request|forbidden|unauthorized|fb_no_perm|fb_forbidden|fb_need_staff|fb_self_pending|fb_bad_time|too_large|not_found)$/.test(e.code || '');
async function withRetry(fn, onOk) {
  let err = null;
  for (let k = 0; k <= RETRY; k++) {
    const t0 = performance.now();
    try { const r = await fn(); if (onOk) onOk(r, performance.now() - t0, k); return r; }
    catch (e) { err = e; if (hardErr(e)) break; if (k < RETRY) await new Promise((res) => setTimeout(res, (e && e.code === 'busy' ? 3000 : 2000) * (k + 1))); }
  }
  throw err;
}
export const igJob = (v, page) => ({ page, igPage: page.slice(IG_PREFIX.length), kind: 'ig', state: 'uploading', uploaded: 0, size: v.size, error: '', permalink: '' });
export const igJobs = (v) => v.sent ? (v.ig || []) : (v.igDraft?.jobs || []);
export const igBusy = (v) => igJobs(v).some((j) => j.state === 'uploading' || j.state === 'verifying');

function applyJob(j, r) {
  const next = r?.jobs?.[0];
  if (next) Object.assign(j, next, { page: j.page });
  return r;
}
function failJob(j, e) {
  Object.assign(j, { state: 'failed', failedAt: Date.now(), error: e?.message || '上傳失敗' });
}

async function publishOne(tb, v, j, onChange, options) {
  if (j.releaseRef) {
    try {
      const r = await withRetry(async () => {
        try {
          const response = await tb.api.call('/fb/ig/release', {
            method: 'POST', body: { ref: j.releaseRef, page: j.igPage, at: j.at }
          });
          if (!response?.jobs?.[0]) throw new Error('無法確認 Instagram 是否已送出。');
          return response;
        } catch (e) {
          if (!hardErr(e)) j.releaseUncertain = true;
          throw e;
        }
      });
      applyJob(j, r);
      onChange();
      return;
    } catch (e) {
      // 已確認原容器無法用才重傳。網路超時可能已經排程，保留識別碼以同一請求重試。
      if (j.releaseUncertain || !['not_found', 'fb_bad_time'].includes(e?.code)) {
        failJob(j, e);
        onChange();
        return;
      }
      const draft = v.igDraft;
      const old = draft?.jobs.find((job) => job.page === j.page);
      if (old) await discardIgDraft(tb, draft, old);
      j.releaseRef = null;
    }
  }
  await uploadOne(tb, v, j, onChange, options);
}

export async function uploadIgDraft(tb, v, draft, j, onChange) {
  await uploadOne(tb, v, j, onChange, { draft, noUrl: true });
  if (!j.stopRequested && j.state === 'verifying') watchDraft(tb, draft, j, onChange);
}

// 不佔用 igChain。每分鐘查一次，五次後只接受手動確認；取消後忽略在途回應。
function watchDraft(tb, draft, j, onChange) {
  let timer, attempts = 0;
  const active = () => j.stopWatching === stop && !j.stopRequested && j.state === 'verifying';
  function stop() {
    clearTimeout(timer);
    j.stopWatching = j.checkDraft = null;
    j.checking = false;
    j.checkNote = '';
  }
  async function check() {
    if (!active() || j.checking) return;
    clearTimeout(timer);
    j.checking = true;
    attempts++;
    onChange();
    try {
      const r = await tb.api.call('/fb/ig/draft-status', {
        method: 'POST', body: { ref: draft.ref, page: j.igPage }, timeout: 30000
      });
      if (!active()) return;
      applyJob(j, r);
      j.checkNote = '';
    } catch (e) {
      if (!active()) return;
      j.checkNote = e?.message || '暫時查不到結果';
    }
    j.checking = false;
    if (!active()) stop();
    else if (attempts < 5) timer = setTimeout(check, 60000);
    else j.checkDraft = check;
    onChange();
  }
  j.stopWatching = stop;
  timer = setTimeout(check, 60000);
}

export async function discardIgDraft(tb, draft, j, state = 'canceled') {
  if (j.discarding) return j.discarding;
  j.stopWatching?.();
  j.stopRequested = true;
  j.state = state;
  j.discarding = (async () => {
    await j.pending;
    if (!j.started) return;
    try {
      await withRetry(() => tb.api.call('/fb/ig/cancel', { method: 'POST', body: { ref: draft.ref, page: j.igPage } }));
    } catch { /* 未送出的容器不會發布，自動到期。 */ }
  })().finally(() => { j.discarding = null; });
  return j.discarding;
}

async function uploadOne(tb, v, j, onChange, { noUrl = false, draft } = {}) {
  const ref = draft?.ref || v.igRef || v.sentRef || v.uploadId;
  const set = (r) => { if (!j.stopRequested) { applyJob(j, r); onChange(); } return r; };
  try {
    if (!draft && v.prepareIgCover) {
      await v.prepareIgCover();
      v.prepareIgCover = null;
    }
    const duration = Number.isFinite(v.duration) ? v.duration : undefined;
    const body = { ref, page: j.igPage, name: v.name, size: v.size, caption: draft?.caption ?? v.igCaption, at: j.at || null,
      collaborators: j.collaborators, duration, ...(noUrl ? { noUrl: true } : {}), ...(draft ? { draft: true } : {}) };
    let r = set(await withRetry(() => {
      if (j.stopRequested) return {};
      j.started = true;
      return tb.api.call('/fb/ig/start', { method: 'POST', body, timeout: 180000 });
    }));
    let guard = 0;
    while (r.next && j.state === 'uploading' && !j.stopRequested) {
      if (++guard > 5000) throw new Error('上傳段數太多');
      const { start, end } = r.next;
      if (!j.t) j.t = newTiming();   // 計時：從第一段開始（重新上傳 IG 會重算）
      // 最後一段請求也包含伺服器等待 IG 回應，尚無法分辨兩者的交界。
      const timer = end === v.size ? setTimeout(() => {
        if (!j.stopRequested) { j.lastPending = true; onChange(); }
      }, 1000) : null;
      try {
        r = await withRetry(() => j.stopRequested ? {} : tb.api.call(`/fb/ig/chunk?u=${ref}&p=${j.igPage}&start=${start}`, { method: 'POST', body: v.file.slice(start, end), binary: true, timeout: chunkTimeout(end - start, end >= v.size) }),
          (res, total, k) => addChunk(j.t, { bytes: end - start, total, ms: res && res.ms, retries: k }));
      } finally {
        clearTimeout(timer);
        j.lastPending = false;
      }
      set(r);
    }
    if (j.state === 'uploading' && !j.stopRequested) throw new Error('Instagram 沒有回傳完整的上傳結果。');
  } catch (e) { if (!j.stopRequested) { failJob(j, e); onChange(); } }
}
// 送出後追蹤：還在處理／排程的每 8 秒問一次（排程的只問到確定進入「已排程」為止，不一直等到發布）
export async function pollIg(tb, v, onChange) {
  const t0 = Date.now();
  while (v.ig && v.ig.some((j) => j.state === 'processing') && Date.now() - t0 < 20 * 60000) {
    await new Promise((res) => setTimeout(res, 8000));
    const refFor = (j) => j.releaseRef || v.igRef || v.sentRef || v.uploadId;
    const refs = new Set(v.ig.filter((j) => j.state === 'processing').map(refFor));
    for (const ref of refs) {
      try {
        const r = await tb.api.call('/fb/ig/status?ids=' + ref, { timeout: 90000 });
        for (const n of r.jobs || []) {
          const j = v.ig.find((x) => x.igPage === n.igPage && refFor(x) === ref);
          if (j) Object.assign(j, n, { page: j.page });
        }
        onChange();
      } catch { /* 下次再問 */ }
    }
  }
}
