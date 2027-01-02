// 新聞批次排程（tools/newsbatch）：抓公司新聞 sitemap、認領去重、結果回寫。發文本身走既有的 /fb/post。
//   D1 autopost_items：一篇文章對一個粉專永久一列。claimed（認領中）／scheduled／failed／unknown（結果不明）／deleted（排程被取消）
//   failed 可再認領（同一個 sendId，fb_sends 會擋掉重複）；deleted 可再認領（gen+1，換新 sendId）；claimed 超過 10 分鐘視為中斷可再認領
import { ok, fail, readBody } from '../core/http.js';
import { listPages, pagePictures } from './pages.js';
import { listAccounts, accountPictures } from './threads.js';
import { jobStatus } from './jobs.js';

// 公司網站分類（網址第一段 → 中文名）
export const CATS = { world: '國際', politics: '政治', local: '社會', life: '生活', entertainment: '娛樂', money: '財經', tech: '科技', health: '健康', china: '大陸', cars: '汽車', travel: '食尚', sports: '體育', esg: 'ESG' };
const GAPS = [5, 10, 15, 30, 45, 60], COUNTS = [3, 5, 8];
const DEF_CFG = { on: false, cats: [], open: '08:00', close: '16:00', gap: 30, count: 5 };
const ACCOUNT_RE = /^(th:)?\d{1,30}$/;
const JOB_RE = /^th-\d{1,30}-[0-9a-f]{12}$/;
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

export function parseSitemap(xml, cats) {
  const want = [].concat(cats).filter((c) => Object.hasOwn(CATS, c));
  const out = [];
  if (!want.length) return out;
  const loc = new RegExp('<loc>\\s*(https://news\\.tvbs\\.com\\.tw/(' + want.join('|') + ')/(\\d{6,9}))\\s*</loc>');
  for (const block of String(xml).split('</url>')) {
    const m = loc.exec(block);
    if (!m) continue;
    const title = /<news:title>([\s\S]*?)<\/news:title>/.exec(block);
    const date = /<news:publication_date>\s*([^<\s]+)\s*<\/news:publication_date>/.exec(block);
    const at = date ? Date.parse(date[1]) : NaN;
    if (!title || !Number.isFinite(at)) continue;
    out.push({ aid: m[3], url: m[1], cat: m[2], title: entities(title[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim(), at });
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

// ---- 社群帳號與設定（管理頁「新聞批次排程」；fb_settings k='newsbatch'）----
// 帳號＝臉書粉專（id）＋ Threads（th:id）。名稱一律用管理後台的簡稱，不寫死
export async function allAccounts(env) {
  const out = [];
  let error = '';
  try { for (const p of await pagesImpl(env)) out.push({ id: p.id, platform: 'fb', short: p.short, rd: p.rd || '' }); }
  catch (e) { error = '讀不到臉書粉專：' + String((e && e.message) || e).slice(0, 100); }
  try { for (const a of await listAccounts(env)) if (a.show && !a.broken) out.push({ id: 'th:' + a.id, platform: 'th', short: a.short, rd: a.rd || '' }); }
  catch (e) { error = [error, '讀不到 Threads 帳號：' + String((e && e.message) || e).slice(0, 100)].filter(Boolean).join('；'); }
  return { list: out, error };
}
async function savedConfig(env) {
  const r = await env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'newsbatch'").first().catch(() => null);
  try { return r ? JSON.parse(r.v).accounts || {} : null; } catch { return null; }
}
// 從沒存過：沿用第一版行為（RD 區段「國際」的那一個粉專、國際分類）
function configOf(saved, account, list) {
  if (saved) return { ...DEF_CFG, ...(saved[account.id] || {}) };
  const intl = list.filter((a) => a.platform === 'fb' && a.rd === 'intl');
  return intl.length === 1 && intl[0].id === account.id ? { ...DEF_CFG, on: true, cats: ['world'] } : { ...DEF_CFG };
}
async function accountsWithConfig(env) {
  const { list, error } = await allAccounts(env);
  const saved = await savedConfig(env);
  return { list: list.map((a) => ({ ...a, cfg: configOf(saved, a, list) })), error };
}
const enabled = (a) => a.cfg.on && a.cfg.cats.length > 0;

// 社群頭貼（各快取 6 小時）。只是裝飾：讀不到就不帶 pic，前端退回首字
async function withPictures(env, accounts) {
  const [fb, th] = await Promise.all([
    accounts.some((a) => a.platform === 'fb') ? pagesImpl(env, { withToken: true }).then((p) => pagePictures(env, p)).catch(() => ({})) : {},
    accounts.some((a) => a.platform === 'th') ? accountPictures(env).catch(() => ({})) : {}
  ]);
  return accounts.map((a) => {
    const pic = a.platform === 'th' ? th[a.id.slice(3)] : fb[a.id];
    return pic ? { ...a, pic } : a;
  });
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validConfig(body) {
  if (!body || !body.accounts || typeof body.accounts !== 'object') return null;
  const entries = Object.entries(body.accounts);
  if (entries.length > 200) return null;
  const out = {};
  for (const [id, c] of entries) {
    if (!ACCOUNT_RE.test(id) || !c || !Array.isArray(c.cats) || c.cats.some((x) => !Object.hasOwn(CATS, x))) return null;
    if (!HHMM.test(c.open) || !HHMM.test(c.close) || Number(c.open.slice(3)) % 5 || Number(c.close.slice(3)) % 5 || c.open >= c.close || !GAPS.includes(c.gap) || !COUNTS.includes(c.count)) return null;
    if (c.on && !c.cats.length) return null;
    out[id] = { on: !!c.on, cats: [...new Set(c.cats)], open: c.open, close: c.close, gap: c.gap, count: c.count };
  }
  return out;
}
export async function newsAdminState(env) {
  const { list, error } = await accountsWithConfig(env);
  return { cats: CATS, accounts: list, error };
}
// 合併儲存：這次沒列到的帳號（權杖失效、隱藏、讀取失敗）保留原設定
export async function saveNewsConfig(env, incoming) {
  const accounts = { ...(await savedConfig(env)), ...incoming };
  await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('newsbatch', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated")
    .bind(JSON.stringify({ accounts }), Date.now()).run();
}

// Threads 是時間到才發：過了時間、工作失敗或取消的，改成 deleted（可重排，且會換新的 sendId）
async function dropFailedThreads(env, account, rows) {
  const due = rows.filter((r) => r.status === 'scheduled' && r.at && r.at * 1000 < Date.now() && JOB_RE.test(r.post_id)).slice(0, 20);
  for (const r of due) {
    const st = await jobStatus(env, r.post_id).catch(() => null);
    if (st?.status !== 'failed' && st?.status !== 'canceled') continue;
    await env.DB.prepare("UPDATE autopost_items SET status = 'deleted', updated = ? WHERE aid = ? AND page = ? AND post_id = ?").bind(Date.now(), r.aid, account, r.post_id).run();
    r.status = 'deleted';
  }
}

// 和 server/fb/threads.js 由 sendId 推工作 ID 的算法相同
async function threadsJobId(account, sendId) {
  const seed = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(account + '|' + sendId))).slice(0, 6);
  return 'th-' + account + '-' + [...seed].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function listNews(request, env) {
  const q = new URL(request.url).searchParams;
  const { list, error } = await accountsWithConfig(env);
  const accounts = list.filter(enabled);
  const want = q.get('account');
  const account = accounts.find((a) => a.id === want) || (want ? null : accounts[0]) || null;
  const head = { accounts: await withPictures(env, accounts), cats: CATS, warning: error, account: account ? account.id : null, accountError: account ? '' : error || (want ? '這個帳號沒有啟用，請重新整理' : '還沒有啟用的社群帳號，請到管理後台「新聞批次排程」設定') };
  if (!account) return ok(request, env, { ...head, items: [] }, { 'cache-control': 'no-store' });
  let items;
  try { items = parseSitemap(await sitemap(q.get('fresh') === '1'), account.cfg.cats); }
  catch (e) { return fail(request, env, 'bad_request', '讀不到新聞清單：' + String((e && e.message) || e).slice(0, 100)); }
  if (!items.length) mem = null;   // 可能是網站格式改了：下次重抓
  await ensure(env);
  const records = new Map();
  const rows = await env.DB.prepare('SELECT aid, status, at, updated, post_id FROM autopost_items WHERE page = ? AND updated > ?').bind(account.id, Date.now() - 30 * 86400000).all();
  if (account.platform === 'th') await dropFailedThreads(env, account.id, rows.results || []);
  for (const r of rows.results || []) records.set(r.aid, { status: r.status === 'claimed' && r.updated < Date.now() - STALE_CLAIM_MS ? 'failed' : r.status, at: r.at });   // 中斷的認領當失敗（重送有 sendId 擋重複）
  // 分轉稿可能不在此帳號抓取的分類，只回傳指定稿件在本帳號的狀態。
  const requested = (q.get('include') || '').split(',').filter(id => /^\d{6,9}$/.test(id));
  const extraRecords = Object.fromEntries(requested.map(id => [id, records.get(id) || null]));
  return ok(request, env, { ...head, ...(requested.length ? { extraRecords } : {}), items: items.map((x) => ({ ...x, record: records.get(x.aid) || null })) }, { 'cache-control': 'no-store' });
}

async function body(request) {
  const buf = await readBody(request, 2048);
  if (!buf) return null;
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}
const validIds = (b) => !!b && /^\d{6,9}$/.test(b.aid) && ACCOUNT_RE.test(b.page);
// 只能認領到啟用中的帳號
const claimable = async (env, b) => validIds(b) && (await accountsWithConfig(env)).list.some((a) => a.id === b.page && enabled(a));

async function claim(request, env, me) {
  const b = await body(request);
  if (!(await claimable(env, b))) return fail(request, env, 'bad_request');
  await ensure(env);
  const now = Date.now();
  const r = await env.DB.prepare(
    "INSERT INTO autopost_items (aid, page, status, by, updated) VALUES (?, ?, 'claimed', ?, ?) " +
    "ON CONFLICT(aid, page) DO UPDATE SET gen = autopost_items.gen + (autopost_items.status = 'deleted'), status = 'claimed', post_id = '', at = NULL, by = excluded.by, updated = excluded.updated " +
    "WHERE autopost_items.status IN ('failed', 'deleted') OR (autopost_items.status = 'claimed' AND autopost_items.updated < ?)"
  ).bind(b.aid, b.page, me.who.uid, now, now - STALE_CLAIM_MS).run();
  const row = await env.DB.prepare('SELECT status, gen FROM autopost_items WHERE aid = ? AND page = ?').bind(b.aid, b.page).first();
  const claimed = !!(r.meta && r.meta.changes);
  return ok(request, env, { claimed, status: row.status, ...(claimed ? { sendId: `ap-${b.aid}-${b.page.replace(':', '')}-${row.gen}` } : {}) });
}

async function result(request, env, me) {
  const b = await body(request);
  if (!validIds(b) || !RESULTS.includes(b.status)) return fail(request, env, 'bad_request');
  const postId = /^(\d{1,30}(_\d{1,30})?|th-\d{1,30}-[0-9a-f]{12})$/.test(b.postId || '') ? b.postId : '';   // Threads 存工作 ID
  await ensure(env);
  if (b.status === 'deleted' && b.page.startsWith('th:')) {
    const row = await env.DB.prepare("SELECT gen FROM autopost_items WHERE aid = ? AND page = ? AND status = 'unknown'").bind(b.aid, b.page).first();
    if (row) {
      const account = b.page.slice(3), jobId = await threadsJobId(account, `ap-${b.aid}-th${account}-${row.gen}`);
      const st = await jobStatus(env, jobId).catch(() => null);
      if (!st?.status) return fail(request, env, 'bad_request', '查不到排程工作的狀態，請稍後再試。');
      if (['pending', 'running', 'done'].includes(st.status)) {
        await env.DB.prepare("UPDATE autopost_items SET status = 'scheduled', post_id = ?, updated = ? WHERE aid = ? AND page = ?").bind(jobId, Date.now(), b.aid, b.page).run();
        return fail(request, env, 'bad_request', '其實已經排上了，不解除。');
      }
    }
  }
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
