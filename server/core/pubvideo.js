// 影片只傳一次（2026-12-05）：有勾 Instagram 的影片，臉書分段上傳時後端順便把每段存一份到 R2，
//   IG 建好容器後用官方 rupload `file_url`（Instagram resumable-uploads 文件）讓 Instagram 自己來抓，瀏覽器不必再傳第二次。
// R2 key：tmp/igv/<tok>/<start 12 位數>，tok＝HMAC(SESSION_SECRET, 'igv:'+uploadId) 前 32 hex（網址猜不到、也推不回 uploadId）
//   分段可能重疊（多粉專 offset 不同時瀏覽器會重送一段），讀的時候依 start 排序、跳過已涵蓋的部分。
// 公開路由 GET／HEAD /pubv/<tok>.mp4：依序串接各段（只用 R2 body＋pipeTo，不經 JS 逐塊處理），支援單一 Range。
// 清除：該影片的 IG 全部結束就刪（dropVideo）；每天 cron 刪超過 1 天的（cleanupVideo）。
export const IGV_MAX = 300 * 1024 * 1024;   // Instagram Reels 上限
export const IGV_KEEP = 86400 * 1000;
export const IGV_MAX_PARTS = 60;   // 段數上限：/pubv 每段一次 R2 讀取，太多段改回瀏覽器分段（避免單次請求子請求過多）
const PREFIX = 'tmp/igv/';
const TOK_RE = /^[0-9a-f]{32}$/;
const PATH_RE = /^\/pubv\/([0-9a-f]{32})\.mp4$/;
const enc = new TextEncoder();

export async function videoToken(env, ref) {
  const k = await crypto.subtle.importKey('raw', enc.encode('igv\u0000' + String(env.SESSION_SECRET || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(String(ref))))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
export const videoUrl = (origin, tok) => String(origin).replace(/\/+$/, '') + '/pubv/' + tok + '.mp4';

// 存一段（失敗由呼叫端吞掉：缺段時 fullVideo 會判斷不完整，IG 改回瀏覽器分段）
export async function keepChunk(env, ref, start, bytes, metrics, max = IGV_MAX) {
  if (!env.FILES || !env.SESSION_SECRET || !bytes || !bytes.length || start + bytes.length > max) return false;
  const tok = await videoToken(env, ref);
  const t0 = Date.now();
  const stored = await env.FILES.put(PREFIX + tok + '/' + String(start).padStart(12, '0'), bytes.body ?? bytes);
  if (metrics) metrics.r2 = Date.now() - t0;
  if (bytes.body && stored?.size !== bytes.length) return false;
  return true;
}

async function parts(env, tok) {
  const out = [];
  let cursor;
  do {
    const l = await env.FILES.list({ prefix: PREFIX + tok + '/', cursor, limit: 1000 });
    for (const o of l.objects) {
      const start = Number(o.key.slice(o.key.lastIndexOf('/') + 1));
      if (Number.isSafeInteger(start) && o.size > 0) out.push({ key: o.key, start, size: o.size });
    }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => a.start - b.start || b.size - a.size);
}
// [from, to) 要讀哪些段的哪一部分；中間有缺回 null
function plan(list, from, to) {
  const out = [];
  let cur = from;
  for (const p of list) {
    if (cur >= to) break;
    const end = p.start + p.size;
    if (end <= cur) continue;
    if (p.start > cur) return null;   // 缺段
    const length = Math.min(end, to) - cur;
    out.push({ key: p.key, offset: cur - p.start, length });
    cur += length;
  }
  return cur >= to ? out : null;
}
// 整支影片都在 R2 嗎？是就回 { tok }（size＝影片大小）
export async function fullVideo(env, ref, size, max = IGV_MAX) {
  if (!env.FILES || !env.SESSION_SECRET || !(size > 0) || size > max) return null;
  const tok = await videoToken(env, ref);
  const list = await parts(env, tok);
  const total = list.reduce((m, p) => Math.max(m, p.start + p.size), 0);
  const pl = total === size ? plan(list, 0, size) : null;
  return pl && pl.length <= IGV_MAX_PARTS ? { tok } : null;
}

// 固定長度的通道（Workers：FixedLengthStream 送出 Content-Length；Node 測試：普通 TransformStream）
function channel(len) {
  if (typeof globalThis.FixedLengthStream === 'function') return new globalThis.FixedLengthStream(len);
  return new TransformStream();
}
export async function handlePubVideo(request, env, path) {
  const m = PATH_RE.exec(path);
  if (!m) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
  if (!env.FILES || !TOK_RE.test(m[1])) return new Response('not found', { status: 404 });
  const list = await parts(env, m[1]);
  const size = list.reduce((mx, p) => Math.max(mx, p.start + p.size), 0);
  if (!size || !plan(list, 0, size)) return new Response('not found', { status: 404 });
  let from = 0, to = size, status = 200;
  const rg = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (rg && (rg[1] || rg[2])) {
    if (rg[1]) { from = Number(rg[1]); to = rg[2] ? Math.min(size, Number(rg[2]) + 1) : size; }
    else { from = Math.max(0, size - Number(rg[2])); to = size; }
    if (!(from < to)) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    status = 206;
  }
  const headers = { 'content-type': 'video/mp4', 'content-length': String(to - from), 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
  if (status === 206) headers['content-range'] = `bytes ${from}-${to - 1}/${size}`;
  if (request.method === 'HEAD') return new Response(null, { status, headers });
  const pieces = plan(list, from, to);
  const ch = channel(to - from);
  // 依序把每段接到同一個通道（pipeTo 是內建串流，不吃 CPU）；任何一段讀不到就中止，對方會收到不完整的回應
  (async () => {
    try {
      for (const p of pieces) {
        const obj = await env.FILES.get(p.key, { range: { offset: p.offset, length: p.length } });
        if (!obj) throw new Error('暫存影片缺段');
        await obj.body.pipeTo(ch.writable, { preventClose: true });
      }
      await ch.writable.close();
    } catch (e) { try { await ch.writable.abort(e); } catch { /* 已結束 */ } }
  })();
  return new Response(ch.readable, { status, headers });
}

// Threads 影片發布還要用時先保留（R2 標記；每日 cron 照樣清超過一天的）
const HOLD = 'tmp/hold/';
export async function holdVideo(env, ref, key) { await env.FILES.put(HOLD + (await videoToken(env, ref)) + '/' + key, new Uint8Array(1)); }
export async function releaseVideo(env, ref, key) { if (env.FILES) await env.FILES.delete(HOLD + (await videoToken(env, ref)) + '/' + key); }
export async function dropVideo(env, ref) {
  if (!env.FILES || !env.SESSION_SECRET) return;
  const tok = await videoToken(env, ref);
  if ((await env.FILES.list({ prefix: HOLD + tok + '/', limit: 1 })).objects.length) return;
  const list = await parts(env, tok);
  if (list.length) await env.FILES.delete(list.map((p) => p.key));
}
export async function cleanupVideo(env, now) {
  if (!env.FILES) return;
  for (const prefix of [PREFIX, HOLD]) await cleanupPrefix(env, now, prefix);
}
async function cleanupPrefix(env, now, prefix) {
  let cursor;
  do {
    const l = await env.FILES.list({ prefix, cursor, limit: 500 });
    const old = l.objects.filter((o) => now - new Date(o.uploaded).getTime() > IGV_KEEP).map((o) => o.key);
    if (old.length) await env.FILES.delete(old);
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
}
