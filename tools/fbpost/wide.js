// 網頁版滿版三欄：左 RD 狀態｜中 新增發文（常駐）｜右 已排程／已發佈列表
//   寬版（html.wide）＝不是外掛側邊欄、視窗寬 >820px、而且有新增發文權限；其他情況（外掛側邊欄、手機）畫面完全不變
//   <1600px 另有兩種版面：A 簡潔（左右收成側邊條，點了滑出）、B 展開（預設，三欄）；用 class 切換，不重建 DOM
//   兩側欄寬可拖曳（#gripL／#gripR、←→ 16px、雙擊恢復），存 localStorage tbx.fbpost.colw；視窗放不下時兩側按比例縮到最小值
//   對外掛點：window.fbpostWide = { isWide(), onChange(fn), closeDrawers() }；左欄容器 #rdBoardBody、徽章 #rdRailBadge
import { $ } from './util.js';

const KEY = 'tbx.fbpost.wideMode';
const COLW = 'tbx.fbpost.colw';                      // 兩側欄寬（使用者拖過才有）{ l, r }
// 欄寬範圍（px）；中欄至少要放得下 預覽 260＋輸入框 300＋內距
const COL = { l: { def: 320, min: 240, max: 480 }, r: { def: 380, min: 280, max: 560 } };
const CENTER_MIN = 680, KEY_STEP = 16;
const root = document.documentElement;
const mqWide = matchMedia('(min-width: 821px)');     // 手機以下不進寬版
const mqFull = matchMedia('(min-width: 1600px)');    // ≥1600 完整三欄，A／B 切換鈕隱藏
const mqB = matchMedia('(min-width: 1100px)');       // B 三欄縮小至少要 1100px，更窄一律用 A 抽屜

// 測試用開關（和 test.sendDelay、test.noDuty 同類）：sessionStorage test.noWide＝不進寬版，測試彈窗行為用
const forcedOff = () => { try { return !!sessionStorage.getItem('test.noWide'); } catch { return false; } };

export function createWide() {
  let canPost = false, on = false, mode = 'B', drawer = '', savedView = null;   // drawer：'' | 'l' | 'r'
  const subs = new Set();
  try { mode = localStorage.getItem(KEY) === 'A' ? 'A' : 'B'; } catch { /* 讀不到用預設 */ }
  let saved = {};
  try { const v = JSON.parse(localStorage.getItem(COLW) || '{}'); for (const k of ['l', 'r']) if (Number.isFinite(v[k])) saved[k] = v[k]; } catch { saved = {}; }
  const clampTo = (k, v) => Math.round(Math.min(COL[k].max, Math.max(COL[k].min, v)));
  const want = (k) => clampTo(k, saved[k] ?? COL[k].def);
  const gapPx = () => parseFloat(getComputedStyle(document.body).getPropertyValue('--wgap')) || 16;
  const room = () => innerWidth - 4 * gapPx() - CENTER_MIN;   // 兩側欄加起來最多能多寬
  let cur = { l: COL.l.def, r: COL.r.def };
  // 依視窗寬算出實際欄寬：放不下時兩側按比例縮到最小值（不改使用者存的值）
  function fitCols() {
    const st = document.body.style;
    if (!on || root.classList.contains('wide-a')) {
      st.removeProperty('--wl'); st.removeProperty('--wr');
      st.setProperty('--dl', want('l') + 'px'); st.setProperty('--dr', want('r') + 'px');
      return;
    }
    let l = want('l'), r = want('r');
    const over = l + r - room();
    if (over > 0) {
      const sl = l - COL.l.min, sr = r - COL.r.min, tot = sl + sr;
      if (tot > 0) { const cut = Math.min(over, tot); l -= Math.round(cut * sl / tot); r -= cut - Math.round(cut * sl / tot); }
    }
    cur = { l, r };
    st.setProperty('--wl', l + 'px'); st.setProperty('--wr', r + 'px');
    paintGrips();
  }
  function paintGrips() {
    for (const [id, k] of [['gripL', 'l'], ['gripR', 'r']]) {
      const g = $(id); if (!g) continue;
      g.setAttribute('aria-valuemin', String(COL[k].min)); g.setAttribute('aria-valuemax', String(COL[k].max)); g.setAttribute('aria-valuenow', String(cur[k]));
    }
  }
  function setCol(k, v, save) {
    const other = k === 'l' ? cur.r : cur.l;
    const v2 = Math.max(COL[k].min, Math.min(COL[k].max, room() - other, v));
    saved[k] = Math.round(v2);
    if (k === 'l') saved.r = other; else saved.l = other;   // 另一側維持目前看到的寬度
    if (save) { try { localStorage.setItem(COLW, JSON.stringify(saved)); } catch { /* 存不了也照用 */ } }
    fitCols();
  }
  function resetCol(k) { delete saved[k]; try { localStorage.setItem(COLW, JSON.stringify(saved)); } catch { /* 忽略 */ } fitCols(); }
  for (const [id, k, dir] of [['gripL', 'l', 1], ['gripR', 'r', -1]]) {
    const g = $(id); if (!g) continue;
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); g.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = cur[k];
      g.classList.add('dragging'); root.classList.add('col-resizing');
      const move = (ev) => setCol(k, w0 + dir * (ev.clientX - x0), false);
      const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.classList.remove('dragging'); root.classList.remove('col-resizing'); setCol(k, cur[k], true); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    });
    g.addEventListener('dblclick', () => resetCol(k));
    g.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setCol(k, cur[k] + dir * (e.key === 'ArrowRight' ? KEY_STEP : -KEY_STEP), true);
    });
  }

  // 抽屜浮層的上緣＝側邊條上緣（標題列不被蓋住）
  const measure = () => { const r = $('railL').getBoundingClientRect(); root.style.setProperty('--wide-top', Math.max(0, Math.round(r.top)) + 'px'); };
  function paintDrawer() {
    root.classList.toggle('drawer-l', drawer === 'l');
    root.classList.toggle('drawer-r', drawer === 'r');
    $('wideShade').hidden = !drawer;
    $('railL').setAttribute('aria-expanded', String(drawer === 'l'));
    $('railR').setAttribute('aria-expanded', String(drawer === 'r'));
    if (drawer) measure();
  }
  function setDrawer(d) { if (d === drawer) return; drawer = d; paintDrawer(); }
  const closeDrawers = () => setDrawer('');

  function paintMode() {
    const a = on && (mode === 'A' || !mqB.matches);
    root.classList.toggle('wide-a', a);
    root.classList.toggle('wide-b', on && !a);
    for (const b of document.querySelectorAll('#wideSeg [data-wm]')) { const m = b.dataset.wm === mode; b.classList.toggle('is-on', m); b.setAttribute('aria-pressed', String(m)); }
    if (!a || mqFull.matches) closeDrawers();
    fitCols();
  }
  function apply() {
    const want = canPost && !forcedOff() && !root.classList.contains('is-side') && mqWide.matches;
    if (want !== on) {
      on = want;
      root.classList.toggle('wide', on);
      // 右欄窄，列表一律用橫條；離開寬版還原使用者原本選的列表／卡片
      const card = $('listCard');
      if (on) { savedView = card.dataset.view || null; card.dataset.view = 'list'; }
      else { if (savedView) card.dataset.view = savedView; savedView = null; root.classList.remove('wide-a', 'wide-b'); closeDrawers(); }
      paintMode();
      for (const fn of [...subs]) { try { fn(on); } catch (e) { console.error(e); } }
    } else paintMode();
    if (on) measure();
  }

  $('wideSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-wm]'); if (!b) return;
    mode = b.dataset.wm === 'A' ? 'A' : 'B';
    try { localStorage.setItem(KEY, mode); } catch { /* 存不了也照切 */ }
    paintMode(); measure();
  });
  $('railL').addEventListener('click', () => setDrawer(drawer === 'l' ? '' : 'l'));
  $('railR').addEventListener('click', () => setDrawer(drawer === 'r' ? '' : 'r'));
  $('wideShade').addEventListener('click', closeDrawers);
  document.addEventListener('keydown', (e) => {
    // 排程時間小視窗、確認對話開著時由它們自己處理 Esc
    if (e.key !== 'Escape' || e.defaultPrevented || !drawer || !$('timePop').hidden || !$('tpMenu').hidden || !$('bgqPop').hidden || document.querySelector('#tbxConfirm[open]') || $('dutyDlg').open) return;
    e.preventDefault(); const was = drawer; closeDrawers(); $(was === 'l' ? 'railL' : 'railR').focus();
  });
  for (const mq of [mqWide, mqFull, mqB]) mq.addEventListener('change', apply);
  addEventListener('resize', () => { if (on) { measure(); fitCols(); } });
  // 測試或外殼事後才加 is-side 時也要退出寬版
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ['class'] });

  const api = {
    isWide: () => on,
    onChange: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    closeDrawers,
    openDrawer: (side) => { if (on && root.classList.contains('wide-a') && !mqFull.matches) setDrawer(side === 'l' ? 'l' : 'r'); },
    // 有新增發文權限才進寬版（app.js 讀完 /fb/me 後呼叫）
    setCanPost: (v) => { canPost = !!v; apply(); },
    // 這個畫面（網頁、有權限）會不會進寬版：先決定要不要等 /fb/me 再顯示，避免先閃一下舊版面
    maybe: () => !forcedOff() && !root.classList.contains('is-side') && mqWide.matches,
  };
  window.fbpostWide = { isWide: api.isWide, onChange: api.onChange, closeDrawers };
  return api;
}
