// 工作手冊教學步驟編輯器（handbook.js 的子畫面）：上傳截圖、框選、效果、文字、時間、重排、試播。
//   步驟就是文章草稿裡的資料，改動走同一套自動儲存與復原。
//   每步可換截圖，沒指定沿用上一步。換圖後，用到這張圖的框要重新複核（stale）；單純重排會帶著原本的圖走。
import { askConfirm } from '../ui/confirm.js';

const KINDS = [['none', '只標示位置'], ['select', '選取'], ['type', '輸入文字'], ['check', '打勾'], ['confirm', '按確認']];
const FX = [['cursor', '游標', true], ['click', '點擊漣漪', true], ['highlight', '高亮', true], ['spotlight', '聚光', false], ['zoom', '局部放大', true]];

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === 'value') n.value = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
const btn = (text, onClick, attrs = {}) => el('button', { type: 'button', ...attrs, on: { click: onClick } }, text);
const rid = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const round = (v) => Math.round(v * 10000) / 10000;

// 圖片代號 → 可顯示的網址（上傳的圖帶憑證取回，只放記憶體）
export function createShots(api) {
  const cache = new Map();
  let epoch = 0;
  const load = (ref) => {
    if (!ref.startsWith('img:')) return Promise.resolve(`../tools/handbook/demo/${ref.slice('demo:'.length)}.svg`);
    if (!cache.has(ref)) {
      const mine = epoch;
      const p = api.call('/handbook/image/' + ref.slice(4), { raw: true }).then((r) => r.blob()).then((b) => {
        if (mine !== epoch) throw new Error('cleared');
        return URL.createObjectURL(b);
      });
      cache.set(ref, p);
      p.catch(() => cache.delete(ref));
    }
    return cache.get(ref);
  };
  const clear = () => { epoch++; cache.forEach((p) => p.then((u) => URL.revokeObjectURL(u), () => {})); cache.clear(); };
  async function upload(file) {
    let w = 0, h = 0;
    try { const bm = await createImageBitmap(file); w = bm.width; h = bm.height; bm.close(); } catch { /* 尺寸只是紀錄 */ }
    const r = await api.call(`/handbook/admin/image?name=${encodeURIComponent(file.name)}&w=${w}&h=${h}`, { method: 'POST', body: file, binary: true });
    return 'img:' + r.id;
  }
  return { load, clear, upload };
}

const effective = (steps) => { const out = []; steps.forEach((s, i) => out.push(s.image || out[i - 1])); return out; };
// 重排／刪除：每一步帶著原本看到的圖走
function keepImages(steps, change) {
  const seen = effective(steps);
  const was = new Map(steps.map((s, i) => [s.id, seen[i]]));
  change();
  let prev;
  steps.forEach((s, i) => {
    const want = was.get(s.id) || s.image || prev;
    if (i > 0 && want === prev) delete s.image; else s.image = want;
    prev = want;
  });
}
// 換圖：實際看到的圖變了、又有框的步驟要複核
function changeImage(steps, change) {
  const before = effective(steps);
  change();
  effective(steps).forEach((ref, i) => { if (ref !== before[i] && steps[i].box) steps[i].stale = true; });
}

export function createSteps({ block, edit, canEdit, shots, mutate, rerender, preview, note }) {
  const steps = block.steps || [];
  edit.step = Math.max(0, Math.min(edit.step || 0, steps.length - 1));
  const at = edit.step, s = steps[at];
  const change = (fn) => mutate('step', fn, true);
  const type = (key, fn) => mutate(`${s.id}:${key}`, fn);

  function picker(id, label, apply) {
    const input = el('input', { type: 'file', id, class: 'hb-file', accept: 'image/png,image/jpeg,image/webp', disabled: !canEdit, on: { change: async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      if (!await askConfirm({ title: '上傳這張截圖？', message: '請先確認帳號、姓名、通知內容等敏感資訊已經遮蔽。上傳後無法從系統刪除。', okText: '已遮蔽，上傳' })) return;
      try {
        note('上傳中…');
        const ref = await shots.upload(file);
        note('');
        change(() => apply(ref));
      } catch (e) { note(e.message || '上傳失敗，請再試一次。', true); }
    } } });
    return el('label', { class: 'hb-upload' }, label, input);
  }

  if (!s) {
    return el('div', {}, el('p', {}, '先上傳第一張已遮蔽敏感資訊的截圖，再框出要操作的位置。'),
      canEdit ? picker('hbNewShot', '上傳第一張截圖', (ref) => { delete block.items; block.steps = [{ id: rid(), title: '步驟 1', note: '', image: ref, kind: 'none' }]; }) : null);
  }

  /* ---- 左：步驟清單 ---- */
  const move = (from, to) => change(() => { keepImages(steps, () => steps.splice(to, 0, ...steps.splice(from, 1))); edit.step = to; });
  let dragging = null;
  const list = el('div', { class: 'hb-steplist', 'aria-label': '步驟清單' },
    steps.map((x, i) => el('div', {
      class: 'hb-steprow' + (i === at ? ' on' : ''), draggable: canEdit ? 'true' : null,
      on: {
        dragstart: (e) => { dragging = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); },
        dragover: (e) => e.preventDefault(),
        drop: (e) => { e.preventDefault(); if (dragging !== null && dragging !== i) move(dragging, i); dragging = null; },
      },
    },
    btn(`${i + 1}. ${x.title || '（未命名）'}`, () => { edit.step = i; rerender(); }, { class: 'hb-pick', 'aria-current': i === at && 'step' }),
    x.stale ? el('span', { class: 'tag bad hb-stepstale' }, '待複核') : null,
    canEdit ? btn('↑', () => move(i, i - 1), { 'aria-label': `第 ${i + 1} 步上移`, disabled: i === 0 }) : null,
    canEdit ? btn('↓', () => move(i, i + 1), { 'aria-label': `第 ${i + 1} 步下移`, disabled: i === steps.length - 1 }) : null)),
    canEdit ? btn('＋ 新增步驟', () => change(() => { steps.splice(at + 1, 0, { id: rid(), title: '新步驟', note: '', kind: 'none' }); edit.step = at + 1; })) : null,
    btn('試播', preview));

  /* ---- 中：截圖與框選 ---- */
  const shown = effective(steps)[at];
  const img = el('img', { alt: '這一步的截圖', draggable: 'false' });
  const boxEl = el('div', { class: 'hb-drawbox', hidden: !s.box });
  const paintBox = (b) => { boxEl.hidden = !b; if (b) Object.assign(boxEl.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }); };
  paintBox(s.box);
  const surface = el('div', { class: 'hb-draw' }, img, boxEl);
  shots.load(shown).then((u) => { img.src = u; }, () => surface.replaceChildren(el('p', { class: 'msg err' }, '截圖載入失敗。')));
  if (canEdit) {
    let start = null, box = null;
    const point = (e) => { const r = img.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
    surface.addEventListener('pointerdown', (e) => { if (!img.naturalWidth) return; e.preventDefault(); start = point(e); box = null; surface.setPointerCapture(e.pointerId); });
    surface.addEventListener('pointermove', (e) => {
      if (!start) return;
      const p = point(e);
      box = { x: round(Math.min(start[0], p[0])), y: round(Math.min(start[1], p[1])), w: round(Math.abs(p[0] - start[0])), h: round(Math.abs(p[1] - start[1])) };
      paintBox(box);
    });
    surface.addEventListener('pointerup', () => {
      start = null;
      if (box && box.w > 0.01 && box.h > 0.01) change(() => { s.box = box; delete s.stale; });
      else paintBox(s.box);
    });
  }
  const stage = el('div', { class: 'hb-stage' },
    el('p', { class: 'hb-sub' }, canEdit ? '在截圖上拖曳框出這一步的位置；也可以用右側的百分比輸入。' : '截圖與框選位置'),
    surface,
    s.image ? null : el('p', { class: 'hb-sub' }, '沿用上一步的截圖。'),
    canEdit ? el('div', { class: 'hb-row' },
      picker('hbSwapShot', '換這一步的截圖', (ref) => changeImage(steps, () => { s.image = ref; })),
      at > 0 && s.image ? btn('改回沿用上一步', () => change(() => changeImage(steps, () => { delete s.image; }))) : null) : null);

  /* ---- 右：這一步的設定 ---- */
  const field = (label, name, value, set, rows) => el('label', {}, label, el(rows ? 'textarea' : 'input', { type: rows ? null : 'text', rows, 'data-field': name, value: value || '', disabled: !canEdit, on: { input: (e) => type(name, () => set(e.target.value)) } }));
  const pct = (k, label) => el('label', {}, label, el('input', { type: 'number', min: '0', max: '100', step: '0.5', 'data-field': 'box-' + k, value: s.box ? String(Math.round(s.box[k] * 1000) / 10) : '', disabled: !canEdit, on: { change: (e) => change(() => {
    const b = { x: 0, y: 0, w: 0.2, h: 0.1, ...s.box, [k]: Math.min(1, Math.max(0, Number(e.target.value) / 100 || 0)) };
    b.w = Math.max(0.01, Math.min(b.w, 1 - b.x)); b.h = Math.max(0.01, Math.min(b.h, 1 - b.y)); b.x = Math.min(b.x, 1 - b.w); b.y = Math.min(b.y, 1 - b.h);
    s.box = { x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h) };
  }) } }));
  const kind = el('select', { disabled: !canEdit, 'data-field': 'kind', on: { change: (e) => change(() => { s.kind = e.target.value; }) } }, KINDS.map(([v, t]) => el('option', { value: v }, t)));
  kind.value = s.kind;
  const side = el('div', { class: 'hb-stepform' },
    s.stale ? el('div', { class: 'hb-note' }, el('p', {}, '截圖換過了，請確認框的位置。重新框選或按下面的按鈕。'), canEdit ? btn('位置正確，完成複核', () => change(() => { delete s.stale; })) : null) : null,
    field('步驟標題', 'stitle', s.title, (v) => { s.title = v; }),
    field('畫面說明', 'note', s.note, (v) => { s.note = v; }, '3'),
    field('靜態圖文說明（沒填用畫面說明）', 'still', s.still, (v) => { if (v) s.still = v; else delete s.still; }, '2'),
    el('label', {}, '動作', kind),
    s.kind === 'select' || s.kind === 'type' ? field('模擬填入的內容', 'value', s.value, (v) => { s.value = v; }) : null,
    el('div', { class: 'hb-row', role: 'group', 'aria-label': '動畫效果' }, FX.map(([k, t, def]) => el('label', { class: 'hb-check' },
      el('input', { type: 'checkbox', disabled: !canEdit, ...((s.fx?.[k] ?? def) ? { checked: true } : {}), on: { change: (e) => change(() => { s.fx = { ...s.fx, [k]: e.target.checked }; }) } }), t))),
    el('label', {}, '停留時間（毫秒）', el('input', { type: 'number', min: '300', max: '8000', step: '100', value: String(s.ms || 900), disabled: !canEdit, on: { change: (e) => change(() => { s.ms = Math.min(8000, Math.max(300, Math.round(Number(e.target.value)) || 900)); }) } })),
    el('div', { class: 'hb-pct' }, pct('x', '左 %'), pct('y', '上 %'), pct('w', '寬 %'), pct('h', '高 %')),
    canEdit ? btn('刪除這一步', () => change(() => {
      keepImages(steps, () => steps.splice(at, 1));
      if (!steps.length) { delete block.steps; block.items = []; }
      edit.step = Math.max(0, at - 1);
    }), { class: 'danger' }) : null);

  return el('div', { class: 'hb-editor' }, list, stage, side);
}
