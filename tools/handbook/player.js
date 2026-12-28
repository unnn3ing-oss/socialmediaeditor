// 步驟播放器：截圖＋相對座標標註＋模擬操作。全部是畫面上的示意，不碰任何正式頁面、不送請求。
//   每步可換截圖，沒指定沿用上一步。跳步／倒退一律先取消舊計時器，再由步驟資料重算該步的狀態。
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v; else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
// 內建示意圖直接用檔案；上傳的截圖由呼叫端提供 load（帶憑證取回，回 Promise）
const demoSrc = (ref) => `demo/${ref.slice('demo:'.length)}.svg`;
export const DEFAULT_FX = { cursor: true, click: true, highlight: true, spotlight: false, zoom: true };
const place = (node, box) => { Object.assign(node.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }); return node; };
const markText = (s) => (s.kind === 'select' || s.kind === 'type' ? s.value || '' : s.kind === 'check' ? '✓' : s.kind === 'confirm' ? '✓ 模擬完成，未送出' : '');

export function createPlayer(steps, { saved = 0, onStep = () => {}, load = demoSrc } = {}) {
  const images = [];
  steps.forEach((s, i) => images.push(s.image || images[i - 1]));
  let at = 0, playing = false, speed = 1, mode = reduce.matches ? 'static' : 'anim', anno = false, zoom = true, gen = 0;
  const timers = new Set();
  const later = (fn, ms) => { const g = gen; const t = setTimeout(() => { timers.delete(t); if (g === gen) fn(); }, ms / speed); timers.add(t); };
  const cancel = () => { gen++; timers.forEach(clearTimeout); timers.clear(); };

  const img = el('img', { alt: '' });
  const layer = el('div', {});
  const canvas = el('div', { class: 'hb-canvas' }, img, layer);
  const broken = el('p', { class: 'hb-broken', role: 'status', hidden: true }, '示意圖載入失敗，請看下方的文字說明。');
  const scene = el('div', { class: 'hb-scene', role: 'img' }, canvas, broken);
  img.addEventListener('error', () => { if (img.getAttribute('src')) { broken.hidden = false; canvas.hidden = true; } });
  img.addEventListener('load', () => { broken.hidden = true; canvas.hidden = false; });
  const fail = () => { broken.hidden = false; canvas.hidden = true; };
  // 把代號放進某個 <img>；晚回來的舊圖不蓋掉新的
  function fill(node, ref, onError) {
    node.dataset.ref = ref;
    const set = (src) => { if (node.dataset.ref === ref && node.getAttribute('src') !== src) node.setAttribute('src', src); };
    const got = load(ref);
    if (typeof got === 'string') { set(got); return; }
    got.then(set, () => { if (node.dataset.ref === ref) onError(); });
  }
  const setImage = (ref) => { if (img.dataset.ref !== ref) { img.removeAttribute('src'); broken.hidden = true; canvas.hidden = false; } fill(img, ref, fail); };

  const count = el('b', {}), note = el('span', {});
  const caption = el('div', { class: 'hb-cap', 'aria-live': 'polite' }, count, ' ', note);
  const stat = el('ol', { class: 'hb-stat', hidden: true });
  const dots = el('div', { class: 'row hb-dots', role: 'group', 'aria-label': '跳到步驟' }, steps.map((s, i) => el('button', { type: 'button', 'data-jump': i, 'aria-label': `第 ${i + 1} 步：${s.title}` }, String(i + 1))));
  const modes = el('div', { class: 'seg', role: 'group', 'aria-label': '顯示方式' }, [['anim', '動畫'], ['follow', '跟著做'], ['static', '靜態圖文']].map(([m, t]) => el('button', { type: 'button', 'data-mode': m }, t)));
  const ctl = (c, t, cls) => el('button', { type: 'button', class: `btn btn-sm ${cls || 'btn-secondary'}`, 'data-c': c }, t);
  const prev = ctl('prev', '‹ 上一步'), play = ctl('play', '▶ 播放', 'btn-primary'), next = ctl('next', '下一步 ›'), replay = ctl('replay', '↻ 重播本步');
  const speedSel = el('select', { 'data-c': 'speed', 'aria-label': '播放速度' }, [['0.5', '0.5×'], ['1', '1×'], ['1.5', '1.5×'], ['2', '2×']].map(([v, t]) => el('option', { value: v, selected: v === '1' }, t)));
  const check = (c, t, on) => el('label', { class: 'check' }, el('input', { type: 'checkbox', 'data-c': c, checked: on }), t);
  const resume = saved > 0 && saved < steps.length ? el('button', { type: 'button', class: 'link' }, `從第 ${saved + 1} 步繼續`) : null;
  const node = el('div', { class: 'hb-player' }, el('div', { class: 'row between' }, modes, dots), resume, scene, caption, stat,
    el('div', { class: 'row' }, prev, play, next, replay, speedSel, check('anno', '顯示標註', false), check('zoom', '局部放大', true)),
    el('p', { class: 'small muted' }, '模擬畫面，不連正式後台。'));

  const add = (cls, box, text) => { const d = el('div', { class: cls }, text || null); if (box) place(d, box); layer.append(d); return d; };
  // 畫出「第 n 步做完之前」的狀態：同一張截圖上，前面步驟留下的模擬結果
  function paint(i, done) {
    layer.replaceChildren();
    setImage(images[i]);
    steps.forEach((s, k) => {
      if ((k < i || (done && k === i)) && images[k] === images[i] && s.box && markText(s)) add('hb-mark', s.box, markText(s));
      if (anno && images[k] === images[i] && s.box) add('hb-anno', s.box, el('b', {}, String(k + 1)));
    });
  }
  function chrome() {
    const s = steps[at];
    count.textContent = `${at + 1}／${steps.length}`;
    note.textContent = s.note;
    scene.setAttribute('aria-label', `模擬操作畫面：${s.title}`);
    modes.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    dots.querySelectorAll('button').forEach((b) => (Number(b.dataset.jump) === at ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
    play.textContent = playing ? '❚❚ 暫停' : '▶ 播放';
    play.disabled = replay.disabled = mode !== 'anim';
    prev.disabled = at === 0;
    next.disabled = at >= steps.length - 1;
    scene.hidden = mode === 'static';
    stat.hidden = mode !== 'static';
  }
  function still() {
    stat.replaceChildren(...steps.map((s, i) => {
      let fig = null;
      if (i === 0 || images[i] !== images[i - 1] || s.box) {
        const shot = el('img', { alt: '' });
        fig = el('div', { class: 'hb-fig' }, shot, s.box ? place(el('div', { class: 'hb-anno' }, el('b', {}, String(i + 1))), s.box) : null);
        fill(shot, images[i], () => { fig.hidden = true; });
      }
      return el('li', {}, el('b', {}, s.title), el('p', {}, s.still || s.note), fig);
    }));
  }
  function show(i, animate) {
    cancel();
    at = Math.max(0, Math.min(steps.length - 1, i));
    const s = steps[at], box = s.box;
    canvas.style.transform = '';
    scene.classList.toggle('follow', mode === 'follow');
    chrome();
    if (mode === 'static') { still(); return; }
    if (mode === 'follow') { paint(at, false); add('hb-hl', box || { x: 0, y: 0, w: 1, h: 1 }); return; }
    const fx = { ...DEFAULT_FX, ...s.fx };
    if (!animate) { paint(at, true); if (box && fx.spotlight) add('hb-spot', box); if (box && fx.highlight) add('hb-hl', box); return; }
    paint(at, false);
    const finish = () => later(() => {
      if (!playing) return;
      if (at < steps.length - 1) show(at + 1, true); else { playing = false; chrome(); }
    }, s.ms || 900);
    if (!box) { paint(at, true); finish(); return; }
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    if (zoom && fx.zoom) {
      const k = 1.35, t = (c) => Math.min(0, Math.max(1 - k, 0.5 - c * k)) * 100;
      canvas.style.transform = `translate(${t(cx)}%, ${t(cy)}%) scale(${k})`;
    }
    if (fx.spotlight) add('hb-spot', box);
    if (fx.highlight) add('hb-hl', box);
    if (fx.cursor) {
      const cursor = add('hb-cursor');
      Object.assign(cursor.style, { left: '90%', top: '92%' });
      later(() => Object.assign(cursor.style, { left: `${cx * 100}%`, top: `${cy * 100}%` }), 40);
    }
    later(() => {
      if (fx.click) Object.assign(add('hb-ripple').style, { left: `${cx * 100}%`, top: `${cy * 100}%` });
      const text = markText(s);
      if (s.kind === 'type' && text && !reduce.matches) {
        const mark = add('hb-mark', box, '');
        let n = 0;
        const tick = () => { mark.textContent = text.slice(0, ++n); if (n < text.length) later(tick, 60); else finish(); };
        tick();
      } else { if (text) add('hb-mark', box, text); finish(); }
    }, 750);
  }
  const go = (i, animate = mode === 'anim') => { playing = false; show(i, animate); onStep(at); };
  const pause = () => { if (!playing) return; playing = false; show(at, false); };

  node.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b === resume) { go(saved, false); resume.remove(); return; }
    if (b && b.dataset.jump != null) go(Number(b.dataset.jump));
    else if (b && b.dataset.mode) { playing = false; mode = b.dataset.mode; show(mode === 'follow' ? 0 : at, false); }
    else if (b && b.dataset.c === 'prev') go(at - 1);
    else if (b && b.dataset.c === 'next') go(at + 1);
    else if (b && b.dataset.c === 'replay') go(at, true);
    else if (b && b.dataset.c === 'play') {
      if (playing) { pause(); return; }
      const ended = at === steps.length - 1 && layer.querySelector('.hb-mark');
      playing = true;
      show(ended ? 0 : at, true);
    }
  });
  canvas.addEventListener('click', (e) => {
    if (mode !== 'follow') return;
    const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const box = steps[at].box || { x: 0, y: 0, w: 1, h: 1 };
    if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) { note.textContent = `不是這裡，請點橘框的位置。${steps[at].note}`; return; }
    cancel();
    paint(at, true);
    if (at < steps.length - 1) later(() => go(at + 1, false), 500); else note.textContent = '全部完成，這是模擬，沒有送出任何內容。';
  });
  node.addEventListener('change', (e) => {
    const c = e.target.dataset.c;
    if (!c) return;
    if (c === 'speed') speed = Number(e.target.value);
    if (c === 'anno') anno = e.target.checked;
    if (c === 'zoom') zoom = e.target.checked;
    playing = false;
    show(at, false);
  });

  // 第一次顯示：停在第 1 步還沒操作的樣子
  chrome();
  if (mode === 'static') still(); else paint(0, false);
  return { node, pause, destroy: cancel };
}
