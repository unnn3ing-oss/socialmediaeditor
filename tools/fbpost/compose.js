import { loadWatermark, paintWatermark, watermarkPosition } from './watermark.js';
// 做圖＋帶入：貼上文章網址就自動帶入標題、主圖、貼文內容、框；照片模式可選新聞／娛樂套版，或發布 1～10 張不套框的照片。
// 畫圖用共用核心 ui/compose（和「圖片套版」同一份畫法）；字級本工具固定：照片套圖 66px、純文字圖 76px。框的判斷用 rules.js。
import { $, errText, say, confirmBox, segmented, stripLead, hscroll } from './util.js';
import { frameForUrl } from './rules.js';
import { titleCheck, LINE_MAX, syncTitleLine, textCheck, TEXT_LINE_MAX } from './title.js';
import { createTitleEditor } from './titleedit.js';
import { autoLines, charWidth } from '../../sdk/news-rules.js';
import { parseArticle, formatCopy, mainCaption } from '../../sdk/news-article.js';
import {
  SIZE, PRESET_COLORS, newView, clampView, coverGeometry, MAX_ZOOM, usesDarkTitle, createRenderer, loadTitleGlyphs, SPLIT_W, splitHalf
} from '../../ui/compose/render.js';
import { createFxKit } from '../../ui/compose/fx.js';

const MAX_IMAGES = 3;
const RAW_MAX = 8 * 1024 * 1024;   // 照片框每張送出上限（和後端 MAX_IMAGE 相同）
const RAW_TOTAL = 25 * 1024 * 1024;   // 照片框合計上限（和後端 MAX_IMAGES_TOTAL 相同）
export const MAX_PHOTOS = 10;
export const BG_MAX = 130;                          // 臉書文字背景貼文字數上限
export const BG_FONT = { max: 30, min: 14 };          // 文字背景預覽字級：塞得下的最大字級（不自動換行）
export const TITLE_PX = { image: 66, color: 76 };      // 使用者指定字級（只用在排程發布）
const ARTICLE_RE = /^https?:\/\/\S+\/\d{6,9}\/?(?:[?#]\S*)?$/i;   // 打完一個新聞網址（結尾是文章編號）就自動帶入

export function createComposer({ tb, assets, onState = () => {} }) {   // onState：模式／照片改變（送出鈕要重算能不能送）
  const side = document.documentElement.classList.contains('is-side');
  let importedCaption = '', captionRemoved = false;
  const watermarkInput = $('sideWatermark');
  const watermarkError = $('sideWatermarkError');
  let logo;
  let watermark;
  const positionCache = new WeakMap();
  const position = (im) => {
    if (!positionCache.has(im)) positionCache.set(im, watermarkPosition(im, logo));
    return positionCache.get(im);
  };
  function getWatermark() {
    if (!watermark) watermark = loadWatermark(tb).catch(() => null).then((result) => {
      logo = result;
      draw();
      return logo;
    });
    return watermark;
  }
  function setWatermark(enabled) {
    watermarkInput.checked = enabled;
    draw();
  }
  watermarkInput.addEventListener('change', () => setWatermark(watermarkInput.checked));
  const renderer = createRenderer(assets);
  const kit = createFxKit({ stickerUrls: assets.stickers });
  const canvas = $('cv');
  const ctx = canvas.getContext('2d');
  const st = {
    mode: 'image',                               // image＝照片套圖｜color＝純文字圖｜text＝純文字（不附圖）
    frame: assets.company ? 'news' : 'generic',  // 沒有公司素材時只有通用框；photo＝照片（不套框、可多張）
    photos: [], cur: 0,                          // 照片清單 [{ img, blob }]；套版只用第 1 張，照片框全部送出；cur＝照片框預覽中的那張
    photo: null, view: newView(),
    color: PRESET_COLORS.includes('#c80000') ? '#c80000' : PRESET_COLORS[0],
    fx: [],                                      // 貼圖／馬賽克清單（選套版與純文字圖共用一份）
    split: null,                                 // 拼圖：{ halves: [{ img, blob, view }, …左右兩半], active }；null＝一般單張
  };

  const source = () => (st.mode === 'color' ? { type: 'color', color: st.color }
    : st.mode === 'image' && st.photo ? (isRaw() ? { type: 'raw' } : st.split ? { type: 'split', halves: st.split.halves.map((h) => ({ image: h.img, view: h.view })) }
      : { type: 'image', image: st.photo, view: st.view }) : null);
  // 拼圖時拖曳／縮放／換照片的對象：clientX 落在哪一半（沒給就用上次點的那一半）
  const splitOn = () => !!st.split && st.mode === 'image' && !isRaw() && !!st.photo;
  const halfAt = (clientX) => { const r = canvas.getBoundingClientRect(); return splitHalf((clientX - r.left) * SIZE / (r.width || 1)); };
  // 目前要移動的照片：{ img, view, w }（一般＝整張；拼圖＝那一半）
  const panTarget = (clientX) => {
    if (!splitOn()) return { img: st.photo, view: st.view, w: SIZE };
    const i = clientX === undefined ? st.split.active : halfAt(clientX), h = st.split.halves[i];
    st.split.active = i;
    return { img: h.img, view: h.view, w: SPLIT_W };
  };
  const isRaw = () => st.mode === 'image' && st.frame === 'photo';   // 照片框：不套框、不畫標題
  let titleBreaks = null;   // 純照片併成一行前的分行標題 { orig, joined }
  const usesPhoto = () => st.mode === 'image';
  // 有公司素材但公司標題字型沒載入：標題會改用 Noto Sans TC，提示原因
  if (assets.company && !assets.fontLoaded) {
    $('fontWarn').textContent = `公司標題字型沒載入，標題暫用 Noto Sans TC：${assets.fontError || '原因不明'}`;
    $('fontWarn').hidden = false;
  }
  const ready = () => !!source();
  const fxReady = () => ready() && !isRaw() && (!side || st.mode === 'image');   // 照片框不加貼圖／馬賽克（原樣送出）
  // 實際送出的貼文內容：純文字＝標題框；其他＝貼文內容（開頭留給小編文的空行沒填就拿掉）
  const postText = () => (st.mode === 'text' ? $('title').value.trim() : stripLead($('msg').value));
  const px = () => (st.mode === 'color' ? TITLE_PX.color : TITLE_PX.image);
  let titleEd = null;

  // 沒照片時的預覽底圖：淡藍灰往下漸深＋目前的框（角落緞帶），只在預覽、不進輸出
  const blank = document.createElement('canvas');
  blank.width = blank.height = SIZE;
  { const b = blank.getContext('2d'), g = b.createLinearGradient(0, 0, 0, SIZE);
    g.addColorStop(0, '#dbe4f3'); g.addColorStop(0.55, '#b9c3d2'); g.addColorStop(1, '#8e98a8');
    b.fillStyle = g; b.fillRect(0, 0, SIZE, SIZE); }
  // 標題照樣畫上去，沒照片也能在預覽上點標題直接改
  function drawBlank(title) {
    renderer.renderComposite(ctx, { type: 'image', image: blank, view: newView() }, title, px(), st.frame, null, undefined, { titleAnchor: 'bottom' });
    canvas.classList.remove('pannable');
  }

  // 照片框預覽：整張照片縮進方框，浮水印依原圖比例繪製
  function drawRaw() {
    const im = (st.photos[st.cur] || st.photos[0]).img, k = Math.min(SIZE / im.naturalWidth, SIZE / im.naturalHeight);
    const w = im.naturalWidth * k, h = im.naturalHeight * k;
    ctx.fillStyle = '#eef1f5'; ctx.fillRect(0, 0, SIZE, SIZE);
    const x = (SIZE - w) / 2, y = (SIZE - h) / 2;
    ctx.drawImage(im, x, y, w, h);
    if (watermarkInput.checked) {
      getWatermark();
      if (logo) paintWatermark(ctx, logo, position(im), x, y, w, h);
    }
    watermarkError.hidden = !watermarkInput.checked || logo !== null;
    canvas.classList.remove('pannable');
  }
  function draw() {
    const src = source();
    $('cvEmpty').hidden = !!src;
    $('cvWrap').classList.toggle('is-blank', !src);
    const title = titleEd && titleEd.editing() ? '' : $('title').value;   // 預覽上編輯中：標題由輸入框顯示
    if (!src) { if (isRaw()) { ctx.drawImage(blank, 0, 0); return; } drawBlank(st.mode === 'image' ? title : ''); return; }
    if (src.type === 'raw') { drawRaw(); return; }
    renderer.renderComposite(ctx, src, title, px(), st.frame, (!side || st.mode === 'image') ? kit.drawFx(st.fx) : null, undefined, { titleAnchor: 'bottom' });
  }

  // ---- 貼圖／馬賽克 ----
  const editor = kit.createEditor({
    // 改了內容：重畫，並讓預覽上的操作方框跟著更新位置與數量
    canvas, items: () => st.fx, ready: fxReady, changed: () => { draw(); editor.sync(); }, redraw: draw,
    onLayout: (n, gray) => { $('fxCount').textContent = [n ? `已加 ${n} 個` : '', gray ? '抽色' : ''].filter(Boolean).join('・'); }
  });
  const fxRow = kit.buildRow(editor);
  $('fxSlot').append(fxRow.row);
  $('fxHint').textContent = kit.hintText;
  // 「T寶／馬賽克」按鈕：點了才展開貼圖列（隱藏切換）
  $('fxBtn').addEventListener('click', () => { const open = $('fxBar').hidden; $('fxBar').hidden = !open; $('fxBtn').setAttribute('aria-expanded', String(open)); if (open) editor.sync(); });
  // 標題、貼文內容依內容增高，外掛模式最少一行。
  if (side) for (const id of ['title', 'msg']) $(id).rows = 1;
  const grow = (ta) => {
    const placeholder = ta.placeholder;
    if (side && !ta.value) ta.placeholder = '';
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + ta.offsetHeight - ta.clientHeight}px`;
    ta.placeholder = placeholder;
  };
  // ---- 純文字的臉書文字背景（清單由後端 /fb/backgrounds 給；讀不到就不顯示）----
  let bgs = [];
  let bgRow = null;   // 文字背景一列（無｜圖樣｜純色｜漸層）的左右滑
  const bgImgUrl = {};   // 圖樣代號 → 已載入的圖片網址（ObjectURL）
  st.bg = '';
  const bgOn = () => (st.mode === 'text' && bgs.some((b) => b.id === st.bg) ? st.bg : '');
  // 預設背景：從管理頁「列入隨機」的背景裡隨機一個（舊後端沒回 rnd：純色／漸層列入、圖樣不列入）；都沒勾＝「無」；「無」仍可手動選
  const inRandom = (b) => (typeof b.rnd === 'boolean' ? b.rnd : b.type !== 'image');
  const randomBg = () => { const l = bgs.filter(inRandom); return l.length ? l[Math.floor(Math.random() * l.length)].id : ''; };
  // 字級自適應：不自動換行，最長那行與總行數都塞得進預覽框的最大字級
  function fitBg() {
    const box = $('bgPrev'), p = $('bgText');
    if (box.hidden || !box.offsetParent || box.classList.contains('plain')) return;   // 「無」白卡：固定字級、自動換行
    const cs = getComputedStyle(box);
    const w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    let s = BG_FONT.max;
    for (; s > BG_FONT.min; s--) { p.style.fontSize = s + 'px'; if (p.scrollWidth <= w + 0.5 && p.scrollHeight <= h + 0.5) break; }
    p.style.fontSize = s + 'px';
  }
  function bgShow() {
    const b = bgs.find((x) => x.id === st.bg);
    const prev = $('bgPrev'), ed = $('bgText');
    prev.hidden = false; $('noImgTxt').hidden = true;
    $('bgName').textContent = b ? b.name : '無';
    prev.classList.toggle('plain', !b);   // 「無」：白底卡片，照一般貼文自動換行
    prev.style.background = b ? (bgImgUrl[b.id] ? `${b.css} url("${bgImgUrl[b.id]}") center / cover no-repeat` : b.css) : '';
    prev.style.color = b ? (b.text || '#fff') : '';
    const v = $('title').value + ($('title').value.endsWith('\n') ? '\n' : '');   // 預覽上編輯中不覆蓋（游標會跑掉）
    if (document.activeElement !== ed && ed.textContent !== v) ed.textContent = v;
    if (b) fitBg(); else ed.style.fontSize = '';
    placeBgOver();
    for (const el of $('bgBox').querySelectorAll('.sw')) { const on = el.dataset.bg === st.bg; el.classList.toggle('is-on', on); el.setAttribute('aria-pressed', String(on)); }
    if (bgRow) bgRow.reveal($('bgSws').querySelector('.sw.is-on'));   // 選到的捲到看得見
  }
  function bgButton(id, name, css) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'sw' + (id ? '' : ' bg-none'); el.dataset.bg = id; el.title = name; el.setAttribute('aria-label', '文字背景 ' + name);
    if (css) el.style.background = css;
    return el;
  }
  // 預覽上直接編輯：和標題（貼文內容）框雙向同步
  $('bgText').addEventListener('input', () => {
    const v = $('bgText').textContent.replace(/\n$/, '');   // 結尾換行時瀏覽器會多放一個 \n 才顯示得出空行
    if ($('title').value === v) return;
    $('title').value = v; $('title').dispatchEvent(new Event('input'));
  });
  $('bgText').addEventListener('blur', () => bgShow());
  new ResizeObserver(fitBg).observe($('bgPrev'));
  const bgPick = (e) => { const el = e.target.closest('.sw'); if (!el) return; st.bg = el.dataset.bg; msgCount(); };
  bgRow = hscroll($('bgSws'));
  $('bgSws').addEventListener('click', bgPick);
  // 圖樣：按鈕跟著清單一起建（骨架），第一次切到純文字才帶登入讀圖（同時最多 6 張）
  let bgImgEls = [], bgImgsLoading = false;
  function bgLoadImgs() {
    if (bgImgsLoading || !bgImgEls.length) return;
    bgImgsLoading = true;
    const list = bgs.filter((b) => b.type === 'image'), els = bgImgEls;
    let i = 0;
    const next = () => {
      if (i >= list.length) return Promise.resolve();
      const k = i++, b = list[k], el = els[k];
      return Promise.resolve().then(() => tb.api.call(b.img, { raw: true })).then((r) => r.blob()).then((blob) => {
        bgImgUrl[b.id] = URL.createObjectURL(blob);
        el.style.background = `${b.css} url("${bgImgUrl[b.id]}") center / cover no-repeat`;
        if (st.bg === b.id) bgShow();
      }).catch(() => { el.style.background = b.css; }).then(() => { el.classList.remove('sk'); return next(); });
    };
    for (let n = 0; n < 6; n++) next();
  }
  Promise.resolve().then(() => tb.api.call('/fb/backgrounds')).then((list) => {
    bgs = (Array.isArray(list) ? list : []).filter((b) => b && /^\d+$/.test(b.id) && b.name && b.css && /^#[0-9a-f]{6}$/i.test(b.text || '')
      && (b.type !== 'image' || /^\/fb\/bg\/\d+$/.test(b.img || '')));
    if (!bgs.length) return;
    // 「無」→ 圖樣 → 純色 → 漸層（同一列左右滑），組與組之間一條分隔線；圖樣先放骨架，切到純文字才讀圖
    const sep = () => { const el = document.createElement('span'); el.className = 'bg-sep'; el.setAttribute('aria-hidden', 'true'); return el; };
    const els = [bgButton('', '無', '')];
    const order = ['image', 'solid', 'gradient'];
    let type = '';
    for (const b of [...bgs].sort((x, y) => order.indexOf(x.type) - order.indexOf(y.type))) {
      if (b.type !== type) { type = b.type; els.push(sep()); }
      const el = bgButton(b.id, b.name, b.type === 'image' ? '' : b.css);
      if (b.type === 'image') { el.classList.add('sk', 'bg-img'); bgImgEls.push(el); }
      els.push(el);
    }
    $('bgSws').append(...els);
    if (!st.bg) st.bg = randomBg();
    $('bgBox').hidden = false; msgCount();
    if (st.mode === 'text') bgLoadImgs();
    requestAnimationFrame(() => bgRow.sync());
  }).catch(() => {});

  // 字數只算實際送出的內容（開頭留給小編文的空行沒填，送出時會拿掉）；選了背景顯示「N／130 字」，超過變紅
  // 純文字：只用標題框（＝貼文內容，貼文內容框隱藏、不送出）；字數顯示在標題旁
  const msgCount = () => {
    const n = [...postText()].length, bg = bgOn();
    const el = st.mode === 'text' ? $('titleCount') : $('msgCount');
    let warn = '';
    if (st.mode === 'text') {
      // 有背景：不自動換行，右側每行 N/11（和輸入框的行對齊）；選「無」：自動換行、不顯示
      const ta = $('title'), box = $('titleLines');
      ta.setAttribute('wrap', bg ? 'off' : 'soft');
      box.hidden = !bg || side; box.textContent = '';
      if (bg) {
        const c = textCheck(ta.value); warn = c.text;
        c.widths.forEach((w) => { const d = document.createElement('div'); d.textContent = w ? `${w}/${TEXT_LINE_MAX}` : ''; d.classList.toggle('bad', w > TEXT_LINE_MAX); box.append(d); });
        alignTitleLines();
      }
    }
    el.textContent = warn ? `${warn}・${n}／${BG_MAX} 字` : bg ? `${n}／${BG_MAX} 字（文字背景）` : `${n} 字`;
    el.classList.toggle('bad', (!!bg && n > BG_MAX) || !!warn);
    if (st.mode === 'text') { $('bgRule').textContent = `貼文內容　${el.textContent}`; $('bgRule').classList.toggle('bad', el.classList.contains('bad')); }
    bgShow();
    if ($('msg').offsetParent) grow($('msg'));
  };
  // 視窗原本隱藏量不到高度：打開（尺寸改變）時再算一次；程式填值走 msgCount／titleChanged
  for (const id of ['title', 'msg']) { $(id).addEventListener('input', () => grow($(id))); new ResizeObserver(() => { if ($(id).offsetParent) grow($(id)); }).observe($(id)); }
  $('msg').addEventListener('input', msgCount); msgCount();
  const syncFx = () => { fxRow.tiles.forEach((b) => { b.disabled = !fxReady(); }); $('fxBar').classList.toggle('off', !fxReady()); const hidden = isRaw() || (side && st.mode !== 'image'); $('fxBtn').hidden = hidden;
    if (hidden) { $('fxBar').hidden = true; $('fxBtn').setAttribute('aria-expanded', 'false'); } editor.sync(); onState(); };

  titleEd = createTitleEditor({ canvas, input: $('title'), renderer, mode: () => st.mode, px, ready: () => st.mode !== 'text' && !isRaw(), redraw: draw, light: () => usesDarkTitle({ type: 'color', color: st.color }) });

  // ---- 照片拖曳移動、滾輪縮放 ----
  let drag = null;
  const ptrs = new Map();   // 手機雙指縮放：同時按住兩點（pointer events），單指仍是拖曳
  let pinch = null;
  const zoomTo = (t, zoom) => {
    const before = coverGeometry(t.img, t.view, t.w, SIZE).s;
    t.view.zoom = Math.min(MAX_ZOOM, Math.max(1, zoom));
    const f = coverGeometry(t.img, t.view, t.w, SIZE).s / before;
    t.view.x *= f; t.view.y *= f;
    clampView(t.img, t.view, t.w, SIZE); draw();
  };
  const applyZoom = (zoom) => zoomTo(pinch.t, zoom);
  const startDrag = (id, x, y) => { const t = panTarget(x); drag = { id, sx: x, sy: y, x: t.view.x, y: t.view.y, t }; };
  canvas.addEventListener('pointerdown', (e) => {
    if (st.mode !== 'image' || isRaw() || !st.photo || e.button !== 0) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件或已放開：不影響 */ }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], t = panTarget((a.x + b.x) / 2); drag = null; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: t.view.zoom, t }; return; }
    if (ptrs.size === 1) startDrag(e.pointerId, e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; applyZoom(pinch.z * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)); return; }
    if (!drag || e.pointerId !== drag.id) return;
    const k = SIZE / canvas.clientWidth, t = drag.t;
    t.view.x = drag.x + (e.clientX - drag.sx) * k;
    t.view.y = drag.y + (e.clientY - drag.sy) * k;
    clampView(t.img, t.view, t.w, SIZE); draw();
  });
  const endDrag = (e) => {
    ptrs.delete(e.pointerId);
    if (drag && e.pointerId === drag.id) drag = null;
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 1 && !drag) { const [id, pt] = [...ptrs.entries()][0]; startDrag(id, pt.x, pt.y); }   // 放開一指：剩下那指接著拖曳
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (st.mode !== 'image' || isRaw() || !st.photo) return;
    e.preventDefault();
    const t = panTarget(e.clientX);
    zoomTo(t, t.view.zoom * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  // ---- 模式、框、底色 ----
  function showMode() {
    updateCaption();   // 模式／框變了：圖說跟著拿掉或補回
    $('imgArea').hidden = st.mode === 'text';
    $('noImg').hidden = st.mode !== 'text';
    $('frameRow').hidden = st.mode !== 'image' || (side && isRaw());
    // 純照片不套框：版型切換列不顯示。用 class 不用 hidden：手機的版型圓點看 hidden 決定要不要出現
    $('frameRow').classList.toggle('is-raw', isRaw());
    $('swatchBox').hidden = st.mode !== 'color';
    $('title').rows = isRaw() ? 1 : 4;   // 純照片的標題一行就好
    if (!isRaw() && titleBreaks) {   // 離開純照片：標題沒改過就把原本的分行放回去
      if ($('title').value === titleBreaks.joined) $('title').value = titleBreaks.orig;
      titleBreaks = null;
    }
    const text = st.mode === 'text';
    const raw = isRaw();
    $('sideRawMode').setAttribute('aria-pressed', String(raw));
    $('sideRawMode').classList.toggle('is-on', raw);
    const photoMode = $('modeSeg').querySelector('[data-mode=image]');
    photoMode.setAttribute('aria-pressed', String(st.mode === 'image' && !raw));
    photoMode.classList.toggle('is-on', st.mode === 'image' && !raw);
    if (side) {
      $('imgArea').classList.toggle('side-raw', raw);
      $('sideAddPhoto').hidden = !raw;
      $('msg').placeholder = raw ? '小編文（第一行）\n【標題】\n#hashtag' : '小編文（第一行）\n【標題】\n（圖說）\n#hashtag';
    }
    $('msg').hidden = text; $('msgLbl').hidden = text;
    // 照片套版／純文字圖：在預覽上點標題直接改；純文字：在預覽上直接打字。只有照片（原樣送出）要標題框
    $('titleLabel').hidden = $('titleRow').hidden = !isRaw() || side;   // 側邊欄純照片：標題在貼文內容的【】裡
    $('sideRule').hidden = text || isRaw();
    $('bgRule').hidden = !text;
    $('titleName').textContent = text ? (side ? '貼文內容' : '標題（貼文內容）') : '標題';
    if (!text) { $('titleLines').hidden = isRaw(); $('title').setAttribute('wrap', 'off'); }   // 純文字的換行與每行字數由 msgCount 依有無背景設定
    if (isRaw()) $('titleName').textContent = '標題（不畫在圖上）';
    $('title').placeholder = text ? '純文字貼文只發這一欄的內容' : isRaw() ? '用在 RD 與貼文內容的【標題】' : '帶入時自動換行';
    $('cvEmpty').querySelector('strong').textContent = isRaw() ? '連點兩下選照片（可多張）' : '連點兩下選照片';
    renderStrip();
    if (!text) $('msgCount').classList.remove('bad');
    titleChanged();
    if (st.mode === 'color') requestAnimationFrame(showColor);
    if (st.mode === 'text') { bgLoadImgs(); if (bgRow) requestAnimationFrame(() => bgRow.sync()); }
    draw(); syncFx(); syncSplit(); msgCount();
  }
  const defaultFrame = () => assets.company ? frameForUrl($('link').value.trim()) : 'generic';
  // 帶入的圖說行（【標題】下一行，例：（圖／OOO攝））：純文字圖和照片框省略，切回照片套圖補回
  const hideCaption = () => st.mode === 'color' || isRaw();
  function updateCaption() {
    if (!importedCaption) return;
    const hide = hideCaption();
    const msg = $('msg'), lines = msg.value.split('\n');
    const headline = lines.findIndex((line, i) => i > 0 && /^【.*】$/.test(line.trim()));
    if (headline < 0) return;
    const index = headline + 1;
    if (hide && !captionRemoved && lines[index] === importedCaption) {
      lines.splice(index, 1);
      captionRemoved = true;
    } else if (!hide && captionRemoved && (!lines[index] || lines[index].startsWith('#'))) {
      lines.splice(index, 0, importedCaption);
      captionRemoved = false;
    } else return;
    msg.value = lines.join('\n');
    msgCount();
  }
  const setMode = segmented($('modeSeg'), 'mode', (v) => {
    if (titleEd) titleEd.end();
    st.mode = v;
    if (v === 'image' && st.frame === 'photo') pickFrame(defaultFrame());
    showMode();
  });
  const applyFrame = (v) => {
    const wasRaw = isRaw();
    if (titleEd) titleEd.end();
    st.frame = v;
    if (wasRaw !== isRaw()) showMode(); else draw();
    if (!isRaw() && st.photos.length > 1) say('pullHint', `套版只會用第 1 張（其他 ${st.photos.length - 1} 張先保留，切回「純照片」還在）`);
  };
  $('msg').addEventListener('input', () => {   // 使用者自己改掉圖說：之後切換不再補回
    if (captionRemoved || !importedCaption) return;
    const lines = $('msg').value.split('\n');
    const headline = lines.findIndex((line, i) => i > 0 && /^【.*】$/.test(line.trim()));
    if (headline < 0 || lines[headline + 1] !== importedCaption) importedCaption = '';
  });
  const setFrame = segmented($('frameRow'), 'frame', applyFrame);
  const pickFrame = (frame) => { setFrame(frame); applyFrame(frame); };
  $('sideRawMode').onclick = () => {
    st.mode = 'image';
    setMode('image');
    pickFrame('photo');
    showMode();
  };
  if (side) {
    $('sideAddPhoto').onclick = () => $('photoFile').click();
    $('sidePrevPhoto').onclick = () => browseRaw(-1);
    $('sideNextPhoto').onclick = () => browseRaw(1);
    $('sideRawEarlier').onclick = () => moveRaw(-1);
    $('sideRawLater').onclick = () => moveRaw(1);
    $('sideRawRemove').onclick = () => {
      st.photos.splice(st.cur, 1);
      syncPhotos();
    };
    updateLinkPreview();
    $('link').addEventListener('input', updateLinkPreview);
  }

  // 沒有公司素材：只有「套版｜照片」
  $('frameSeg').querySelector('[data-frame=generic]').hidden = !!assets.company;
  for (const b of $('frameSeg').querySelectorAll('[data-frame=news],[data-frame=entertainment]')) b.hidden = !assets.company;
  setMode(st.mode);
  setFrame(st.frame);

  PRESET_COLORS.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sw'; b.style.background = c; b.dataset.color = c; b.title = c; b.setAttribute('aria-label', '底色 ' + c);
    $('swatches').append(b);
  });
  const setColor = segmented($('swatches'), 'color', (v) => { st.color = v; showColor(); draw(); });
  setColor(st.color);

  // ---- 底色：一列左右滑（觸控滑、滾輪），選到的捲到看得見 ----
  const colorRow = hscroll($('swatches'));
  function showColor() {
    $('colorCode').textContent = st.color;
    colorRow.reveal($('swatches').querySelector('.is-on'));
  }
  showColor();

  // ---- 標題：改了先畫，缺的字型段載好再重畫；旁邊顯示每行字數（超過只提醒） ----
  function titleChanged() {
    if (st.mode === 'text') {   // 純文字：沒有圖上的標題；每行字數（有背景時 N/11）在 msgCount
      msgCount();
      if ($('title').offsetParent) grow($('title'));
      return;
    }
    if (isRaw()) {   // 照片框：標題不畫在圖上，不算每行字數
      const ta = $('title');
      if (ta.value.includes('\n')) {   // 帶入或貼上的分行併成一行
        titleBreaks = { orig: ta.value, joined: ta.value.split('\n').map((l) => l.trim()).filter(Boolean).join(' ') };
        ta.value = titleBreaks.joined;
      }
      $('titleCount').textContent = ''; $('titleCount').classList.remove('bad'); $('titleLines').textContent = '';
      if ($('title').offsetParent) grow($('title'));
      return;
    }
    const c = titleCheck($('title').value);
    $('titleCount').textContent = c.text;
    $('titleCount').classList.toggle('bad', !c.ok);
    $('sideRule').textContent = c.text; $('sideRule').classList.toggle('bad', !c.ok);
    const box = $('titleLines'); box.textContent = '';   // 每行右側字數（和圖上的行一致）
    c.widths.forEach((w) => { const d = document.createElement('div'); d.textContent = `${w}/${LINE_MAX}`; d.classList.toggle('bad', w > LINE_MAX); box.append(d); });
    alignTitleLines();
    if ($('title').offsetParent) grow($('title'));
    draw(); placeOver(); loadTitleGlyphs($('title').value).then(() => { draw(); placeOver(); });
  }
  // 外掛側邊欄：超過每行字數的那一行，在預覽上方疊一個「過多」浮框（DOM，不畫進圖片）
  function overMark(w, max) { const m = document.createElement('span'); m.className = 'over-mark'; m.textContent = '過多'; m.title = `${w}／${max} 字`; return m; }
  function placeOver() {
    const box = $('overMarks'); box.textContent = '';
    if (st.mode === 'text' || isRaw()) return;
    const k = canvas.clientWidth / SIZE; if (!k) return;
    const L = renderer.titleLayout($('title').value, px(), st.mode === 'color' ? 'center' : 'bottom');
    L.lines.forEach((line, i) => {
      const w = charWidth(line); if (w <= LINE_MAX) return;
      const m = overMark(w, LINE_MAX);
      // 原型 v3：小標籤貼在這一行右上角（行尾、行頂往下一點），不蓋到上一行
      m.style.left = `${canvas.offsetLeft + Math.min((SIZE / 2 + L.widths[i] / 2) * k - 7, canvas.clientWidth - 23)}px`;
      m.style.top = `${Math.max(16, canvas.offsetTop + ((L.firstY + (i - 0.5) * L.lineHeight) * k) + 5)}px`;
      box.append(m);
    });
  }
  { const ro = new ResizeObserver(() => { placeOver(); placeBgOver(); }); ro.observe(canvas); ro.observe($('bgPrev')); }
  // 純文字＋文字背景：每行 11 字，超過的那一行在預覽上方疊浮框
  function placeBgOver() {
    const box = $('bgOver'); if (!box) return; box.textContent = '';
    if (!bgOn() || $('bgPrev').hidden) return;
    const p = $('bgText'), base = $('bgPrev').getBoundingClientRect();
    const nodes = []; const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); while (walk.nextNode()) nodes.push(walk.currentNode);
    const at = (off) => { for (const n of nodes) { if (off <= n.length) return [n, off]; off -= n.length; } const n = nodes.at(-1); return [n, n ? n.length : 0]; };
    let off = 0;
    for (const line of p.textContent.split('\n')) {
      const w = charWidth(line);
      if (w > TEXT_LINE_MAX && nodes.length) {
        const r = document.createRange(); r.setStart(...at(off)); r.setEnd(...at(off + line.length));
        const rect = r.getClientRects()[0];
        if (rect) { const m = overMark(w, TEXT_LINE_MAX); m.style.left = `${Math.min(rect.right - base.left - 7, base.width - 23)}px`; m.style.top = `${Math.max(16, rect.top - base.top + 5)}px`; box.append(m); }
      }
      off += line.length + 1;
    }
  }
  $('title').addEventListener('input', titleChanged);
  $('title').addEventListener('keydown', (e) => { if (e.key === 'Enter' && isRaw()) e.preventDefault(); });
  // 使用者改標題（標題欄或預覽上直接改）→ 貼文內容的【標題】那一行跟著換；程式帶入時不經這裡
  $('title').addEventListener('input', () => {
    const m = $('msg'), next = syncTitleLine(m.value, $('title').value);
    if (next !== m.value) { m.value = next; msgCount(); }
  });
  // 右側字數和輸入框的行對齊：用輸入框實際的行高、上邊距，捲動也跟著走
  function alignTitleLines() {
    const ta = $('title'), box = $('titleLines'), cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    box.style.paddingTop = `${parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth)}px`;
    box.style.height = `${ta.offsetHeight}px`;
    box.style.setProperty('--lh', `${lh}px`);
    box.scrollTop = ta.scrollTop;
  }
  $('title').addEventListener('scroll', () => { $('titleLines').scrollTop = $('title').scrollTop; });
  new ResizeObserver(alignTitleLines).observe($('title'));

  // ---- 照片：帶入的主圖，或在新增發文視窗裡按 Ctrl+V 貼上 ----
  // 照片清單改了：第 1 張給套版用（換了第 1 張才重設位置）
  function syncPhotos() {
    const first = st.photos[0] || null;
    if (!first || first.img !== st.photo) {
      st.view = newView();
      // 拼圖：還在用舊主圖的那半邊跟著換成新主圖；沒有主圖就回到單張
      if (st.split && !first) st.split = null;
      else if (st.split) st.split.halves.forEach((h) => { if (h.img === st.photo) Object.assign(h, { img: first.img, blob: first.blob, view: newView() }); });
    }
    st.photo = first ? first.img : null; st.photoBlob = first ? first.blob : null;
    st.cur = Math.min(Math.max(st.cur, 0), Math.max(st.photos.length - 1, 0));
    renderStrip(); draw(); syncFx(); syncSplit();
  }
  // ---- 拼圖：把目前照片分成左右兩半，預設兩邊都帶入同一張；之後每半邊各自拖曳、縮放、換照片 ----
  function syncSplit() {
    const b = $('splitBtn'); if (!b) return;
    b.hidden = st.mode !== 'image' || isRaw();
    b.disabled = !st.photo;
    b.setAttribute('aria-pressed', String(splitOn()));
    b.title = !st.photo ? '先放一張照片才能拼圖' : splitOn() ? '回到單張照片' : '分成左右兩張（預設都是目前這張，連點兩下某一半可換照片）';
  }
  function setSplit(on) {
    if (titleEd) titleEd.end();
    st.split = on && st.photo ? { halves: [0, 1].map(() => ({ img: st.photo, blob: st.photoBlob, view: newView() })), active: 0 } : null;
    syncSplit(); draw(); onState();
  }
  $('splitBtn').addEventListener('click', () => setSplit(!splitOn()));
  // 換掉拼圖其中一半的照片
  function loadHalf(blob, i) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob), im = new Image();
      im.onload = () => {
        URL.revokeObjectURL(url);
        if (!st.split) { resolve(false); return; }
        st.split.halves[i] = { img: im, blob, view: newView() }; st.split.active = i;
        draw(); resolve(true);
      };
      im.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
      im.src = url;
    });
  }
  let pickHalf = null;   // 連點兩下拼圖某一半：選檔後換那一半
  // add＝加一張（照片框）；不然換掉第 1 張（套版）
  function loadPhoto(blob, add, generation, origin) {
    return new Promise((resolve) => {
      if (add && st.photos.length >= MAX_PHOTOS) { say('pullHint', `最多 ${MAX_PHOTOS} 張`, true); resolve(false); return; }
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => {
        URL.revokeObjectURL(url);
        if ((generation !== undefined && generation !== photoGeneration) || (origin === 'imported' && st.photos.some((p) => p.manual))) { resolve(false); return; }
        const item = { img: im, blob, imported: origin === 'imported', manual: origin === 'manual' };
        if (add) { st.photos.push(item); st.cur = st.photos.length - 1; } else st.photos[0] = item;
        syncPhotos(); resolve(true);
      };
      im.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
      im.src = url;
    });
  }
  let photoQueue = Promise.resolve(), photoGeneration = 0;
  // 依「這一次」放入的張數決定模式（拖曳、選檔、貼上都一樣；網址帶入的主圖不算）
  // 1 張：純照片就加一張；其他模式用照片套版、換掉第 1 張。2 張以上：一律切純照片（手動選過新聞／娛樂框也切）
  function addPhotos(files, singleHint, half) {
    const valid = [...files].filter((f) => /^image\//.test(f.type));
    if (!valid.length) { say('pullHint', '請選擇圖片檔', true); return; }
    if (titleEd) titleEd.end();
    if (splitOn() && valid.length <= 2) {   // 拼圖中：1 張換目前那半邊；2 張依序放左、右
      const start = valid.length === 2 ? 0 : (half ?? st.split.active);
      photoQueue = photoQueue.then(async () => {
        let n = 0;
        for (let k = 0; k < valid.length; k++) if (await loadHalf(valid[k], (start + k) % 2)) n++;
        say('pullHint', n === valid.length ? (valid.length === 2 ? '已放入左右兩張照片' : `已換掉${start === 0 ? '左' : '右'}半邊的照片`) : '照片讀取失敗', n < valid.length);
      }).catch((err) => say('pullHint', errText(err), true));
      return;
    }
    const many = valid.length >= 2;
    if (many) {
      if (st.mode !== 'image') { st.mode = 'image'; setMode('image'); }
      if (!isRaw()) { st.cur = 0; pickFrame('photo'); }
      showMode();
    } else if (st.mode !== 'image') {   // 純文字／純文字圖拖 1 張：切到照片套版（之前停在純照片框也改回套版）
      st.mode = 'image'; setMode('image');
      if (st.frame === 'photo') pickFrame(defaultFrame());
      showMode();
    }
    const append = isRaw(), generation = photoGeneration;
    photoQueue = photoQueue.then(async () => {
      let n = 0;
      for (const file of valid) {
        if (generation !== photoGeneration) return;
        // 第 1 張是網址帶入的主圖（或套版模式）就換掉；純照片已有手動照片就往後加
        const replace = !append || !st.photos.length || (st.photos[0].imported && !st.photos.some((p) => p.manual));
        if (await loadPhoto(file, !replace, generation, 'manual')) n++;
      }
      if (generation !== photoGeneration) return;
      if (many && isRaw()) { st.cur = 0; syncPhotos(); }   // 一次放多張：從第 1 張開始看
      if (st.photos.length >= MAX_PHOTOS) say('pullHint', `最多 ${MAX_PHOTOS} 張`, n < valid.length);
      else if (n < valid.length) say('pullHint', '部分或全部照片讀取失敗', true);
      else say('pullHint', n === 1 && !isRaw() ? singleHint : `已加入 ${n} 張照片`);
    }).catch((err) => say('pullHint', errText(err), true));
  }

  // 預覽連點兩下選照片，套版有圖時依各版既有的標題編輯方式處理。
  canvas.addEventListener('pointerdown', () => { if (!source()) $('cvWrap').focus({ preventScroll: true }); });
  canvas.addEventListener('dblclick', (e) => {
    if (titleEd.editing()) return;
    if (splitOn()) {   // 拼圖：點兩下標題照舊改標題，其他地方換那一半的照片
      const r = canvas.getBoundingClientRect();
      if (titleEd.hitIndex((e.clientX - r.left) * SIZE / r.width, (e.clientY - r.top) * SIZE / r.height) >= 0) return;
      e.stopImmediatePropagation(); pickHalf = halfAt(e.clientX); st.split.active = pickHalf; $('photoFile').click(); return;
    }
    if (!side && source() && !isRaw()) return;
    if (side && !isRaw()) {
      const r = canvas.getBoundingClientRect();
      if (titleEd.hitIndex((e.clientX - r.left) * SIZE / r.width, (e.clientY - r.top) * SIZE / r.height) >= 0) return;
    }
    if (side || st.mode === 'image') { e.stopImmediatePropagation(); $('photoFile').click(); }
  }, true);
  $('cvWrap').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !source() && e.target === $('cvWrap')) { e.preventDefault(); $('photoFile').click(); } });
  $('photoFile').addEventListener('change', () => {
    const fs = [...$('photoFile').files], half = pickHalf; $('photoFile').value = ''; pickHalf = null;
    if (fs.length) addPhotos(fs, '已選擇照片', half ?? undefined);
  });
  // 純文字模式也能從預覽區拖入照片。
  for (const zone of [$('cvWrap'), $('noImg')]) {
    zone.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault(); zone.classList.add('is-drop');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-drop'));
    zone.addEventListener('drop', (e) => {
      zone.classList.remove('is-drop');
      const fs = [...(e.dataTransfer?.files || [])];
      if (!fs.length) return;
      e.preventDefault();
      addPhotos(fs, '已放入照片', splitOn() && zone === $('cvWrap') ? halfAt(e.clientX) : undefined);
    });
  }

  document.addEventListener('paste', (e) => {
    if ($('postDlg').hidden) return;
    if (document.querySelector('#tbxConfirm[open]')) return;
    const cd = e.clipboardData;
    if (![...(cd?.files || [])].some((f) => /^image\//.test(f.type))) return;   // 不是圖片：照常貼文字
    // 從 Excel／Word 複製會同時帶文字和圖片：貼在文字欄位時照常貼文字
    const t = e.target;
    if (cd.getData('text/plain') && t && /^(INPUT|TEXTAREA)$/.test(t.tagName) && !t.classList.contains('cv-title')) return;
    e.preventDefault();
    addPhotos(cd.files, '已貼上照片');
  });

  // ---- 帶入：貼上或打完新聞網址就自動帶入；Enter 也可以重新帶入 ----
  let busy = false, pending = false, lastPulled = '', typingTimer = 0;
  async function firstImage(images, generation) {
    for (const im of images.slice(0, MAX_IMAGES)) {
      if (!im || !im.url) continue;
      try {
        const res = await tb.api.call('/fetch/image?url=' + encodeURIComponent(im.url), { raw: true });
        const blob = await res.blob();
        if (generation !== photoGeneration || st.photos.some((p) => p.manual)) return false;
        if (blob && blob.size && await loadPhoto(blob, false, generation, 'imported')) return true;
      } catch { /* 換下一張 */ }
    }
    return false;
  }
  async function pull() {
    clearTimeout(typingTimer);
    const url = $('link').value.trim();
    if (!/^https?:\/\//i.test(url)) return;
    if (busy) { pending = true; return; }          // 讀取中又換了網址：讀完再帶入一次
    busy = true; lastPulled = url;
    const generation = photoGeneration;
    if (titleEd) titleEd.end();                    // 預覽上編輯中：先收起，免得舊內容蓋掉帶入的標題
    say('pullHint', '讀取中…');
    const skel = (on) => { $('cvSkel').hidden = !on; $('cvWrap').setAttribute('aria-busy', on ? 'true' : 'false'); };
    skel(true);
    try {
      let article;
      try {
        const d = await tb.api.call('/fetch/article?url=' + encodeURIComponent(url));
        article = parseArticle((d && d.html) || '', (d && d.url) || url);
      } catch (e) { say('pullHint', '帶入失敗：' + errText(e), true); return; }
      if (!article.title && !article.images.length) { say('pullHint', '帶入失敗：文章裡找不到標題或圖片', true); return; }
      skel(false);
      if (($('title').value.trim() || $('msg').value.trim() || st.photo) &&
          !(await confirmBox('要用文章內容覆蓋嗎？', '帶入會更新標題、貼文內容與文章主圖，套版框會依網址切換。手動加入的照片會保留。'))) {
        say('pullHint', '已取消帶入'); return;
      }
      if (generation !== photoGeneration) return;
      const done = [];
      if (assets.company && st.frame !== 'photo') { st.frame = frameForUrl(url); setFrame(st.frame); done.push(st.frame === 'entertainment' ? '娛樂粉框' : '新聞藍框'); }
      if (article.title) { $('title').value = autoLines(article.title).join('\n'); titleChanged(); done.push('標題'); }
      importedCaption = st.mode === 'text' ? '' : mainCaption(article);
      captionRemoved = hideCaption();
      $('msg').value = '\n' + formatCopy({ title: article.title, caption: captionRemoved ? '' : importedCaption, tags: article.tags });
      if (st.mode !== 'text' && article.title) $('msg').value = syncTitleLine($('msg').value, $('title').value);   // 【標題】照預覽的分行補空格
      msgCount();
      done.push('貼文內容');
      let imgFail = false;
      skel(true);
      if (!st.photos.some((p) => p.manual)) {
        if (article.images.length && await firstImage(article.images, generation)) done.push('主圖');
        else imgFail = !st.photos.some((p) => p.manual);
      }
      if (generation !== photoGeneration) return;
      draw();
      if (side) updateLinkPreview();
      say('pullHint', '已帶入：' + done.join('、') + (imgFail ? '（主圖讀取失敗，請在預覽按 Ctrl+V 貼上照片）' : ''));
    } finally {
      skel(false);
      busy = false;
      const now = $('link').value.trim();
      if (pending && now !== lastPulled) { pending = false; pull(); } else pending = false;
    }
  }
  $('link').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pull(); } });
  $('link').addEventListener('paste', () => setTimeout(() => { if (/^https?:\/\//i.test($('link').value.trim())) pull(); }, 0));
  $('link').addEventListener('input', () => {
    clearTimeout(typingTimer);
    const url = $('link').value.trim();
    if (ARTICLE_RE.test(url) && url !== lastPulled) typingTimer = setTimeout(() => { if ($('link').value.trim() !== lastPulled) pull(); }, 700);
  });

  // 有浮水印、格式不符或超過 8 MB 時轉 JPG（長邊最多 4096）。
  async function rawFile({ img: im, blob: b }, n, mark) {
    const name = (ext) => `photo${n}.${ext}`;
    if (!mark && b && ['image/jpeg', 'image/png'].includes(b.type) && b.size <= RAW_MAX) return new File([b], name(b.type === 'image/png' ? 'png' : 'jpg'), { type: b.type });
    const k = Math.min(1, 4096 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
    if (mark) paintWatermark(x, mark, position(im), 0, 0, c.width, c.height);
    for (const q of [0.92, 0.85, 0.75]) {
      const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
      if (out && out.size <= RAW_MAX) return new File([out], name('jpg'), { type: 'image/jpeg' });
    }
    throw new Error(`第 ${n} 張照片太大，請換一張小一點的照片`);
  }

  // ---- 照片框：縮圖列（點縮圖預覽、‹ › 調順序、× 移除、＋ 加照片） ----
  function updateLinkPreview() {
    const field = $('link'), preview = $('leadBubbleUrl');
    const value = field.value.trim();
    const show = /^https?:\/\//i.test(value) && field.validity.valid;
    preview.hidden = !show;
    preview.textContent = show ? value : '';
    if (show) preview.href = value;
    else preview.removeAttribute('href');
  }
  function moveRaw(offset) {
    const next = st.cur + offset;
    if (!st.photos[next]) return;
    [st.photos[st.cur], st.photos[next]] = [st.photos[next], st.photos[st.cur]];
    st.cur = next;
    syncPhotos();
  }
  if (side) {
    let start;
    canvas.addEventListener('pointerdown', (event) => {
      if (isRaw() && st.photos.length > 1) { start = event.clientX; canvas.setPointerCapture(event.pointerId); }
    });
    canvas.addEventListener('pointerup', (event) => {
      if (start == null) return;
      const delta = event.clientX - start;
      start = null;
      if (Math.abs(delta) > 30) browseRaw(delta < 0 ? 1 : -1);
    });
    canvas.addEventListener('pointercancel', () => { start = null; });
    $('cvWrap').addEventListener('keydown', (event) => {
      if (!isRaw() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      browseRaw(event.key === 'ArrowLeft' ? -1 : 1);
    });
  }
  function browseRaw(offset) {
    if (!st.photos[st.cur + offset]) return;
    st.cur += offset;
    renderStrip(); draw();
  }
  function renderStrip() {
    const box = $('photoStrip'), raw = isRaw();
    box.hidden = side || !raw;
    $('sideRawActions').hidden = !raw || !st.photos.length;
    if (side) {
      $('sideRawCount').textContent = `${st.photos.length ? st.cur + 1 : 0} / ${st.photos.length}`;
      $('sideRawEarlier').disabled = !st.cur;
      $('sideRawLater').disabled = st.cur + 1 >= st.photos.length;
      const peek = (id, index) => {
        const button = $(id), blob = st.photos[index]?.blob;
        button.hidden = !raw || !blob;
        if (button.photo === blob) return;
        if (button.assetUrl) URL.revokeObjectURL(button.assetUrl);
        button.photo = blob;
        button.assetUrl = blob ? URL.createObjectURL(blob) : '';
        button.style.setProperty('--neighbor', button.assetUrl ? `url("${button.assetUrl}")` : 'none');
      };
      peek('sidePrevPhoto', raw ? st.cur - 1 : -1);
      peek('sideNextPhoto', raw ? st.cur + 1 : -1);
    }
    if (!raw || side) return;
    const list = $('psList'); list.textContent = '';
    st.photos.forEach((p, i) => {
      const li = document.createElement('li'); li.className = 'ps-item' + (i === st.cur ? ' is-on' : '');
      const t = document.createElement('button'); t.type = 'button'; t.className = 'ps-thumb'; t.setAttribute('aria-label', `預覽第 ${i + 1} 張`); t.setAttribute('aria-pressed', String(i === st.cur));
      // 縮圖用小畫布畫（照片的物件網址載完就回收了，不能再當 img src）
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const k = Math.max(128 / p.img.naturalWidth, 128 / p.img.naturalHeight), w = p.img.naturalWidth * k, h = p.img.naturalHeight * k;
      c.getContext('2d').drawImage(p.img, (128 - w) / 2, (128 - h) / 2, w, h); t.append(c);
      t.onclick = () => { st.cur = i; renderStrip(); draw(); };
      const mk = (txt, label, fn, dis) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ps-btn'; b.textContent = txt; b.setAttribute('aria-label', label); b.title = label; b.disabled = !!dis; b.onclick = fn; return b; };
      const move = (d) => { const j = i + d; [st.photos[i], st.photos[j]] = [st.photos[j], st.photos[i]]; st.cur = j; syncPhotos(); };
      const bar = document.createElement('div'); bar.className = 'ps-bar';
      bar.append(mk('‹', `第 ${i + 1} 張往前`, () => move(-1), i === 0), mk('×', `移除第 ${i + 1} 張`, () => { st.photos.splice(i, 1); if (st.cur >= i && st.cur > 0) st.cur--; syncPhotos(); }), mk('›', `第 ${i + 1} 張往後`, () => move(1), i === st.photos.length - 1));
      li.append(t, bar); list.append(li);
    });
    if (st.photos.length < MAX_PHOTOS) {
      const li = document.createElement('li'); li.className = 'ps-item';
      const add = document.createElement('button'); add.type = 'button'; add.className = 'ps-add'; add.textContent = '＋'; add.setAttribute('aria-label', '加照片'); add.title = '加照片（也可以 Ctrl+V 或拖曳）';
      add.onclick = () => $('photoFile').click();
      li.append(add); list.append(li);
    }
    $('psCount').textContent = st.photos.length ? `共 ${st.photos.length} 張（最多 ${MAX_PHOTOS} 張）` : `最多 ${MAX_PHOTOS} 張`;
  }
  // 照片清單整批換掉（幫直出、再發一次）；回成功張數
  async function setPhotos(blobs) {
    st.photos = []; st.cur = 0; syncPhotos();
    let n = 0;
    for (const b of blobs.slice(0, MAX_PHOTOS)) if (b instanceof Blob && await loadPhoto(b, true)) n++;
    st.cur = 0; syncPhotos();
    return n;
  }

  renderer.ready.then(draw);
  titleChanged();
  showMode();

  return {
    // 外部帶入（熱門新聞庫「立即發布」）：照貼上網址的流程帶入文章（標題、貼文內容、主圖、框），
    // 完成後把標題換成指定的那版改標（標題欄與貼文裡的【標題】一起換；沒給就維持文章原標題）。呼叫前由 app.js 先清空並確認覆蓋。
    async importUrl(url, title) {
      $('link').value = url;
      if (side) updateLinkPreview();
      await pull();
      if (!title) return;
      if (titleEd) titleEd.end();
      $('title').value = title;
      $('title').dispatchEvent(new Event('input', { bubbles: true }));   // 標題欄與【標題】行的同步、字數檢查都走使用者改標題的同一條路
    },
    // 清空：網址、照片、標題、貼文內容、留言內容、貼圖馬賽克；模式與框保留
    reset() {
      if (titleEd) titleEd.end();
      $('link').value = ''; $('title').value = ''; $('msg').value = ''; $('lead').value = ''; msgCount();
      photoGeneration++; importedCaption = ''; captionRemoved = false;
      st.photos = []; st.cur = 0; st.photo = null; st.photoBlob = null; st.view = newView(); st.split = null; st.fx.length = 0; st.fx.gray = false; lastPulled = ''; st.bg = randomBg();
      setWatermark(true);
      if (side) updateLinkPreview();
      say('pullHint', '');
      titleChanged(); showMode();
    },
    // 照片框送全部照片；套版／純文字圖輸出一張 1080 PNG；純文字或沒有照片回空陣列。
    async images() {
      await photoQueue;
      if (!ready()) return [];
      if (isRaw()) {
        const photos = [...st.photos];
        const useWatermark = watermarkInput.checked;
        const mark = useWatermark ? await getWatermark() : null;
        if (useWatermark && !mark) throw new Error(watermarkError.textContent);
        const out = [];
        for (let i = 0; i < photos.length; i++) out.push(await rawFile(photos[i], i + 1, mark));
        if (out.reduce((a, f) => a + f.size, 0) > RAW_TOTAL) throw new Error('照片合計超過 25MB，請減少張數或換小一點的照片');
        return out;
      }
      if (titleEd) titleEd.end();
      await Promise.all([renderer.ready, loadTitleGlyphs($('title').value)]);
      draw();
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('產生圖片失敗');
      return [new File([blob], 'fbpost.png', { type: 'image/png' })];
    },
    raw: isRaw,   // 照片框（操作紀錄記「照片」）
    // 幫直出：清空後帶入已發佈貼文的文字、照片、連結（有照片→照片套圖的「照片」框；沒照片→純文字）；不帶文字背景
    async direct({ message = '', title = '', link = '', photos = [] }) {
      this.reset();
      st.bg = '';
      const has = photos.length > 0;
      st.mode = has ? 'image' : 'text'; setMode(st.mode);
      if (has) {
        st.frame = 'photo'; setFrame('photo');
        if (!side) setWatermark(false);   // 網頁「幫直出」預設沿用已發佈的照片，避免再加一次浮水印
      }
      $('link').value = link; lastPulled = link; if (side) updateLinkPreview();
      if (has) { $('title').value = title; $('msg').value = message; }
      else $('title').value = message;
      showMode();
      const n = has ? await setPhotos(photos) : 0;
      draw(); msgCount(); titleChanged();
      return n;
    },
    // 送出記錄用（再發一次）：文章網址、發出時的標題、模式、框、底色、原始照片（照片框存全部，套版只存第 1 張）
    snapshot: () => ({ link: $('link').value.trim(), title: $('title').value, mode: st.mode, frame: st.frame, color: st.color, bg: st.bg,
      photo: st.photo ? st.photoBlob || null : null, photos: isRaw() ? st.photos.map((p) => p.blob) : undefined,
      watermark: isRaw() ? watermarkInput.checked : undefined }),
    // 再發一次：清空後帶回（不自動重新帶入文章、不帶貼文內容）
    async restore(rec) {
      this.reset();
      if (rec.mode === 'photo') rec = { ...rec, mode: 'image', frame: 'photo' };   // 舊記錄的「原圖」＝現在的照片框
      if (['image', 'color', 'text'].includes(rec.mode)) { st.mode = rec.mode; setMode(rec.mode); }
      if ((assets.company && (rec.frame === 'news' || rec.frame === 'entertainment')) || rec.frame === 'photo') { st.frame = rec.frame; setFrame(rec.frame); }
      if (isRaw()) setWatermark(typeof rec.watermark === 'boolean' ? rec.watermark : side);
      if (typeof rec.color === 'string' && PRESET_COLORS.includes(rec.color)) { st.color = rec.color; setColor(rec.color); }
      $('link').value = rec.link || ''; lastPulled = $('link').value.trim(); if (side) updateLinkPreview();
      $('title').value = rec.title || '';
      if (typeof rec.bg === 'string' && (rec.bg === '' || bgs.some((b) => b.id === rec.bg))) st.bg = rec.bg;   // 文字背景用當時的（含「無」）
      showMode();
      const blobs = Array.isArray(rec.photos) && rec.photos.length ? rec.photos : rec.photo instanceof Blob ? [rec.photo] : [];
      const n = blobs.length ? await setPhotos(blobs) : 0;
      draw();
      say('pullHint', '已帶回上次送出的網址、標題' + (blobs.length ? (n === blobs.length ? '、照片' : '（照片讀取失敗）') : '') + '；貼文內容請重新填寫');
    },
    // 背景送出／重新編輯：整個編輯狀態（照片原檔＋位置縮放、貼圖馬賽克、標題、內文…），可存 IndexedDB
    state: () => ({
      link: $('link').value, title: $('title').value, msg: $('msg').value, lead: $('lead').value,
      mode: st.mode, frame: st.frame, color: st.color, bg: st.bg,
      photos: st.photos.map((p) => ({ blob: p.blob, imported: !!p.imported, manual: !!p.manual })), cur: st.cur,
      view: { ...st.view }, fx: st.fx.map((it) => ({ ...it })), gray: !!st.fx.gray,
      split: st.split ? { active: st.split.active, halves: st.split.halves.map((h) => ({ blob: h.blob, view: { ...h.view } })) } : null,
      watermark: watermarkInput.checked
    }),
    async load(s) {
      this.reset();
      if (['image', 'color', 'text'].includes(s.mode)) { st.mode = s.mode; setMode(s.mode); }
      if (s.frame) { st.frame = s.frame; setFrame(s.frame); }
      if (typeof s.color === 'string') { st.color = s.color; setColor(s.color); }
      st.bg = typeof s.bg === 'string' ? s.bg : '';
      $('link').value = s.link || ''; lastPulled = $('link').value.trim(); if (side) updateLinkPreview();
      $('title').value = s.title || ''; $('msg').value = s.msg || ''; $('lead').value = s.lead || '';
      if (isRaw() || typeof s.watermark === 'boolean') setWatermark(typeof s.watermark === 'boolean' ? s.watermark : side);
      showMode();
      const list = Array.isArray(s.photos) ? s.photos.filter((p) => p && p.blob instanceof Blob) : [];
      const n = list.length ? await setPhotos(list.map((p) => p.blob)) : 0;
      list.forEach((p, i) => { if (st.photos[i]) { st.photos[i].imported = p.imported; st.photos[i].manual = p.manual; } });
      if (s.view && st.photo) { st.view = { ...st.view, ...s.view }; clampView(st.photo, st.view); }
      st.cur = Math.min(s.cur || 0, Math.max(st.photos.length - 1, 0));
      if (s.split && st.photo && Array.isArray(s.split.halves) && s.split.halves.length === 2) {
        setSplit(true);
        for (let i = 0; i < 2; i++) {
          const h = s.split.halves[i];
          if (h && h.blob instanceof Blob && h.blob !== st.photoBlob) await loadHalf(h.blob, i);
          const cur = st.split && st.split.halves[i];
          if (cur && h && h.view) { cur.view = { ...newView(), ...h.view }; clampView(cur.img, cur.view, SPLIT_W, SIZE); }
        }
        if (st.split) st.split.active = s.split.active === 1 ? 1 : 0;
      }
      st.fx.length = 0;
      for (const it of Array.isArray(s.fx) ? s.fx : []) st.fx.push({ ...it });
      st.fx.gray = !!s.gray;
      renderStrip(); editor.sync(); msgCount(); titleChanged(); showMode(); draw();
      return n === list.length;
    },
    hasContent: () => !!($('link').value.trim() || $('title').value.trim() || $('msg').value.trim() || st.photos.length || st.fx.length),
    mode: () => st.mode,
    needsPhoto: () => usesPhoto() && !st.photo,   // 照片套圖沒有照片：不能送出
    text: postText,   // 送出用的貼文內容
    bg: bgOn   // 送出用的文字背景代號（只有純文字模式；沒選＝''）
  };
}
