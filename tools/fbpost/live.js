// 即時狀態（外掛側邊欄＝新增發文標題列；網頁＝列表頁頂端「已連線」右邊）：綠燈＝留言都正常；紅燈＋紅色光暈閃爍＝有留言失敗
//   游標移上（或鍵盤聚焦）跳小視窗列出問題（粉專、第幾則、簡短概述、貼文摘要）；點按鈕才到「已發佈」列表
//   資料：/staff/me/notices（只查 D1，不打臉書；權限組沒開「接收留言失敗通知」就隱藏）
//   畫面開著時每 2 分鐘讀一次（分頁在背景不讀），新增發文打開／關閉時也讀一次
import { $, alertLine, postWait } from './util.js';
import { isShown, onShownChange } from '../../ui/paneactive.js';

const POLL_MS = 2 * 60 * 1000;

// 背景送出（外掛側邊欄）：setQueue({ active, fail }) 讓按鈕顯示「即時狀態・送出中 N」（轉圈）／「即時狀態・失敗 N」（紅）；
//   清單裡有背景送出的發文時，點按鈕改呼叫 onQueueClick（打開清單），不直接到已發佈
export function createLive({ tb, onClick, onQueueClick } = {}) {
  const el = $('liveState'), tip = $('liveTip'), wrap = el.parentElement;
  const MAX_ROWS = 5;
  let hover = false, enabledNow = false, q = { active: 0, fail: 0, ok: 0, total: 0 };
  let items = [], last = 0, req = 0, pending = null, okUntil = 0, okTimer = 0;
  // 失敗分清楚（2026-12-01）：貼文失敗＝背景送出失敗；留言失敗＝留言通知（「貼文尚未發布」不算失敗，另計等待發布）
  const cFail = () => items.filter((x) => !postWait(x.error));
  const cWait = () => items.filter((x) => postWait(x.error));
  function paint(enabled = enabledNow) {
    enabledNow = enabled;
    el.hidden = !enabled && !q.total;
    const cf = cFail().length, cw = cWait().length;
    const bad = cf > 0 || q.fail > 0;
    const flash = !bad && !q.active && okUntil > Date.now();
    el.classList.toggle('is-bad', bad);
    el.classList.toggle('is-wait', !bad && cw > 0);
    el.classList.toggle('is-sending', q.active > 0 && !flash);
    el.classList.toggle('is-okflash', flash);
    const parts = [q.fail ? `貼文失敗 ${q.fail}` : '', cf ? `留言失敗 ${cf}` : ''].filter(Boolean);
    // 外掛側邊欄寬度有限：有狀態時拿掉「即時狀態・」，膠囊才放得進標題列同一列
    const pre = document.documentElement.classList.contains('is-side') ? '' : '即時狀態・';
    $('liveText').textContent = flash ? '送出成功'
      : q.active ? `${pre}送出中 ${q.active}`
      : parts.length === 2 ? parts.join('・')
      : parts.length ? pre + parts[0]
      : cw ? `${pre}等待發布 ${cw}`
      : q.ok && !document.documentElement.classList.contains('is-side') ? `${pre}已送出 ${q.ok}` : '即時狀態';
    const pages = [...new Set(items.map((x) => x.pageName))].join('、');
    const text = cf ? `留言失敗 ${cf} 則（${pages}）` : cw ? `貼文尚未發布 ${cw} 則（${pages}）` : '留言都正常';
    el.removeAttribute('title');   // 改用小視窗，不用瀏覽器的提示
    el.setAttribute('aria-label', '即時狀態：' + (flash ? '送出成功，' : '') + (q.fail ? `貼文失敗 ${q.fail} 則，` : '') + text + (bad ? '，按一下到「已發佈」查看' : ''));
    fillTip(text, bad);
    showTip(hover);
  }
  function fillTip(text, bad) {
    tip.textContent = '';
    // 背景送出摘要在上面（點按鈕打開清單），留言失敗照樣列在下面
    if (q.total) {
      const h = document.createElement('p'); h.className = 'live-q';
      h.textContent = ['背景送出', q.active ? `送出中 ${q.active} 則` : '', q.fail ? `貼文失敗 ${q.fail} 則` : '', q.ok ? `完成 ${q.ok} 則` : ''].filter(Boolean).join('・');
      tip.append(h);
    }
    if (!items.length) {
      tip.append(items.length ? '' : '留言都正常');
      if (q.total) { const p = document.createElement('p'); p.textContent = '按「即時狀態」打開清單'; tip.append(p); }
      return;
    }
    const ul = document.createElement('ul');
    for (const x of items.slice(0, MAX_ROWS)) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      const tag = document.createElement('span'); tag.className = 'fail-tag is-comment'; tag.textContent = '留言';
      b.append(tag, alertLine(x));
      if (postWait(x.error)) li.className = 'is-wait';
      li.append(b);
      if (x.title) { const s = document.createElement('span'); s.textContent = x.title; li.append(s); }
      ul.append(li);
    }
    tip.append(ul);
    const p = document.createElement('p');
    p.textContent = (items.length > MAX_ROWS ? `還有 ${items.length - MAX_ROWS} 則・` : '') + (q.total ? '按「即時狀態」打開清單' : '按「即時狀態」到已發佈列表');
    tip.append(p);
  }
  const popOpen = () => { const p = document.getElementById('bgqPop'); return !!p && !p.hidden; };
  // 小視窗打開後量位置：左右超出畫面就往內推（離邊 8px），膠囊被擠到哪都不會被切掉
  function fitTip() {
    tip.style.translate = '';
    if (tip.hidden) return;
    const r = tip.getBoundingClientRect(), vw = document.documentElement.clientWidth, M = 8;
    const dx = r.left < M ? M - r.left : r.right > vw - M ? Math.max(M - r.left, vw - M - r.right) : 0;
    if (dx) tip.style.translate = `${Math.round(dx)}px 0`;
  }
  function showTip(on) { hover = on; tip.hidden = !(on && !el.hidden) || popOpen(); fitTip(); }   // 清單開著時不疊小視窗
  wrap.addEventListener('mouseenter', () => showTip(true));
  wrap.addEventListener('mouseleave', () => showTip(el.matches(':focus-visible')));
  el.addEventListener('focus', () => showTip(true));
  el.addEventListener('blur', () => showTip(wrap.matches(':hover')));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !tip.hidden) { e.stopPropagation(); showTip(false); } });
  // 回傳排程發布（kind post）的失敗通知
  function refresh() {
    if (pending) return pending;
    const my = ++req;
    pending = (async () => {
      try {
        const d = await tb.api.call('/staff/me/notices');
        if (my !== req) return items;
        items = d && d.enabled && Array.isArray(d.items) ? d.items.filter((x) => x.kind === 'post') : [];
        last = Date.now();
        paint(!!(d && d.enabled));
      } catch { /* 讀不到維持原狀 */ }
      return items;
    })().finally(() => { pending = null; });
    return pending;
  }
  el.addEventListener('click', () => {
    showTip(false);
    if (q.total && onQueueClick) { onQueueClick(); return; }
    if (items.length && onClick) onClick(items);
  });
  // 網頁與側邊欄都定時讀（分頁在背景不讀）；新增發文打開／關閉時也讀一次
  const tick = () => { if (isShown() && Date.now() - last >= POLL_MS) refresh(); };
  refresh();
  setInterval(tick, 30 * 1000);
  onShownChange(tick);
  return { refresh, items: () => items,
    setQueue(c) { q = { active: c.active || 0, fail: c.fail || 0, ok: c.ok || 0, total: c.total || 0 }; paint(); },
    // 送出成功：綠底「✓ 送出成功」約 3 秒（有失敗時紅色優先）
    okFlash(ms = 3000) { okUntil = Date.now() + ms; clearTimeout(okTimer); okTimer = setTimeout(() => paint(), ms + 20); paint(); },
    hideTip: () => showTip(false),
    goList: () => { if (items.length && onClick) onClick(items); } };
}
