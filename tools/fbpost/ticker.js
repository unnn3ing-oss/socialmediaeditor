// 排程發布頁首「社群即時」（值班粉專含「新聞」、且有 ticker 權限才顯示）：
//   左邊「社群PV 約 N /分」（數字更新時有刷過去的效果）、右邊上下翻滾的跑馬燈，列出社群流量明顯衝起來的文章。
//   資料 GET /fb/trends/social-ticker（server/fb/trends.js；後端共用快取 60 秒，回 nextRefreshAt／stale）。
//   數字依 nextRefreshAt 更新；文章清單每 ITEMS_EVERY（5 分鐘）才換一次；跑馬燈每 ROW_MS（5 秒）換下一篇，滑鼠或鍵盤停留時暫停。
//   點一篇＝onPick(item)（開新增發文、帶入文章網址）。更新失敗保留上次畫面。
import { $ } from './util.js';
import { isShown, onShownChange } from '../../ui/paneactive.js';

export const TICKER_PAGE = '新聞';     // 值班粉專的簡稱含這個才顯示
export const ROW_MS = 5000;
export const ITEMS_EVERY = 5 * 60 * 1000;
const FAIL_WAIT = 30000;               // 略舊或失敗：至少等 30 秒
const MAX_WAIT = 90000;
const fmt = (n) => Number(n).toLocaleString('en-US');
const reduced = () => !!(globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

export function createTicker({ tb, onPick, canPick = () => true }) {
  const root = $('socTick'), key = $('socKey'), num = $('socNum'), st = $('socSt'), row = $('socRow'), roll = $('socRoll');
  let allowed = false, newsDuty = false, running = false;
  let timer = 0, rowTimer = 0, pending = false, hold = false;
  let items = [], itemsAt = 0, idx = 0, windowsOk = true;
  let pv = null, lastOk = 0, failed = false, stale = false;

  const shown = () => allowed && newsDuty;

  function setNum(v) {
    const txt = v == null ? '—' : fmt(v);
    const cur = num.querySelector('.n');
    if (!cur) { num.innerHTML = ''; const s = document.createElement('span'); s.className = 'n'; s.textContent = txt; num.append(s); return; }
    if (cur.textContent === txt) return;
    if (reduced() || !shown() || pv == null) { cur.textContent = txt; return; }
    for (const old of num.querySelectorAll('.nx')) old.remove();
    const next = document.createElement('span'); next.className = 'n nx'; next.textContent = txt; num.append(next);
    key.classList.remove('sweep'); void key.offsetWidth; key.classList.add('sweep');   // 刷過去：亮光掃過＋數字往上滾
    requestAnimationFrame(() => { cur.classList.add('out'); next.classList.add('in'); });
    setTimeout(() => { if (!next.isConnected) return; cur.remove(); next.className = 'n'; }, 520);
  }

  function status() {
    // 略舊：資料來自後端上次快照；失敗：這次沒讀到，畫面保留上次
    st.textContent = failed ? '讀不到，稍後重試' : stale ? '資料略舊' : '';
    root.classList.toggle('is-stale', failed || stale);
  }

  function rows() {
    stopRoll(); idx = 0;
    roll.style.transition = 'none'; roll.style.transform = 'translateY(0)';
    const mk = (cls, inner) => `<span class="soc-row${cls}">${inner}</span>`;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    if (!items.length) {
      const msg = !lastOk ? '讀取中…' : windowsOk ? '目前沒有明顯衝起來的文章' : '暫時無法判斷衝起來的文章';
      roll.innerHTML = mk(' is-empty', `<span class="ttl">${msg}</span>`);
      row.disabled = true; row.removeAttribute('title'); row.setAttribute('aria-label', msg);
    } else {
      const html = (it, i) => mk(it.accel == null || it.accel >= 1.5 ? ' hot' : '',
        `<span class="rk">${i + 1}</span><span class="ttl">${esc(it.title)}</span><span class="spv">約 ${fmt(it.recent)} /5分</span>`
        + `<span class="acc">${it.accel == null ? '新' : '▲ ' + it.accel.toFixed(1) + 'x'}</span>`);
      const all = items.map(html); if (items.length > 1) all.push(html(items[0], 0));   // 尾端接回第一列，無縫循環
      roll.innerHTML = all.join('');
      row.disabled = !canPick();
      current();
      startRoll();
    }
    requestAnimationFrame(() => requestAnimationFrame(() => { roll.style.transition = ''; }));
  }
  function current() {
    const it = items[idx % Math.max(items.length, 1)];
    if (!it) return;
    row.title = it.title;
    row.setAttribute('aria-label', `第 ${idx % items.length + 1} 篇：${it.title}，約 ${fmt(it.recent)} 次瀏覽（近 5 分鐘）${canPick() ? '，按下帶到新增發文' : ''}`);
  }
  function stopRoll() { clearInterval(rowTimer); rowTimer = 0; }
  function startRoll() {
    stopRoll();
    if (items.length < 2 || reduced()) return;   // 只有一篇不翻；減少動態的人不自動翻（仍可 Tab 進去按）
    rowTimer = setInterval(() => {
      if (hold || !isShown() || !shown()) return;
      idx++;
      roll.style.transform = `translateY(calc(-100cqh * ${idx}))`;   // 一列＝視窗高（cqh 跟著 .soc-t 的實際高度，不量像素，不會越翻越歪）
      current();
      if (idx === items.length) setTimeout(() => {   // 翻到尾端的第一列複本後，瞬間跳回真正的第一列
        roll.style.transition = 'none'; roll.style.transform = 'translateY(0)'; idx = 0;
        requestAnimationFrame(() => requestAnimationFrame(() => { roll.style.transition = ''; }));
      }, 520);
    }, ROW_MS);
  }

  async function poll() {
    clearTimeout(timer); timer = 0;
    if (!running || pending) return;
    if (!isShown()) return;   // 回到前景（或被切回這個工具）再讀
    pending = true;
    let wait = FAIL_WAIT;
    try {
      const d = await tb.api.call('/fb/trends/social-ticker');
      if (d && typeof d === 'object') {
        failed = false; stale = d.stale === true; lastOk = Date.now(); windowsOk = d.windowsAvailable !== false;
        setNum(d.pvMin == null ? null : d.pvMin); pv = d.pvMin == null ? null : d.pvMin;
        // 文章清單每 5 分鐘才換（第一次、還是空的、或換了值班都立刻換）
        if (!itemsAt || Date.now() - itemsAt >= ITEMS_EVERY) {
          items = Array.isArray(d.items) ? d.items.filter((x) => x && x.href && x.title) : [];
          itemsAt = Date.now(); rows();
        }
        const due = Number(d.nextRefreshAt) - Date.now();
        wait = Number.isFinite(due) ? Math.min(Math.max(due + Math.random() * 3000, 5000), MAX_WAIT) : 60000;
        if (stale) wait = Math.max(wait, FAIL_WAIT);
      } else failed = true;
    } catch { failed = true; if (!lastOk) rows(); }   // 失敗：保留上次畫面
    pending = false;
    status();
    if (running) timer = setTimeout(poll, wait);
  }

  function apply() {
    root.hidden = !shown();
    if (shown() && !running) { running = true; poll(); }
    else if (!shown() && running) { running = false; clearTimeout(timer); timer = 0; stopRoll(); }
    else if (shown()) startRoll();
  }
  row.addEventListener('mouseenter', () => { hold = true; });
  row.addEventListener('mouseleave', () => { hold = false; });
  row.addEventListener('focus', () => { hold = true; });
  row.addEventListener('blur', () => { hold = false; });
  row.addEventListener('click', () => { const it = items[idx % Math.max(items.length, 1)]; if (it && canPick()) onPick(it); });
  onShownChange(() => { if (isShown() && running && !timer && !pending) poll(); });
  setNum(null);
  rows();

  return {
    // 有沒有 ticker 權限（/fb/me 讀完才知道）
    allow(v) { allowed = v !== false; apply(); },
    // 目前值班粉專的簡稱們；含「新聞」才顯示。換了值班就重新抓清單
    setDuty(shorts) {
      const on = (shorts || []).some((s) => String(s || '').includes(TICKER_PAGE));
      if (on === newsDuty) { apply(); return; }
      newsDuty = on; itemsAt = 0; apply();
    },
    // 發文權限改變（canPost）時重畫可不可以點
    refresh() { row.disabled = !items.length || !canPick(); }
  };
}
