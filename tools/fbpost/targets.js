// 粉專膠囊：沒勾＝外框；已勾＝藍底，左半勾選、右半「立即▾／排程 HH:MM▾」先跳小選單（立即發布／排程發布…）
import { $, hscroll } from './util.js';
import { timeStr, check, plus } from './time.js';

// 預設排程時間：現在＋30 分，進位到下一個 10 分
const defaultAt = () => { const ms = plus(Date.now(), 30); return Math.ceil(ms / 600000) * 600000; };

// defaults()：值班粉專 id（開始、清空時自動勾選）
export function createTargets({ timePop, onChange, defaults = () => [] }) {
  hscroll($('pages'));   // 粉專一列左右滑（滾輪也可以）
  let pages = [], fbPages = [], thPages = [];   // pages＝臉書粉專＋Threads 帳號（id 以 th: 開頭、名稱「〇〇 Threads」）
  const sel = new Map();   // pageId -> { on, sched, at(ms) }
  const nodes = new Map(); // pageId -> { chip, left, right }
  const locked = new Set(); // 重新編輯：已成功的粉專（灰掉、不能勾、送出時跳過）
  const late = (s) => s.on && s.sched && !check(s.at).ok;

  function paint(id) {
    const s = sel.get(id), n = nodes.get(id), lk = locked.has(id);
    n.chip.classList.toggle('on', s.on && !lk);
    n.chip.classList.toggle('done', lk);
    n.chip.classList.toggle('late', !lk && late(s));
    n.left.setAttribute('aria-pressed', String(s.on && !lk));
    n.left.disabled = lk;
    n.done.hidden = !lk;
    n.right.hidden = !s.on || lk;
    n.right.textContent = s.sched ? `排程 ${timeStr(s.at)} ▾` : '立即 ▾';
    n.right.classList.toggle('bad', s.sched && !check(s.at).ok);
  }

  function render() {
    const box = $('pages'); box.textContent = ''; nodes.clear();
    // 值班粉專排前面，其餘照原順序（勾選與時間存在 sel，重排不影響）
    const d = defaults();
    const ordered = [...pages.filter((p) => d.includes(p.id)), ...pages.filter((p) => !d.includes(p.id))];
    ordered.forEach((p) => {
      const s = sel.get(p.id) || { on: defaults().includes(p.id), sched: false, at: defaultAt() };
      sel.set(p.id, s);
      const chip = document.createElement('span'); chip.className = 'chip'; chip.dataset.page = p.id;
      const left = document.createElement('button'); left.type = 'button'; left.className = 'chip-l';
      const box2 = document.createElement('span'); box2.className = 'box'; box2.setAttribute('aria-hidden', 'true');
      const nm = document.createElement('span'); nm.textContent = p.name || p.short;
      const done = document.createElement('span'); done.className = 'chip-done'; done.textContent = '已成功'; done.hidden = true;
      left.append(box2, nm, done);
      const right = document.createElement('button'); right.type = 'button'; right.className = 'chip-r';
      right.setAttribute('aria-label', p.short + ' 發布時間');
      left.onclick = () => { s.on = !s.on; if (!s.on && timePop.isOpen()) timePop.close(); paint(p.id); onChange(); };
      right.onclick = () => timePop.open(right, s, () => { paint(p.id); onChange(); });
      chip.append(left, right);
      box.append(chip);
      nodes.set(p.id, { chip, left, right, done });
      paint(p.id);
    });
    onChange();
  }

  return {
    setPages(list) { fbPages = list; pages = [...fbPages, ...thPages]; render(); },
    // Threads 帳號：[{ id, short }] → 膠囊只顯示後台簡稱，同一個立即／排程選單；預設不勾
    setThreads(list) { thPages = (list || []).map((a) => ({ id: 'th:' + a.id, short: `${a.short} Threads`, name: a.short, threads: true, rd: a.rd || '', noTextUtm: false })); pages = [...fbPages, ...thPages]; render(); },
    threadsOn: () => pages.some((p) => p.threads && sel.get(p.id) && sel.get(p.id).on && !locked.has(p.id)),
    pages: () => pages,
    page: (id) => pages.find((x) => x.id === id) || null,
    shortOf: (id) => { const p = pages.find((x) => x.id === id); return p ? p.short : id; },
    count: () => pages.filter((p) => sel.get(p.id) && sel.get(p.id).on && !locked.has(p.id)).length,
    // 回傳 { targets: [{ page, at(秒)|null }] } 或 { error }
    collect() {
      const targets = [];
      for (const p of pages) {
        const s = sel.get(p.id); if (!s || !s.on || locked.has(p.id)) continue;
        if (!s.sched) { targets.push({ page: p.id, at: null }); continue; }
        const c = check(s.at);
        if (!c.ok) return { error: `${p.short}：${c.msg}` };
        targets.push({ page: p.id, at: Math.floor(s.at / 1000) });
      }
      return { targets };
    },
    reset() { locked.clear(); const d = defaults(); for (const [id, s] of sel) { s.on = d.includes(id); s.sched = false; s.at = defaultAt(); } for (const id of nodes.keys()) paint(id); onChange(); },
    // 同步發文（數據報表趨勢）：只勾指定的粉專（不套值班預設）
    only(ids) { locked.clear(); for (const [id, s] of sel) { s.on = ids.includes(id); s.sched = false; s.at = defaultAt(); } for (const id of nodes.keys()) paint(id); onChange(); },
    // 幫直出：全部不勾（不套值班預設）
    none() { locked.clear(); for (const s of sel.values()) { s.on = false; s.sched = false; s.at = defaultAt(); } for (const id of nodes.keys()) paint(id); onChange(); },
    // 背景送出／重新編輯：各粉專勾選與時間
    state: () => [...sel].map(([id, s]) => ({ id, on: s.on && !locked.has(id), sched: s.sched, at: s.at })),
    // okIds：已成功的粉專（鎖住）；其他照當時的勾選與時間
    load(list, okIds = []) {
      if (timePop.isOpen()) timePop.close();
      locked.clear(); for (const id of okIds) locked.add(id);
      const m = new Map((list || []).map((x) => [x.id, x]));
      for (const [id, s] of sel) { const x = m.get(id); s.on = !!(x && x.on) && !locked.has(id); s.sched = !!(x && x.sched); s.at = x && Number.isFinite(x.at) ? x.at : defaultAt(); }
      for (const id of nodes.keys()) paint(id);
      onChange();
    },
    // 勾了但排程時間不合法（已過、太近）的粉專
    lateList: () => pages.filter((p) => sel.get(p.id) && !locked.has(p.id) && late(sel.get(p.id))).map((p) => ({ id: p.id, short: p.short, at: sel.get(p.id).at, msg: check(sel.get(p.id).at).msg })),
    lockedIds: () => [...locked],
    // 寬版左欄「排這裡」：已勾選（未鎖住）的粉專全部改成排程到 ms；回傳改了幾個
    scheduleChecked(ms) {
      if (timePop.isOpen()) timePop.close();
      let n = 0;
      for (const [id, s] of sel) { if (!s.on || locked.has(id)) continue; s.sched = true; s.at = ms; n++; paint(id); }
      if (n) onChange();
      return n;
    },
    repaint() { for (const id of nodes.keys()) paint(id); },
    // 值班粉專改了：重排（值班排前面）；還沒勾任何粉專時才套用勾選（不蓋掉正在編輯的勾選）
    applyDefaults() {
      if (timePop.isOpen()) timePop.close();
      render();
      if (!pages.some((p) => sel.get(p.id) && sel.get(p.id).on)) this.reset();
    }
  };
}
