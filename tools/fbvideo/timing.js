// 上傳計時（找出慢在哪一段）：每段記「前端量到的總時間」與後端回的 ms（read＝讀完這段、fwd＝轉給臉書）
//   傳到伺服器 ≈ 總時間 − fwd（含網路來回與讀資料，估算）；串流時兩段同時進行，只記總時間
//   舊後端沒有 ms → 只有總時間與平均速度
export const newTiming = (now = Date.now()) => ({ t0: now, t1: 0, bytes: 0, up: 0, fb: 0, n: 0, retry: 0, split: false, stream: false });

// 一段傳完：bytes＝這段大小、total＝前端量到的毫秒、ms＝後端回的 { read, fwd, stream }、retries＝這段重試次數
export function addChunk(t, { bytes, total, ms, retries = 0, now = Date.now() }) {
  t.bytes += bytes; t.n++; t.retry += retries; t.t1 = now;
  // R2 串流的寫入與上傳重疊，即使尾段有分項也只能顯示整支總耗時。
  if (ms?.r2Stream) t.r2Stream = true;
  if (ms?.direct) t.direct = true;
  if (Number.isFinite(ms?.r2)) t.r2 = true;
  const fwd = Number(ms?.fwd);
  if (Number.isFinite(fwd) && fwd >= 0) {
    if (ms.stream) { t.stream = true; t.fb += total; }
    else { t.split = true; t.fb += Math.min(fwd, total); t.up += Math.max(0, total - fwd); }
  }
  return t;
}

export function dur(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return s + ' 秒';
  return Math.floor(s / 60) + ' 分 ' + String(s % 60).padStart(2, '0') + ' 秒';
}
export function speed(bytes, ms) {
  if (!(ms > 0)) return '';
  const v = bytes / 1048576 / (ms / 1000);
  if (v < 0.1) return Math.round(v * 1024) + ' KB/秒';
  return v.toFixed(v < 1 ? 2 : 1) + ' MB/秒';
}

// 依成功回應辨識整支影片曾用的模式。R2 尾段走緩衝，不覆蓋前段的串流標示。
export function uploadMode(t) {
  if (t?.direct) return '平行上傳';
  if (t?.r2Stream) return 'R2 串流';
  if (t?.stream) return 'FB 串流';
  if (t?.r2) return 'R2 緩衝';
  return t?.split ? '一般緩衝' : '';
}

// 一行文字：done＝已傳完（「上傳耗時」）否則「已花」
export function timingText(t, { done = false, now = Date.now() } = {}) {
  if (!t || !t.n) return '';
  const total = (done ? t.t1 : now) - t.t0;
  const parts = [uploadMode(t), (done ? '上傳耗時 ' : '已花 ') + dur(total)].filter(Boolean);
  const sp = speed(t.bytes, (t.t1 || now) - t.t0);
  if (sp) parts.push('平均 ' + sp);
  const tail = `（${t.n} 段${t.retry ? `，重試 ${t.retry} 次` : ''}）`;
  if (t.r2Stream || t.stream || t.r2) parts[parts.length - 1] += tail;
  else if (t.split) parts.push(`傳到伺服器 ${dur(t.up)}｜轉給臉書 ${dur(t.fb)}` + tail);
  else parts[parts.length - 1] += tail;
  return parts.join('．');
}

// 單段上傳逾時（毫秒）：90 秒＋以 128KB/s 傳完這段的時間；最後一段後端還要讓臉書／IG 取片並發布，再加 10 分鐘
export const chunkTimeout = (bytes, last) => 90000 + Math.ceil(bytes / 128) + (last ? 600000 : 0);
