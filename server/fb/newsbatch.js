// 新聞批次排程（tools/newsbatch）：抓公司新聞 sitemap、認領去重、結果回寫。發文本身走既有的 /fb/post。
//   D1 autopost_items：一篇文章對一個粉專永久一列。claimed（認領中）／scheduled／failed／unknown（結果不明）／deleted（排程被取消）
//   failed 可再認領（同一個 sendId，fb_sends 會擋掉重複）；deleted 可再認領（gen+1，換新 sendId）；claimed 超過 10 分鐘視為中斷可再認領
import { ok, fail, readBody } from '../core/http.js';
import { listPages } from './pages.js';

export const SECTIONS = { world: { rd: 'intl', label: '國際' } };
const SITEMAP = 'https://news.tvbs.com.tw/sitemap/news-sitemap';
const MAX_XML = 4 * 1024 * 1024;
const MEM_MS = 180000;
const STALE_CLAIM_MS = 10 * 60 * 1000;
const RESULTS = ['scheduled', 'failed', 'unknown', 'deleted'];

let mem = null;   // { at, xml }：同一執行個體的快取（不寫 KV：免費版寫入額度有限）
export const resetNewsCache = () => { mem = null; };
let pagesImpl = listPages;
export const setPagesForTest = (fn) => { pagesImpl = fn || listPages; };

const entities = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  const l = e.toLowerCase();
  if (l[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[l];
  try { return String.fromCodePoint(l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10)); } catch { return m; }
});

export function parseSitemap(xml, section) {
  const out = [];
  const loc = new RegExp('<loc>\\s*(https://news\\.tvbs\\.com\\.tw/' + section + '/(\\d{6,9}))\\s*</loc>');
  for (const block of String(xml).split('</url>')) {
    const m = loc.exec(block);
    if (!m) continue;
    const title = /<news:title>([\s\S]*?)<\/news:title>/.exec(block);
    const date = /<news:publication_date>\s*([^<\s]+)\s*<\/news:publication_date>/.exec(block);
    const at = date ? Date.parse(date[1]) : NaN;
    if (!title || !Number.isFinite(at)) continue;
    out.push({ aid: m[2], url: m[1], title: entities(title[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim(), at });
  }
  return out.sort((a, b) => b.at - a.at);
}

async function sitemap(fresh) {
  if (!fresh && mem && Date.now() - mem.at < MEM_MS) return mem.xml;
  const res = await fetch(SITEMAP, { headers: { accept: 'application/xml,text/xml', 'user-agent': 'toolbox-api/1.0' } });
  if (!res.ok) throw new Error('新聞清單回應 ' + res.status);
  if (Number(res.headers.get('content-length')) > MAX_XML) throw new Error('新聞清單太大');
  const xml = await res.text();
  if (xml.length > MAX_XML) throw new Error('新聞清單太大');
  mem = { at: Date.now(), xml };
  return xml;
}

const ready = new WeakSet();
async function ensure(env) {
  if (ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS autopost_items (aid TEXT NOT NULL, page TEXT NOT NULL, status TEXT NOT NULL, gen INTEGER NOT NULL DEFAULT 1, post_id TEXT NOT NULL DEFAULT '', at INTEGER, by TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL, PRIMARY KEY (aid, page))"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS autopost_items_post ON autopost_items(post_id)')
  ]);
  ready.add(env.DB);
}

// 目標粉專＝後台 RD 區段指到的那一個；0 個或多個都不給送
async function targetPage(env, section) {
  const hit = (await pagesImpl(env)).filter((p) => p.rd === SECTIONS[section].rd);
  if (hit.length === 1) return { page: { id: hit[0].id, short: hit[0].short }, pageError: '' };
  return { page: null, pageError: hit.length ? `管理後台有 ${hit.length} 個粉專設為「${SECTIONS[section].label}」RD 區段，請只留一個` : `管理後台還沒有粉專設定「${SECTIONS[section].label}」RD 區段` };
}

async function listNews(request, env) {
  const q = new URL(request.url).searchParams;
  const section = q.get('section') || 'world';
  if (!Object.hasOwn(SECTIONS, section)) return fail(request, env, 'bad_request');
  let items;
  try { items = parseSitemap(await sitemap(q.get('fresh') === '1'), section); }
  catch (e) { return fail(request, env, 'bad_request', '讀不到新聞清單：' + String((e && e.message) || e).slice(0, 100)); }
  if (!items.length) { mem = null; return fail(request, env, 'bad_request', '新聞清單是空的，網站格式可能改了'); }
  const target = await targetPage(env, section);
  const records = new Map();
  if (target.page) {
    await ensure(env);
    const since = Date.now() - 30 * 86400000;
    const rows = await env.DB.prepare('SELECT aid, status, at, updated FROM autopost_items WHERE page = ? AND updated > ?').bind(target.page.id, since).all();
    for (const r of rows.results || []) records.set(r.aid, { status: r.status === 'claimed' && r.updated < Date.now() - STALE_CLAIM_MS ? 'failed' : r.status, at: r.at });   // 中斷的認領當失敗（重送有 sendId 擋重複）
  }
  return ok(request, env, { ...target, items: items.map((x) => ({ ...x, record: records.get(x.aid) || null })) }, { 'cache-control': 'no-store' });
}

async function body(request) {
  const buf = await readBody(request, 2048);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}
const validIds = async (env, b) => !!b && /^\d{6,9}$/.test(b.aid) && /^\d{1,30}$/.test(b.page)
  && (await targetPage(env, 'world')).page?.id === b.page;

async function claim(request, env, me) {
  const b = await body(request);
  if (!(await validIds(env, b))) return fail(request, env, 'bad_request');
  await ensure(env);
  const now = Date.now();
  const r = await env.DB.prepare(
    "INSERT INTO autopost_items (aid, page, status, by, updated) VALUES (?, ?, 'claimed', ?, ?) " +
    "ON CONFLICT(aid, page) DO UPDATE SET gen = autopost_items.gen + (autopost_items.status = 'deleted'), status = 'claimed', post_id = '', at = NULL, by = excluded.by, updated = excluded.updated " +
    "WHERE autopost_items.status IN ('failed', 'deleted') OR (autopost_items.status = 'claimed' AND autopost_items.updated < ?)"
  ).bind(b.aid, b.page, me.who.uid, now, now - STALE_CLAIM_MS).run();
  const row = await env.DB.prepare('SELECT status, gen FROM autopost_items WHERE aid = ? AND page = ?').bind(b.aid, b.page).first();
  const claimed = !!(r.meta && r.meta.changes);
  return ok(request, env, { claimed, status: row.status, ...(claimed ? { sendId: `ap-${b.aid}-${b.page}-${row.gen}` } : {}) });
}

async function result(request, env, me) {
  const b = await body(request);
  if (!(await validIds(env, b)) || !RESULTS.includes(b.status)) return fail(request, env, 'bad_request');
  const postId = /^\d{1,30}(_\d{1,30})?$/.test(b.postId || '') ? b.postId : '';
  await ensure(env);
  // 只收認領者對自己那筆的回報；另外只允許把「結果不明」解除成 deleted（人確認沒發出）。過期分頁的回報不會蓋掉新狀態
  const r = await env.DB.prepare("UPDATE autopost_items SET status = ?, post_id = ?, at = ?, updated = ? WHERE aid = ? AND page = ? AND ((status = 'claimed' AND by = ?) OR (status = 'unknown' AND ? = 'deleted'))")
    .bind(b.status, postId, Number.isInteger(b.at) ? b.at : null, Date.now(), b.aid, b.page, me.who.uid, b.status).run();
  return ok(request, env, { ok: !!(r.meta && r.meta.changes) });
}

// 排程發布取消／刪除貼文時呼叫：紀錄改 deleted（系統不再自動挑這篇，人可以手動重排）
export async function markNewsDeleted(env, postId) {
  await ensure(env);
  await env.DB.prepare("UPDATE autopost_items SET status = 'deleted', updated = ? WHERE post_id = ?").bind(Date.now(), String(postId)).run();
}

export function registerNewsBatch(route) {
  route('GET', /^\/fb\/news$/, (request, env) => listNews(request, env), 'post');
  route('POST', /^\/fb\/news\/claim$/, (request, env, ctx, m, me) => claim(request, env, me), 'post');
  route('POST', /^\/fb\/news\/result$/, (request, env, ctx, m, me) => result(request, env, me), 'post');
}
