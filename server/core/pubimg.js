// 公開暫存圖片（2026-12-04）：Threads／IG 只收「公開網址」的圖片，後端把圖暫存在 R2 讓平台來抓。
// R2 key：tmp/pub/<32 hex>.<jpg|png>；公開路由 GET /pub/<名>（嚴格正則，讀不到其他 R2 內容），不需登入、不擋爬蟲（Meta 用 cURL 抓）。
// 發布完成後呼叫 dropPublic 刪掉；每天 cron 刪超過 32 天的（cleanupPublic）。
const NAME_RE = /^\/pub\/([0-9a-f]{32}\.(?:jpg|png))$/;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export const PUB_MAX = 8 * 1024 * 1024;
export const PUB_KEEP = 32 * 86400 * 1000;   // 要撐過最長排程（30 天）：Threads 到點前 3 分鐘才來抓圖

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

// origin：Worker 自己的網址（new URL(request.url).origin），存進排程工作的 payload，到點才用得到
export async function putPublic(env, bytes, type, origin) {
  if (!env.FILES) throw new Error('R2（FILES）未綁定');
  const ext = TYPES[type];
  if (!ext) throw new Error('只支援 JPG／PNG');
  const size = bytes.byteLength ?? bytes.size;
  if (!size || size > PUB_MAX) throw new Error('圖片超過 8MB');
  const name = hex(16) + '.' + ext;
  await env.FILES.put('tmp/pub/' + name, bytes, { httpMetadata: { contentType: type } });
  return { name, url: String(origin).replace(/\/+$/, '') + '/pub/' + name };
}
export async function dropPublic(env, name) {
  if (env.FILES && /^[0-9a-f]{32}\.(?:jpg|png)$/.test(String(name))) await env.FILES.delete('tmp/pub/' + name);
}
export async function handlePublic(request, env, path) {
  const m = NAME_RE.exec(path);
  if (!m) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
  const obj = env.FILES ? await env.FILES.get('tmp/pub/' + m[1]) : null;
  if (!obj) return new Response('not found', { status: 404 });
  const headers = { 'content-type': m[1].endsWith('.png') ? 'image/png' : 'image/jpeg', 'content-length': String(obj.size), 'cache-control': 'public, max-age=86400', 'x-robots-tag': 'noindex' };
  return new Response(request.method === 'HEAD' ? null : obj.body, { headers });
}
export async function cleanupPublic(env, now) {
  if (!env.FILES) return;
  let cursor;
  do {
    const l = await env.FILES.list({ prefix: 'tmp/pub/', cursor, limit: 500 });
    const old = l.objects.filter((o) => now - new Date(o.uploaded).getTime() > PUB_KEEP).map((o) => o.key);
    if (old.length) await env.FILES.delete(old);
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
}
