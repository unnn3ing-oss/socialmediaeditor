// 工作手冊匯出與受限備份（Phase 6）。由 handbook-admin.js 轉進來，身分與權限每個請求重查。
//   一般匯出：要 hb_publish；只給已發布版本的內容（指定 v 就鎖那一版），停用的做法要 old=1 才帶。
//   JSON 備份：只給系統管理者；含全部版本、草稿、素材清單與雜湊，不含個人閱讀紀錄、帳號與密鑰。圖片檔另外取。
//   還原：只給系統管理者，且只能還原到「空的」手冊（沒有任何版本與草稿），永遠不覆蓋。先放圖片，再寫內容。
import { ok, fail, readBody } from './http.js';
import { sniffType } from './assets.js';
import { current, validContent, imagesOf } from './handbook.js';
import { ensureImages } from './handbook-images.js';

const FORMAT = 'tbx-handbook-backup';
const MAX_BACKUP = 20 * 1024 * 1024, MAX_IMAGE = 5 * 1024 * 1024;
const IMG_ID = /^[a-z0-9]{8,40}$/;
const IMG_COLS = 'id, type, size, w, h, name, author, at';

const all = async (env, sql) => (await env.DB.prepare(sql).all()).results;
const sha256 = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
const stopped = (a) => a.work === '已停用' || a.work === '已取代';

async function exportData(env, sp) {
  const want = sp.get('v');
  const row = want
    ? await env.DB.prepare('SELECT v, at, data FROM hb_versions WHERE v = ?').bind(Number(want)).first()
    : await env.DB.prepare('SELECT v, at, data FROM hb_versions ORDER BY v DESC LIMIT 1').first();
  if (!row) return want ? 'not_found' : { version: 0, at: 0, cats: [], rules: {}, articles: [] };
  const data = JSON.parse(row.data);
  const old = sp.get('old') === '1';
  const cat = sp.get('cat');
  const ids = sp.get('ids') ? new Set(sp.get('ids').split(',')) : null;
  const order = data.cats.flatMap((c) => c.items.map((i) => c.name + '/' + i));
  const rank = (a) => { const n = order.indexOf(a.cat + '/' + a.nav); return n < 0 ? order.length + data.cats.findIndex((c) => c.name === a.cat) : n; };
  const articles = data.articles
    .filter((a) => a.pub === '已發布' && (old || !stopped(a)) && (!cat || a.cat === cat) && (!ids || ids.has(a.id)))
    .map((a) => ({ ...a, blocks: old ? a.blocks : a.blocks.filter((b) => !b.off) }))
    .sort((x, y) => rank(x) - rank(y));
  const rules = Object.fromEntries(articles.flatMap((a) => a.blocks).filter((b) => b.rule).map((b) => [b.rule, data.rules[b.rule]]));
  return { version: row.v, at: row.at, cats: data.cats, rules, articles };
}

async function backup(env) {
  await ensureImages(env);
  const images = [];
  for (const r of await all(env, `SELECT ${IMG_COLS} FROM hb_images ORDER BY id`)) {
    const obj = await env.FILES.get('handbook/' + r.id);
    images.push({ ...r, sha256: obj ? await sha256(await obj.arrayBuffer()) : '' });
  }
  return {
    format: FORMAT, v: 1, exportedAt: Date.now(),
    versions: (await all(env, 'SELECT v, base, author, reviewer, at, note, data FROM hb_versions ORDER BY v')).map((r) => ({ ...r, data: JSON.parse(r.data) })),
    drafts: (await all(env, 'SELECT id, rev, data, updated FROM hb_drafts ORDER BY id')).map((r) => ({ ...r, data: JSON.parse(r.data) })),
    images,
  };
}

const isEmpty = async (env) => !(await env.DB.prepare('SELECT v FROM hb_versions LIMIT 1').first()) && !(await env.DB.prepare('SELECT id FROM hb_drafts LIMIT 1').first());

async function restoreImage(request, env, sp) {
  await ensureImages(env);
  if (!(await isEmpty(env))) return fail(request, env, 'hb_not_empty');
  const id = sp.get('id') || '';
  const bytes = await readBody(request, MAX_IMAGE);
  if (!bytes) return fail(request, env, 'too_large', '圖片超過 5 MB。');
  const type = bytes.length ? sniffType(bytes) : null;
  if (!IMG_ID.test(id) || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) return fail(request, env, 'bad_request', '圖片格式不對。');
  if (sp.get('sha256') !== await sha256(bytes)) return fail(request, env, 'bad_request', '圖片和備份清單的雜湊不一致，檔案可能損壞。');
  await env.FILES.put('handbook/' + id, bytes, { httpMetadata: { contentType: type } });
  // 其餘欄位等 restore-backup 依清單補上
  await env.DB.prepare('INSERT OR REPLACE INTO hb_images (id, type, size, author, at) VALUES (?, ?, ?, ?, ?)').bind(id, type, bytes.length, '', 0).run();
  return ok(request, env, { id });
}

const int = Number.isInteger;
const text = (v) => typeof v === 'string';
// 回錯誤說明；沒問題回空字串
async function checkBackup(env, b) {
  if (!b || b.format !== FORMAT || b.v !== 1 || ![b.versions, b.drafts, b.images].every(Array.isArray)) return '這不是工作手冊的備份檔。';
  const have = new Set((await all(env, 'SELECT id FROM hb_images')).map((r) => r.id));
  for (const i of b.images) {
    if (!i || !IMG_ID.test(i.id) || !['type', 'name', 'author'].every((k) => text(i[k])) || !['size', 'w', 'h', 'at'].every((k) => int(i[k]))) return '素材清單格式不對。';
    if (!have.has(i.id)) return '還有圖片沒放回去。';
  }
  const listed = new Set(b.images.map((i) => 'img:' + i.id));
  const resolved = (a) => imagesOf(a).every((ref) => !ref.startsWith('img:') || listed.has(ref));
  const seen = new Set();
  for (const r of b.versions) {
    if (!r || !int(r.v) || r.v < 1 || seen.has(r.v) || !int(r.base) || !int(r.at) || ![r.author, r.reviewer, r.note].every(text) || !validContent(r.data)) return '版本資料格式不對。';
    if (!r.data.articles.every(resolved)) return '版本引用了清單裡沒有的圖片。';
    seen.add(r.v);
  }
  for (const d of b.drafts) {
    const a = d && d.data && d.data.article;
    if (!d || !text(d.id) || !int(d.rev) || !int(d.updated) || !a || a.id !== d.id || !Array.isArray(a.blocks) || !d.data.by || !Array.isArray(d.data.authors) || !d.data.rules || !d.data.rulesBase) return '草稿格式不對。';
    if (!resolved(a)) return '草稿引用了清單裡沒有的圖片。';
  }
  return '';
}

async function restore(request, env) {
  await ensureImages(env);
  if (!(await isEmpty(env))) return fail(request, env, 'hb_not_empty');
  const buf = await readBody(request, MAX_BACKUP);
  if (!buf) return fail(request, env, 'too_large', '備份超過 20 MB。');
  let b = null;
  try { b = JSON.parse(new TextDecoder().decode(buf)).backup; } catch { b = null; }
  const bad = await checkBackup(env, b);
  if (bad) return fail(request, env, 'bad_request', bad);
  const sql = (q, ...v) => env.DB.prepare(q).bind(...v);
  const list = [   // 一次交易寫完；中途失敗整批還原
    ...b.images.map((i) => sql('UPDATE hb_images SET type = ?, size = ?, w = ?, h = ?, name = ?, author = ?, at = ? WHERE id = ?', i.type, i.size, i.w, i.h, i.name, i.author, i.at, i.id)),
    ...b.versions.map((r) => sql('INSERT INTO hb_versions (v, base, author, reviewer, at, note, data) VALUES (?, ?, ?, ?, ?, ?, ?)', r.v, r.base, r.author, r.reviewer, r.at, r.note, JSON.stringify(r.data))),
    ...b.drafts.map((d) => sql('INSERT INTO hb_drafts (id, rev, data, updated) VALUES (?, ?, ?, ?)', d.id, d.rev, JSON.stringify(d.data), d.updated)),
  ];
  if (list.length) await env.DB.batch(list);
  return ok(request, env, { versions: b.versions.length, drafts: b.drafts.length, images: b.images.length });
}

// 回 null 表示不是匯出相關的路由
export async function handleHandbookExport(request, env, what, me) {
  const need = { export: me.publish, backup: me.sys, 'restore-image': me.sys, 'restore-backup': me.sys }[what];
  if (need === undefined) return null;
  const get = request.method === 'GET';
  if (get !== (what === 'export' || what === 'backup')) return fail(request, env, 'not_found');
  if (!need) return fail(request, env, 'fb_no_perm');
  const sp = new URL(request.url).searchParams;
  if (what === 'export') { const r = await exportData(env, sp); return r === 'not_found' ? fail(request, env, 'not_found') : ok(request, env, r); }
  if (what === 'backup') return ok(request, env, await backup(env));
  return what === 'restore-image' ? restoreImage(request, env, sp) : restore(request, env);
}
