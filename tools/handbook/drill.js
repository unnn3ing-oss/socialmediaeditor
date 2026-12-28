// 直播檢查表（演練）：只檢查有沒有填，不通知任何人、不送出、不儲存到後端。
//   state 由呼叫端保存在記憶體（切速查／完整不清掉，登出時一起清）。
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v; else if (k === 'value') n.value = v; else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};

export function createDrill(block, state, disabled) {
  state.f = state.f || [];
  state.hand = state.hand || [];
  const inputs = block.fields.map((name, i) => el('input', { type: 'text', autocomplete: 'off', value: state.f[i] || '', disabled }));
  const result = el('div', { class: 'hb-result-msg', role: 'status' });
  const handMsg = el('div', { class: 'note hb-hand-msg', role: 'status' });
  function check() {
    const miss = inputs.map((x, i) => (x.value.trim() ? -1 : i)).filter((i) => i >= 0);
    inputs.forEach((x, i) => x.setAttribute('aria-invalid', String(!!state.checked && miss.includes(i))));
    result.replaceChildren();
    if (!state.checked) return;
    if (!miss.length) { result.append(el('div', { class: 'note ok' }, '都填了。這只代表資料完整，不代表已送達導播，請接著做封面交接。')); return; }
    const links = miss.flatMap((i, n) => {
      const b = el('button', { type: 'button', class: 'link' }, block.fields[i]);
      b.addEventListener('click', () => inputs[i].focus());
      return n ? ['、', b] : [b];
    });
    result.append(el('div', { class: 'note bad' }, `缺 ${miss.length} 項：`, links));
  }
  function hand() {
    const list = block.hand;
    const done = list.map((_, i) => !!state.hand[i]);
    const first = done.indexOf(false), last = done.lastIndexOf(true);
    handMsg.textContent = first < 0 ? '演練完成：每一項都確認了。'
      : last > first ? `「${list[last].label}」已打勾，但「${list[first].label}」還沒記錄，請回頭確認。`
        : `下一步是「${list[first].label}」。前一項完成不代表這項完成。`;
  }
  const form = el('form', { class: 'hb-six', novalidate: true },
    block.fields.map((name, i) => el('label', {}, name, inputs[i])),
    disabled ? null : el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, '檢查完整性')));
  form.addEventListener('submit', (e) => { e.preventDefault(); state.checked = true; check(); const bad = inputs.find((x) => !x.value.trim()); if (bad) bad.focus(); });
  form.addEventListener('input', () => { state.f = inputs.map((x) => x.value); if (state.checked) check(); });
  const boxes = block.hand.map((h, i) => {
    const box = el('input', { type: 'checkbox', 'data-hand': i, checked: state.hand[i], disabled });
    box.addEventListener('change', () => { state.hand[i] = box.checked; hand(); });
    return el('div', {}, el('b', {}, `${i + 1}. ${h.label}`), h.who ? el('span', { class: 'small muted' }, '負責：' + h.who) : null, el('label', { class: 'check' }, box, '演練打勾'));
  });
  check();
  if (block.hand.length) hand();
  const next = block.next ? el('input', { type: 'checkbox', checked: state.next, disabled }) : null;
  if (next) next.addEventListener('change', () => { state.next = next.checked; });
  return el('div', { class: 'hb-drill stack' },
    el('p', {}, el('span', { class: 'chip warn' }, '演練模式：只檢查有沒有填，不會通知導播')),
    form, result,
    block.hand.length ? [el('h4', {}, '封面交接'), el('div', { class: 'hb-hand' }, boxes), handMsg] : null,
    next ? [el('h4', {}, '隔日預發'), el('p', { class: 'note warn' }, block.next), el('label', { class: 'check' }, next, '有隔日預發，已寫進交接（演練）')] : null);
}
