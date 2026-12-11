// 排行換位動畫（FLIP）：重畫清單前記下各項位置，重畫後讓同一項從舊位置滑到新位置
//   以 data-id 對應同一篇文章；新出現的項目淡入；使用者偏好減少動態時不播放
const reduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function setRowsAnimated(list, html, { ms = 450 } = {}) {
  const before = new Map();
  for (const el of list.children) if (el.dataset.id) before.set(el.dataset.id, el.getBoundingClientRect().top);
  list.innerHTML = html;
  if (!before.size || reduce() || typeof list.animate !== 'function') return 0;
  let moved = 0;
  for (const el of list.children) {
    const id = el.dataset.id;
    if (!id) continue;
    const old = before.get(id);
    if (old == null) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' }); continue; }
    const dy = old - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    moved++;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  return moved;
}
