// 寬版左欄「RD 狀態」：讀 RD 某天某粉專區段，每 5 分鐘一列，空檔留空列（2026-12-04）
// 資料：POST /rundown/day → { rows:[{t,text}], range:{from,to} }；規則在 rdgrid.js（純函式）
// 讀取時機：打開、切粉專／日期、按「重新讀取」（fresh）、每 5 分鐘、送出寫 RD 後（fbpost:rd-written）
import { $ } from './util.js';
import { dateStr, check } from './time.js';
import { buildGrid } from './rdgrid.js';

const PAGES = [['news', '主粉'], ['shaokang', '少康'], ['ent', '娛樂'], ['intl', '國際'], ['threads', '脆']];
const AUTO_MS = 5 * 60000;
const KIND = [[/^\d{5,}\/圖文\//, '圖文', 'blu'], [/^\d{5,}\/文字\//, '文字', 'blu'], [/^\d{5,}\/SEO\//i, 'SEO', 'blu'],
  [/^reels\//i, 'Reels', 'grn'], [/^shorts\//i, 'Shorts', 'grn'], [/純影/, '純影', 'grn'], [/^熱文\//, '熱文', 'yel'], [/^業配\//, '業配', 'yel']];
const kindOf = (text) => { for (const [re, label, c] of KIND) if (re.test(text)) return [label, c]; return ['其他', 'gry']; };
const pad = (n) => String(n).padStart(2, '0');
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// targets：中欄粉專膠囊（排這裡用）；defaultPage()：預設 RD 區段（值班主要粉專的 RD 區段）
export function createRdBoard({ tb, root, badge, targets = () => null, defaultPage = () => 'news' }) {
  const st = { page: null, day: dateStr(Date.now()), data: null, err: null, loading: false, seq: 0, openPast: false, at: 0, ids: new Map() };
  root.innerHTML = '';
  // 標頭
  const head = el('div', 'rdb-head');
  const h2 = el('h2', 'rdb-title', 'RD 狀態');
  const reload = el('button', 'btn btn-secondary rdb-reload', '↻ 重新讀取'); reload.type = 'button';
  h2.append(reload);
  const dateBar = el('div', 'rdb-date');
  const prev = el('button', 'btn btn-secondary rdb-nav', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', '前一天');
  const next = el('button', 'btn btn-secondary rdb-nav', '›'); next.type = 'button'; next.setAttribute('aria-label', '後一天');
  const dateLbl = el('span', 'rdb-day');
  dateBar.append(prev, dateLbl, next);
  const seg = el('div', 'seg rdb-seg'); seg.setAttribute('role', 'tablist'); seg.setAttribute('aria-label', 'RD 區段');
  const segBtns = PAGES.map(([id, label]) => { const b = el('button', '', label); b.type = 'button'; b.dataset.page = id; b.setAttribute('role', 'tab'); seg.append(b); return b; });
  const sum = el('div', 'rdb-sum');
  const sTotal = el('div', 'rdb-stat'), sGaps = el('div', 'rdb-stat warn'), sNext = el('div', 'rdb-stat');
  sum.append(sTotal, sGaps, sNext);
  const meta = el('div', 'rdb-meta');
  const msg = el('p', 'rdb-msg'); msg.setAttribute('role', 'status'); msg.hidden = true;
  let msgTimer = 0;
  const toast = (text) => { msg.textContent = text; msg.hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => { msg.hidden = true; }, 4000); };
  head.append(h2, dateBar, seg, sum, meta, msg);
  const list = el('div', 'rdb-list'); list.setAttribute('aria-live', 'polite');
  root.append(head, list);

  const stat = (box, label, value) => { box.replaceChildren(el('span', 'rdb-stat-l', label), el('b', '', value)); };
  const today = () => dateStr(Date.now());
  const dayLabel = (d) => { const x = new Date(d + 'T00:00:00'); const w = '日一二三四五六'[x.getDay()]; const t = d === today() ? '　今天' : ''; return `${pad(x.getMonth() + 1)}/${pad(x.getDate())}（${w}）${t}`; };
  const shift = (d, n) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return dateStr(x.getTime()); };

  function paintHead() {
    dateLbl.textContent = dayLabel(st.day);
    for (const b of segBtns) { const on = b.dataset.page === st.page; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    reload.disabled = st.loading;
  }

  function skeleton() {
    list.replaceChildren(...Array.from({ length: 10 }, () => { const r = el('div', 'rdb-row'); r.append(el('span', 'sk rdb-sk-t'), el('span', 'sk rdb-sk-x')); return r; }));
  }

  function placeHere(min) {
    const t = targets();
    const ms = new Date(st.day + 'T00:00:00').getTime() + min * 60000;
    if (!t) { toast('新增發文還在載入，稍後再試'); return; }
    const c = check(ms);
    if (!c.ok) { toast(c.msg); return; }
    const n = t.scheduleChecked(ms);
    toast(n ? `已把 ${n} 個粉專改成排程 ${pad(Math.floor(min / 60))}:${pad(min % 60)}` : '請先在下方勾選要排程的粉專');
  }

  function row(slot, item) {
    const r = el('div', 'rdb-row');
    if (slot.past) r.classList.add('past');
    r.append(el('span', 'rdb-t', item ? item.t : slot.m));
    if (item) {
      const [label, c] = kindOf(item.text);
      const tx = el('span', 'rdb-tx');
      tx.append(el('span', 'badge b-' + c, label), document.createTextNode(' ' + item.text));
      tx.title = item.text;
      r.append(tx);
      return r;
    }
    r.classList.add('gap');
    const tx = el('span', 'rdb-tx');
    if (slot.past) tx.textContent = '沒有貼文';
    else {
      tx.append(document.createTextNode('空檔・還沒排'));
      const ms = new Date(st.day + 'T00:00:00').getTime() + slot.min * 60000;
      if (check(ms).ok) {
        const b = el('button', 'rdb-place', '排這裡'); b.type = 'button';
        b.setAttribute('aria-label', `排程到 ${slot.m}`);
        b.addEventListener('click', () => placeHere(slot.min));
        tx.append(b);
      }
    }
    r.append(tx);
    return r;
  }

  function paint() {
    paintHead();
    if (st.loading && !st.data) { skeleton(); return; }
    if (st.err) {
      const box = el('div', 'rdb-err');
      box.append(el('p', '', st.err));
      const retry = el('button', 'btn btn-secondary', '重新讀取'); retry.type = 'button'; retry.addEventListener('click', () => load(true));
      box.append(retry);
      list.replaceChildren(box);
      stat(sTotal, '已排', '—'); stat(sGaps, '之後空檔', '—'); stat(sNext, '下一個空檔', '—');
      if (badge) badge.hidden = true;
      return;
    }
    if (!st.data) return;
    const g = buildGrid(st.data.rows, { now: new Date(), date: st.day, range: st.data.range || { from: '08:00', to: '23:59' } });
    stat(sTotal, '已排', String(g.total));
    stat(sGaps, '之後空檔', String(g.gapsAhead));
    stat(sNext, '下一個空檔', g.nextGap || '—');
    sGaps.classList.toggle('warn', g.gapsAhead > 0);
    if (badge) { badge.textContent = String(g.gapsAhead); badge.hidden = !g.gapsAhead; }
    meta.textContent = `讀取於 ${new Date(st.at).toTimeString().slice(0, 5)}・每 5 分鐘一則` + (st.stale ? `（${st.stale}）` : '');
    const nodes = [];
    const pastHours = g.hours.filter((h) => h.past);
    if (pastHours.length && !st.openPast) {
      const f = el('button', 'rdb-fold');
      f.type = 'button';
      const first = pastHours[0].h, last = pastHours[pastHours.length - 1].h;
      const n = pastHours.reduce((a, h) => a + h.count, 0), gaps = pastHours.reduce((a, h) => a + h.slots.filter((s) => s.gap).length, 0);
      f.append(el('span', '', `${pad(first)}:00–${pad(last)}:59 已過・${n} 則${gaps ? '・空檔 ' + gaps : ''}`), el('b', '', '展開 ▾'));
      f.setAttribute('aria-expanded', 'false');
      f.addEventListener('click', () => { st.openPast = true; paint(); });
      nodes.push(f);
    } else if (pastHours.length) {
      const f = el('button', 'rdb-fold'); f.type = 'button'; f.setAttribute('aria-expanded', 'true');
      f.append(el('span', '', '已過的時段'), el('b', '', '收合 ▴'));
      f.addEventListener('click', () => { st.openPast = false; paint(); });
      nodes.push(f);
    }
    let nowEl = null;
    for (const h of g.hours) {
      if (h.past && !st.openPast) continue;
      const hh = el('div', 'rdb-hour');
      const gapsLeft = h.slots.filter((s) => s.gap && !s.past).length;
      hh.append(el('span', '', `${pad(h.h)}:00`), el('span', gapsLeft ? 'bad' : '', h.past ? `${h.count} 則` : gapsLeft ? `空檔 ${gapsLeft}` : '滿'));
      nodes.push(hh);
      for (const s of h.slots) {
        if (s.isNow) { nowEl = el('div', 'rdb-now', '現在 ' + new Date().toTimeString().slice(0, 5)); }
        const items = s.items.filter((i) => i.filled);   // 預留格（/文字/）不列，那格算空檔
        if (!items.length) { if (s.inRange) nodes.push(row(s, null)); }
        else for (const it of items) nodes.push(row(s, it));
        if (s.isNow && nowEl) nodes.push(nowEl);
      }
    }
    if (!g.hours.length) nodes.push(el('p', 'rdb-empty', '這天沒有讀到任何稿子'));
    const keep = list.scrollTop;
    list.replaceChildren(...nodes);
    if (nowEl && !st.scrolled) { st.scrolled = true; list.scrollTop = Math.max(0, nowEl.offsetTop - list.offsetTop - 120); }
    else list.scrollTop = keep;
  }

  async function load(fresh = false) {
    const seq = ++st.seq;
    st.loading = true; st.err = null;
    if (!st.data) skeleton();
    paintHead();
    try {
      const d = await tb.api.call('/rundown/day', { method: 'POST', body: { date: st.day, page: st.page, ...(fresh ? { fresh: true } : {}) } });
      if (seq !== st.seq) return;
      st.data = { rows: Array.isArray(d.rows) ? d.rows : [], range: d.range }; st.stale = '';
      st.at = Date.now();
      st.ids.set(`${st.day}|${st.page}`, new Set(buildGrid(st.data.rows, { now: new Date(), date: st.day, range: st.data.range || { from: '08:00', to: '23:59' } }).ids));
      document.dispatchEvent(new CustomEvent('fbpost:rd-day', { detail: { date: st.day, page: st.page } }));
    } catch (e) {
      if (seq !== st.seq) return;
      if (st.data && !fresh) { st.stale = '自動重讀失敗，顯示的是上次讀到的內容'; return; }   // 自動重讀失敗：保留舊資料
      st.data = null;
      st.err = e && e.code === 'rundown_noread' ? 'RD 讀取尚未設定：Apps Script 要先貼上讀取補丁（docs/rundown-gs-read.md）。'
        : e && e.code === 'rundown_off' ? 'RD 尚未設定（管理頁「Rundown 連線」）。'
        : 'RD 讀取失敗：' + ((e && e.message) || '失敗');
    } finally {
      if (seq === st.seq) { st.loading = false; paint(); }
    }
  }

  const setPage = (p) => { if (p === st.page) return; st.page = p; st.data = null; st.scrolled = false; load(); };
  seg.addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) setPage(b.dataset.page); });
  reload.addEventListener('click', () => load(true));
  prev.addEventListener('click', () => { st.day = shift(st.day, -1); st.data = null; st.openPast = true; st.scrolled = false; load(); });
  next.addEventListener('click', () => { st.day = shift(st.day, 1); st.data = null; st.openPast = st.day < today(); st.scrolled = false; load(); });
  document.addEventListener('fbpost:rd-written', () => load(true));
  // 每 5 分鐘重讀；分頁在背景時不讀，回來時超過 5 分鐘就讀
  setInterval(() => { if (!document.hidden && root.isConnected && root.offsetParent !== null) load(); }, AUTO_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - st.at > AUTO_MS) load(); });
  // 每分鐘重畫（現在時間線、過去的格子），不重讀
  setInterval(() => { if (st.data && !document.hidden) paint(); }, 60000);

  st.page = PAGES.some(([id]) => id === defaultPage()) ? defaultPage() : 'news';
  load();

  return {
    reload: (fresh = true) => load(fresh),
    // 對帳：某天某 RD 區段讀過的文章 ID；沒讀過回 null
    idsFor: (date, page) => st.ids.get(`${date}|${page}`) || null,
    current: () => ({ date: st.day, page: st.page }),
    setPage
  };
}
