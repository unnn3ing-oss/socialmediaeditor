import { rdShort, onRdNames } from '../../sdk/rdnames.js';
import { articleId, slugOf, rdText, rdNeedsId } from './slug.js';
// 寬版左欄「RD 狀態」：讀 RD 某天某粉專區段，每 5 分鐘一列，空檔留空列（2026-12-04）
// 資料：POST /rundown/day → { rows:[{t,text}], range:{from,to} }；規則在 rdgrid.js（純函式）
// 底部「2359／網新 清單」：POST /rundown/q2359 → { blocks:[{t,items:[{text,free}]}] }，pickQ2359 挑現在前後 2 小時
// 讀取時機：打開、切粉專／日期、按「重新讀取」（fresh）、每 5 分鐘、送出寫 RD 後（fbpost:rd-written）
import { $ } from './util.js';
import { dateStr, check } from './time.js';
import { buildGrid, pickQ2359 } from './rdgrid.js';
import * as fx from '../../ui/fx.js';

const PAGES = ['news', 'shaokang', 'ent', 'intl', 'threads'];
// 分頁列很窄：後台沒指定粉專時用短名
const SHORT = { news: '主粉', shaokang: '少康', ent: '娛樂', intl: '國際', threads: '脆' };
const tabName = (id) => rdShort(id) || SHORT[id];
const AUTO_MS = 5 * 60000;
const KIND = [[/^\d{5,}\/(?:圖文|文字)\//, '', ''], [/^\d{5,}\/SEO\//i, 'SEO', 'blu'],
  [/^reels\//i, 'Reels', 'grn'], [/^shorts\//i, 'Shorts', 'grn'], [/純影/, '純影', 'grn'], [/^熱文\//, '熱文', 'yel'], [/^業配\//, '業配', 'yel']];
const kindOf = (text) => { for (const [re, label, c] of KIND) if (re.test(text)) return [label, c]; return ['其他', 'gry']; };
const pad = (n) => String(n).padStart(2, '0');
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// targets：中欄粉專膠囊（排這裡用）；defaultPage()：預設 RD 區段（值班主要粉專的 RD 區段）
export function createRdBoard({ tb, root, badge, targets = () => null, defaultPage = () => 'news', mode = () => undefined }) {
  const st = { page: null, day: dateStr(Date.now()), data: null, err: null, loading: false, seq: 0, openPast: false, at: 0, triedAt: 0, ids: new Map(), q: null, qErr: '', qSeq: 0, qScrolled: false };
  root.innerHTML = '';
  // 標頭
  const head = el('div', 'rdb-head');
  let pendingSlot = null; const h2 = el('h2', 'rdb-title', 'RD 狀態');
  const reload = el('button', 'btn btn-secondary btn-reload rdb-reload', '↻ 重新讀取'); reload.type = 'button';
  reload.setAttribute('aria-label', '重新讀取 RD');
  h2.append(reload);
  const dateBar = el('div', 'rdb-date');
  const prev = el('button', 'btn btn-secondary rdb-nav'); prev.type = 'button'; prev.setAttribute('aria-label', '前一天');
  const next = el('button', 'btn btn-secondary rdb-nav'); next.type = 'button'; next.setAttribute('aria-label', '後一天');
  const dateLbl = el('span', 'rdb-day');
  dateBar.append(prev, dateLbl, next);
  const seg = el('div', 'seg rdb-seg'); seg.setAttribute('role', 'tablist'); seg.setAttribute('aria-label', 'RD 區段');
  const segBtns = PAGES.map((id) => { const b = el('button', '', tabName(id)); b.type = 'button'; b.dataset.page = id; b.setAttribute('role', 'tab'); seg.append(b); return b; });
  onRdNames(() => segBtns.forEach((b) => { b.textContent = tabName(b.dataset.page); }));
  const meta = el('div', 'rdb-meta');
  const msg = el('p', 'rdb-msg'); msg.setAttribute('role', 'status'); msg.hidden = true;
  let msgTimer = 0;
  const toast = (text) => { msg.textContent = text; msg.hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => { msg.hidden = true; }, 4000); };
  head.append(h2, dateBar, seg, meta, msg);
  const list = el('div', 'rdb-list');
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'RD 時間區塊');
  list.setAttribute('aria-live', 'polite');
  // 2359／網新 清單（左欄底部）：試算表藍色粗體「2359」、「網新已上傳」標記下已填 SLUG 的格子，現在前後 2 小時
  const q = el('section', 'rdq'); q.setAttribute('aria-label', '2359／網新 清單');
  // 上緣把手：往上拖變高、往下拖變矮（上下方向鍵 24px、雙擊恢復），高度記在 localStorage tbx.fbpost.rdqh
  const grip = el('button', 'rdq-grip'); grip.type = 'button'; grip.setAttribute('role', 'separator'); grip.setAttribute('aria-orientation', 'horizontal');
  grip.setAttribute('aria-label', '調整 2359／網新 清單高度（上下方向鍵，雙擊恢復）');
  const QH_KEY = 'tbx.fbpost.rdqh', QH_MIN = 72;
  const qMax = () => Math.max(QH_MIN, Math.floor(root.getBoundingClientRect().height * 0.7));
  const setQH = (h, save) => {
    if (h == null) { q.style.height = ''; q.style.maxHeight = ''; grip.removeAttribute('aria-valuenow'); if (save) { try { localStorage.removeItem(QH_KEY); } catch { /* 忽略 */ } } return; }
    const v = Math.round(Math.min(qMax(), Math.max(QH_MIN, h)));
    q.style.height = v + 'px'; q.style.maxHeight = 'none'; grip.setAttribute('aria-valuenow', String(v));
    if (save) { try { localStorage.setItem(QH_KEY, String(v)); } catch { /* 存不了也照用 */ } }
  };
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = q.getBoundingClientRect().height;
    grip.setPointerCapture(e.pointerId); grip.classList.add('dragging');
    const move = (ev) => setQH(h0 + (y0 - ev.clientY), false);
    const up = () => { grip.classList.remove('dragging'); grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); setQH(q.getBoundingClientRect().height, true); };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    setQH(q.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 24 : -24), true);
  });
  grip.addEventListener('dblclick', () => setQH(null, true));
  const qHead = el('div', 'rdq-h'), qTitle = el('h3', '', '2359／網新 清單'), qCount = el('span', 'rdq-n');
  qHead.append(qTitle, qCount);
  const qBody = el('div', 'rdq-body'); qBody.setAttribute('aria-live', 'polite');
  q.append(grip, qHead, qBody);
  { let saved = NaN; try { saved = parseInt(localStorage.getItem(QH_KEY), 10); } catch { /* 忽略 */ } if (Number.isFinite(saved)) requestAnimationFrame(() => setQH(saved, false)); }
  root.append(head, list, q);

  const today = () => dateStr(Date.now());
  const dayLabel = (d) => { const x = new Date(d + 'T00:00:00'); const w = '日一二三四五六'[x.getDay()]; const t = d === today() ? '　今天' : ''; return `${pad(x.getMonth() + 1)}/${pad(x.getDate())}（${w}）${t}`; };
  const shift = (d, n) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return dateStr(x.getTime()); };

  function paintHead() {
    dateLbl.textContent = dayLabel(st.day);
    for (const b of segBtns) { const on = b.dataset.page === st.page; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    paintCountdown();
  }

  function paintCountdown() {
    const remaining = st.triedAt ? Math.max(0, AUTO_MS - (Date.now() - st.triedAt)) : AUTO_MS;
    const seconds = Math.ceil(remaining / 1000);
    if (st.loading) { fx.busy(reload, '讀取中'); return; }
    if (reload.classList.contains('fx-ok')) return;   // 打勾的 1.5 秒內不蓋掉
    reload.textContent = '↻ 重讀 ' + pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
    reload.style.setProperty('--rd-progress', (remaining / AUTO_MS * 100) + '%');
  }
  function skeleton() {
    list.replaceChildren(...Array.from({ length: 10 }, () => { const r = el('div', 'rdb-row'); r.append(el('span', 'sk rdb-sk-t'), el('span', 'sk rdb-sk-x')); return r; }));
  }

  const matchesSlot = (t, page, ms) => t?.state().some(
    (target) => target.on && target.sched && target.at === ms && t.page(target.id)?.rd === page);
  function placeHere(min) {
    const t = targets();
    const ms = new Date(st.day + 'T00:00:00').getTime() + min * 60000;
    if (!t) { toast('新增發文還在載入，稍後再試'); return; }
    const c = check(ms);
    if (!c.ok) { toast(c.msg); return; }
    const n = t.scheduleChecked(ms);
    if (n && matchesSlot(t, st.page, ms)) {
      pendingSlot = { day: st.day, page: st.page, min };
      paint();
    }
    if (n && !matchesSlot(t, st.page, ms)) { toast('已套用排程時間，目前 RD 區段沒有對應的已勾選粉專'); return; }
    toast(n ? `已把 ${n} 個粉專改成排程 ${pad(Math.floor(min / 60))}:${pad(min % 60)}` : '請先在下方勾選要排程的粉專');
  }

  function draftText() {
    const id = articleId($('link').value);
    const slug = slugOf($('rdSlug').value, $('title').value);
    const kind = $('rdKind')?.dataset.kind || 'default';
    return (id || !rdNeedsId(kind)) && slug ? rdText(id, slug, mode(), kind) : '待補文章網址或 SLUG';
  }

  function row(slot, item) {
    const r = el('div', 'rdb-row');
    if (slot.past) r.classList.add('past');
    r.append(el('span', 'rdb-t', item ? item.t : slot.m));
    if (item) {
      const [label, c] = kindOf(item.text);
      const tx = el('span', 'rdb-tx');
      if (label) tx.append(el('span', 'badge b-' + c, label), ' ');
      tx.append(item.text);
      tx.title = item.text;
      r.append(tx);
      return r;
    }
    if (pendingSlot && pendingSlot.day === st.day && pendingSlot.page === st.page && pendingSlot.min === slot.min && !slot.past) {
      r.classList.add('draft');
      const preview=el('span','rdb-draft-text');
      preview.append(el('small', '', '預排佔位 · 尚未送出'), el('span', 'rdb-draft-value', draftText()));
      r.append(preview);
      return r;
    }
    r.classList.add('gap');
    const tx = el('span', 'rdb-tx');
    if (slot.past) tx.textContent = '空白';
    else {
      tx.append(document.createTextNode('空白'));
      const ms = new Date(st.day + 'T00:00:00').getTime() + slot.min * 60000;
      if (check(ms).ok) {
        const b = el('button', 'rdb-place', '加入排程'); b.type = 'button';
        b.setAttribute('aria-label', `加入排程 ${slot.m}`);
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
      const retry = el('button', 'btn btn-secondary btn-reload', '重新讀取'); retry.type = 'button'; retry.addEventListener('click', () => load(true));
      box.append(retry);
      list.replaceChildren(box);
      if (badge) badge.hidden = true;
      return;
    }
    if (!st.data) return;
    const g = buildGrid(st.data.rows, { now: new Date(), date: st.day, range: st.data.range || { from: '08:00', to: '23:59' } });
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
      const block = el('section', 'rdb-hour-block');
      block.classList.toggle('is-current', h.slots.some((slot) => slot.isNow));
      block.append(hh);
      nodes.push(block);
      for (const s of h.slots) {
        if (s.isNow) { nowEl = el('div', 'rdb-now', '現在 ' + new Date().toTimeString().slice(0, 5)); }
        const items = s.items.filter((i) => i.filled);   // 預留格（/文字/）不列，那格算空檔
        if (!items.length) { if (s.inRange) block.append(row(s, null)); }
        else for (const it of items) block.append(row(s, it));
        if (s.isNow && nowEl) block.append(nowEl);
      }
    }
    if (!g.hours.length) nodes.push(el('p', 'rdb-empty', '這天沒有讀到任何稿子'));
    const keep = list.scrollTop;
    list.replaceChildren(...nodes);
    if (nowEl && !st.scrolled) { st.scrolled = true; list.scrollTop = Math.max(0, nowEl.offsetTop - list.offsetTop - 120); }
    else list.scrollTop = keep;
  }

  function paintQ() {
    qBody.replaceChildren();
    const msgBox = (text, cls) => { const p = el('p', 'rdq-msg' + (cls ? ' ' + cls : ''), text); qBody.append(p); return p; };
    if (st.qErr && !st.q) {
      qCount.textContent = '';
      const p = msgBox(st.qErr, 'err');
      if (st.qErr.indexOf('尚未啟用') < 0) { const b = el('button', 'btn btn-secondary rdq-retry', '再試一次'); b.type = 'button'; b.addEventListener('click', () => loadQ(true)); p.append(b); }
      return;
    }
    if (!st.q) { qCount.textContent = ''; msgBox('讀取中…'); return; }
    const now = new Date(), nowMin = st.day === today() ? now.getHours() * 60 + now.getMinutes() : null;
    const { groups, count } = pickQ2359(st.q, nowMin);
    qCount.textContent = count ? `${count} 則` : '';
    if (!groups.length) { msgBox(nowMin == null ? '這天沒有已填入的 2359／網新影片。' : '現在前後 2 小時內，沒有已填入的 2359／網新影片。'); return; }
    for (const g of groups) {
      const h = el('div', 'rdq-grp' + (g.state === 'now' ? ' cur' : ''));
      h.append(el('span', '', `${g.t}–${g.t.slice(0, 2)}:59`), el('span', 'rdq-state', g.state === 'now' ? '● 現在' : g.state === 'next' ? '之後' : g.state === 'past' ? '已過' : ''));
      qBody.append(h);
      g.items.forEach((it, i) => {
        const r = el('div', 'rdq-it');
        r.append(el('span', 'rdq-no', '#' + (i + 1)), el('span', 'rdq-tx', it.text));
        r.title = it.text;
        qBody.append(r);
      });
    }
    const cur = qBody.querySelector('.rdq-grp.cur');
    if (cur && !st.qScrolled) { st.qScrolled = true; qBody.scrollTop = Math.max(0, cur.offsetTop - qBody.offsetTop - 8); }
  }
  async function loadQ(fresh = false) {
    const seq = ++st.qSeq;
    try {
      const d = await tb.api.call('/rundown/q2359', { method: 'POST', body: { date: st.day, page: st.page, ...(fresh ? { fresh: true } : {}) } });
      if (seq !== st.qSeq) return;
      st.q = Array.isArray(d.blocks) ? d.blocks : []; st.qErr = '';
    } catch (e) {
      if (seq !== st.qSeq) return;
      if (st.q) return;   // 重讀失敗：保留舊資料
      st.qErr = e && e.code === 'rundown_noread' ? '2359 清單尚未啟用：Apps Script 要貼上最新的 rundown.gs 並重新部署。'
        : e && e.code === 'rundown_off' ? 'RD 尚未設定。' : '讀取 2359 清單失敗：' + ((e && e.message) || '失敗');
    }
    if (seq === st.qSeq) paintQ();
  }

  async function load(fresh = false) {
    loadQ(fresh);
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
      if (st.data) { st.stale = '重讀失敗，顯示的是上次讀到的內容'; return; }   // 重讀失敗：保留舊資料
      st.data = null;
      st.err = e && e.code === 'rundown_noread' ? 'RD 讀取尚未設定：Apps Script 要先貼上讀取補丁（docs/rundown-gs-read.md）。'
        : e && e.code === 'rundown_off' ? 'RD 尚未設定（管理頁「Rundown 連線」）。'
        : 'RD 讀取失敗：' + ((e && e.message) || '失敗');
    } finally {
      if (seq === st.seq) {
        st.triedAt = Date.now(); st.loading = false;
        if (st.err || st.stale) fx.fail(reload, null); else fx.ok(reload, '已更新', null, paintCountdown);
        paint();
      }
    }
  }

  const resetQ = () => { st.q = null; st.qErr = ''; st.qScrolled = false; paintQ(); };
  const setPage = (p) => { if (p === st.page) return; st.page = p; st.data = null; st.scrolled = false; resetQ(); load(); };
  seg.addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) setPage(b.dataset.page); });
  reload.addEventListener('click', () => load(true));
  prev.addEventListener('click', () => { st.day = shift(st.day, -1); st.data = null; resetQ(); st.openPast = true; st.scrolled = false; load(); });
  next.addEventListener('click', () => { st.day = shift(st.day, 1); st.data = null; resetQ(); st.openPast = st.day < today(); st.scrolled = false; load(); });
  document.addEventListener('fbpost:rd-written', () => load(true));
  const refreshPreview = () => {
    if (!pendingSlot) return;
    const ms = new Date(pendingSlot.day + 'T00:00:00').getTime() + pendingSlot.min * 60000;
    if (!matchesSlot(targets(), pendingSlot.page, ms)) {
      pendingSlot = null;
      paint();
      return;
    }
    const current = list.querySelector('.rdb-draft-value');
    if (current) current.textContent = draftText();
  };
  for (const id of ['link', 'rdSlug', 'title']) $(id).addEventListener('input', refreshPreview);
  document.addEventListener('fbpost:rd-kind', refreshPreview);
  document.addEventListener('fbpost:draft-change', refreshPreview);
  document.addEventListener('fbpost:targets-change', refreshPreview);
  // 每 5 分鐘重讀；分頁在背景時不讀，回來時超過 5 分鐘就讀
  setInterval(() => {
    if (document.hidden || !root.isConnected || root.offsetParent === null) return;
    paintCountdown();
    if (!st.loading && st.triedAt && Date.now() - st.triedAt >= AUTO_MS) load();
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !st.loading && Date.now() - st.triedAt >= AUTO_MS) load(); });
  // 每分鐘重畫（現在時間線、過去的格子），不重讀
  setInterval(() => { if (st.data && !document.hidden) { paint(); paintQ(); } }, 60000);

  st.page = PAGES.includes(defaultPage()) ? defaultPage() : 'news';
  load();

  return {
    reload: (fresh = true) => load(fresh),
    // 值班改了：切到值班社群的 RD 區段，沒有對應的回主粉（新聞）
    follow: () => setPage(PAGES.includes(defaultPage()) ? defaultPage() : 'news'),
    // 對帳：某天某 RD 區段讀過的文章 ID；沒讀過回 null
    idsFor: (date, page) => st.ids.get(`${date}|${page}`) || null,
    current: () => ({ date: st.day, page: st.page }),
    setPage
  };
}
