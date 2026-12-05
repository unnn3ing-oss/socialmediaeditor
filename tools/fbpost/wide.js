// 網頁版滿版三欄：左 RD 狀態｜中 新增發文（常駐）｜右 已排程／已發佈列表
//   寬版（html.wide）＝不是外掛側邊欄、視窗寬 >820px、而且有新增發文權限；其他情況（外掛側邊欄、手機）畫面完全不變
//   <1600px 另有兩種版面：A 抽屜（左右收成側邊條，點了滑出）、B 三欄縮小（預設）；用 class 切換，不重建 DOM
//   對外掛點：window.fbpostWide = { isWide(), onChange(fn), closeDrawers() }；左欄容器 #rdBoardBody、徽章 #rdRailBadge
import { $ } from './util.js';

const KEY = 'tbx.fbpost.wideMode';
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
    if (e.key !== 'Escape' || e.defaultPrevented || !drawer || !$('timePop').hidden || !$('tpMenu').hidden || !$('bgqPop').hidden || $('cfDlg').open || $('dutyDlg').open) return;
    e.preventDefault(); const was = drawer; closeDrawers(); $(was === 'l' ? 'railL' : 'railR').focus();
  });
  for (const mq of [mqWide, mqFull, mqB]) mq.addEventListener('change', apply);
  addEventListener('resize', () => { if (on) measure(); });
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
