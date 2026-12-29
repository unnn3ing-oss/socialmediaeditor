// 數據報表「值班流量」（子分頁：臉書流量、Threads流量）：讀後端每天固定時段的紀錄（server/fb/duty.js），表格／手機卡片、複製成文字、系統管理者設定寫入的試算表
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

export const D = { tab: 'fb', day: '', data: null, admin: false, on: false, error: '', pending: null };

// 每個時段一列：已記錄／記錄失敗／待記錄（還沒到）／沒記到（時間過了沒有紀錄）；inc＝比上一筆
function slotRows(day, slots, rows, valueKey, failed, now) {
  const map = new Map(rows.map((r) => [r.slot, r]));
  let prev = null;
  return slots.map((slot) => {
    const r = map.get(slot);
    const due = Date.parse(day + 'T' + slot + ':00+08:00');
    const state = r ? (failed(r) ? 'fail' : 'ok') : due > now ? 'todo' : 'miss';
    const inc = r && r[valueKey] != null && prev != null ? r[valueKey] - prev : null;
    if (r && r[valueKey] != null) prev = r[valueKey];
    return { slot, state, row: r || null, inc };
  });
}
export const dutyRows = (data, now = Date.now()) => slotRows(data.day, data.slots, data.rows, 'fbViews', (r) => r.fbViews == null && r.active == null && r.fbActive == null, now);
export const threadsRows = (data, now = Date.now()) => slotRows(data.day, data.threads.slots, data.threads.rows, 'views', (r) => r.views == null, now);

// 單筆複製格式：GA4整體00K / 臉書0.0K / 累計瀏覽000.0萬（K 取整數、臉書 K 與萬取一位小數，四捨五入）；沒值的留空（例：臉書K）方便自己補
const fix = (v, d, n) => (v == null ? '' : (v / d).toFixed(n));
export function rowText(r) {
  return `GA4整體${fix(r.active, 1000, 0)}K / 臉書${fix(r.fbActive, 1000, 1)}K / 累計瀏覽${fix(r.fbViews, 10000, 1)}萬`;
}
const THREADS_HEAD = '<tr><th class="l">時間</th><th><b class="dt-k">累計瀏覽</b>Threads 工作階段瀏覽<small>今天累計</small></th><th>比上一筆</th></tr>';
const THREADS_NOTE = 'Threads 工作階段瀏覽：GA4 標準報表，「工作階段來源/媒介」包含 threads（不分大小寫，同 GA4 報表搜尋框），當天 00:00 到記錄當下累計；標準報表有處理延遲，數字會比稍後查的少一些。寫入試算表的「Threads流量」工作表。23:59 那筆在跨午夜後第一次背景執行時記錄。';
const copyBtn = (slot) => `<button type="button" class="btn btn-ghost btn-sm dt-copy" data-dt-copy="${slot}">複製數據</button>`;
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
  const cell = (x) => {
    if (x.state === 'todo') return '<span class="u">待記錄</span>';
    if (x.state === 'miss') return '<span class="u">沒記到（當時後端未執行或 GA4 未連結）</span>';
    if (x.state === 'fail') return `<span class="dt-err">記錄失敗：${esc(x.row.error)}</span>`;
    return '';
  };
  const sheetMark = (x) => (x.row && x.row.sheet && x.row.sheet !== 'ok' && data.sheet ? `<small class="dt-err" title="${esc(x.row.sheet)}">試算表未寫入</small>` : '');
  const head = threads ? THREADS_HEAD : D.fbHead;
  if ($('dtHead').innerHTML !== head) $('dtHead').innerHTML = head;
  $('dtSlotHint').textContent = threads ? '08:00 起每 2 小時；另記 15:00、16:30、23:00、23:30、23:59' : D.fbSlotHint;
  if (D.noteTab !== D.tab) { $('dtNote').innerHTML = threads ? THREADS_NOTE : D.fbNote; D.noteTab = D.tab; }
  const span = threads ? 2 : 6;
  $('dtRows').innerHTML = rows.map((x) => {
    const at = x.row ? `<small class="u">${hhmm(x.row.at)} 記錄</small>` : '';
    if (x.state !== 'ok') return `<tr class="dt-${x.state}"><td class="l"><b>${x.slot}</b>${at}</td><td colspan="${span}" class="l">${cell(x)}</td></tr>`;
    const w = x.row;
    if (threads) return `<tr${x === last ? ' class="dt-last"' : ''}><td class="l"><b>${x.slot}</b>${at}${sheetMark(x)}</td><td><span class="big">${num(w.views)}</span></td><td>${x.inc == null ? '—' : '+' + num(x.inc)}</td></tr>`;
    return `<tr${x === last ? ' class="dt-last"' : ''}><td class="l"><b>${x.slot}</b>${at}${sheetMark(x)}</td><td><span class="big">${num(w.fbViews)}</span></td><td>${x.inc == null ? '—' : '+' + num(x.inc)}</td><td>${num(w.active)}</td><td>${num(w.fbActive)}</td><td>${share(w)}</td><td>${copyBtn(x.slot)}</td></tr>${w.error ? `<tr class="dt-note"><td></td><td colspan="6" class="l"><span class="dt-err">部分沒讀到：${esc(w.error)}</span></td></tr>` : ''}`;
  }).join('');
  $('dtList').innerHTML = rows.map((x) => {
    const w = x.row;
    const head = `<div class="dt-ch"><b>${x.slot}</b><span class="u">${w ? hhmm(w.at) + ' 記錄' : x.state === 'todo' ? '待記錄' : '沒記到'}</span></div>`;
    if (x.state !== 'ok') return `<li class="box dt-card dt-${x.state}">${head}${x.state === 'fail' ? `<p class="dt-err">${esc(w.error)}</p>` : ''}</li>`;
    if (threads) return `<li class="box dt-card">${head}<dl><dt>${K('累計瀏覽')}Threads 工作階段瀏覽（今天累計）</dt><dd><b>${num(w.views)}</b>${x.inc == null ? '' : `<small>+${num(x.inc)}</small>`}</dd></dl>${sheetMark(x)}</li>`;
    return `<li class="box dt-card">${head}<dl><dt>${K('累計瀏覽')}FB 工作階段瀏覽（今天累計）</dt><dd><b>${num(w.fbViews)}</b>${x.inc == null ? '' : `<small>+${num(x.inc)}</small>`}</dd>
      <dt>${K('GA4整體')}近 30 分活躍使用者</dt><dd>${num(w.active)}</dd><dt>${K('臉書')}FB 招攬活躍使用者</dt><dd>${num(w.fbActive)}<small>${share(w)}</small></dd></dl>${sheetMark(x)}${copyBtn(x.slot)}</li>`;
  }).join('');
  if (!threads) $('dtSources').textContent = data.sources.join('、');
  $('dtSheetLink').hidden = !data.sheet;
  if (data.sheet) $('dtSheetLink').href = data.sheet.url;
  $('dtSheetSet').hidden = !D.admin;
  $('dtSheetNone').hidden = !!data.sheet || D.admin;
}

export async function loadDuty() {
  if (D.pending) return D.pending;
  const day = D.day || '';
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
  if (on) { render(); loadDuty(); }
}

const goDay = (day) => { if (!day || (D.data && day > D.data.today)) return; D.day = day; loadDuty(); };

export function initDuty({ admin }) {
  D.admin = !!admin;
  enhanceDate($('dtDate'));
  D.fbHead = $('dtHead').innerHTML; D.fbNote = $('dtNote').innerHTML; D.fbSlotHint = $('dtSlotHint').textContent; D.noteTab = 'fb';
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
  $('dtRows').addEventListener('click', copyRow);
  $('dtList').addEventListener('click', copyRow);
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
