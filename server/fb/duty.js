// 值班流量（數據報表「值班流量」分頁）：每天固定時間記錄三個數字，存 D1，並追加到指定的 Google 試算表
//   時段（台北）：08:00 起每 2 小時，另加 15:00、23:00、23:59（共 11 筆）
//   由每 4 分鐘的背景 cron 觸發：時段到了 30 分鐘內第一次跑到就記，記錄時間存實際時間（23:59 通常在 00:00 記）
//   ① FB 工作階段瀏覽：GA4 標準報表，工作階段來源/媒介「包含」facebook（不分大小寫，同 GA4 報表搜尋框），該日 00:00 起累計
//   ② 近 30 分活躍使用者：GA4 即時報表，所有使用者
//   ③ FB 招攬活躍使用者：GA4 即時報表，最初招攬使用者的來源（firstUserSource）完全符合 FB_SOURCES
//   前六排行（2026-12-08 加）：值班班段（早 08:00–15:59、晚 16:00–23:59）內每次 cron 取即時報表 FB 招攬使用者
//     近 30 分鐘瀏覽的網頁標題排名，記每篇在班段內的最高名次（只記前六）；班段結束後寫入試算表「前六排行」工作表，附原文網址
//   Threads 流量（2026-12-29 加）：另存 duty_threads，只記工作階段來源/媒介包含 threads 的累計瀏覽；時段多 16:30、23:30（前一分鐘就可查），
//     寫入同一份試算表的「Threads流量」工作表（沒有就自動建立）
//   GET /fb/duty?day=YYYY-MM-DD（report 權限）；POST /fb/duty/sheet { url }（系統管理者；空字串＝不寫試算表）
import { ok, fail } from '../core/http.js';
import { ensureOnce, ensureSettings } from '../core/once.js';
import { ga4Run, accessToken } from '../core/ga4.js';

export const SLOTS = ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '18:00', '20:00', '22:00', '23:00', '23:59'];
export const FB_SOURCES = ['m.facebook.com', 'lm.facebook.com', 'l.facebook.com', 'facebook', 'facebook.com', 'FB', 'zh-tw.facebook.com', 'Facebook_PicSee'];
export const THREADS_SLOTS = [...SLOTS, '16:30', '23:30'].sort();
const THREADS_EARLY = ['16:30', '23:30'];
const MIN = 60_000;
const TPE = 8 * 3600_000;
const WINDOW = 30 * MIN;
const HEADER = ['日期', '時段', '記錄時間', 'FB 工作階段瀏覽（今天累計）', '比上一筆', '近 30 分活躍使用者', 'FB 招攬活躍使用者', 'FB 招攬占比'];
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const TABLE = 'CREATE TABLE IF NOT EXISTS duty_traffic (day TEXT NOT NULL, slot TEXT NOT NULL, at INTEGER NOT NULL, fb_views INTEGER, active INTEGER, fb_active INTEGER, error TEXT NOT NULL DEFAULT \'\', sheet TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (day, slot))';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const SHIFTS = [{ key: 'am', label: '早 0800-1559', from: '08:00', hours: 8 }, { key: 'pm', label: '晚 1600-2359', from: '16:00', hours: 8 }];
export const RANK_WORDS = ['第一', '第二', '第三', '第四', '第五', '第六'];
const THREADS_SHEET = 'Threads流量';
const THREADS_HEADER = ['日期', '時段', '記錄時間', 'Threads 工作階段瀏覽（今天累計）', '比上一筆'];
const THREADS_TABLE = 'CREATE TABLE IF NOT EXISTS duty_threads (day TEXT NOT NULL, slot TEXT NOT NULL, at INTEGER NOT NULL, views INTEGER, error TEXT NOT NULL DEFAULT \'\', sheet TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (day, slot))';
const RANK_SHEET = '前六排行';
const RANK_HEADER = ['日期', '班段', '最高排名', '網頁標題與畫面名稱', '原文章網址'];
const RANK_TABLE = 'CREATE TABLE IF NOT EXISTS duty_rank (day TEXT NOT NULL, shift TEXT NOT NULL, title TEXT NOT NULL, best INTEGER NOT NULL, first_at INTEGER NOT NULL, PRIMARY KEY (day, shift, title))';
const SHIFT_TABLE = 'CREATE TABLE IF NOT EXISTS duty_shift (day TEXT NOT NULL, shift TEXT NOT NULL, at INTEGER NOT NULL, sheet TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (day, shift))';
// 非文章頁的標題不排名（首頁、列表等；GA4 即時報表只有標題，沒有網址）
const NOT_ARTICLE = new Set(['(not set)', 'home', 'article', 'index']);

const dayOf = (t) => new Date(t + TPE).toISOString().slice(0, 10);
const hhmm = (t) => new Date(t + TPE).toISOString().slice(11, 16);
const slotAt = (day, slot) => Date.parse(day + 'T' + slot + ':00+08:00');
export const sheetIdOf = (url) => /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})/.exec(String(url || ''))?.[1] || (/^[A-Za-z0-9_-]{20,100}$/.test(String(url || '')) ? String(url) : '');
const ensure = (env) => Promise.all([ensureOnce(env.DB, TABLE), ensureOnce(env.DB, RANK_TABLE), ensureOnce(env.DB, SHIFT_TABLE), ensureOnce(env.DB, THREADS_TABLE)]);

async function readCfg(env) {
  try { const r = await env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'duty'").first(); return r ? JSON.parse(r.v) : {}; } catch { return {}; }
}

// 現在該記的時段：時段時間到了、還在 30 分鐘內（今天的，加上昨天 23:59 跨午夜）；lead(slot)＝可提早幾毫秒
function due(now, slots, lead) {
  const out = [];
  for (const day of [dayOf(now - 86400_000), dayOf(now)]) {
    for (const slot of slots) {
      const at = slotAt(day, slot);
      if (now >= at - lead(slot) && now < at + WINDOW) out.push({ day, slot });
    }
  }
  return out;
}
export const dueSlots = (now) => due(now, SLOTS, () => 0);
export const threadsDueSlots = (now) => due(now, THREADS_SLOTS, (slot) => (THREADS_EARLY.includes(slot) ? MIN : 0));
// 背景巡檢每 4 分鐘一次、碰不到 16:29／23:29，這兩分鐘要另外叫 threadsTick
export const threadsEarlyDue = (now) => THREADS_EARLY.some((slot) => hhmm(now + MIN) === slot);

const metric = (d) => {
  const v = d?.rows?.[0]?.metricValues?.[0]?.value;
  return v == null ? 0 : Number(v) || 0;   // 篩選後沒有任何列＝0
};
const sourceViews = (day, value) => ({ dateRanges: [{ startDate: day, endDate: day }], metrics: [{ name: 'screenPageViews' }],
  dimensionFilter: { filter: { fieldName: 'sessionSourceMedium', stringFilter: { matchType: 'CONTAINS', value, caseSensitive: false } } } });
export const bodies = (day) => ({
  fb: sourceViews(day, 'facebook'),
  active: { metrics: [{ name: 'activeUsers' }] },
  fbActive: { metrics: [{ name: 'activeUsers' }],
    dimensionFilter: { filter: { fieldName: 'firstUserSource', inListFilter: { values: FB_SOURCES, caseSensitive: true } } } }
});

// FB 招攬（firstUserSource）：GA4 Data API 即時報表不支援這個維度（2026-12-08 實測回「Field firstUserSource is not a valid dimension」），
//   介面的即時比較項目走內部 API、公開 API 做不到；改用目標對象要 GA4 編輯權限。先停用，臉書欄與前六排行留空。
//   之後有可用的篩選（例如目標對象）再改 bodies().fbActive 並把環境變數 DUTY_FB_FIRST_USER 設成 1
export const fbFirstUserOn = (env) => env?.DUTY_FB_FIRST_USER === '1';
const SKIP = Promise.resolve(null);

// 三個查詢各自獨立：哪個失敗就留空並記原因，不拿 0 充數
async function measure(env, day, now) {
  const b = bodies(day);
  const on = fbFirstUserOn(env);
  const [fb, active, fbActive] = await Promise.allSettled([
    ga4Run(env, 'report', b.fb, now), ga4Run(env, 'realtime', b.active, now), on ? ga4Run(env, 'realtime', b.fbActive, now) : SKIP
  ]);
  const val = (r) => (r.status === 'fulfilled' ? metric(r.value) : null);
  const why = [['FB 瀏覽', fb], ['活躍使用者', active], ['FB 招攬', fbActive]]
    .filter(([, r]) => r.status === 'rejected').map(([n, r]) => n + '：' + String(r.reason?.message || r.reason?.code || r.reason).slice(0, 120));
  return { fb_views: val(fb), active: val(active), fb_active: on ? val(fbActive) : null, error: why.join('；') };
}

// ---- Google 試算表（用 GA4 連結的同一個 Google 帳號；要有試算表權限，舊連結需重新連結）----
async function sheetsFetch(env, url, init, now) {
  const t = await accessToken(env, now);
  let res;
  try { res = await fetch(url, { ...init, headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' } }); } catch { throw new Error('連不上 Google 試算表'); }
  let d = null; try { d = await res.json(); } catch { d = null; }
  if (!res.ok) {
    const msg = String(d?.error?.message || 'HTTP ' + res.status);
    if (res.status === 403 && /scope/i.test(msg)) throw new Error('GA4 連結沒有試算表權限：請到管理頁重新連結 GA4');
    if (res.status === 403 || res.status === 404) throw new Error('打不開試算表：確認連結正確，且 GA4 連結的 Google 帳號可以編輯');
    throw new Error(msg.slice(0, 160));
  }
  return d || {};
}
export function sheetRow(row, prev) {
  const n = (v) => (v == null ? '' : v);
  return [row.day, row.slot, hhmm(row.at), n(row.fb_views), row.fb_views != null && prev?.fb_views != null ? row.fb_views - prev.fb_views : '',
    n(row.active), n(row.fb_active), row.active > 0 && row.fb_active != null ? Math.round(row.fb_active / row.active * 1000) / 10 + '%' : ''];
}
// sheet＝工作表名稱（空字串＝第一個工作表）；空白工作表先補標題列
async function appendSheet(env, id, values, now, sheet = '', header = HEADER) {
  const at = (a1) => encodeURIComponent(sheet ? `'${sheet}'!${a1}` : a1);
  const head = await sheetsFetch(env, SHEETS + id + '/values/' + at('A1:H1'), { method: 'GET' }, now);
  const rows = head.values?.length ? values : [header, ...values];
  await sheetsFetch(env, SHEETS + id + '/values/' + at('A1') + ':append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',
    { method: 'POST', body: JSON.stringify({ values: rows }) }, now);
}

const prevOf = async (env, row) => env.DB.prepare('SELECT * FROM duty_traffic WHERE day = ? AND slot < ? AND fb_views IS NOT NULL ORDER BY slot DESC LIMIT 1').bind(row.day, row.slot).first();

// 已記錄但還沒寫進試算表的（今天、昨天）：補寫，按時段順序
async function flushSheet(env, cfg, now) {
  const id = sheetIdOf(cfg.sheet);
  if (!id) return;
  const { results = [] } = await env.DB.prepare("SELECT * FROM duty_traffic WHERE day >= ? AND sheet != 'ok' AND (fb_views IS NOT NULL OR active IS NOT NULL OR fb_active IS NOT NULL) ORDER BY day, slot LIMIT 12")
    .bind(dayOf(now - 86400_000)).all();
  if (!results.length) return;
  const values = [];
  for (const row of results) values.push(sheetRow(row, await prevOf(env, row)));
  let mark = 'ok';
  try { await appendSheet(env, id, values, now); } catch (e) { mark = String(e.message || e).slice(0, 200); }
  for (const row of results) await env.DB.prepare('UPDATE duty_traffic SET sheet = ? WHERE day = ? AND slot = ?').bind(mark, row.day, row.slot).run();
}

// ---- Threads 流量 ----
// 工作表不存在時 values:append 會失敗，先建起來
async function ensureTab(env, id, title, now) {
  const d = await sheetsFetch(env, SHEETS + id + '?fields=sheets.properties.title', { method: 'GET' }, now);
  if ((d.sheets || []).some((x) => x.properties?.title === title)) return;
  await sheetsFetch(env, SHEETS + id + ':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] }) }, now);
}

async function flushThreads(env, cfg, now) {
  const id = sheetIdOf(cfg.sheet);
  if (!id) return;
  const { results = [] } = await env.DB.prepare("SELECT * FROM duty_threads WHERE day >= ? AND sheet != 'ok' AND views IS NOT NULL ORDER BY day, slot LIMIT 14")
    .bind(dayOf(now - 86400_000)).all();
  if (!results.length) return;
  const values = [];
  for (const row of results) {
    const prev = await env.DB.prepare('SELECT views FROM duty_threads WHERE day = ? AND slot < ? AND views IS NOT NULL ORDER BY slot DESC LIMIT 1').bind(row.day, row.slot).first();
    values.push([row.day, row.slot, hhmm(row.at), row.views, prev ? row.views - prev.views : '']);
  }
  let mark = 'ok';
  try {
    await ensureTab(env, id, THREADS_SHEET, now);
    await appendSheet(env, id, values, now, THREADS_SHEET, THREADS_HEADER);
  } catch (e) { mark = String(e.message || e).slice(0, 200); }
  for (const row of results) await env.DB.prepare('UPDATE duty_threads SET sheet = ? WHERE day = ? AND slot = ?').bind(mark, row.day, row.slot).run();
}

export async function threadsTick(env, now = Date.now()) {
  await ensure(env);
  const cfg = await readCfg(env);
  for (const { day, slot } of threadsDueSlots(now)) {
    // 搶這個時段：沒記過，或上次查詢失敗才重試
    const r = await env.DB.prepare("INSERT INTO duty_threads (day, slot, at) VALUES (?, ?, ?) ON CONFLICT(day, slot) DO UPDATE SET at = excluded.at, error = '' WHERE duty_threads.views IS NULL AND duty_threads.at < ?")
      .bind(day, slot, now, now - 3 * MIN).run();
    if (!r?.meta?.changes) continue;
    let views = null, error = '';
    try { views = metric(await ga4Run(env, 'report', sourceViews(day, 'threads'), now)); } catch (e) {
      if (e?.code === 'ga4_off') {   // 還沒連結 GA4：不留空白紀錄
        await env.DB.prepare('DELETE FROM duty_threads WHERE day = ? AND slot = ?').bind(day, slot).run();
        continue;
      }
      error = String(e.message || e).slice(0, 300);
    }
    await env.DB.prepare('UPDATE duty_threads SET views = ?, error = ? WHERE day = ? AND slot = ?').bind(views, error, day, slot).run();
  }
  await flushThreads(env, cfg, now);
}

// ---- 前六排行 ----
const shiftStart = (day, sh) => slotAt(day, sh.from);
// 現在所在的班段（沒有＝00:00–07:59）
export function shiftAt(now) {
  for (const day of [dayOf(now - 86400_000), dayOf(now)]) for (const sh of SHIFTS) {
    const start = shiftStart(day, sh);
    if (now >= start && now < start + sh.hours * 3600_000) return { day, shift: sh };
  }
  return null;
}
// 已結束、結束 2 小時內的班段（寫試算表失敗時在這段時間內重試）
export function endedShifts(now) {
  const out = [];
  for (const day of [dayOf(now - 86400_000), dayOf(now)]) for (const sh of SHIFTS) {
    const end = shiftStart(day, sh) + sh.hours * 3600_000;
    if (now >= end && now < end + 2 * 3600_000) out.push({ day, shift: sh });
  }
  return out;
}
export const rankBody = () => ({ dimensions: [{ name: 'unifiedScreenName' }], metrics: [{ name: 'screenPageViews' }],
  dimensionFilter: bodies('').fbActive.dimensionFilter, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 20 });

async function sampleRank(env, now) {
  const at = shiftAt(now);
  if (!at) return;
  const d = await ga4Run(env, 'realtime', rankBody(), now);
  const titles = [];
  for (const r of d?.rows || []) {
    const t = String(r.dimensionValues?.[0]?.value || '').trim();
    if (t && !NOT_ARTICLE.has(t.toLowerCase()) && !titles.includes(t)) titles.push(t);
    if (titles.length === RANK_WORDS.length) break;
  }
  for (const [i, title] of titles.entries()) {
    await env.DB.prepare('INSERT INTO duty_rank (day, shift, title, best, first_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day, shift, title) DO UPDATE SET best = MIN(duty_rank.best, excluded.best)')
      .bind(at.day, at.shift.key, title, i + 1, now).run();
  }
}

// 標題 → 原文網址：標準報表（前一天＋當天）同標題瀏覽最多的文章頁；還沒處理到的留空
async function urlsOf(env, day, titles, now) {
  const d = await ga4Run(env, 'report', {
    dateRanges: [{ startDate: dayOf(Date.parse(day + 'T00:00:00+08:00') - 86400_000), endDate: day }],
    dimensions: [{ name: 'pageTitle' }, { name: 'hostName' }, { name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }],
    dimensionFilter: { filter: { fieldName: 'pageTitle', inListFilter: { values: titles, caseSensitive: true } } },
    orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 1000
  }, now);
  const out = new Map();
  for (const r of d?.rows || []) {
    const [title, host, path] = (r.dimensionValues || []).map((x) => String(x?.value || ''));
    if (!out.has(title) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) && /^\/[a-z]+\/\d{3,12}\/?$/i.test(path)) out.set(title, 'https://' + host + path.replace(/\/$/, ''));
  }
  return out;
}

async function flushRanks(env, cfg, now) {
  const id = sheetIdOf(cfg.sheet);
  if (!id) return;
  for (const { day, shift } of endedShifts(now)) {
    const done = await env.DB.prepare('SELECT sheet FROM duty_shift WHERE day = ? AND shift = ?').bind(day, shift.key).first();
    if (done?.sheet === 'ok') continue;
    const { results = [] } = await env.DB.prepare('SELECT title, best FROM duty_rank WHERE day = ? AND shift = ? ORDER BY best, first_at').bind(day, shift.key).all();
    let mark = 'ok';
    if (results.length) {
      try {
        const urls = await urlsOf(env, day, results.map((r) => r.title), now).catch(() => new Map());
        await appendSheet(env, id, results.map((r) => [day, shift.label, RANK_WORDS[r.best - 1], r.title, urls.get(r.title) || '']), now, RANK_SHEET, RANK_HEADER);
      } catch (e) { mark = String(e.message || e).slice(0, 200); }
    }
    await env.DB.prepare('INSERT INTO duty_shift (day, shift, at, sheet) VALUES (?, ?, ?, ?) ON CONFLICT(day, shift) DO UPDATE SET at = excluded.at, sheet = excluded.sheet')
      .bind(day, shift.key, now, mark).run();
  }
}

// 背景 cron 每 4 分鐘呼叫；GA4 沒連結就什麼都不做
export async function dutyTick(env, now = Date.now()) {
  const due = dueSlots(now);
  await ensure(env);
  const cfg = await readCfg(env);
  for (const { day, slot } of due) {
    // 搶這個時段：沒記過，或上次三個數字全失敗才重試
    const r = await env.DB.prepare("INSERT INTO duty_traffic (day, slot, at) VALUES (?, ?, ?) ON CONFLICT(day, slot) DO UPDATE SET at = excluded.at, error = '' WHERE duty_traffic.fb_views IS NULL AND duty_traffic.active IS NULL AND duty_traffic.fb_active IS NULL AND duty_traffic.at < ?")
      .bind(day, slot, now, now - 3 * MIN).run();
    if (!r?.meta?.changes) continue;
    let m;
    try { m = await measure(env, day, now); } catch (e) { m = { fb_views: null, active: null, fb_active: null, error: String(e.message || e).slice(0, 300) }; }
    if (m.fb_views == null && m.active == null && m.fb_active == null && /ga4_off/.test(m.error)) {
      await env.DB.prepare('DELETE FROM duty_traffic WHERE day = ? AND slot = ?').bind(day, slot).run();   // 還沒連結 GA4：不留空白紀錄
      continue;
    }
    await env.DB.prepare('UPDATE duty_traffic SET fb_views = ?, active = ?, fb_active = ?, error = ? WHERE day = ? AND slot = ?')
      .bind(m.fb_views, m.active, m.fb_active, m.error, day, slot).run();
  }
  await flushSheet(env, cfg, now);
  // 前六排行：要靠 FB 招攬篩選，停用期間不取樣也不寫；取樣失敗（GA4 沒連結、暫時錯誤）就略過這一輪
  if (!fbFirstUserOn(env)) return;
  await sampleRank(env, now).catch(() => {});
  await flushRanks(env, cfg, now);
}

export async function dutyDay(env, day, now = Date.now()) {
  await ensure(env);
  const { results = [] } = await env.DB.prepare('SELECT * FROM duty_traffic WHERE day = ? ORDER BY slot').bind(day).all();
  const cfg = await readCfg(env);
  const id = sheetIdOf(cfg.sheet);
  const { results: threads = [] } = await env.DB.prepare('SELECT * FROM duty_threads WHERE day = ? ORDER BY slot').bind(day).all();
  const nextOf = (slots) => slots.find((s) => slotAt(day, s) > now) || null;
  return {
    threads: { slots: THREADS_SLOTS, next: nextOf(THREADS_SLOTS), rows: threads.map((r) => ({ slot: r.slot, at: r.at, views: r.views, error: r.error || '', sheet: r.sheet || '' })) },
    day, today: dayOf(now), at: now, slots: SLOTS, sources: FB_SOURCES, next: nextOf(SLOTS), fbFirstUser: fbFirstUserOn(env),
    rows: results.map((r) => ({ slot: r.slot, at: r.at, fbViews: r.fb_views, active: r.active, fbActive: r.fb_active, error: r.error || '', sheet: r.sheet || '' })),
    sheet: id ? { url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit' } : null
  };
}

export function registerDuty(route) {
  route('GET', /^\/fb\/duty$/, async (request, env) => {
    const q = new URL(request.url).searchParams.get('day');
    const now = Date.now();
    const day = q || dayOf(now);
    if (!DAY_RE.test(day) || day > dayOf(now)) return fail(request, env, 'bad_request');
    return ok(request, env, await dutyDay(env, day, now));
  }, 'report');
  route('POST', /^\/fb\/duty\/sheet$/, async (request, env, ctx, m, me) => {
    if (!me.admin) return fail(request, env, 'fb_no_perm');
    let body = null; try { body = await request.json(); } catch { body = null; }
    const raw = String(body?.url ?? '').trim();
    const id = sheetIdOf(raw);
    if (raw && !id) return fail(request, env, 'bad_request', '請貼上 Google 試算表的網址。');
    await ensureSettings(env);
    await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('duty', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated")
      .bind(JSON.stringify({ sheet: id }), Date.now()).run();
    return ok(request, env, { sheet: id ? { url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit' } : null });
  }, 'report');
}
