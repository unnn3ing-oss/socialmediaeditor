// 背景送出佇列：按送出 → 整則（送出內容＋編輯狀態，含照片原檔）存 IndexedDB → 畫面清空 → 背景一次送一則
//   狀態：wait 等待 → run 送出中 → ok 完成（照片立刻刪、只留在畫面清單，可按 × 移除）／fail 失敗（保留 1 天，可重新編輯或再試一次）
//   重新開啟頁面：還沒送完的（wait、run）由呼叫端問要不要繼續；IndexedDB 讀寫失敗（無痕等）只存在記憶體，不影響送出
const DB = 'tbx-fbpost-queue', STORE = 'jobs';
export const FAIL_KEEP_MS = 24 * 3600 * 1000;
// 還沒送完的「立即發布」放超過這個時間，重新開啟時不再問要不要繼續，直接轉成失敗（避免好幾個小時後才把舊內容發出去）
//   排程貼文不受影響：時間已過的由後端 fb_bad_time 擋下，還沒到的照排
export const WAIT_MAX_MS = 8 * 3600 * 1000;
export const STALE_ERROR = '放了超過 8 小時沒有送出，為避免過期內容在現在才發出，已停止送出。請確認內容後重新編輯再送。';
export const isStale = (j, nowMs) => !!j && (j.status === 'wait' || j.status === 'run')
  && nowMs - (j.at || nowMs) > WAIT_MAX_MS
  && Array.isArray(j.payload && j.payload.targets) && j.payload.targets.some((t) => t && t.at === null);
export const OK_KEEP = 5;   // 完成的只留最新 5 則，其餘自動移除（失敗的不受限，2026-12-01）

function openDb(idb) {
  return new Promise((resolve, reject) => {
    const rq = idb.open(DB, 1);
    rq.onupgradeneeded = () => { rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
const reqDone = (rq) => new Promise((resolve, reject) => { rq.onsuccess = () => resolve(rq.result); rq.onerror = () => reject(rq.error); });
const txDone = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

export const newJobId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// run(job, progress)：送出一則，回傳 { status:'ok'|'fail', results, ... }（丟錯＝整個請求失敗）
export function createQueue({ idb = globalThis.indexedDB, onChange = () => {}, now = () => Date.now() } = {}) {
  const jobs = [];
  let run = null, pumping = false, dbp = null;
  const db = () => (dbp = dbp || (idb ? openDb(idb) : Promise.reject(new Error('no idb'))));
  const changed = () => { try { onChange(jobs); } catch { /* 畫面更新失敗不影響送出 */ } };

  async function put(job) {
    try { const d = await db(); const tx = d.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(job); await txDone(tx); }
    catch { /* 存不了就只留在記憶體 */ }
  }
  async function del(id) {
    try { const d = await db(); const tx = d.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(id); await txDone(tx); }
    catch { /* 忽略 */ }
  }

  async function finish(job, out) {
    if (!jobs.includes(job)) return;
    Object.assign(job, out, { progress: '', doneAt: now() });
    delete job.tail;
    if (job.status === 'ok') {
      // 完成：照片與編輯狀態不再需要，清掉並刪除暫存（畫面上留一列「完成」）
      job.payload = null; job.state = null; job.hist = null;
      await del(job.id);
      const oks = jobs.filter((j) => j.status === 'ok').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
      for (const old of oks.slice(OK_KEEP)) jobs.splice(jobs.indexOf(old), 1);
    } else await put(job);
    changed();
  }

  async function pump() {
    if (pumping || !run) return;
    pumping = true;
    try {
      for (let job = jobs.find((j) => j.status === 'wait'); job; job = jobs.find((j) => j.status === 'wait')) {
        job.status = 'run'; job.progress = '送出中'; job.error = '';
        changed(); await put(job);
        let out;
        try { out = await run(job, (text) => { job.progress = text; changed(); }); }
        catch (e) { out = { status: 'fail', error: (e && e.message) || '送出失敗', results: job.okBefore || [] }; }
        if (!jobs.includes(job)) continue;   // 送出途中被移除（不會發生：送出中不能移除）
        if (out && out.tail) {
          // 還有背景收尾（例：等 Threads 結果）：這則維持送出中、先換上目前結果，接著送下一則；收尾完成才算完成（2026-12-04）
          const { tail, ...cur } = out;
          Object.assign(job, cur, { status: 'run', progress: job.progress || '收尾中' });
          changed(); await put(job);
          Promise.resolve(tail).then((fin) => finish(job, fin), (e) => finish(job, { ...cur, status: 'fail', error: (e && e.message) || '送出失敗' }));
          continue;
        }
        await finish(job, out);
      }
    } finally { pumping = false; }
  }

  return {
    list: () => jobs,
    get: (id) => jobs.find((j) => j.id === id) || null,
    counts() {
      const c = { wait: 0, run: 0, ok: 0, fail: 0 };
      for (const j of jobs) c[j.status] = (c[j.status] || 0) + 1;
      c.active = c.wait + c.run;
      return c;
    },
    setRunner(fn) { run = fn; pump(); },
    // 開頁面時讀回：完成的不會在庫裡；失敗超過 1 天的刪掉；立即發布放超過 8 小時的轉成失敗；中斷的（run）當成還沒送（後端用 sendId 擋重複）
    async init() {
      let all = [];
      try { all = await reqDone((await db()).transaction(STORE).objectStore(STORE).getAll()); } catch { all = []; }
      for (const j of all.sort((a, b) => a.at - b.at)) {
        if (j.status === 'fail' && now() - (j.doneAt || j.at) > FAIL_KEEP_MS) { await del(j.id); continue; }
        if (isStale(j, now())) { j.status = 'fail'; j.error = STALE_ERROR; j.doneAt = now(); j.editing = false; await put(j); if (!jobs.some((x) => x.id === j.id)) jobs.push(j); continue; }
        if (j.status === 'run') j.status = 'wait';
        j.editing = false;   // 上次關頁時正在重新編輯：回到一般失敗
        if (j.status === 'ok') { await del(j.id); continue; }
        if (!jobs.some((x) => x.id === j.id)) jobs.push(j);
      }
      changed();
      return jobs.filter((j) => j.status === 'wait').length;
    },
    async add(job) {
      job.status = 'wait'; job.at = job.at || now();
      jobs.push(job); changed();
      await put(job);
      pump();
    },
    // 重新開啟時選「先不送」：還沒送的改成失敗，留在清單（可重新編輯或重送）
    async hold(reason) {
      for (const j of jobs) if (j.status === 'wait') { j.status = 'fail'; j.error = reason; j.doneAt = now(); await put(j); }
      changed();
    },
    resume: () => pump(),
    // 再試一次：patch 由呼叫端給（要重送的粉專、待確認的粉專）
    async retry(id, patch) {
      const j = jobs.find((x) => x.id === id); if (!j || j.status !== 'fail') return;
      Object.assign(j, patch, { status: 'wait', error: '' });
      changed(); await put(j); pump();
    },
    // 重新編輯：那則留在清單（標「編輯中」），送出成功才清掉
    async edit(id, on) {
      const j = jobs.find((x) => x.id === id); if (!j || j.status !== 'fail') return null;
      j.editing = !!on; changed(); await put(j);
      return j;
    },
    // 重新編輯後送出：新內容取代原本那則（同一個 id、同位置），找不到就當新的一則
    async replace(id, job) {
      const i = jobs.findIndex((x) => x.id === id && x.status === 'fail');
      if (i < 0) return this.add(job);
      job.id = id; job.status = 'wait'; job.at = job.at || now();
      jobs[i] = job; changed();
      await put(job);
      pump();
    },
    // 移除（完成、或失敗不要了）／重新編輯（從清單拿走）
    async remove(id) {
      const i = jobs.findIndex((x) => x.id === id);
      if (i < 0 || jobs[i].status === 'run' || jobs[i].status === 'wait') return null;
      const [j] = jobs.splice(i, 1); changed();
      await del(id);
      return j;
    }
  };
}
