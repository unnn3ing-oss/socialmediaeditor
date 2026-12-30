// 工作手冊新版文件（format 2）：行內內容的純函式與閱讀版排版。編輯器、預覽、前台閱讀、匯出共用同一份定義。
//   區塊：paragraph／heading(level 2,3)／bullet／ordered／todo／callout(tone)／divider。
//   行內：{ type:'text', text, marks:['b','i','u','s'], href } 或 { type:'pill', label, tone, icon, href }。
export const MARKS = ['b', 'i', 'u', 's'];
export const TONES = { gray: '灰', blue: '藍', red: '紅', green: '綠', yellow: '黃' };
export const ICONS = { '': '不放圖示', youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', line: 'LINE', tiktok: 'TikTok', person: '人員' };
export const PLATFORMS = { youtube: 'red', facebook: 'blue', instagram: 'yellow', threads: 'gray', line: 'green', tiktok: 'gray' };
export const CALLOUTS = { info: '提示', warning: '注意', danger: '警告' };
export const LISTS = ['bullet', 'ordered', 'todo'];

export const safeHref = (v) => (typeof v === 'string' && /^(https?:\/\/|mailto:)[^\s"<>]+$/i.test(v) ? v : '');

/* ---------- 行內內容：位置以「字元數」計，膠囊算一格 ---------- */
const size = (r) => (r.type === 'pill' ? 1 : r.text.length);
export const runsLength = (runs) => runs.reduce((n, r) => n + size(r), 0);
export const plainRuns = (runs = []) => runs.map((r) => (r.type === 'pill' ? r.label : r.text)).join('');
const sameStyle = (a, b) => (a.href || '') === (b.href || '') && (a.marks || []).join() === (b.marks || []).join();
const textRun = (text, marks, href) => ({ type: 'text', text, ...(marks?.length ? { marks: MARKS.filter((m) => marks.includes(m)) } : {}), ...(href ? { href } : {}) });

export function joinRuns(...lists) {
  const out = [];
  for (const r of lists.flat()) {
    if (r.type !== 'pill' && !r.text) continue;
    const last = out[out.length - 1];
    if (last && last.type === 'text' && r.type === 'text' && sameStyle(last, r)) out[out.length - 1] = textRun(last.text + r.text, last.marks, last.href);
    else out.push(r);
  }
  return out;
}
export function sliceRuns(runs, from = 0, to = runsLength(runs)) {
  const out = [];
  let at = 0;
  for (const r of runs) {
    const n = size(r), a = Math.max(0, from - at), b = Math.min(n, to - at);
    if (b > a) out.push(r.type === 'pill' ? r : textRun(r.text.slice(a, b), r.marks, r.href));
    at += n;
  }
  return out;
}
// 對選取範圍做事，前後不動
const within = (runs, from, to, fn) => joinRuns(sliceRuns(runs, 0, from), sliceRuns(runs, from, to).map(fn), sliceRuns(runs, to));
export function toggleMark(runs, from, to, mark) {
  const picked = sliceRuns(runs, from, to).filter((r) => r.type === 'text');
  const off = picked.length > 0 && picked.every((r) => r.marks?.includes(mark));
  return within(runs, from, to, (r) => (r.type === 'pill' ? r : textRun(r.text, off ? (r.marks || []).filter((m) => m !== mark) : [...(r.marks || []), mark], r.href)));
}
export const setLink = (runs, from, to, href) => within(runs, from, to, (r) => (r.type === 'pill' ? r : textRun(r.text, r.marks, safeHref(href))));
export const clearRuns = (runs, from, to) => within(runs, from, to, (r) => (r.type === 'pill' ? r : textRun(r.text)));

/* ---------- 收合區：toggle 標題＋後面標了 fold 的區塊是一組 ---------- */
export function units(list) {
  const out = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (b.fold && last?.[0].type === 'toggle') last.push(b); else out.push([b]);
  }
  return out;
}
// 前面沒有收合區可掛的 fold 拿掉
export function normalizeFold(list) {
  let inside = false;
  for (const b of list) {
    if (b.type === 'toggle') { delete b.fold; inside = true; }
    else if (!b.fold || !inside) { delete b.fold; inside = false; }
  }
}

/* ---------- 排版（瀏覽器） ---------- */
const el = (tag, cls, ...kids) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
export const pillNode = (p, link) => {
  const inner = [p.icon ? el('span', `hbd-ico hbd-ico-${p.icon}`) : null, p.label];
  const href = link && safeHref(p.href);
  const n = el(href ? 'a' : 'span', `hbd-pill hbd-tone-${p.tone || 'gray'}`, inner);
  if (href) { n.href = href; n.target = '_blank'; n.rel = 'noopener noreferrer'; }
  return n;
};
const WRAP = { b: 'strong', i: 'em', u: 'u', s: 's' };
export function inlineNodes(runs = [], { link = true, pill = (p) => pillNode(p, link) } = {}) {
  return runs.map((r) => {
    if (r.type === 'pill') return pill(r);
    let node = document.createTextNode(r.text);
    for (const m of r.marks || []) node = el(WRAP[m], '', node);
    const href = safeHref(r.href);
    if (href) { const a = el('a', '', node); a.href = href; if (link) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } node = a; }
    return node;
  });
}
// 放大看原圖
export function zoom(src, alt) {
  const img = el('img', '');
  img.src = src;
  img.alt = alt || '';
  const close = el('button', 'hbd-zoom-close', '關閉');
  close.type = 'button';
  const d = el('dialog', 'hbd-zoom', close, img);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', () => d.close());
  document.body.append(d);
  d.showModal();
}
function copyNode(b, inert) {
  const text = plainRuns(b.content);
  const body = el('div', 'hbd-copy-text', text);
  if (inert) return el('div', 'hbd-copy', body);
  const button = el('button', 'hbd-copy-btn', '複製');
  button.type = 'button';
  button.setAttribute('aria-live', 'polite');
  let timer = 0;
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); button.textContent = '已複製'; } catch {
      // 瀏覽器不給剪貼簿：先幫讀者選起來
      const range = document.createRange();
      range.selectNodeContents(body);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = '複製失敗，請按 ⌘C／Ctrl+C';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = '複製'; }, 3000);
  });
  return el('div', 'hbd-copy', body, button);
}
function buttonNode(b, inert) {
  const href = !inert && safeHref(b.href);
  const n = el(href ? 'a' : 'span', `hbd-button${href ? '' : ' hbd-off'}`, b.label);
  if (href) { n.href = href; n.target = '_blank'; n.rel = 'noopener noreferrer'; }
  return el('p', 'hbd-button-row', n);
}
// load(代號) → 圖片網址（可以是 Promise）
function figureNode(b, { inert, load }) {
  const img = el('img', '');
  img.alt = b.alt || b.caption || '';
  const view = el('button', 'hbd-shot', img);
  view.type = 'button';
  view.setAttribute('aria-label', `放大：${img.alt || '圖片'}`);
  view.addEventListener('click', () => { if (img.src) zoom(img.src, img.alt); });
  const missing = (text) => view.replaceWith(el('p', 'hbd-missing', text));
  const n = el('figure', 'hbd-figure', view, b.caption ? el('figcaption', '', b.caption) : null);
  n.style.width = `${b.width || 100}%`;
  if (!b.image || !load) missing(b.image ? '（圖片）' : '（圖片尚未上傳）');
  else Promise.resolve(load(b.image)).then((src) => { img.src = src; }, () => missing('圖片載入失敗'));
  return n;
}
function blockNode(b, opts) {
  const { inert } = opts;
  const inline = () => inlineNodes(b.content, { link: !inert });
  let n;
  if (b.type === 'heading') n = el(b.level === 3 ? 'h3' : 'h2', '', inline());
  else if (b.type === 'divider') n = el('hr', '');
  else if (b.type === 'image') n = figureNode(b, opts);
  else if (b.type === 'copy') n = copyNode(b, inert);
  else if (b.type === 'button') n = buttonNode(b, inert);
  else if (b.type === 'callout') n = el('div', `hbd-callout hbd-${b.tone || 'info'}`, el('strong', 'hbd-callout-label', CALLOUTS[b.tone] || CALLOUTS.info), el('div', '', inline()));
  else if (b.type === 'todo') {
    const box = el('input', '');
    box.type = 'checkbox';
    box.disabled = inert;   // 勾選只在這次瀏覽有效
    n = el('label', `hbd-todo hbd-in${b.indent || 0}`, box, el('span', '', inline()));
  } else n = el('p', '', inline());
  n.id = b.id;
  return n;
}
// 連續的清單項目併成同一個 ul／ol；停用的另外收在最下面
export function renderBlocks(blocks, { inert = false, load } = {}) {
  const out = [];
  let list = null;
  for (const unit of units(blocks)) {
    const b = unit[0];
    if (b.type === 'toggle') {
      list = null;
      const n = el('details', 'hbd-toggle', el('summary', '', inlineNodes(b.content, { link: !inert })),
        el('div', 'hbd-toggle-body', renderBlocks(unit.slice(1).map((x) => ({ ...x, fold: false })), { inert, load })));
      n.id = b.id;
      out.push(n);
    } else if (b.type === 'bullet' || b.type === 'ordered') {
      const tag = b.type === 'ordered' ? 'ol' : 'ul';
      if (!list || list.localName !== tag) { list = el(tag, 'hbd-list'); out.push(list); }
      const li = el('li', `hbd-in${b.indent || 0}`, inlineNodes(b.content, { link: !inert }));
      li.id = b.id;
      list.append(li);
    } else { list = null; out.push(blockNode(b, { inert, load })); }
  }
  return out;
}
export function renderDoc(article, { load, inert = false } = {}) {
  const active = article.blocks.filter((b) => !b.off), old = article.blocks.filter((b) => b.off);
  const retired = old.length ? el('details', 'hbd-retired', el('summary', '', `已停用項目（${units(old).length}）`),
    units(old).map((unit) => el('div', 'hbd-old', el('p', 'hbd-why', `已停用・原因：${unit[0].off.reason}・日期：${unit[0].off.date}・替代：${unit[0].off.replace}`), renderBlocks(unit, { inert: true, load })))) : null;
  if (retired) retired.id = 'history';
  return el('div', 'hbd', renderBlocks(active, { load, inert }), retired);
}
export const platformPills = (list = []) => el('div', 'hbd-platforms', list.map((p) => pillNode({ label: { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', line: 'LINE', tiktok: 'TikTok' }[p] || p, tone: PLATFORMS[p], icon: p })));
