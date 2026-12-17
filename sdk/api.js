// 後端呼叫：自動帶公司憑證（localStorage['tbx.company'] = { token, exp(秒) }；測試後端用 'tbx.company.dev'）。
import { API_BASE, API_ENV } from '../shell/config.js';

export const companyKey = (env) => (env === 'dev' ? 'tbx.company.dev' : 'tbx.company');
export const COMPANY_KEY = companyKey(API_ENV);

export function readCompany(storage, nowMs = Date.now()) {
  try {
    const v = JSON.parse(storage.getItem(COMPANY_KEY));
    if (v && typeof v.token === 'string' && typeof v.exp === 'number' && v.exp * 1000 > nowMs) return v;
  } catch { /* 沒有憑證 */ }
  return null;
}

// ===== 統一錯誤分類（每個 reject 的錯誤都帶 kind；既有 code／message／detail 不變）=====
//   network       連不上（fetch 丟錯；沿用原本的 TypeError，沒有 code）
//   timeout       呼叫端設了 timeout 而逾時（code: 'timeout'）
//   auth          401／403，或後端 code 為 unauthorized／forbidden
//   rate_limit    429，或後端 code 為 rate_limited／rate_limit
//   http_4xx      其他後端明確拒絕（含 HTTP 200 但 ok:false）＝確定沒執行
//   http_5xx      5xx（含閘道回 HTML 讀不出 JSON，此時 code 仍是 bad_response）
//   unknown_state 寫入類（非 GET）遇到 network／timeout／http_5xx：請求可能已送達，不能當成失敗重送；
//                 原本的分類在 e.cause（'network'|'timeout'|'http_5xx'）
//   unknown       其他無法分類的錯誤
export const ERROR_KINDS = ['network', 'timeout', 'http_4xx', 'http_5xx', 'auth', 'rate_limit', 'unknown_state', 'unknown'];

export function classifyError({ status, code, network = false, timeout = false } = {}) {
  if (timeout) return 'timeout';
  if (network) return 'network';
  if (status === 401 || status === 403 || code === 'unauthorized' || code === 'forbidden') return 'auth';
  if (status === 429 || code === 'rate_limited' || code === 'rate_limit') return 'rate_limit';
  if (status >= 500) return 'http_5xx';
  if (status >= 200) return 'http_4xx';
  return 'unknown';
}

// 「結果不明、可能已經執行」：連不上、逾時、5xx、回應讀不出來、沒有錯誤碼（舊判斷）。
//   fb_sends（發文／Threads）用這個決定要顯示「待確認」而不是「失敗」，不可自動重送。
export function isUnknownState(e) {
  if (!e || !e.code) return true;
  if (e.kind === 'unknown_state' || e.kind === 'timeout' || e.kind === 'network') return true;
  return e.code === 'bad_response' || /^http_5/.test(e.code);
}

const RETRYABLE_KINDS = new Set(['network', 'timeout', 'http_5xx', 'rate_limit']);
const isGet = (method) => String(method).toUpperCase() === 'GET';
const stripQuery = (path) => String(path).split('?')[0];   // 遙測不帶 query（可能有文章網址）
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function annotate(err, kind, meta) {
  const e = err && typeof err === 'object' ? err : new Error(String(err));
  e.kind = kind;
  if (meta.cause) e.cause = meta.cause;
  if (meta.status !== undefined) e.status = meta.status;
  e.attempts = meta.attempts;
  return e;
}

// fetchFn、storage、now 可注入，方便 Node 測試。
//   timeoutMs：預設逾時（毫秒，預設不設）；retry：GET 預設重試次數（預設 1，0 關閉）；retryDelayMs：重試間隔（預設 400）
//   telemetry：(event) => void 可選 hook；logger：預設 console（只記失敗與重試，不含 token／query）；log:false 關閉
export function createApi({
  fetchFn = (...a) => globalThis.fetch(...a), storage = globalThis.localStorage, base = API_BASE, now = Date.now,
  timeoutMs = 0, retry = 1, retryDelayMs = 400, sleep = defaultSleep, telemetry = null, logger = globalThis.console, log = true,
} = {}) {
  const emit = (event) => {
    if (log && logger && typeof logger.warn === 'function') { try { logger.warn('[tbx.api]', event); } catch { /* 靜默 */ } }
    const hook = telemetry || globalThis.__tbxApiTelemetry;
    if (typeof hook === 'function') { try { hook(event); } catch { /* hook 出錯不影響呼叫 */ } }
  };

  // 單次請求（含逾時）。失敗時丟出已分類的錯誤；寫入類的不確定結果升級為 unknown_state。
  async function attempt(path, { method, body, raw, binary, timeout }, cred, requestedAt) {
    const headers = {};
    if (cred) headers.Authorization = `Bearer ${cred.token}`;
    const init = { method, headers };
    if (body !== undefined) {
      // raw 或 FormData（multipart，瀏覽器自己帶 boundary）原樣送出
      if (raw || binary || (typeof FormData !== 'undefined' && body instanceof FormData)) init.body = body;
      else { headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    }
    const write = !isGet(method);
    const uncertain = (e, cause, status) => annotate(e, write ? 'unknown_state' : cause, { cause: write ? cause : undefined, status });

    let timer = null;
    let timedOut = false;
    let timeoutErr = null;
    const ctrl = timeout > 0 && typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) init.signal = ctrl.signal;
    const timeoutP = timeout > 0 ? new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        timeoutErr = Object.assign(new Error(`逾時（${Math.round(timeout / 1000)} 秒沒有回應）`), { name: 'TimeoutError', code: 'timeout' });
        try { ctrl && ctrl.abort(); } catch { /* 靜默 */ }
        reject(timeoutErr);
      }, timeout);
    }) : null;
    const guard = (p) => (timeoutP ? Promise.race([p, timeoutP]) : p);
    try {
      let res;
      try { res = await guard(fetchFn(base + path, init)); }
      catch (e) {
        if (timedOut) throw uncertain(timeoutErr, 'timeout');
        throw uncertain(e, 'network');   // 沒有 code 的 TypeError 原樣保留，舊的「無錯誤碼＝結果不明」判斷仍成立
      }
      if (raw) {
        if (!res.ok) {
          const code = `http_${res.status}`;
          const kind = classifyError({ status: res.status, code });
          throw annotate(Object.assign(new Error(`HTTP ${res.status}`), { code }), kind === 'http_5xx' && write ? 'unknown_state' : kind, { cause: kind === 'http_5xx' && write ? kind : undefined, status: res.status });
        }
        return res;
      }
      let j;
      try { j = await guard(res.json()); }
      catch (e) {
        if (timedOut) throw uncertain(timeoutErr, 'timeout', res.status);
        // 伺服器回應不是 JSON（閘道錯誤頁等）：4xx 當明確拒絕，其餘視為結果不明
        const kind = res.status >= 400 && res.status < 500 ? classifyError({ status: res.status }) : null;
        const err = Object.assign(new Error('伺服器回應格式不對'), { code: 'bad_response' });
        throw kind ? annotate(err, kind, { status: res.status }) : uncertain(err, 'http_5xx', res.status);
      }
      if (!j || !j.ok) {
        const code = j?.code || `http_${res.status}`;
        const kind = classifyError({ status: res.status, code });
        const unsure = kind === 'http_5xx' && write;
        throw annotate(Object.assign(new Error(j?.error || '呼叫失敗'), { code, detail: j?.detail }), unsure ? 'unknown_state' : kind, { cause: unsure ? kind : undefined, status: res.status });
      }
      if (cred && typeof j.data?.renew?.token === 'string') {
        const current = readCompany(storage, requestedAt);
        if (current?.token === cred.token) {
          try { storage.setItem(COMPANY_KEY, JSON.stringify({ ...current, token: j.data.renew.token, exp: j.data.renew.exp })); } catch { /* 靜默 */ }
        }
      }
      return j.data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function run(path, { method = 'GET', body, raw = false, binary = false, timeout = timeoutMs, retry: retries, idempotent = false } = {}) {
    const requestedAt = now();
    const cred = readCompany(storage, requestedAt);
    const canRetry = isGet(method) || idempotent === true;
    const max = canRetry ? Math.max(0, Number.isFinite(retries) ? retries : (isGet(method) ? retry : 0)) : 0;
    const startedAt = now();
    for (let n = 1; ; n++) {
      try {
        return await attempt(path, { method, body, raw, binary, timeout }, cred, requestedAt);
      } catch (e) {
        const basis = e && e.kind === 'unknown_state' ? e.cause : e && e.kind;
        const event = { type: 'api_error', method, path: stripQuery(path), kind: e && e.kind, cause: e && e.cause, code: e && e.code, status: e && e.status, attempt: n, ms: now() - startedAt };
        if (n <= max && RETRYABLE_KINDS.has(basis)) {
          emit({ ...event, type: 'api_retry' });
          await sleep(retryDelayMs * n);
          continue;
        }
        if (e && typeof e === 'object') e.attempts = n;
        emit(event);
        throw e;
      }
    }
  }

  // 進行中的 GET 合併：同一個路徑、同一組憑證、同時發出的 GET 只送一次（多個元件開頁時各自讀 /fb/me 之類）。
  //   只合併「正在進行」的請求，結果不留存（結束就刪），所以不會讀到過期資料；後面的呼叫拿到的是複本，免得某個呼叫端改動結果影響別人。
  //   raw／binary／帶 body 的不合併。
  const inflight = new Map();
  const clone = (v) => (v !== null && typeof v === 'object' && typeof structuredClone === 'function' ? structuredClone(v) : v);

  return {
    isUnknownState,   // 讓只拿得到 tb 的工具也能判斷「結果不明」
    // binary：body（Blob／ArrayBuffer）原樣送出，回應照常解析 JSON
    // timeout：此次呼叫的逾時毫秒（預設沿用 createApi 的 timeoutMs，未設就不逾時）
    // retry：重試次數。GET 預設 1 次（只重試 network／timeout／5xx／429）；寫入類預設 0，
    //        只有明確帶 idempotent: true（後端有 sendId 之類去重）才允許重試，否則 retry 會被忽略
    call(path, opts = {}) {
      const { method = 'GET', body, raw = false, binary = false } = opts;
      if (!isGet(method) || body !== undefined || raw || binary) return run(path, opts);
      const key = [path, readCompany(storage, now())?.token || '', opts.timeout ?? '', opts.retry ?? ''].join('\n');
      const pending = inflight.get(key);
      if (pending) return pending.then(clone);   // 每個呼叫端都拿自己的複本（含第一個），互相改動不影響
      const p = run(path, opts);
      inflight.set(key, p);
      const done = () => { if (inflight.get(key) === p) inflight.delete(key); };
      p.then(done, done);
      return p.then(clone);
    },
  };
}
