// 數據報表「值班流量」（子分頁：臉書流量、Threads流量）：讀後端每天固定時段的紀錄（server/fb/duty.js），左右滑的時間軸卡片（左過去、右未來，到點顯示載入中）、複製成文字、系統管理者設定寫入的試算表
import { tb } from '../../sdk/toolbox.js';
import { enhanceDate } from '../../ui/datetime.js';
import { rollNumbers } from '../../ui/rollnum.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-TW'));
const TPE = 8 * 3600_000;
const hhmm = (t) => new Date(t + TPE).toISOString().slice(11, 16);
const dayOf = (t) => new Date(t + TPE).toISOString().slice(0, 10);
const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const WEEK = '日一二三四五六';
const label = (day) => `${day.slice(5, 7)}/${day.slice(8)}（${WEEK[new Date(day + 'T00:00:00Z').getUTCDay()]}）`;
const share = (r) => (r && r.active > 0 && r.fbActive != null ? Math.round(r.fbActive / r.active * 100) + '%' : '—');

export const D = { tab: 'fb', day: '', data: null, admin: false, on: false, error: '', pending: null, fetchedAt: 0, timer: 0, view: '', cur: '', track: '' };

const GRACE = 5 * 60_000;    // 到點後轉圈最久多久（後端每 4 分鐘記一次，23:59 那筆要到 00:00）
const RETRY = 30 * 60_000;   // 後端補記的時限（server/fb/duty.js 的 WINDOW）
const LOAD_POLL = 15_000;    // 有卡片在載入時多久查一次
const TICK = 5_000;

// 每個時段一列：ok 已記錄／fail 記錄失敗／todo 還沒到／load 到點正在抓／wait 還沒取得（仍在補記時限內）／miss 沒記到；inc＝比上一筆
function slotRows(day, slots, rows, valueKey, empty, now) {
  const map = new Map(rows.map((r) => [r.slot, r]));
  let prev = null;
  return slots.map((slot) => {
    const r = map.get(slot);
    const due = Date.parse(day + 'T' + slot + ':00+08:00');
    // 後端先佔一列再查 GA4：數字全空又沒有錯誤＝還在查，不算失敗
    const state = r && !empty(r) ? 'ok' : r?.error ? 'fail' : due > now ? 'todo' : now - due < GRACE ? 'load' : now - due < RETRY ? 'wait' : 'miss';
    const inc = r && r[valueKey] != null && prev != null ? r[valueKey] - prev : null;
    if (r && r[valueKey] != null) prev = r[valueKey];
    return { slot, state, row: r || null, inc, due };
  });
}
export const dutyRows = (data, now = Date.now()) => slotRows(data.day, data.slots, data.rows, 'fbViews', (r) => r.fbViews == null && r.active == null && r.fbActive == null, now);
export const threadsRows = (data, now = Date.now()) => slotRows(data.day, data.threads.slots, data.threads.rows, 'views', (r) => r.views == null, now);

// 單筆複製格式：GA4整體00K / 臉書0.0K / 累計瀏覽000.0萬（K 取整數、臉書 K 與萬取一位小數，四捨五入）；沒值的留空（例：臉書K）方便自己補
const fix = (v, d, n) => (v == null ? '' : (v / d).toFixed(n));
export function rowText(r) {
  return `GA4整體${fix(r.active, 1000, 0)}K / 臉書${fix(r.fbActive, 1000, 1)}K / 累計瀏覽${fix(r.fbViews, 10000, 1)}萬`;
}
const THREADS_NOTE = 'Threads 工作階段瀏覽：GA4 標準報表，「工作階段來源/媒介」包含 threads（不分大小寫，同 GA4 報表搜尋框），當天 00:00 到記錄當下累計；標準報表有處理延遲，數字會比稍後查的少一些。寫入試算表的「Threads流量」工作表。23:59 那筆在跨午夜後第一次背景執行時記錄。';
const copyBtn = (slot) => `<button type="button" class="btn btn-secondary btn-sm dt-copy" data-dt-copy="${slot}">複製數據</button>`;
const K = (t) => `<b class="dt-k">${t}</b>`;

export function dutyText(data, now = Date.now()) {
  const lines = dutyRows(data, now).filter((x) => x.row && x.state === 'ok').map(({ slot, row, inc }) =>
    `${slot}｜FB 瀏覽 ${num(row.fbViews)}${inc == null ? '' : `（+${num(inc)}）`}｜近 30 分活躍 ${num(row.active)}｜FB 招攬 ${num(row.fbActive)}（${share(row)}）`);
  return [`${label(data.day)} 臉書流量`, ...lines].join('\n');
}
export function threadsText(data, now = Date.now()) {
  const lines = threadsRows(data, now).filter((x) => x.state === 'ok').map(({ slot, row, inc }) =>
    `${slot}｜Threads 累計瀏覽 ${num(row.views)}${inc == null ? '' : `（+${num(inc)}）`}`);
  return [`${label(data.day)} Threads流量`, ...lines].join('\n');
}

function render() {
  const data = D.data;
  const msg = $('dtMsg');
  msg.textContent = D.error || (!data && D.pending ? '正在讀取…' : '');
  msg.hidden = !msg.textContent;
  $('dtBody').hidden = !data;
  if (!data) return;
  const now = Date.now();
  const threads = D.tab === 'threads';
  const set = threads ? data.threads : data;   // slots、next
  if (!set) { msg.textContent = '後端尚未更新，暫時讀不到 Threads 流量。'; msg.hidden = false; $('dtBody').hidden = true; return; }
  const rows = threads ? threadsRows(data, now) : dutyRows(data, now);
  const today = data.day === data.today;
  $('dtTitle').textContent = (threads ? 'Threads流量｜' : '臉書流量｜') + label(data.day);
  $('dtDate').value = data.day;
  $('dtDate').max = data.today;
  $('dtNext').disabled = today;
  const last = [...rows].reverse().find((x) => x.state === 'ok');
  $('dtLatest').textContent = last ? '最新 ' + last.slot : '還沒有紀錄';
  $('trAt').textContent = today ? '每天 08:00 起自動記錄' + (set.next ? '・下一筆 ' + set.next : '') : '';
  const prevOk = last ? [...rows.slice(0, rows.indexOf(last))].reverse().find((x) => x.state === 'ok' && (threads ? x.row.views : x.row.fbViews) != null) : null;
  const r = last?.row;
  const sc = (k, h, head, v, s) => `<div class="st-sc c-${k}"><span class="h">${esc(h)}<span>${esc(head)}</span></span><span class="v" data-roll="v-${k}">${v}</span><span class="s">${s}</span></div>`;
  const since = (fallback) => (last?.inc != null ? `<span class="as-up">▲ 比 ${esc(prevOk?.slot || '')} +${num(last.inc)}</span>` : `<span class="u">${fallback}</span>`);
  const nextCard = sc('direct', '下一筆', '', today && set.next ? esc(set.next) : '—', `每天 ${set.slots.length} 筆`);
  $('dtCards').innerHTML = threads ? sc('all', 'Threads 工作階段瀏覽', '今天累計', num(r?.views), since('來源/媒介包含 threads')) + nextCard
    : sc('all', 'FB 工作階段瀏覽', '今天累計', num(r?.fbViews), since('來源/媒介包含 facebook'))
    + sc('social', '近 30 分活躍使用者', '所有使用者', num(r?.active), 'GA4 即時')
    + sc('search', 'FB 招攬活躍使用者', '近 30 分', num(r?.fbActive), data.fbFirstUser === false ? 'GA4 API 不支援，暫不記錄' : '最初招攬來源符合 FB 清單')
    + sc('line', 'FB 招攬占比', '', share(r), 'FB 招攬 ÷ 所有活躍使用者')
    + nextCard;
  rollNumbers($('dtCards'), 'dtCards:' + D.tab + ':' + ($('dtDate').value || ''));   // 換日期、換子分頁時不捲（鍵含兩者）
  $('dtSlotHint').textContent = threads ? '08:00 起每 2 小時；另記 15:00、16:30、23:00、23:30、23:59' : D.fbSlotHint;
  if (D.noteTab !== D.tab) { $('dtNote').innerHTML = threads ? THREADS_NOTE : D.fbNote; D.noteTab = D.tab; }
  renderTrack();
  if (!threads) $('dtSources').textContent = data.sources.join('、');
  $('dtSheetLink').hidden = !data.sheet;
  if (data.sheet) $('dtSheetLink').href = data.sheet.url;
  $('dtSheetSet').hidden = !D.admin;
  $('dtSheetNone').hidden = !!data.sheet || D.admin;
}

const STATE_TAG = { ok: '', fail: '失敗', todo: '尚未到', load: '更新中', wait: '未取得', miss: '沒記到' };
const untilText = (ms) => { const m = Math.max(1, Math.ceil(ms / 60_000)); return (m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分鐘`) + '後更新'; };
const currentRow = (rows) => rows.findLast((x) => ['ok', 'fail', 'load', 'wait'].includes(x.state)) || rows.find((x) => x.state === 'todo') || rows.at(-1);
const currentSet = () => (D.tab === 'threads' ? D.data?.threads : D.data);
const currentRows = (now) => (D.tab === 'threads' ? threadsRows(D.data, now) : dutyRows(D.data, now));

function cardHtml(x, { threads, last, next, now }) {
  const w = x.row;
  const cls = `dt-card dt-${x.state}${x === last ? ' dt-last' : ''}${x === next ? ' dt-next' : ''}`;
  const tag = x.state === 'ok' ? `${x === last ? '最新・' : ''}${hhmm(w.at)} 記錄` : x === next ? '下一筆' : STATE_TAG[x.state];
  const mid = (html) => `<div class="dt-mid">${html}</div>`;
  let body;
  if (x.state === 'ok') {
    const views = threads ? w.views : w.fbViews;
    const inc = x.inc == null ? '' : `<div class="dt-inc${x.inc < 0 ? ' is-down' : ''}">${x.inc < 0 ? '▼ −' : '▲ +'}${num(Math.abs(x.inc))}</div>`;
    body = `<div>${K('累計瀏覽')}<div class="dt-big">${num(views)}</div>${inc}</div>`;
    if (!threads) body += `<dl><dt>${K('GA4整體')}</dt><dd>${num(w.active)}</dd><dt>${K('臉書整體')}</dt><dd>${num(w.fbActive)}${w.fbActive == null ? '' : `<small>${share(w)}</small>`}</dd></dl>`;
    if (!threads && w.error) body += `<p class="dt-err">部分沒讀到：${esc(w.error)}</p>`;
    if (w.sheet && w.sheet !== 'ok' && D.data.sheet) body += `<p class="dt-err" title="${esc(w.sheet)}">試算表未寫入</p>`;
    if (!threads) body += copyBtn(x.slot);
  } else if (x.state === 'load') {
    body = `<span class="sk dt-sk-s"></span><span class="sk dt-sk-b"></span><span class="sk"></span>${mid('<span class="dt-spin" aria-hidden="true"></span>正在載入流量…')}`;
  } else if (x.state === 'todo') {
    body = mid(`<span class="dt-big">—</span>${x === next ? untilText(x.due - now) : '等待更新'}`);
  } else if (x.state === 'fail') {
    body = mid(`<b>記錄失敗</b><span class="dt-err">${esc(w.error)}</span>${now - x.due < RETRY ? '<span>稍後自動再試</span>' : ''}`);
  } else if (x.state === 'wait') {
    body = mid('<b>還沒取得</b><span>稍後自動再查</span>');
  } else {
    body = mid('<b>沒記到</b><span>當時後端未執行或 GA4 未連結</span>');
  }
  return `<li class="${cls}" data-slot="${x.slot}"><div class="dt-ch"><b>${x.slot}</b><span class="dt-tag">${tag}</span></div>${body}</li>`;
}

const cardOf = (slot) => $('dtTrack').querySelector(`[data-slot="${slot}"]`);
const inView = (el) => { const t = $('dtTrack'); return !!el && el.offsetLeft < t.scrollLeft + t.clientWidth && el.offsetLeft + el.offsetWidth > t.scrollLeft; };
function scrollToSlot(slot, smooth) {
  const t = $('dtTrack'), el = cardOf(slot);
  if (!el) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  t.scrollTo({ left: el.offsetLeft - (t.clientWidth - el.offsetWidth) / 2, behavior: smooth && !calm ? 'smooth' : 'auto' });
}

// 只在內容有變時重畫：保留捲動位置與焦點，載入動畫不會每次重來
function renderTrack(now = Date.now()) {
  if (!D.data || !currentSet()) return;
  const threads = D.tab === 'threads';
  const rows = currentRows(now);
  const ctx = { threads, now, last: rows.findLast((x) => x.state === 'ok'), next: D.data.day === D.data.today ? rows.find((x) => x.state === 'todo') : null };
  const html = rows.map((x) => cardHtml(x, ctx)).join('');
  const track = $('dtTrack');
  const view = D.tab + ':' + D.data.day;
  const cur = currentRow(rows).slot;
  const follow = view === D.view && cur !== D.cur && inView(cardOf(D.cur));   // 使用者滑去看別處就不拉回來
  if (html !== D.track) {
    const x = track.scrollLeft, focused = document.activeElement?.closest?.('#dtTrack [data-dt-copy]')?.dataset.dtCopy;
    track.innerHTML = html; D.track = html; track.scrollLeft = x;
    if (focused) track.querySelector(`[data-dt-copy="${focused}"]`)?.focus({ preventScroll: true });
  }
  if (!track.clientWidth) return;   // 分頁還沒顯示：下次再定位
  if (view !== D.view) scrollToSlot(cur, false); else if (follow) scrollToSlot(cur, true);
  D.view = view; D.cur = cur;
}

function tick() {
  if (document.hidden || !D.data) return;
  const now = Date.now();
  renderTrack(now);
  const loading = dutyRows(D.data, now).some((x) => x.state === 'load') || (D.data.threads && threadsRows(D.data, now).some((x) => x.state === 'load'));
  if (loading && now - D.fetchedAt >= LOAD_POLL) loadDuty();
}

export async function loadDuty() {
  if (D.pending) return D.pending;
  const day = D.day || '';
  D.fetchedAt = Date.now();
  D.pending = (async () => {
    try { D.data = await tb.api.call('/fb/duty' + (day ? '?day=' + day : '')); D.day = D.data.day; D.error = ''; }
    catch (e) { D.error = (D.data ? '更新失敗，顯示上次資料。' : '') + ((e && e.message) || '讀取失敗'); }
    finally { D.pending = null; if (D.on) render(); }
  })();
  if (D.on) render();
  return D.pending;
}

function showDutyTab(tab) {
  D.tab = tab;
  for (const b of $('dtTabs').querySelectorAll('[data-dt]')) {
    const on = b.dataset.dt === tab;
    b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
  }
  $('dtBody').setAttribute('aria-labelledby', 'dt-tab-' + tab);
  render();
}

export function setDutyActive(on) {
  D.on = on;
  $('tp-duty').hidden = !on;
  clearInterval(D.timer);
  if (on) D.timer = setInterval(tick, TICK);
  if (on) { D.view = ''; render(); loadDuty(); }   // 每次打開都把目前時段擺回正中間
}

const goDay = (day) => { if (!day || (D.data && day > D.data.today)) return; D.day = day; loadDuty(); };

export function initDuty({ admin }) {
  D.admin = !!admin;
  enhanceDate($('dtDate'));
  D.fbNote = $('dtNote').innerHTML; D.fbSlotHint = $('dtSlotHint').textContent; D.noteTab = 'fb';
  $('dtTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-dt]'); if (b) showDutyTab(b.dataset.dt); });
  $('dtTabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    showDutyTab(D.tab === 'fb' ? 'threads' : 'fb');
    $('dt-tab-' + D.tab).focus();
  });
  $('dtPrev').addEventListener('click', () => goDay(shiftDay(D.day || dayOf(Date.now()), -1)));
  $('dtNext').addEventListener('click', () => goDay(shiftDay(D.day || dayOf(Date.now()), 1)));
  $('dtDate').addEventListener('change', () => goDay($('dtDate').value));
  $('dtCopy').addEventListener('click', async () => {
    if (!D.data) return;
    const text = D.tab === 'threads' && D.data.threads ? threadsText(D.data) : dutyText(D.data);
    try { await navigator.clipboard.writeText(text); $('dtCopy').textContent = '已複製'; }
    catch { $('dtCopy').textContent = '無法複製'; }
    setTimeout(() => { $('dtCopy').textContent = '複製紀錄'; }, 1500);
  });
  const copyRow = async (e) => {
    const b = e.target.closest('[data-dt-copy]');
    const r = b && D.data?.rows.find((x) => x.slot === b.dataset.dtCopy);
    if (!r) return;
    try { await navigator.clipboard.writeText(rowText(r)); b.textContent = '已複製'; }
    catch { b.textContent = '無法複製'; }
    setTimeout(() => { b.textContent = '複製數據'; }, 1500);
  };
  $('dtTrack').addEventListener('click', copyRow);
  const step = (n) => $('dtTrack').scrollBy({ left: n * $('dtTrack').clientWidth * 0.6, behavior: 'smooth' });
  $('dtLeft').addEventListener('click', () => step(-1));
  $('dtRight').addEventListener('click', () => step(1));
  $('dtNow').addEventListener('click', () => { if (D.data && currentSet()) scrollToSlot(currentRow(currentRows(Date.now())).slot, true); });
  $('dtSheetSet').addEventListener('click', () => { $('dtSheetForm').hidden = !$('dtSheetForm').hidden; if (!$('dtSheetForm').hidden) $('dtSheetUrl').focus(); });
  $('dtSheetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = $('dtSheetStatus');
    out.textContent = '儲存中…';
    try {
      const r = await tb.api.call('/fb/duty/sheet', { method: 'POST', body: { url: $('dtSheetUrl').value.trim() } });
      if (D.data) D.data.sheet = r.sheet;
      out.textContent = r.sheet ? '已設定，下一筆起自動寫入。' : '已取消寫入試算表。';
      render();
    } catch (err) { out.textContent = (err && err.message) || '儲存失敗'; }
  });
}
