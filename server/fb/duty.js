// 值班流量（數據報表「值班流量」分頁）：每天固定時間記錄三個數字，存 D1，並追加到指定的 Google 試算表
//   時段（台北）：08:00 起每 2 小時，另加 15:00、23:00、23:59（共 11 筆）
//   由每 4 分鐘的背景 cron 觸發：時段到了 30 分鐘內第一次跑到就記，記錄時間存實際時間（23:59 通常在 00:00 記）
//   ① FB 工作階段瀏覽：GA4 標準報表，工作階段來源/媒介「包含」facebook（不分大小寫，同 GA4 報表搜尋框），該日 00:00 起累計
//   ② 近 30 分活躍使用者：GA4 即時報表，所有使用者
//   ③ FB 招攬活躍使用者：GA4 即時報表，最初招攬使用者的來源（firstUserSource）完全符合 FB_SOURCES
//   GET /fb/duty?day=YYYY-MM-DD（report 權限）；POST /fb/duty/sheet { url }（系統管理者；空字串＝不寫試算表）
import { ok, fail } from '../core/http.js';
import { ensureOnce, ensureSettings } from '../core/once.js';
import { ga4Run, accessToken } from '../core/ga4.js';

export const SLOTS = ['08:00', '10:00', '12:00', '14:00', '15:00', '16:00', '18:00', '20:00', '22:00', '23:00', '23:59'];
export const FB_SOURCES = ['m.facebook.com', 'lm.facebook.com', 'l.facebook.com', 'facebook', 'facebook.com', 'FB', 'zh-tw.facebook.com', 'Facebook_PicSee'];
const MIN = 60_000;
const TPE = 8 * 3600_000;
const WINDOW = 30 * MIN;
const HEADER = ['日期', '時段', '記錄時間', 'FB 工作階段瀏覽（今天累計）', '比上一筆', '近 30 分活躍使用者', 'FB 招攬活躍使用者', 'FB 招攬占比'];
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const TABLE = 'CREATE TABLE IF NOT EXISTS duty_traffic (day TEXT NOT NULL, slot TEXT NOT NULL, at INTEGER NOT NULL, fb_views INTEGER, active INTEGER, fb_active INTEGER, error TEXT NOT NULL DEFAULT \'\', sheet TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (day, slot))';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const dayOf = (t) => new Date(t + TPE).toISOString().slice(0, 10);
const hhmm = (t) => new Date(t + TPE).toISOString().slice(11, 16);
const slotAt = (day, slot) => Date.parse(day + 'T' + slot + ':00+08:00');
export const sheetIdOf = (url) => /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})/.exec(String(url || ''))?.[1] || (/^[A-Za-z0-9_-]{20,100}$/.test(String(url || '')) ? String(url) : '');
const ensure = (env) => ensureOnce(env.DB, TABLE);

async function readCfg(env) {
  try { const r = await env.DB.prepare("SELECT v FROM fb_settings WHERE k = 'duty'").first(); return r ? JSON.parse(r.v) : {}; } catch { return {}; }
}

// 現在該記的時段：時段時間到了、還在 30 分鐘內（今天的，加上昨天 23:59 跨午夜）
export function dueSlots(now) {
  const out = [];
  for (const day of [dayOf(now - 86400_000), dayOf(now)]) {
    for (const slot of SLOTS) {
      const at = slotAt(day, slot);
      if (now >= at && now < at + WINDOW) out.push({ day, slot });
    }
  }
  return out;
}

const metric = (d) => {
  const v = d?.rows?.[0]?.metricValues?.[0]?.value;
  return v == null ? 0 : Number(v) || 0;   // 篩選後沒有任何列＝0
};
export const bodies = (day) => ({
  fb: { dateRanges: [{ startDate: day, endDate: day }], metrics: [{ name: 'screenPageViews' }],
    dimensionFilter: { filter: { fieldName: 'sessionSourceMedium', stringFilter: { matchType: 'CONTAINS', value: 'facebook', caseSensitive: false } } } },
  active: { metrics: [{ name: 'activeUsers' }] },
  fbActive: { metrics: [{ name: 'activeUsers' }],
    dimensionFilter: { filter: { fieldName: 'firstUserSource', inListFilter: { values: FB_SOURCES, caseSensitive: true } } } }
});

// 三個查詢各自獨立：哪個失敗就留空並記原因，不拿 0 充數
async function measure(env, day, now) {
  const b = bodies(day);
  const [fb, active, fbActive] = await Promise.allSettled([
    ga4Run(env, 'report', b.fb, now), ga4Run(env, 'realtime', b.active, now), ga4Run(env, 'realtime', b.fbActive, now)
  ]);
  const val = (r) => (r.status === 'fulfilled' ? metric(r.value) : null);
  const why = [['FB 瀏覽', fb], ['活躍使用者', active], ['FB 招攬', fbActive]]
    .filter(([, r]) => r.status === 'rejected').map(([n, r]) => n + '：' + String(r.reason?.message || r.reason?.code || r.reason).slice(0, 120));
  return { fb_views: val(fb), active: val(active), fb_active: val(fbActive), error: why.join('；') };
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
async function appendSheet(env, id, values, now) {
  const head = await sheetsFetch(env, SHEETS + id + '/values/' + encodeURIComponent('A1:H1'), { method: 'GET' }, now);
  const rows = head.values?.length ? values : [HEADER, ...values];
  await sheetsFetch(env, SHEETS + id + '/values/' + encodeURIComponent('A1') + ':append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',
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
}

export async function dutyDay(env, day, now = Date.now()) {
  await ensure(env);
  const { results = [] } = await env.DB.prepare('SELECT * FROM duty_traffic WHERE day = ? ORDER BY slot').bind(day).all();
  const cfg = await readCfg(env);
  const id = sheetIdOf(cfg.sheet);
  const next = SLOTS.map((s) => ({ s, at: slotAt(day, s) })).find((x) => x.at > now);
  return {
    day, today: dayOf(now), at: now, slots: SLOTS, sources: FB_SOURCES, next: next ? next.s : null,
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
