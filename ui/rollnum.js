// 捲動數字：數字變動時，有變的那幾位像里程表一樣捲動（變大往上捲、變小往下捲）。
//   用法：在會變動的數字元素加 data-roll="穩定的鍵"（同一個位置每次重畫要用同一個鍵），重畫完呼叫 rollNumbers(容器)。
//   第一次出現、數字沒變、或使用者偏好減少動態時不動畫。DOM 的 textContent 一律是最新的完整數字（動畫用 ::before 畫舊的那一位）。
//   純函式 diffDigits 可在 Node 單元測試。
const last = new Map();   // 鍵 → 上次顯示的文字

// 回傳 { dir:'up'|'down'|'', cells:[{ ch, old }] }：cells 與新文字每個字元一一對應，old 是要捲掉的舊位數（沒有就 ''）
export function diffDigits(prev, next) {
  const a = String(prev ?? ''), b = String(next ?? '');
  const val = (t) => (/\d/.test(t) ? Number(t.replace(/[^0-9.\-]/g, '')) : NaN);
  const pn = val(a), nn = val(b);
  const dir = a === b || Number.isNaN(pn) || Number.isNaN(nn) || pn === nn ? '' : nn > pn ? 'up' : 'down';
  const cells = [...b].map((ch) => ({ ch, old: '' }));
  if (!dir) return { dir, cells };
  const digits = (s) => [...s].map((c, i) => [c, i]).filter(([c]) => /\d/.test(c)).map(([, i]) => i);
  const ai = digits(a), bi = digits(b);
  // 由右往左對齊每一位數字（千分位逗號不算）
  for (let k = 1; k <= bi.length; k++) {
    const nIdx = bi[bi.length - k], oIdx = ai[ai.length - k];
    const oldCh = oIdx == null ? '' : a[oIdx];
    if (oldCh !== b[nIdx]) cells[nIdx].old = oldCh === '' ? '0' : oldCh;   // 位數變多時新位數從 0 捲出來
  }
  return { dir, cells };
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById('rn-style')) return;
  const s = document.createElement('style'); s.id = 'rn-style';
  s.textContent = `
.rn { display: inline-block; overflow: clip; line-height: inherit; }   /* clip 不會改變基線，周圍文字不位移 */
.rn-i { position: relative; display: inline-block; }
.rn-i::before { content: attr(data-old); position: absolute; inset-inline-start: 0; }
.rn-i.rn-up { animation: rn-up var(--rn-ms, .55s) cubic-bezier(.2, .8, .2, 1) both; }
.rn-i.rn-up::before { inset-block-start: -100%; }
.rn-i.rn-down { animation: rn-down var(--rn-ms, .55s) cubic-bezier(.2, .8, .2, 1) both; }
.rn-i.rn-down::before { inset-block-start: 100%; }
@keyframes rn-up { from { transform: translateY(100%); } }
@keyframes rn-down { from { transform: translateY(-100%); } }
@media (prefers-reduced-motion: reduce) { .rn-i { animation: none !important; } .rn-i::before { content: none; } }`;
  document.head.append(s);
}

// 單一元素：用 data-roll 鍵比對上次的文字，有變就捲
export function rollElement(el, scope = '') {
  const key = scope + '|' + el.dataset.roll, next = el.textContent;
  const prev = last.get(key);
  last.set(key, next);
  if (prev == null || prev === next || reduced()) return false;
  const { dir, cells } = diffDigits(prev, next);
  if (!dir || !cells.some((c) => c.old)) return false;
  ensureStyle();
  el.replaceChildren(...cells.map((c) => {
    if (!c.old) return document.createTextNode(c.ch);
    const box = document.createElement('span'); box.className = 'rn';
    const inner = document.createElement('span'); inner.className = 'rn-i rn-' + dir; inner.dataset.old = c.old; inner.textContent = c.ch;
    box.append(inner);
    return box;
  }));
  setTimeout(() => { if (el.textContent === next && el.querySelector('.rn')) el.textContent = next; }, 700);   // 動畫結束後還原成純文字
  return true;
}

// 容器內（含自己）所有 [data-roll]；重畫完呼叫。回傳有動畫的數量
export function rollNumbers(root, scope = root?.id || '') {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  const list = [...root.querySelectorAll('[data-roll]')];
  if (root.dataset?.roll) list.unshift(root);
  let n = 0;
  for (const el of list) if (rollElement(el, scope)) n++;
  return n;
}

// 測試用：清掉記憶
export const resetRoll = () => last.clear();
