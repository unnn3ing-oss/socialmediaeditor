// 工作手冊新版編輯器（format 2）：每個區塊各自是一個可編輯區，像文件一樣連續打字。自行開發，不用第三方函式庫。
//   打字時只讀 DOM 回模型、不重畫正在打的那一段（中文選字才不會被打斷）；結構變動才重畫。
//   存檔、復原紀錄、版本衝突沿用 handbook.js（commit＝改模型前記一步復原並排程儲存）。
import { MARKS, TONES, ICONS, CALLOUTS, LISTS, safeHref, runsLength, plainRuns, joinRuns, sliceRuns, toggleMark, setLink, clearRuns, inlineNodes, pillNode, zoom, units, normalizeFold } from '../tools/handbook/doc.js';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
const btn = (text, onClick, attrs = {}) => el('button', { type: 'button', ...attrs, on: { click: onClick } }, text);
const rid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); const p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// 版型＝區塊類型＋屬性
const STYLES = [
  ['paragraph', '內文', { type: 'paragraph' }], ['h2', '大標', { type: 'heading', level: 2 }], ['h3', '小標', { type: 'heading', level: 3 }],
  ['bullet', '項目清單', { type: 'bullet' }], ['ordered', '編號清單', { type: 'ordered' }], ['todo', '核取清單', { type: 'todo' }],
  ['toggle', '收合區', { type: 'toggle' }], ['copy', '複製文字', { type: 'copy' }],
  ['info', CALLOUTS.info, { type: 'callout', tone: 'info' }], ['warning', CALLOUTS.warning, { type: 'callout', tone: 'warning' }], ['danger', CALLOUTS.danger, { type: 'callout', tone: 'danger' }],
];
const styleOf = (b) => (b.type === 'heading' ? 'h' + b.level : b.type === 'callout' ? b.tone : b.type);
const restyle = (b, key) => {
  const [, , patch] = STYLES.find((s) => s[0] === key);
  delete b.level; delete b.tone;
  if (!LISTS.includes(patch.type)) delete b.indent;
  Object.assign(b, patch);
  b.content = b.content || [];
  if (patch.type === 'toggle') delete b.fold;
  if (patch.type === 'copy') { const text = plainRuns(b.content); b.content = text ? [{ type: 'text', text }] : []; }
};
const textRuns = (text) => (text ? [{ type: 'text', text }] : []);
const newImage = () => ({ id: rid(), type: 'image', image: '', width: 100, caption: '', alt: '' });
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_UPLOAD = 5 * 1024 * 1024;
const imageFiles = (data) => [...(data?.files || [])].filter((f) => f.type.startsWith('image/'));
// 超過上限（例如 Retina 整頁截圖）才縮圖轉檔；其他原樣上傳
async function fit(file) {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('只接受 PNG、JPEG、WebP。');
  if (file.size <= MAX_UPLOAD) return file;
  const bm = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / bm.width);
  const canvas = el('canvas', { width: Math.round(bm.width * scale), height: Math.round(bm.height * scale) });
  canvas.getContext('2d').drawImage(bm, 0, 0, canvas.width, canvas.height);
  bm.close();
  const out = await new Promise((done) => canvas.toBlob(done, 'image/webp', 0.9));
  if (!out || out.size > MAX_UPLOAD) throw new Error('圖片超過 5 MB，請先縮小。');
  return new File([out], file.name.replace(/\.\w+$/, '') + '.webp', { type: out.type });
}
const blank = (key = 'paragraph') => { const b = { id: rid(), type: 'paragraph', content: [] }; restyle(b, key); return b; };

/* ---------- DOM ↔ 行內內容 ---------- */
const TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's' };
function readRuns(root) {
  const out = [];
  const walk = (node, marks, href) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { const text = c.nodeValue.replace(/\u200b/g, ''); if (text) out.push({ type: 'text', text, ...(marks.length ? { marks: MARKS.filter((m) => marks.includes(m)) } : {}), ...(href ? { href } : {}) }); continue; }
      if (c.nodeType !== 1) continue;
      if (c.dataset.pill) out.push(JSON.parse(c.dataset.pill));
      else if (c.localName === 'br') { if (!c.dataset.trail && c.nextSibling) out.push({ type: 'text', text: '\n' }); }
      else walk(c, TAGS[c.tagName] ? [...marks, TAGS[c.tagName]] : marks, c.localName === 'a' ? safeHref(c.getAttribute('href')) || href : href);
    }
  };
  walk(root, [], '');
  return joinRuns(out);
}
const pillEl = (p) => {
  const n = pillNode(p, false);
  n.contentEditable = 'false';
  n.dataset.pill = JSON.stringify(p);
  return n;
};
function paintRuns(node, runs) {
  node.replaceChildren(...inlineNodes(runs, { link: false, pill: pillEl }));
  if (plainRuns(runs).endsWith('\n')) node.append(el('br', { 'data-trail': true }));
}
// 游標位置 ↔ 字元數（膠囊算一格）
function offsetIn(root, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  const holder = document.createElement('div');
  holder.append(range.cloneContents());
  holder.querySelectorAll('br').forEach((b) => { if (!b.dataset.trail) b.replaceWith('\n'); });
  return runsLength(readRuns(holder));
}
function pointAt(root, at) {
  let left = at;
  const find = (node) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i];
      if (c.nodeType === 3) { if (left <= c.nodeValue.length) return [c, left]; left -= c.nodeValue.length; }
      else if (c.dataset?.pill) { if (left === 0) return [node, i]; left -= 1; if (left === 0) return [node, i + 1]; }
      else if (c.localName !== 'br') { const hit = find(c); if (hit) return hit; }
    }
    return null;
  };
  return find(root) || [root, root.childNodes.length];
}
function selectionIn(node) {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!node.contains(r.startContainer) || !node.contains(r.endContainer)) return null;
  return { from: offsetIn(node, r.startContainer, r.startOffset), to: offsetIn(node, r.endContainer, r.endOffset) };
}
function select(node, from, to = from) {
  node.focus({ preventScroll: true });
  const r = document.createRange();
  r.setStart(...pointAt(node, from));
  r.setEnd(...pointAt(node, to));
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

/* ---------- 貼上 ---------- */
function blocksFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');   // 不執行腳本、不載入資源
  const out = [];
  let runs = [], key = 'paragraph';
  const flush = () => { const content = joinRuns(runs); if (plainRuns(content).trim()) out.push({ ...blank(key), content }); runs = []; key = 'paragraph'; };
  const walk = (node, marks, href) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { const text = c.nodeValue.replace(/\s+/g, ' '); if (text.trim() || runs.length) runs.push({ type: 'text', text, ...(marks.length ? { marks } : {}), ...(href ? { href } : {}) }); continue; }
      if (c.nodeType !== 1 || ['SCRIPT', 'STYLE', 'META', 'TEMPLATE'].includes(c.tagName)) continue;
      const tag = c.localName;
      if (tag === 'br') { flush(); continue; }
      const block = /^(p|div|li|h[1-6]|tr|blockquote|pre|ul|ol|table)$/.test(tag);
      if (block) flush();
      if (tag === 'li') key = c.parentElement?.localName === 'ol' ? 'ordered' : 'bullet';
      else if (/^h[12]$/.test(tag)) key = 'h2';
      else if (/^h[3-6]$/.test(tag)) key = 'h3';
      const mark = TAGS[c.tagName] || (/^(bold|[6-9]00)$/.test(c.style?.fontWeight) ? 'b' : null);
      walk(c, mark && !marks.includes(mark) && !/^h[1-6]$/.test(tag) ? [...marks, mark] : marks, tag === 'a' ? safeHref(c.getAttribute('href')) || href : href);
      if (block) flush();
    }
  };
  walk(doc.body, [], '');
  flush();
  return out;
}

export function createDocEditor({ article, canEdit, commit, touch, undo, redo, save, dialog, state, images }) {
  const blocks = article.blocks;
  const rows = el('div', { class: 'hbe-blocks', 'aria-label': '文章內容' });
  const retired = el('details', { class: 'hbd-retired' });
  const line = el('div', { class: 'hbe-line', hidden: true });
  let composing = false, burst = 0, lastInput = 0, seq = 0, pickedPill = null, plainNext = false, menu = null;

  const index = (id) => blocks.findIndex((b) => b.id === id);
  const active = () => blocks.filter((b) => !b.off);
  const closed = state.closed || (state.closed = new Set());   // 編輯時收起來的收合區（只影響這個畫面）
  const unitOf = (b) => units(active()).find((u) => u.includes(b));
  // 畫面上看得到的區塊
  const shown = () => units(active()).flatMap((u) => (u[0].type === 'toggle' && closed.has(u[0].id) ? [u[0]] : u));
  // 在 b 後面插入時的位置；收起來的收合區要插在整組後面
  const after = (b) => index((b.type === 'toggle' && closed.has(b.id) ? unitOf(b).at(-1) : b).id) + 1;
  // 插在 blocks[at] 的位置時，要不要算在收合區裡
  const inFold = (at) => {
    if (blocks[at]?.fold && !blocks[at].off) return true;
    const prev = blocks[at - 1];
    if (!prev || prev.off) return false;
    if (prev.type === 'toggle') return !closed.has(prev.id);
    return !!prev.fold && !closed.has(unitOf(prev)[0].id);
  };
  const folded = (b, on) => { if (on) b.fold = true; else delete b.fold; return b; };
  const textEl = (id) => rows.querySelector(`[data-id="${id}"] .hbe-text`);
  if (canEdit && !active().length) blocks.push(blank());
  // 上傳狀態跨重畫保留：uploads＝上傳中／失敗的檔案；done＝新圖上傳完成的代號（復原到上傳前的快照時補回去）
  const uploads = state.uploads || (state.uploads = new Map());
  const done = state.done || (state.done = new Map());

  // 結構性的改動：記一步、改、重畫、放游標
  function op(fn, focus, from = 0, to = from) {
    commit('op' + (++seq) + Date.now(), () => { fn(); normalizeFold(active()); });
    render();
    if (focus) focusBlock(focus, from, to);
  }
  function focusBlock(id, from = 0, to = from) {
    const node = textEl(id) || rows.querySelector(`[data-id="${id}"] .hbe-body`);
    if (!node) return;
    if (node.classList.contains('hbe-text')) select(node, from, to); else node.focus({ preventScroll: true });
    state.focus = { id, from, to };
  }
  function typed(b, node) {
    const now = Date.now();
    if (now - lastInput > 1000) burst++;
    lastInput = now;
    commit(`type:${b.id}:${burst}`, () => { b.content = b.type === 'copy' ? textRuns(plainRuns(readRuns(node))) : readRuns(node); });
    node.classList.toggle('hbe-empty', !b.content.length);
  }

  /* ---------- 結構操作 ---------- */
  function split(b, at) {
    if (!runsLength(b.content)) {
      if (LISTS.includes(b.type) || b.type === 'toggle') return op(() => restyle(b, 'paragraph'), b.id);   // 空清單項再按 Enter：離開清單
      const a = active();
      if (b.fold && b.type === 'paragraph' && !a[a.indexOf(b) + 1]?.fold) return op(() => { delete b.fold; }, b.id);   // 收合區最後的空行再按 Enter：離開
    }
    const next = blank(LISTS.includes(b.type) ? b.type : 'paragraph');
    if (b.indent) next.indent = b.indent;
    folded(next, b.fold || b.type === 'toggle');
    if (b.type === 'toggle') closed.delete(b.id);
    op(() => { next.content = sliceRuns(b.content, at); b.content = sliceRuns(b.content, 0, at); blocks.splice(index(b.id) + 1, 0, next); }, next.id);
  }
  const prevOf = (b) => { const a = shown(); return a[a.indexOf(b) - 1]; };
  const nextOf = (b) => { const a = shown(); return a[a.indexOf(b) + 1]; };
  const solid = (b) => b.type === 'image' || b.type === 'copy' || b.type === 'button';   // 不能把別的段落併進去
  function merge(a, b) {   // b 併進 a
    const at = runsLength(a.content);
    op(() => { a.content = joinRuns(a.content, b.content); blocks.splice(index(b.id), 1); }, a.id, at);
  }
  function backspaceAtStart(b) {
    if (b.type !== 'paragraph') return op(() => restyle(b, 'paragraph'), b.id);
    const prev = prevOf(b);
    if (!prev) return undefined;
    if (solid(prev)) return b.content.length ? focusBlock(prev.id, prev.content ? runsLength(prev.content) : 0) : op(() => blocks.splice(index(b.id), 1), prev.id);
    if (prev.type === 'divider') return op(() => blocks.splice(index(prev.id), 1), b.id);
    return merge(prev, b);
  }
  // 放到 before 前面（null＝最後）。收合區整組一起走；單一區塊放進組內就算收合內容
  function moveTo(id, before) {
    const b = blocks[index(id)], a = active();
    const unit = b.type === 'toggle' ? unitOf(b) : [b];
    if (unit.includes(before)) return;
    if (b.type === 'toggle' && before?.fold) before = unitOf(before)[0];   // 收合區不放進另一個收合區
    const rest = a.filter((x) => !unit.includes(x));
    const pos = before ? rest.indexOf(before) : rest.length;
    const join = b.type !== 'toggle' && !!rest[pos]?.fold;
    if (pos === a.indexOf(b) && (!join || b.fold)) return;
    op(() => {
      unit.forEach((x) => blocks.splice(blocks.indexOf(x), 1));
      if (join) b.fold = true;
      blocks.splice(before ? blocks.indexOf(before) : blocks.length, 0, ...unit);
    }, id, 0);
  }
  function move(id, delta) {
    const b = blocks[index(id)], a = active();
    if (b.fold) {   // 收合區裡面的：一次移一格
      const i = a.indexOf(b), j = i + delta;
      if (j >= 0 && j < a.length) moveTo(id, a[delta > 0 ? i + 2 : j] || null);
      return;
    }
    const groups = units(a), i = groups.findIndex((u) => u[0] === b), j = i + delta;
    if (j >= 0 && j < groups.length) moveTo(id, groups[delta > 0 ? i + 2 : j]?.[0] || null);
  }
  // 收合區的移進移出
  const canFold = (b) => { const a = active(), prev = a[a.indexOf(b) - 1]; return b.type !== 'toggle' && !b.fold && !!prev && (prev.type === 'toggle' || !!prev.fold); };
  function foldIn(b, at = 0) {
    closed.delete(unitOf(active()[active().indexOf(b) - 1])[0].id);
    op(() => { b.fold = true; }, b.id, at);
  }
  function foldOut(b, at = 0) {   // 移到整組後面，其他內容留在裡面
    const unit = unitOf(b);
    op(() => {
      blocks.splice(index(b.id), 1);
      delete b.fold;
      const last = unit.filter((x) => x !== b).at(-1);
      blocks.splice(index(last.id) + 1, 0, b);
    }, b.id, at);
  }
  /* ---------- 按鈕 ---------- */
  async function buttonDialog(old) {
    let label = old?.label || '', url = old?.href || '', error = '';
    for (;;) {
      const r = await dialog(old ? '編輯按鈕' : '插入按鈕', [{ name: 'label', label: '按鈕文字', value: label, required: true }, { name: 'url', label: '網址（http、https 或 mailto）', value: url, required: true }], '確定', error ? el('p', { class: 'msg err' }, error) : null);
      if (!r) return null;
      label = r.label.slice(0, 40); url = r.url;
      if (safeHref(url)) return { label, href: url };
      error = '網址要以 http://、https:// 或 mailto: 開頭。';
    }
  }
  async function insertButton(id) {
    const r = await buttonDialog();
    if (!r) return;
    const here = blocks[id ? index(id) : blocks.length - 1];
    const b = { id: rid(), type: 'button', ...r };
    const reuse = here && !here.off && here.type === 'paragraph' && !here.content.length;
    const at = reuse ? index(here.id) : here && !here.off ? after(here) : blocks.length;
    const inside = reuse ? !!here.fold : inFold(at);
    op(() => blocks.splice(at, reuse ? 1 : 0, folded(b, inside)), b.id);
  }
  async function editButton(b) {
    const r = await buttonDialog(b);
    if (r) op(() => Object.assign(b, r), b.id);
  }
  // 沒有文字可打的區塊（圖片、按鈕）共用的鍵盤操作
  function objectKeys(b) {
    return (e) => {
      if (e.target !== e.currentTarget) return;   // 裡面的輸入框與按鈕照常
      const up = e.key === 'ArrowUp', near = up ? prevOf(b) : e.key === 'ArrowDown' ? nextOf(b) : null;
      if (e.altKey && (up || e.key === 'ArrowDown')) { e.preventDefault(); move(b.id, up ? -1 : 1); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); remove(b); }
      else if (e.key === 'Enter') { e.preventDefault(); const p = folded(blank(), b.fold); op(() => blocks.splice(index(b.id) + 1, 0, p), p.id); }
      else if (near) { e.preventDefault(); focusBlock(near.id, up ? runsLength(near.content || []) : 0); }
    };
  }
  function buttonBody(b) {
    return el('div', { class: 'hbe-body hbe-btnblock', tabindex: '0', 'aria-label': `按鈕：${b.label}`, on: { keydown: objectKeys(b) } },
      el('span', { class: 'hbd-button' }, b.label), el('span', { class: 'hbe-url' }, b.href),
      canEdit ? [btn('編輯', () => editButton(b)), btn('移除', () => remove(b), { class: 'danger' })] : null);
  }

  function insertAfter(id, key) {
    if (key === 'button') return insertButton(id);
    if (key === 'image') return pickFiles((files) => addImages(files, id && blocks[index(id)] ? after(blocks[index(id)]) : blocks.length), true);
    let here = blocks[id ? index(id) : blocks.length - 1];
    const nested = key === 'toggle' && here && (here.fold || here.type === 'toggle');
    if (here && !here.off && !nested && here.type === 'paragraph' && !here.content.length) return op(() => restyle(here, key), here.id);   // 空白行直接換版型，不多留一行
    const at = !here || here.off ? blocks.length : nested ? index(unitOf(here).at(-1).id) + 1 : after(here);
    const inside = !nested && inFold(at);
    if (here?.type === 'toggle' && !nested && inside) closed.delete(here.id);
    if (key === 'divider') {
      const rule = folded({ id: rid(), type: 'divider' }, inside), next = folded(blank(), inside);
      return op(() => blocks.splice(at, 0, rule, next), next.id);
    }
    const b = folded(blank(key), inside && key !== 'toggle');
    return op(() => blocks.splice(at, 0, b), b.id);
  }
  const remove = (b) => { const near = prevOf(b) || nextOf(b); op(() => { blocks.splice(index(b.id), 1); if (!active().length) blocks.push(blank()); }, near?.id, near?.content ? runsLength(near.content) : 0); };
  const duplicate = (b) => {
    const unit = b.type === 'toggle' ? unitOf(b) : [b];
    const copies = unit.map((x) => ({ ...JSON.parse(JSON.stringify(x)), id: rid() }));
    op(() => blocks.splice(index(unit.at(-1).id) + 1, 0, ...copies), copies[0].id);
  };
  async function retire(b) {
    const unit = b.type === 'toggle' ? unitOf(b) : [b];
    const r = await dialog(unit.length > 1 ? '停用整個收合區' : '停用這個區塊', [{ name: 'reason', label: '停用原因', required: true }, { name: 'replace', label: '替代做法', required: true, placeholder: '沒有就填「未確認」' }], '停用');
    if (r) op(() => { unit.forEach((x) => { x.off = { reason: r.reason, date: today(), replace: r.replace }; }); if (!active().length) blocks.push(blank()); });
  }

  /* ---------- 圖片 ---------- */
  function pickFiles(use, multiple) {
    const input = el('input', { type: 'file', accept: IMAGE_TYPES.join(','), multiple, hidden: true, on: { change: () => { const files = [...input.files]; input.remove(); if (files.length) use(files); } } });
    wrap.append(input);
    input.click();
  }
  // at＝插在 blocks 的第幾個位置；那裡前一個是空白段落就直接佔用
  function addImages(files, at = blocks.length) {
    const added = files.map(newImage);
    const before = blocks[at - 1];
    const reuse = before && before.type === 'paragraph' && !before.off && !before.content.length;
    const tail = at >= blocks.length || (blocks[at] && blocks[at].type === 'image') ? [blank()] : [];
    const inside = inFold(at);
    [...added, ...tail].forEach((b) => folded(b, inside));
    files.forEach((file, i) => uploads.set(added[i].id, { file, preview: URL.createObjectURL(file), busy: true, error: '' }));
    op(() => blocks.splice(reuse ? at - 1 : at, reuse ? 1 : 0, ...added, ...tail), tail[0]?.id || added[added.length - 1].id);
    added.forEach((b) => send(b.id));
  }
  function replaceImage(b, file) {
    uploads.set(b.id, { file, preview: URL.createObjectURL(file), busy: true, error: '', replace: true });
    refresh(b.id);
    send(b.id);
  }
  async function send(id) {
    const u = uploads.get(id);
    if (!u) return;
    u.busy = true; u.error = '';
    state.editor.refresh(id);
    try {
      const ref = await images.upload(await fit(u.file));
      if (uploads.get(id) !== u) return;   // 期間又換了別張或移除了
      uploads.delete(id);
      URL.revokeObjectURL(u.preview);
      if (!u.replace) done.set(id, ref);
      state.editor.uploaded(id, ref, u.replace);
    } catch (e) {
      if (uploads.get(id) !== u) return;
      u.busy = false;
      u.error = e instanceof TypeError ? '連不上後端。' : e.message || '上傳失敗。';
      state.editor.refresh(id);
    }
  }
  function uploaded(id, ref, replace) {
    const b = blocks[index(id)];
    if (!b) return;
    if (replace) commit('img' + (++seq) + Date.now(), () => { b.image = ref; });   // 換圖可以復原
    else touch(() => { b.image = ref; });                                            // 新圖上傳完成不另記一步
    refresh(id);
  }
  function drop(id) { uploads.delete(id); refresh(id); }
  async function altDialog(b) {
    const r = await dialog('替代文字', [{ name: 'alt', label: '這張圖是什麼（看不到圖的人會聽到這段）', value: b.alt || '' }], '確定');
    if (r) op(() => { b.alt = r.alt.slice(0, 500); }, b.id);
  }
  // 右下角拖曳（或方向鍵）調整寬度
  function resizer(b, figure) {
    const node = el('span', { class: 'hbe-resize', role: 'slider', tabindex: '0', 'aria-label': '圖片寬度（百分比）', 'aria-valuemin': '20', 'aria-valuemax': '100', 'aria-valuenow': String(b.width || 100) });
    const clamp = (v) => Math.max(20, Math.min(100, Math.round(v / 5) * 5));
    const set = (v) => { figure.style.width = `${v}%`; node.setAttribute('aria-valuenow', String(v)); };
    node.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const v = clamp((b.width || 100) + d);
      set(v);
      commit(`width:${b.id}`, () => { b.width = v; });
    });
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const startX = e.clientX, from = figure.offsetWidth, full = figure.parentElement.clientWidth;
      let v = b.width || 100;
      const move = (ev) => { v = clamp(((from + ev.clientX - startX) / full) * 100); set(v); };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        if (v !== (b.width || 100)) commit('width' + (++seq) + Date.now(), () => { b.width = v; });
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
    return node;
  }
  function imageBody(b) {
    const u = uploads.get(b.id);
    const img = el('img', { alt: b.alt || b.caption || '' });
    if (u) img.src = u.preview;
    else if (b.image) images.load(b.image).then((src) => { img.src = src; }, () => { img.alt = '圖片載入失敗'; });
    const figure = el('figure', { class: 'hbd-figure hbe-figure' });
    figure.style.width = `${b.width || 100}%`;
    const replace = () => pickFiles(([file]) => replaceImage(b, file));
    const act = (text, fn, cls) => btn(text, fn, cls ? { class: cls } : {});
    const status = u?.busy ? el('p', { class: 'hbe-uploading', role: 'status' }, '上傳中…')
      : u ? el('p', { class: 'hbe-upload-error', role: 'alert' }, `上傳失敗：${u.error} `, act('重試', () => send(b.id)), u.replace ? act('保留原圖', () => drop(b.id)) : act('移除', () => remove(b)))
        : !b.image ? el('p', { class: 'hbe-upload-error' }, '這張圖沒有上傳完成。請重新選檔，或移除。') : null;
    const caption = el('input', { type: 'text', class: 'hbe-caption', 'aria-label': '圖說', placeholder: '圖說（選填）', maxlength: '500', value: b.caption || '', disabled: !canEdit, on: { input: (e) => commit(`caption:${b.id}`, () => { b.caption = e.target.value; }) } });
    figure.append(
      status || '',   // 狀態放圖的上方，大圖也看得到
      el('div', { class: 'hbe-shot' }, img.src || u || b.image ? img : null, canEdit ? resizer(b, figure) : null),
      caption,
      canEdit ? el('div', { class: 'hbe-imgtools' }, act(b.image || u ? '換圖' : '選檔', replace), act('替代文字', () => altDialog(b)), act('放大', () => img.src && zoom(img.src, img.alt)), act('移除', () => remove(b), 'danger')) : null);
    return el('div', { class: 'hbe-body hbe-image', tabindex: '0', 'aria-label': `圖片：${b.caption || b.alt || '未命名'}`, on: { keydown: objectKeys(b) } }, figure);
  }
  function refresh(id) {
    const node = rows.querySelector(`[data-id="${id}"]`), b = blocks[index(id)];
    // 收起來的區塊畫面上沒有，不用重畫
    if (node && b) node.replaceWith(row(b, 0));
  }

  /* ---------- 格式、連結、膠囊 ---------- */
  const current = () => {
    const f = state.focus, b = f && blocks[index(f.id)];
    return b && !b.off ? { b, f } : null;
  };
  function format(change) {
    const c = current();
    if (!c || !c.b.content || c.b.type === 'copy' || c.f.from === c.f.to) return;
    op(() => { c.b.content = change(c.b.content, c.f.from, c.f.to); }, c.b.id, c.f.from, c.f.to);
  }
  const mark = (m) => format((runs, a, z) => toggleMark(runs, a, z, m));
  async function linkDialog() {
    const c = current();
    if (!c || !c.b.content || c.b.type === 'copy') return;
    const { b, f } = c, from = f.from, to = f.to;
    const old = sliceRuns(b.content, from, Math.max(to, from + 1))[0]?.href || '';
    const r = await dialog('連結', [{ name: 'url', label: '網址（http、https 或 mailto）', value: old }], '套用');
    if (!r) return focusBlock(b.id, from, to);
    if (r.url && !safeHref(r.url)) { await dialog('網址格式不對', [], '', el('p', {}, '只接受 http、https 或 mailto 開頭的網址。')); return focusBlock(b.id, from, to); }
    if (from === to) {
      if (!r.url) return focusBlock(b.id, from);
      return op(() => { b.content = joinRuns(sliceRuns(b.content, 0, from), [{ type: 'text', text: r.url, href: r.url }], sliceRuns(b.content, from)); }, b.id, from + r.url.length);
    }
    return op(() => { b.content = setLink(b.content, from, to, r.url); }, b.id, from, to);
  }
  async function pillDialog(b, at, old) {
    const pick = (name, label, items, value) => {
      const s = el('select', { name }, items.map(([v, t]) => el('option', { value: v }, t)));
      s.value = value;
      return el('label', {}, label, s);
    };
    const tone = pick('tone', '顏色', Object.entries(TONES), old?.tone || 'gray');
    const icon = pick('icon', '圖示', Object.entries(ICONS), old?.icon || '');
    let extra = '';
    const extras = el('div', {}, tone, icon, old ? el('div', { class: 'row' },
      btn('轉回純文字', (e) => { extra = 'text'; e.target.closest('dialog').querySelector('[data-cancel]').click(); }),
      btn('刪除膠囊', (e) => { extra = 'delete'; e.target.closest('dialog').querySelector('[data-cancel]').click(); }, { class: 'danger' })) : null);
    const r = await dialog(old ? '編輯膠囊' : '插入膠囊', [{ name: 'label', label: '名稱', value: old?.label || '', required: true }, { name: 'href', label: '連結（選填）', value: old?.href || '' }], '確定', extras);
    const end = at + (old ? 1 : 0);
    const put = (items, caret) => op(() => { b.content = joinRuns(sliceRuns(b.content, 0, at), items, sliceRuns(b.content, end)); }, b.id, caret);
    if (extra === 'text') return put([{ type: 'text', text: old.label }], at + old.label.length);
    if (extra === 'delete') return put([], at);
    if (!r) return focusBlock(b.id, end);
    const pill = { type: 'pill', label: r.label.slice(0, 40), tone: tone.querySelector('select').value, ...(icon.querySelector('select').value ? { icon: icon.querySelector('select').value } : {}), ...(safeHref(r.href) ? { href: r.href } : {}) };
    return put([pill], at + 1);
  }
  const insertPill = () => { const c = current(); if (c?.b.content && c.b.type !== 'copy') pillDialog(c.b, c.f.to); };

  /* ---------- 選單 ---------- */
  function closeMenu(restore) {
    if (!menu) return;
    const back = menu.back;
    menu.node.remove();
    menu = null;
    if (restore) back?.();
  }
  function openMenu(anchor, items, back) {
    closeMenu();
    const node = el('div', { class: 'hbe-menu', role: 'menu' }, items.map(([text, fn]) => (fn
      ? btn(text, () => { closeMenu(); fn(); }, { role: 'menuitem' })
      : el('span', { class: 'hbe-menu-head' }, text))));
    node.addEventListener('keydown', (e) => {
      const all = [...node.querySelectorAll('button')], i = all.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
    });
    wrap.append(node);
    const a = anchor.getBoundingClientRect(), w = wrap.getBoundingClientRect();
    node.style.left = `${Math.max(0, a.left - w.left)}px`;
    node.style.top = `${a.bottom - w.top + 4}px`;
    if (a.bottom + node.offsetHeight > innerHeight) node.style.top = `${Math.max(0, a.top - w.top - node.offsetHeight - 4)}px`;
    menu = { node, back };
    node.querySelector('button').focus({ preventScroll: true });
  }
  const insertItems = (id) => [['圖片', () => insertAfter(id, 'image')], ['按鈕', () => insertAfter(id, 'button')], ...STYLES.map(([k, t]) => [t, () => insertAfter(id, k)]), ['分隔線', () => insertAfter(id, 'divider')]];
  function blockMenu(b, anchor) {
    const published = state.publishedIds.has(b.id);
    openMenu(anchor, [
      ['上移', () => move(b.id, -1)], ['下移', () => move(b.id, 1)], ['複製', () => duplicate(b)],
      ['停用（收到底部）', () => retire(b)], ['刪除', () => remove(b)],
      ...(canFold(b) ? [['移入上面的收合區', () => foldIn(b)]] : []), ...(b.fold ? [['移出收合區', () => foldOut(b)]] : []),
      ...(published ? [['刪除後，已發布的版本仍保留在版本紀錄', null]] : []),
      ...(b.content ? [['轉成', null], ...STYLES.filter(([k]) => k !== styleOf(b)).map(([k, t]) => [t, () => op(() => restyle(b, k), b.id)])] : []),
    ], () => anchor.focus());
  }

  /* ---------- 拖曳 ---------- */
  function drag(e, b, handle) {
    if (e.button !== 0) return;
    const startY = e.clientY;
    let moved = false, at = -1;
    const list = () => [...rows.children];
    const onMove = (ev) => {
      if (!moved && Math.abs(ev.clientY - startY) < 5) return;
      moved = true;
      rows.querySelector(`[data-id="${b.id}"]`).classList.add('hbe-dragging');
      const items = list();
      at = items.findIndex((r) => { const x = r.getBoundingClientRect(); return ev.clientY < x.top + x.height / 2; });
      if (at < 0) at = items.length;
      const ref = items[at] || items[items.length - 1], box = ref.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      line.hidden = false;
      line.style.top = `${(items[at] ? box.top : box.bottom) - w.top}px`;
      if (ev.clientY < 90) scrollBy(0, -14); else if (ev.clientY > innerHeight - 70) scrollBy(0, 14);
    };
    const end = (cancel) => {
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('keydown', onKey, true);
      line.hidden = true;
      rows.querySelector('.hbe-dragging')?.classList.remove('hbe-dragging');
      if (moved) { handle.dataset.dragged = '1'; setTimeout(() => delete handle.dataset.dragged, 0); }
      if (!cancel && moved && at >= 0) moveTo(b.id, blocks[index(list()[at]?.dataset.id)] || null);
    };
    const onUp = () => end(false);
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); end(true); } };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('keydown', onKey, true);
  }

  /* ---------- 鍵盤與貼上 ---------- */
  const pillBeside = (node, at, dir) => {
    const run = sliceRuns(readRuns(node), dir < 0 ? at - 1 : at, dir < 0 ? at : at + 1)[0];
    return run?.type === 'pill' ? (dir < 0 ? at - 1 : at) : -1;
  };
  function keydown(e, b, node) {
    if (e.isComposing || composing || e.keyCode === 229) return;   // 中文選字中：Enter、方向鍵都交給輸入法
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    const sel = selectionIn(node) || { from: 0, to: 0 };
    state.focus = { id: b.id, ...sel };
    if (mod && key === 'z') { e.preventDefault(); (e.shiftKey ? redo : undo)(); return; }
    if (mod && key === 's') { e.preventDefault(); save(); return; }
    if (mod && key === 'v' && e.shiftKey) { plainNext = true; return; }
    if (mod && 'biu'.includes(key) && key.length === 1) { e.preventDefault(); mark(key); return; }
    if (mod && key === 'k') { e.preventDefault(); linkDialog(); return; }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(b.id, e.key === 'ArrowUp' ? -1 : 1); return; }
    const collapsed = sel.from === sel.to;
    const length = runsLength(b.content);
    if (e.key === 'Enter') {
      e.preventDefault();
      if (b.type === 'copy' && mod) { const p = folded(blank(), b.fold); op(() => blocks.splice(index(b.id) + 1, 0, p), p.id); }
      else if (e.shiftKey || b.type === 'copy') op(() => { b.content = joinRuns(sliceRuns(b.content, 0, sel.from), [{ type: 'text', text: '\n' }], sliceRuns(b.content, sel.to)); }, b.id, sel.from + 1);
      else if (collapsed) split(b, sel.from);
      else { b.content = joinRuns(sliceRuns(b.content, 0, sel.from), sliceRuns(b.content, sel.to)); split(b, sel.from); }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      const dir = e.key === 'Backspace' ? -1 : 1;
      const at = collapsed ? pillBeside(node, sel.from, dir) : -1;
      if (at >= 0) {
        e.preventDefault();   // 膠囊：第一次按先選起來，再按一次才刪
        if (pickedPill === `${b.id}:${at}`) op(() => { b.content = joinRuns(sliceRuns(b.content, 0, at), sliceRuns(b.content, at + 1)); }, b.id, at);
        else { pickedPill = `${b.id}:${at}`; node.querySelectorAll('.hbd-pill').forEach((p) => p.classList.toggle('hbe-picked', offsetIn(node, p.parentNode, [...p.parentNode.childNodes].indexOf(p)) === at)); }
        return;
      }
      if (collapsed && dir < 0 && sel.from === 0) { e.preventDefault(); backspaceAtStart(b); }
      else if (collapsed && dir > 0 && sel.from === length && nextOf(b)) {
        e.preventDefault();
        const next = nextOf(b);
        if (next.type === 'divider') op(() => blocks.splice(index(next.id), 1), b.id, sel.from);
        else if (solid(next) || solid(b)) focusBlock(next.id);
        else merge(b, next);
      }
    } else if (e.key === 'Tab' && !LISTS.includes(b.type) && (e.shiftKey ? b.fold : canFold(b))) {
      e.preventDefault();
      (e.shiftKey ? foldOut : foldIn)(b, sel.from);
    } else if (e.key === 'Tab' && LISTS.includes(b.type) && e.shiftKey && b.fold && !b.indent) {
      e.preventDefault();
      foldOut(b, sel.from);
    } else if (e.key === 'Tab' && LISTS.includes(b.type)) {
      e.preventDefault();
      op(() => { b.indent = Math.max(0, Math.min(3, (b.indent || 0) + (e.shiftKey ? -1 : 1))); }, b.id, sel.from);
    } else if ((e.key === 'ArrowUp' && sel.from === 0 && collapsed) || (e.key === 'ArrowDown' && sel.to === length && collapsed)) {
      const other = e.key === 'ArrowUp' ? prevOf(b) : nextOf(b);
      if (other) { e.preventDefault(); focusBlock(other.id, e.key === 'ArrowUp' ? runsLength(other.content || []) : 0); }
    }
    if (!['Backspace', 'Delete', 'Shift'].includes(e.key)) { pickedPill = null; node.querySelector('.hbe-picked')?.classList.remove('hbe-picked'); }
  }
  function paste(e, b, node) {
    e.preventDefault();
    const files = imageFiles(e.clipboardData);
    // 有文字就當文字貼（例如從 Word 複製會同時帶一張字的圖）
    if (files.length && !(e.clipboardData.getData('text/plain') || '').trim()) { addImages(files, after(b)); return; }
    const text = (e.clipboardData.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    const html = plainNext ? '' : e.clipboardData.getData('text/html');
    const sel = selectionIn(node) || { from: 0, to: 0 };
    const url = safeHref(text.trim());
    if (b.type === 'copy') {   // 範本原樣貼進去，不拆段、不帶格式
      plainNext = false;
      op(() => { b.content = joinRuns(sliceRuns(b.content, 0, sel.from), textRuns(text), sliceRuns(b.content, sel.to)); }, b.id, sel.from + text.length);
      return;
    }
    if (!plainNext && url && sel.from !== sel.to) { op(() => { b.content = setLink(b.content, sel.from, sel.to, url); }, b.id, sel.to); return; }
    plainNext = false;
    let parts = html ? blocksFromHtml(html) : [];
    if (!parts.length) {
      if (url) parts = [{ ...blank(), content: [{ type: 'text', text: url, href: url }] }];
      else parts = text.split('\n').filter((x, i, all) => x || all.length === 1).map((x) => ({ ...blank(), content: x ? [{ type: 'text', text: x }] : [] }));
    }
    if (!parts.length) return;
    const head = sliceRuns(b.content, 0, sel.from), tail = sliceRuns(b.content, sel.to);
    if (parts.length === 1) {
      const add = parts[0].content;
      op(() => { b.content = joinRuns(head, add, tail); }, b.id, sel.from + runsLength(add));
      return;
    }
    const first = parts.shift(), last = parts[parts.length - 1], caret = runsLength(last.content);
    op(() => {
      if (!head.length && first.type !== 'paragraph') { const { id, content, ...style } = first; Object.assign(b, style); }
      b.content = joinRuns(head, first.content);
      last.content = joinRuns(last.content, tail);
      parts.forEach((p) => folded(p, b.fold || b.type === 'toggle'));
      closed.delete(b.id);
      blocks.splice(index(b.id) + 1, 0, ...parts);
    }, last.id, caret);
  }

  /* ---------- 畫面 ---------- */
  function textBox(b, label) {
    const node = el('div', { class: 'hbe-text' + (b.content.length ? '' : ' hbe-empty'), role: 'textbox', 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'false' });
    paintRuns(node, b.content);
    if (!canEdit) return node;
    node.contentEditable = 'true';
    node.dataset.placeholder = b.type === 'heading' ? '小標題' : '輸入內容，或按左側 ＋ 插入區塊';
    node.addEventListener('compositionstart', () => { composing = true; node.classList.remove('hbe-empty'); });
    node.addEventListener('compositionend', () => { composing = false; typed(b, node); });
    node.addEventListener('input', (e) => { if (!e.isComposing && !composing) typed(b, node); });
    node.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); }
      else if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); }
      else if (e.inputType.startsWith('format')) e.preventDefault();
    });
    node.addEventListener('keydown', (e) => keydown(e, b, node));
    node.addEventListener('keyup', () => { plainNext = false; });
    node.addEventListener('paste', (e) => paste(e, b, node));
    node.addEventListener('drop', (e) => e.preventDefault());
    node.addEventListener('click', (e) => {
      const p = e.target.closest('[data-pill]');
      if (p) pillDialog(b, offsetIn(node, p.parentNode, [...p.parentNode.childNodes].indexOf(p)), JSON.parse(p.dataset.pill));
      else if (e.target.closest('a')) e.preventDefault();
    });
    return node;
  }
  function row(b, n) {
    if (b.type === 'image' && !b.image && done.has(b.id)) b.image = done.get(b.id);
    const name = { divider: '分隔線', image: '圖片', button: '按鈕' }[b.type] || STYLES.find((s) => s[0] === styleOf(b))[1];
    const label = `${name}：${(b.type === 'image' ? b.caption || '' : b.label || plainRuns(b.content)).slice(0, 20) || '空白'}`;
    let body;
    if (b.type === 'image') body = imageBody(b);
    else if (b.type === 'button') body = buttonBody(b);
    else if (b.type === 'divider') body = el('div', { class: 'hbe-body', tabindex: '0', 'aria-label': '分隔線', on: { keydown: (e) => { if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); remove(b); } } } }, el('hr'));
    else if (b.type === 'toggle') {
      const open = !closed.has(b.id);
      body = el('div', { class: 'hbe-body hbe-toggle' }, el('button', { type: 'button', class: 'hbe-fold', 'aria-expanded': String(open), 'aria-label': open ? '收起內容' : '展開內容', on: { click: () => { if (open) closed.add(b.id); else closed.delete(b.id); render(); rows.querySelector(`[data-id="${b.id}"] .hbe-fold`)?.focus(); } } }, open ? '▾' : '▸'), textBox(b, label));
    } else if (b.type === 'copy') body = el('div', { class: 'hbe-body hbe-copy' }, el('span', { class: 'hbe-tag' }, '複製文字（Enter 換行，⌘／Ctrl＋Enter 跳出）'), textBox(b, label));
    else if (b.type === 'callout') body = el('div', { class: `hbe-body hbd-callout hbd-${b.tone}` }, el('strong', { class: 'hbd-callout-label' }, CALLOUTS[b.tone]), textBox(b, label));
    else if (b.type === 'todo') body = el('div', { class: `hbe-body hbd-todo hbd-in${b.indent || 0}` }, el('input', { type: 'checkbox', disabled: true, 'aria-label': '閱讀時可勾選' }), textBox(b, label));
    else if (LISTS.includes(b.type)) body = el('div', { class: `hbe-body hbe-li hbd-in${b.indent || 0}` }, el('span', { class: 'hbe-marker', 'aria-hidden': 'true' }, b.type === 'ordered' ? `${n}.` : '•'), textBox(b, label));
    else body = el('div', { class: 'hbe-body' + (b.type === 'heading' ? ` hbe-heading${b.level}` : '') }, textBox(b, label));
    const handle = canEdit ? el('button', { type: 'button', class: 'hbe-handle', 'aria-label': `移動或轉換「${label}」`, title: '拖曳移動，點一下開選單' }, '⠿') : null;
    if (handle) {
      handle.addEventListener('pointerdown', (e) => drag(e, b, handle));
      handle.addEventListener('click', () => { if (!handle.dataset.dragged) blockMenu(b, handle); });
    }
    return el('div', { class: 'hbe-row' + (b.fold ? ' hbe-folded' : ''), 'data-id': b.id },
      canEdit ? el('div', { class: 'hbe-gutter' }, handle, btn('＋', (e) => openMenu(e.target, insertItems(b.id), () => focusBlock(b.id)), { class: 'hbe-add', 'aria-label': `在「${label}」下方新增`, title: '在下方新增' })) : null,
      body);
  }
  function render() {
    closeMenu();
    let n = 0, inside = false;
    rows.replaceChildren(...shown().map((b) => { n = b.type === 'ordered' ? (!!b.fold === inside ? n : 0) + 1 : 0; inside = !!b.fold; return row(b, n); }));
    const old = blocks.filter((b) => b.off);
    retired.hidden = !old.length;
    const summary = (b) => (b.type === 'image' ? `（圖片）${b.caption || ''}` : b.type === 'button' ? `（按鈕）${b.label}` : plainRuns(b.content) || '（分隔線）');
    retired.replaceChildren(el('summary', {}, `已停用項目（${units(old).length}）`), ...units(old).map((unit) => el('div', { class: 'hbd-old' },
      el('p', { class: 'hbd-why' }, `原因：${unit[0].off.reason}・日期：${unit[0].off.date}・替代：${unit[0].off.replace}`),
      ...unit.map((b) => el('p', {}, summary(b))),
      canEdit ? el('div', { class: 'row' }, btn('重新啟用', () => op(() => { unit.forEach((x) => { x.off = null; }); }, unit[0].id)), btn('刪除', () => op(() => unit.forEach((x) => blocks.splice(blocks.indexOf(x), 1))), { class: 'danger' })) : null)));
  }

  /* ---------- 工具列 ---------- */
  const tool = (text, label, fn) => el('button', { type: 'button', 'aria-label': label, title: label, on: { mousedown: (e) => e.preventDefault(), click: fn } }, text);
  const styleSel = el('select', { 'aria-label': '段落樣式', on: { change: (e) => { const c = current(); if (c?.b.content) op(() => restyle(c.b, e.target.value), c.b.id, c.f.from, c.f.to); } } }, STYLES.map(([k, t]) => el('option', { value: k }, t)));
  const bar = canEdit ? el('div', { class: 'hbe-bar', role: 'toolbar', 'aria-label': '格式' },
    tool('↶', '復原（⌘Z）', undo), tool('↷', '重做（⌘⇧Z）', redo), styleSel,
    tool(el('b', {}, 'B'), '粗體（⌘B）', () => mark('b')), tool(el('i', {}, 'I'), '斜體（⌘I）', () => mark('i')), tool(el('u', {}, 'U'), '底線（⌘U）', () => mark('u')), tool(el('s', {}, 'S'), '刪除線', () => mark('s')),
    tool('清除格式', '清除格式', () => format(clearRuns)), tool('連結', '連結（⌘K）', linkDialog), tool('膠囊', '插入膠囊', insertPill), tool('圖片', '插入圖片（也可以直接貼上或拖進來）', () => insertAfter(current()?.b.id, 'image')),
    el('button', { type: 'button', on: { mousedown: (e) => e.preventDefault(), click: (e) => openMenu(e.currentTarget, insertItems(current()?.b.id), () => current() && focusBlock(current().b.id, current().f.from)) } }, '插入 ▾')) : null;

  const wrap = el('div', { class: 'hbe' }, bar, rows, line, retired);
  // 從外面拖圖進來：藍線標出會插在哪
  const dropAt = (y) => { const items = [...rows.children]; const i = items.findIndex((r) => { const x = r.getBoundingClientRect(); return y < x.top + x.height / 2; }); return { items, i: i < 0 ? items.length : i }; };
  if (canEdit) {
    wrap.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      const { items, i } = dropAt(e.clientY), box = (items[i] || items[items.length - 1]).getBoundingClientRect();
      line.hidden = false;
      line.style.top = `${(items[i] ? box.top : box.bottom) - wrap.getBoundingClientRect().top}px`;
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) line.hidden = true; });
    wrap.addEventListener('drop', (e) => {
      line.hidden = true;
      e.preventDefault();
      const files = imageFiles(e.dataTransfer);
      if (!files.length) return;
      const { items, i } = dropAt(e.clientY);
      addImages(files, items[i] ? index(items[i].dataset.id) : blocks.length);
    });
  }
  // 記住最後的游標位置：工具列的下拉與對話框會把焦點帶走
  const track = () => {
    if (!wrap.isConnected) { document.removeEventListener('selectionchange', track); return; }
    const node = document.activeElement?.closest?.('.hbe-text');
    if (!node || !wrap.contains(node)) return;
    const sel = selectionIn(node), id = node.closest('.hbe-row').dataset.id;
    if (!sel) return;
    state.focus = { id, ...sel };
    styleSel.value = styleOf(blocks[index(id)]);
  };
  document.addEventListener('selectionchange', track);
  wrap.addEventListener('focusout', (e) => { if (menu && !menu.node.contains(e.relatedTarget)) setTimeout(() => { if (menu && !menu.node.contains(document.activeElement)) closeMenu(); }, 0); });
  render();

  const api = { node: wrap, focus: focusBlock, first: () => active()[0]?.id, refresh, uploaded };
  state.editor = api;
  return api;
}
