// 數據報表「值班流量」：讀後端每天固定時段的紀錄（server/fb/duty.js），表格／手機卡片、複製成文字、系統管理者設定寫入的試算表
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

export const D = { day: '', data: null, admin: false, on: false, error: '', pending: null };

// 每個時段一列：已記錄／記錄失敗／待記錄（還沒到）／沒記到（時間過了沒有紀錄）
export function dutyRows(data, now = Date.now()) {
  const map = new Map(data.rows.map((r) => [r.slot, r]));
  let prev = null;
  return data.slots.map((slot) => {
    const r = map.get(slot);
    const due = Date.parse(data.day + 'T' + slot + ':00+08:00');
    const state = r ? (r.fbViews == null && r.active == null && r.fbActive == null ? 'fail' : 'ok') : due > now ? 'todo' : 'miss';
    const inc = r && r.fbViews != null && prev?.fbViews != null ? r.fbViews - prev.fbViews : null;
    if (r && r.fbViews != null) prev = r;
    return { slot, state, row: r || null, inc };
  });
}

// 單筆複製格式：GA4整體00K / 臉書0.0K / 累計瀏覽000.0萬（K 取整數、臉書 K 與萬取一位小數，四捨五入）；沒值的留空（例：臉書K）方便自己補
const fix = (v, d, n) => (v == null ? '' : (v / d).toFixed(n));
export function rowText(r) {
  return `GA4整體${fix(r.active, 1000, 0)}K / 臉書${fix(r.fbActive, 1000, 1)}K / 累計瀏覽${fix(r.fbViews, 10000, 1)}萬`;
}
const copyBtn = (slot) => `<button type="button" class="btn btn-ghost btn-sm dt-copy" data-dt-copy="${slot}">複製數據</button>`;
const K = (t) => `<b class="dt-k">${t}</b>`;

export function dutyText(data, now = Date.now()) {
  const lines = dutyRows(data, now).filter((x) => x.row && x.state === 'ok').map(({ slot, row, inc }) =>
    `${slot}｜FB 瀏覽 ${num(row.fbViews)}${inc == null ? '' : `（+${num(inc)}）`}｜近 30 分活躍 ${num(row.active)}｜FB 招攬 ${num(row.fbActive)}（${share(row)}）`);
  return [`${label(data.day)} 值班流量`, ...lines].join('\n');
}

function render() {
  const data = D.data;
  const msg = $('dtMsg');
  msg.textContent = D.error || (!data && D.pending ? '正在讀取…' : '');
  msg.hidden = !msg.textContent;
  $('dtBody').hidden = !data;
  if (!data) return;
  const now = Date.now();
  const rows = dutyRows(data, now);
  const today = data.day === data.today;
  $('dtTitle').textContent = '值班流量｜' + label(data.day);
  $('dtDate').value = data.day;
  $('dtDate').max = data.today;
  $('dtNext').disabled = today;
  const last = [...rows].reverse().find((x) => x.state === 'ok');
  $('dtLatest').textContent = last ? '最新 ' + last.slot : '還沒有紀錄';
  $('trAt').textContent = today ? '每天 08:00 起自動記錄' + (data.next ? '・下一筆 ' + data.next : '') : '';
  const prevOk = last ? [...rows.slice(0, rows.indexOf(last))].reverse().find((x) => x.state === 'ok' && x.row.fbViews != null) : null;
  const r = last?.row;
  const sc = (k, h, head, v, s) => `<div class="st-sc c-${k}"><span class="h">${esc(h)}<span>${esc(head)}</span></span><span class="v" data-roll="v-${k}">${v}</span><span class="s">${s}</span></div>`;
  $('dtCards').innerHTML = sc('all', 'FB 工作階段瀏覽', '今天累計', num(r?.fbViews), last?.inc != null ? `<span class="as-up">▲ 比 ${esc(prevOk?.slot || '')} +${num(last.inc)}</span>` : '<span class="u">來源/媒介包含 facebook</span>')
    + sc('social', '近 30 分活躍使用者', '所有使用者', num(r?.active), 'GA4 即時')
    + sc('search', 'FB 招攬活躍使用者', '近 30 分', num(r?.fbActive), data.fbFirstUser === false ? 'GA4 API 不支援，暫不記錄' : '最初招攬來源符合 FB 清單')
    + sc('line', 'FB 招攬占比', '', share(r), 'FB 招攬 ÷ 所有活躍使用者')
    + sc('direct', '下一筆', '', today && data.next ? esc(data.next) : '—', `每天 ${data.slots.length} 筆`);
  rollNumbers($('dtCards'), 'dtCards:' + ($('dtDate').value || ''));   // 換日期時不捲（鍵含日期）
  const cell = (x) => {
    if (x.state === 'todo') return '<span class="u">待記錄</span>';
    if (x.state === 'miss') return '<span class="u">沒記到（當時後端未執行或 GA4 未連結）</span>';
    if (x.state === 'fail') return `<span class="dt-err">記錄失敗：${esc(x.row.error)}</span>`;
    return '';
  };
  const sheetMark = (x) => (x.row && x.row.sheet && x.row.sheet !== 'ok' && data.sheet ? `<small class="dt-err" title="${esc(x.row.sheet)}">試算表未寫入</small>` : '');
  $('dtRows').innerHTML = rows.map((x) => {
    const at = x.row ? `<small class="u">${hhmm(x.row.at)} 記錄</small>` : '';
    if (x.state !== 'ok') return `<tr class="dt-${x.state}"><td class="l"><b>${x.slot}</b>${at}</td><td colspan="6" class="l">${cell(x)}</td></tr>`;
    const w = x.row;
    return `<tr${x === last ? ' class="dt-last"' : ''}><td class="l"><b>${x.slot}</b>${at}${sheetMark(x)}</td><td><span class="big">${num(w.fbViews)}</span></td><td>${x.inc == null ? '—' : '+' + num(x.inc)}</td><td>${num(w.active)}</td><td>${num(w.fbActive)}</td><td>${share(w)}</td><td>${copyBtn(x.slot)}</td></tr>${w.error ? `<tr class="dt-note"><td></td><td colspan="6" class="l"><span class="dt-err">部分沒讀到：${esc(w.error)}</span></td></tr>` : ''}`;
  }).join('');
  $('dtList').innerHTML = rows.map((x) => {
    const w = x.row;
    const head = `<div class="dt-ch"><b>${x.slot}</b><span class="u">${w ? hhmm(w.at) + ' 記錄' : x.state === 'todo' ? '待記錄' : '沒記到'}</span></div>`;
    if (x.state !== 'ok') return `<li class="box dt-card dt-${x.state}">${head}${x.state === 'fail' ? `<p class="dt-err">${esc(w.error)}</p>` : ''}</li>`;
    return `<li class="box dt-card">${head}<dl><dt>${K('累計瀏覽')}FB 工作階段瀏覽（今天累計）</dt><dd><b>${num(w.fbViews)}</b>${x.inc == null ? '' : `<small>+${num(x.inc)}</small>`}</dd>
      <dt>${K('GA4整體')}近 30 分活躍使用者</dt><dd>${num(w.active)}</dd><dt>${K('臉書')}FB 招攬活躍使用者</dt><dd>${num(w.fbActive)}<small>${share(w)}</small></dd></dl>${sheetMark(x)}${copyBtn(x.slot)}</li>`;
  }).join('');
  $('dtSources').textContent = data.sources.join('、');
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

export function setDutyActive(on) {
  D.on = on;
  $('tp-duty').hidden = !on;
  if (on) { render(); loadDuty(); }
}

const goDay = (day) => { if (!day || (D.data && day > D.data.today)) return; D.day = day; loadDuty(); };

export function initDuty({ admin }) {
  D.admin = !!admin;
  enhanceDate($('dtDate'));
  $('dtPrev').addEventListener('click', () => goDay(shiftDay(D.day || dayOf(Date.now()), -1)));
  $('dtNext').addEventListener('click', () => goDay(shiftDay(D.day || dayOf(Date.now()), 1)));
  $('dtDate').addEventListener('change', () => goDay($('dtDate').value));
  $('dtCopy').addEventListener('click', async () => {
    if (!D.data) return;
    const text = dutyText(D.data);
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
