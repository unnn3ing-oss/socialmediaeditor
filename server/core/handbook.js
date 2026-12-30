// 工作手冊（Phase 2）：閱讀、搜尋、個人偏好與發布版本。
//   讀取一律要員工憑證＋權限 hb_read（系統管理者的 perms 是全部），每個請求重查，撤權立即生效。
//   內容只由這裡回給有權限的人，不放進 tools/（那會公開發布）。
//   還沒有任何發布版本時回虛構的示例資料（handbook-seed.js，demo: true）。
//   發布版本是整包快照（hb_versions）；編輯與發布的 API 屬 Phase 3，這裡只提供 publishVersion 給它用。
import { ok, fail, readBody } from './http.js';
import { bearer } from './auth.js';
import { ensureOnce } from './once.js';
import { SEED } from './handbook-seed.js';

export const HB_PERM = 'hb_read';
const VERSIONS_SQL = "CREATE TABLE IF NOT EXISTS hb_versions (v INTEGER PRIMARY KEY, base INTEGER NOT NULL, author TEXT NOT NULL, reviewer TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', data TEXT NOT NULL)";
const PREFS_SQL = 'CREATE TABLE IF NOT EXISTS hb_prefs (uid TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)';
const ensure = async (env) => { await ensureOnce(env.DB, VERSIONS_SQL); await ensureOnce(env.DB, PREFS_SQL); };

export const BLOCK_TYPES = ['text', 'steps', 'checklist', 'warning', 'tip', 'table', 'template', 'link', 'rule', 'anim', 'drill'];
const STEP_KINDS = ['none', 'select', 'type', 'check', 'confirm'];
const IMAGE_RE = /^(demo:[a-z0-9-]{1,40}|img:[a-z0-9]{8,40})$/;   // 內建示意圖或上傳的截圖
const FX = ['cursor', 'click', 'highlight', 'spotlight', 'zoom'];
const fxOk = (f) => f === undefined || (!!f && typeof f === 'object' && !Array.isArray(f) && Object.entries(f).every(([k, v]) => FX.includes(k) && typeof v === 'boolean'));
// 一篇文章引用到的圖片代號
export const imagesOf = (a) => (a.blocks || []).flatMap((b) => [...(b.steps || []).map((s) => s.image), b.image].filter(Boolean));
const PUB = ['草稿', '待審', '已發布'];
const WORK = ['現行', '暫行', '已停用', '已取代'];
const DONE = ['待確認', '待補充', '已驗證'];
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const MAX_DATA = 1000000;   // 保守上限，遠低於 D1 單列限制
const MAX_RECENT = 5, MAX_FAV = 100;
const ALIASES = [['rd', 'rundown'], ['脆', 'threads'], ['純影', 'sot']];

const str = (v) => typeof v === 'string' && v.trim() !== '';
const strList = (v) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

const unit = (v) => typeof v === 'number' && v >= 0 && v <= 1;
const boxOk = (x) => !x || (unit(x.x) && unit(x.y) && unit(x.w) && unit(x.h) && x.x + x.w <= 1.0001 && x.y + x.h <= 1.0001);
// 步驟只是資料：動作限定清單、圖片限定代號；沒指定圖片的步驟沿用上一步，所以第一步一定要有
function stepsOk(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 50) return false;
  const ids = new Set();
  return steps.every((s, i) => s && str(s.id) && !ids.has(s.id) && !!ids.add(s.id) && str(s.title) && typeof s.note === 'string'
    && (s.image ? IMAGE_RE.test(s.image) : i > 0) && STEP_KINDS.includes(s.kind) && boxOk(s.box)
    && (s.ms === undefined || (Number.isFinite(s.ms) && s.ms >= 300 && s.ms <= 8000))
    && (s.value === undefined || (typeof s.value === 'string' && s.value.length <= 200))
    && (s.still === undefined || (typeof s.still === 'string' && s.still.length <= 500)) && fxOk(s.fx) && (s.stale === undefined || typeof s.stale === 'boolean'));
}
const drillOk = (b) => Array.isArray(b.fields) && b.fields.length > 0 && b.fields.every(str)
  && Array.isArray(b.hand) && b.hand.every((h) => h && str(h.label) && typeof h.who === 'string') && (b.next === undefined || typeof b.next === 'string');

// 新版文件格式（format 2）：區塊沒有各自的標題，內容是行內文字與膠囊
const DOC_TYPES = ['paragraph', 'heading', 'bullet', 'ordered', 'todo', 'callout', 'divider', 'image', 'toggle', 'copy', 'button'];
const shortText = (v) => v === undefined || (typeof v === 'string' && v.length <= 500);
// image 空字串＝還沒上傳完（可存草稿，不能發布）
const imageBlockOk = (b) => (b.image === '' || (typeof b.image === 'string' && IMAGE_RE.test(b.image))) && shortText(b.caption) && shortText(b.alt)
  && (b.width === undefined || (Number.isInteger(b.width) && b.width >= 20 && b.width <= 100));
const safeHref = (v) => v === undefined || (typeof v === 'string' && v.length <= 2000 && /^(https?:\/\/|mailto:)[^\s"<>]+$/i.test(v));
const runOk = (r) => !!r && safeHref(r.href) && (r.type === 'text'
  ? typeof r.text === 'string' && (r.marks === undefined || (Array.isArray(r.marks) && r.marks.every((m) => ['b', 'i', 'u', 's'].includes(m))))
  : r.type === 'pill' && str(r.label) && r.label.length <= 40 && ['gray', 'blue', 'red', 'green', 'yellow'].includes(r.tone)
    && [undefined, '', 'youtube', 'facebook', 'instagram', 'threads', 'line', 'tiktok', 'person'].includes(r.icon));
const plainOnly = (r) => r.type === 'text' && !r.marks && !r.href;   // 「複製文字」只收純文字
const docBlockOk = (b) => DOC_TYPES.includes(b.type)
  && (b.fold === undefined || (b.fold === true && b.type !== 'toggle'))
  && (b.type !== 'copy' || (Array.isArray(b.content) && b.content.every((r) => r && plainOnly(r))))
  && (b.type === 'button' ? str(b.label) && b.label.length <= 40 && typeof b.href === 'string' && safeHref(b.href)
    : b.type === 'image' ? imageBlockOk(b) : b.type === 'divider' || (Array.isArray(b.content) && b.content.every(runOk)))
  && (b.type !== 'heading' || b.level === 2 || b.level === 3)
  && (b.type !== 'callout' || ['info', 'warning', 'danger'].includes(b.tone))
  && (b.indent === undefined || [0, 1, 2, 3].includes(b.indent))
  && (!b.off || (str(b.off.reason) && str(b.off.date) && str(b.off.replace)));
export const plainRuns = (runs) => (runs || []).map((r) => (r.type === 'pill' ? r.label : r.text)).join('');

export function validContent(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.articles) || !Array.isArray(d.cats) || !Array.isArray(d.quick)) return false;
  if (!d.rules || typeof d.rules !== 'object') return false;
  if (!d.cats.every((c) => c && str(c.name) && Array.isArray(c.items) && c.items.every(str))) return false;
  const seen = new Set();
  const unique = (id) => (typeof id === 'string' && ID_RE.test(id) && !seen.has(id) ? !!seen.add(id) : false);
  const blockOk = (b) => b && unique(b.id) && BLOCK_TYPES.includes(b.type) && str(b.title)
    && (b.type !== 'rule' || !!d.rules[b.rule]) && strList(b.items)
    && (b.steps === undefined || stepsOk(b.steps)) && (b.type !== 'drill' || drillOk(b))
    && (b.rows === undefined || (Array.isArray(b.rows) && b.rows.every(Array.isArray)))
    && (!b.off || (str(b.off.reason) && str(b.off.date) && str(b.off.replace)));
  const arts = new Set();
  return d.articles.every((a) => a && typeof a.id === 'string' && ID_RE.test(a.id) && !arts.has(a.id) && arts.add(a.id)
    && str(a.title) && str(a.cat) && PUB.includes(a.pub) && WORK.includes(a.work) && DONE.includes(a.done)
    && strList(a.aliases) && strList(a.platforms) && Array.isArray(a.blocks) && [undefined, 2].includes(a.format)
    && a.blocks.every(a.format === 2 ? (b) => b && unique(b.id) && docBlockOk(b) : blockOk))
    && Object.values(d.rules).every((r) => r && str(r.name) && str(r.text));
}

export async function current(env) {
  await ensure(env);
  const r = await env.DB.prepare('SELECT v, data FROM hb_versions ORDER BY v DESC LIMIT 1').first();
  return r ? { v: r.v, data: JSON.parse(r.data), demo: false } : { v: 0, data: SEED, demo: true };
}

// 文章內容（含引用到的規則）沒變就沿用原本的版本號：讀者端用它判斷「有更新」
const fingerprint = (a, rules) => JSON.stringify([{ ...a, ver: 0 }, a.blocks.filter((b) => b.rule).map((b) => rules[b.rule])]);

export async function publishVersion(env, { base, data, by, reviewer = '', note = '' }) {
  if (!validContent(data)) return { ok: false, code: 'bad_content' };
  const cur = await current(env);
  if (base !== cur.v) return { ok: false, code: 'conflict', v: cur.v };
  const v = base + 1;
  const prev = new Map(cur.demo ? [] : cur.data.articles.map((a) => [a.id, a]));
  const articles = data.articles.map((a) => {
    const old = prev.get(a.id);
    return { ...a, ver: old && fingerprint(old, cur.data.rules) === fingerprint(a, data.rules) ? old.ver : v };
  });
  const json = JSON.stringify({ ...data, articles });
  if (new TextEncoder().encode(json).length > MAX_DATA) return { ok: false, code: 'too_large' };
  try {   // v 是主鍵：兩個人同時用同一基底發布，只有一個寫得進去
    await env.DB.prepare('INSERT INTO hb_versions (v, base, author, reviewer, at, note, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(v, base, by, reviewer, Date.now(), note, json).run();
  } catch (e) {
    if ((await current(env)).v !== base) return { ok: false, code: 'conflict' };
    throw e;
  }
  return { ok: true, v };
}

// 讀者只看得到已發布的文章
const visible = (data) => data.articles.filter((a) => a.pub === '已發布');
const meta = (a) => ({ id: a.id, cat: a.cat, nav: a.nav || '', title: a.title, review: a.review || '', audience: a.audience || '', work: a.work, done: a.done, ver: a.ver || 0, ...(a.format === 2 ? { format: 2, platforms: a.platforms || [] } : {}) });

async function prefsOf(env, uid) {
  const r = await env.DB.prepare('SELECT data FROM hb_prefs WHERE uid = ?').bind(uid).first();
  let p = null;
  try { p = r ? JSON.parse(r.data) : null; } catch { p = null; }
  return { fav: (p && p.fav) || [], recent: (p && p.recent) || [], read: (p && p.read) || {}, step: (p && p.step) || {} };
}
const onlyVisible = (p, ids) => ({
  fav: p.fav.filter((id) => ids.has(id)), recent: p.recent.filter((id) => ids.has(id)),
  read: Object.fromEntries(Object.entries(p.read).filter(([id]) => ids.has(id))),
  step: Object.fromEntries(Object.entries(p.step).filter(([k]) => ids.has(k.split('/')[0])).slice(-50)),
});

const terms = (q) => {
  const k = q.trim().toLowerCase();
  if (!k) return [];
  return ALIASES.find((g) => g.includes(k)) || [k];
};
const blockText = (b, rules) => [b.text, b.when, ...(b.items || []), ...(b.rows || []).flat(), b.rule ? rules[b.rule].text : '',
  ...(b.steps || []).flatMap((s) => [s.title, s.note, s.still]), ...(b.fields || []), ...(b.hand || []).map((h) => h.label), b.next].filter(Boolean).join(' ');
function snippetOf(body, t) {
  const low = body.toLowerCase();
  const at = Math.max(0, Math.min(...t.map((x) => low.indexOf(x)).filter((i) => i >= 0), body.length));
  const from = at < body.length ? Math.max(0, at - 20) : 0;
  return (from ? '…' : '') + body.slice(from, from + 80) + (body.length > from + 80 ? '…' : '');
}

// 順序：標題 > 別名 > 段落標題 > 內文
export function searchContent(data, q, includeOld) {
  const t = terms(q);
  if (!t.length) return [];
  const hit = (s) => t.some((x) => String(s).toLowerCase().includes(x));
  const out = [];
  for (const a of visible(data)) {
    const stopped = a.work === '已停用' || a.work === '已取代';   // 整篇停用比照停用區塊
    if (stopped && !includeOld) continue;
    const head = hit(a.title) ? 100 : (a.aliases || []).some(hit) ? 80 : 0;
    // 新版文件的區塊沒有標題：用最近的小標當段落名
    let heading = a.title;
    const all = a.format !== 2 ? a.blocks : a.blocks.map((b) => {
      if (b.type === 'heading') heading = plainRuns(b.content) || heading;
      return { ...b, title: heading, text: b.type === 'image' ? [b.caption, b.alt].filter(Boolean).join(' ') : b.type === 'button' ? b.label : plainRuns(b.content), isHeading: b.type === 'heading' };
    });
    const blocks = all.filter((b) => (includeOld || !b.off) && b.type !== 'divider');
    const found = [];
    for (const b of blocks) {
      const body = blockText(b, data.rules);
      const s = hit(b.title) && (a.format !== 2 || b.isHeading) ? 60 : hit(body) ? 40 : 0;
      if (s) found.push({ b, s: s + head - (b.off ? 50 : 0), body });
    }
    if (!found.length && head && blocks.length) found.push({ b: blocks[0], s: head, body: blockText(blocks[0], data.rules) });
    for (const f of found) out.push({ id: a.id, title: a.title, cat: a.cat, blockId: f.b.id, blockTitle: f.b.title, snippet: snippetOf(f.body, t), off: stopped || !!f.b.off, score: f.s });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 30).map(({ score, ...r }) => r);
}

async function savePrefs(request, env, uid, data) {
  const buf = await readBody(request, 512);
  let b = null;
  try { b = buf ? JSON.parse(new TextDecoder().decode(buf)) : null; } catch { b = null; }
  const fav = b && b.fav && typeof b.fav.id === 'string' && typeof b.fav.on === 'boolean' ? b.fav : null;
  const read = b && typeof b.read === 'string' ? b.read : null;
  const at = b && b.step && typeof b.step.id === 'string' ? b.step : null;   // 上次看到第幾步
  if (!fav && read === null && !at) return fail(request, env, 'bad_request');
  const a = visible(data).find((x) => x.id === (at ? at.id : fav ? fav.id : read));
  if (!a) return fail(request, env, 'not_found');
  if (at) {
    const block = a.blocks.find((x) => x.id === at.block && x.steps);
    if (!block || !Number.isInteger(at.n) || at.n < 0 || at.n >= block.steps.length) return fail(request, env, 'bad_request');
  }
  const p = await prefsOf(env, uid);
  if (at) { const k = `${a.id}/${at.block}`; delete p.step[k]; p.step[k] = at.n; }
  else if (fav) p.fav = [...(fav.on ? [a.id] : []), ...p.fav.filter((x) => x !== a.id)].slice(0, MAX_FAV);
  else {
    p.recent = [a.id, ...p.recent.filter((x) => x !== a.id)].slice(0, MAX_RECENT);
    p.read[a.id] = a.ver || 0;
  }
  const clean = onlyVisible(p, new Set(visible(data).map((x) => x.id)));
  await env.DB.prepare('INSERT INTO hb_prefs (uid, data, updated) VALUES (?, ?, ?) ON CONFLICT(uid) DO UPDATE SET data = excluded.data, updated = excluded.updated')
    .bind(uid, JSON.stringify(clean), Date.now()).run();
  return ok(request, env, clean);
}

export async function handleHandbook(request, env, path) {
  if (path !== '/handbook' && !path.startsWith('/handbook/')) return null;
  const t = await bearer(request, env, 'company');
  if (!t || !t.staff) return fail(request, env, 'unauthorized');
  if (t.staff.self) return fail(request, env, 'fb_self_pending');
  if (!t.staff.perms.includes(HB_PERM)) return fail(request, env, 'fb_no_perm');
  const cur = await current(env);
  const base = { version: cur.v, demo: cur.demo };
  const uid = t.staff.id;

  if (path === '/handbook/prefs' && request.method === 'POST') return savePrefs(request, env, uid, cur.data);
  if (request.method !== 'GET') return fail(request, env, 'not_found');
  if (path === '/handbook/index') {
    const list = visible(cur.data);
    const prefs = onlyVisible(await prefsOf(env, uid), new Set(list.map((a) => a.id)));
    return ok(request, env, { ...base, cats: cur.data.cats, quick: cur.data.quick, articles: list.map(meta), prefs });
  }
  if (path === '/handbook/search') {
    const sp = new URL(request.url).searchParams;
    return ok(request, env, { ...base, items: searchContent(cur.data, String(sp.get('q') || '').slice(0, 60), sp.get('old') === '1') });
  }
  const m = /^\/handbook\/article\/([^/]+)$/.exec(path);
  const a = m && visible(cur.data).find((x) => x.id === m[1]);
  if (!a) return fail(request, env, 'not_found');
  const rules = Object.fromEntries(a.blocks.filter((b) => b.rule).map((b) => [b.rule, cur.data.rules[b.rule]]));
  return ok(request, env, { ...base, article: { ...meta(a), owner: a.owner || '', blocks: a.blocks }, rules });
}
