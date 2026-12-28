// 工作手冊的教學截圖（Phase 5）。檔案放 R2 的 handbook/<id>（不走 /assets/*：那邊只驗「是員工」，不分權限組）。
//   每個 id 一上傳就固定不變（換圖＝新的 id），所以舊版本引用得到原圖；目前不提供刪除。
//   讀取逐次驗權限：編輯／審核者看得到全部；讀者只看得到目前發布內容引用的圖。回應 no-store，不留快取。
import { ok, fail, readBody, corsHeaders } from './http.js';
import { bearer } from './auth.js';
import { ensureOnce } from './once.js';
import { sniffType } from './assets.js';
import { current, imagesOf } from './handbook.js';

const SQL = "CREATE TABLE IF NOT EXISTS hb_images (id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, at INTEGER NOT NULL)";
const MAX_IMAGE = 5 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];   // 不收 SVG（可夾腳本）
export const ensureImages = (env) => ensureOnce(env.DB, SQL);

export async function imageExists(env, id) {
  await ensureImages(env);
  return !!(await env.DB.prepare('SELECT id FROM hb_images WHERE id = ?').bind(id).first());
}

export async function uploadImage(request, env, name) {
  await ensureImages(env);
  const bytes = await readBody(request, MAX_IMAGE);
  if (!bytes) return fail(request, env, 'too_large', '圖片超過 5 MB。');
  const type = bytes.length ? sniffType(bytes) : null;
  if (!TYPES.includes(type)) return fail(request, env, 'bad_request', '只接受 PNG、JPEG、WebP。');
  const sp = new URL(request.url).searchParams;
  const dim = (k) => { const n = Number(sp.get(k)); return Number.isInteger(n) && n > 0 && n <= 20000 ? n : 0; };
  const id = crypto.randomUUID().replace(/-/g, '');
  await env.FILES.put('handbook/' + id, bytes, { httpMetadata: { contentType: type } });
  await env.DB.prepare('INSERT INTO hb_images (id, type, size, w, h, name, author, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, type, bytes.length, dim('w'), dim('h'), String(sp.get('name') || '').slice(0, 80), name, Date.now()).run();
  return ok(request, env, { id });
}

// 素材清單；articles＝[{ title, article }]（發布版＋草稿），用來列出每張圖用在哪
export async function listImages(env, articles) {
  await ensureImages(env);
  const used = new Map();
  for (const a of articles) for (const ref of imagesOf(a)) (used.get(ref) || used.set(ref, new Set()).get(ref)).add(a.title);
  const rows = (await env.DB.prepare('SELECT id, type, size, w, h, name, author, at FROM hb_images ORDER BY at DESC LIMIT 200').all()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, w: r.w, h: r.h, size: r.size, by: r.author, at: r.at, used: [...(used.get('img:' + r.id) || [])] }));
}

export async function handleHandbookImage(request, env, path) {
  const m = /^\/handbook\/image\/([a-z0-9]{8,40})$/.exec(path);
  if (!m || request.method !== 'GET') return null;
  const t = await bearer(request, env, 'company');
  if (!t || !t.staff) return fail(request, env, 'unauthorized');
  if (t.staff.self) return fail(request, env, 'fb_self_pending');
  const has = (p) => t.staff.perms.includes(p);
  const editor = has('hb_edit') || has('hb_publish');
  if (!editor && !has('hb_read')) return fail(request, env, 'fb_no_perm');
  if (!editor) {
    const cur = await current(env);
    const open = !cur.demo && cur.data.articles.some((a) => a.pub === '已發布' && imagesOf(a).includes('img:' + m[1]));
    if (!open) return fail(request, env, 'not_found');
  }
  await ensureImages(env);
  const row = await env.DB.prepare('SELECT type FROM hb_images WHERE id = ?').bind(m[1]).first();
  const obj = row && await env.FILES.get('handbook/' + m[1]);
  if (!obj) return fail(request, env, 'not_found');
  return new Response(obj.body, { headers: {
    'content-type': row.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox", Vary: 'Origin, Authorization', ...corsHeaders(request, env),
  } });
}
