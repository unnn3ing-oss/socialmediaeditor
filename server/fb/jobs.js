// 共用排程工作（2026-12-04，IG 影片／Threads 發文用）：平台沒有原生排程，到點由 Durable Object 執行。
// 借用 FbCommentTimer（不加 migration），實例名 'job:<id>'，資料存 storage key 'job'，與留言計時器的 'rec' 互不相干。
//
// 用法：
//   registerJob('threads', { async run(env, job) { ... } })
//     job＝{ id, kind, at（秒）, payload, state（handler 自己存的進度）, tries, status, result, error }
//     run 回傳：{ done: true, result }｜{ fail: '原因' }｜{ wait: 秒數 }（state 可直接改 job.state，會一起存）
//     run 第三個參數 { canceled() }：發布這類收不回的呼叫前先問一次，已取消就回 { wait } 不要發
//   await armJob(env, id, { kind, at, payload })   // at＝秒；立即發布給現在時間
//   await cancelJob(env, id) / await jobStatus(env, id)
//   await jobDetail(env, id)（含 payload，只給後端用） / await editJob(env, id, { cancel: true } 或 { pubAt, at })
// 結束（done／failed／canceled）後 14 天自動清除。payload 請控制在 100KB 內（DO 單一值上限 128KiB）。
const handlers = new Map();
export function registerJob(kind, handler) { handlers.set(kind, handler); }

export const JOB_PURGE = 14 * 86400 * 1000;
export const JOB_MAX_TRIES = 200;           // 防止 handler 一直 wait 造成無限迴圈
const ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

async function callJob(env, id, action, body) {
  if (!env.FB_TIMER) throw new Error('FB_TIMER 未綁定');
  if (!ID_RE.test(String(id))) throw new Error('工作 ID 不正確');
  const stub = env.FB_TIMER.get(env.FB_TIMER.idFromName('job:' + id));
  const r = await stub.fetch('https://timer/job-' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const d = await r.json();
  if (action === 'arm' && (!d || !d.ok)) throw new Error((d && d.error) || '排程工作沒有被接受');
  return d;
}
export const armJob = (env, id, { kind, at, payload }) => callJob(env, id, 'arm', { id: String(id), kind, at, payload });
export const cancelJob = (env, id) => callJob(env, id, 'cancel');
export const jobStatus = (env, id) => callJob(env, id, 'status');
export const jobDetail = (env, id) => callJob(env, id, 'detail');
export const editJob = (env, id, change) => callJob(env, id, 'edit', change);
// 使用者改時間／取消：發布前這麼多秒起不接受，避免「畫面說成功、其實已經發出去」
export const EDIT_LOCK = 10;

const publicView = (j) => j ? { ok: true, id: j.id, kind: j.kind, at: j.at, status: j.status, tries: j.tries,
  ...(j.kind === 'threads' ? { publishAt: j.payload?.pubAt ?? null } : {}),
  ...(j.kind === 'ig' ? { container: j.payload?.container, publishAt: j.payload?.at ?? null } : {}),
  ...(j.result ? { result: j.result } : {}), ...(j.error ? { error: j.error } : {}) } : { ok: true, status: 'none' };
const ended = (j) => j.status === 'done' || j.status === 'failed' || j.status === 'canceled';

// 由 FbCommentTimer.fetch 呼叫（action 以 'job-' 開頭）
export async function jobFetch(state, action, body) {
  const s = state.storage;
  const job = await s.get('job');
  if (action === 'job-arm') {
    const at = Number(body.at);
    if (!handlers.has(body.kind) || !Number.isInteger(at) || !body.id) return Response.json({ ok: false, error: '資料不完整' });
    if (job?.kind === 'ig' && body.kind === 'ig' && body.payload?.container && job.payload?.container === body.payload.container
        && (!ended(job) || job.status === 'done')) {
      return Response.json({ ...publicView(job), alreadyArmed: true });
    }
    if (job && !ended(job)) return Response.json({ ok: false, error: '已有同名工作在排程中' });
    const j = { id: String(body.id), kind: body.kind, at, payload: body.payload ?? null, state: {}, tries: 0, status: 'pending', gen: crypto.randomUUID() };
    await s.put('job', j);
    await s.setAlarm(Math.max(Date.now(), at * 1000));
    return Response.json({ ok: true });
  }
  if (action === 'job-cancel') {
    if (job && !ended(job)) { job.status = 'canceled'; await s.put('job', job); await s.setAlarm(Date.now() + JOB_PURGE); }
    return Response.json({ ok: true });
  }
  if (action === 'job-status') return Response.json(publicView(job));
  if (action === 'job-detail') return Response.json(job ? { ok: true, status: job.status, payload: job.payload } : { ok: true, status: 'none' });
  if (action === 'job-edit') {
    if (!job || ended(job)) return Response.json({ ok: false, error: '這則排程已經發布、刪除或不存在' });
    // IG 影片的發布時間在 payload.at（job.at 是開始輪詢的時間）
    const ig = job.kind === 'ig';
    const publishAt = ig ? job.payload?.at ?? job.at : job.payload?.pubAt ?? job.at;
    if (Date.now() >= publishAt * 1000 - EDIT_LOCK * 1000) return Response.json({ ok: false, error: '已到發布時間，不能再改' });
    if (body.cancel) { job.status = 'canceled'; await s.put('job', job); await s.setAlarm(Date.now() + JOB_PURGE); }
    else {
      // 換新世代：正在跑的那一輪不能發布、收尾也不覆蓋
      Object.assign(job, { at: Number(body.at), payload: { ...job.payload, [ig ? 'at' : 'pubAt']: Number(body.pubAt) }, state: {}, tries: 0, status: 'pending', gen: crypto.randomUUID() });
      delete job.error;
      await s.put('job', job);
      await s.setAlarm(Math.max(Date.now(), job.at * 1000));
    }
    return Response.json({ ok: true });
  }
  return Response.json({ ok: false, error: '不支援的動作' });
}

// 由 FbCommentTimer.alarm 呼叫（storage 有 'job' 時）
export async function jobAlarm(state, env, job) {
  const s = state.storage;
  if (ended(job)) { await s.deleteAlarm(); await s.deleteAll(); return; }   // 清除時間到
  const h = handlers.get(job.kind);
  job.tries = (job.tries || 0) + 1;
  // 執行期間（等臉書／Threads 回應時）其他請求照樣進得來：可能被取消，或取消後用同一 ID 重排
  const replaced = (cur) => !cur || cur.gen !== job.gen;
  const ctx = { canceled: async () => { const cur = await s.get('job'); return replaced(cur) || cur.status === 'canceled'; } };
  let out;
  try { out = h ? await h.run(env, job, ctx) : { fail: '不支援的工作類型' }; }
  catch (e) { out = { wait: 60, error: String((e && e.message) || e).slice(0, 300) }; }
  const cur = await s.get('job');
  if (replaced(cur) || (cur.status === 'canceled' && !out?.done)) return;   // 不蓋掉取消或新工作；已經發布完成的照實記 done
  if (out && out.done) { job.status = 'done'; job.result = out.result ?? null; delete job.error; }
  else if (out && out.fail) { job.status = 'failed'; job.error = String(out.fail).slice(0, 300); }
  else if (job.tries >= JOB_MAX_TRIES) { job.status = 'failed'; job.error = (out && out.error) || '嘗試次數過多'; }
  else { job.status = 'running'; if (out && out.error) job.error = out.error; }
  await s.put('job', job);
  if (ended(job)) {
    if (h && typeof h.ended === 'function') { try { await h.ended(env, job); } catch { /* 收尾失敗不影響 */ } }
    await s.setAlarm(Date.now() + JOB_PURGE);
  } else await s.setAlarm(Date.now() + Math.max(1, Number(out && out.wait) || 60) * 1000);   // 最短 1 秒（Threads 排程等到設定時間要準）
}
