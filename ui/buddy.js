// 小 Claude（頂欄／外掛側邊欄空白處的裝飾角色）。預覽：docs/design/previews/2026-12-19-header-claude-buddy.html
// 效能優先（工具操作順暢比牠重要）：
//   - 沒有逐格迴圈：位置用 Web Animations（transform，瀏覽器合成執行緒跑），JS 只在動作切換時醒來（setTimeout）
//   - 看不到就完全停：分頁在背景、跑道被隱藏（寬度 0）、使用者要求減少動態、pauseWhen() 為真（例：焦點在工具 iframe 裡操作）
//   - 不在每格讀版面：跑道寬度用 ResizeObserver 快取，只在顯示對話泡泡時量一次泡泡寬
// 行為：散步、發呆、筆電打字、跑去喝水、打瞌睡；游標（滑鼠）移過去隨機反應；使用者打字時（typing()）陪著打字或戴眼鏡盯著看；點牠會跳。
// 裝扮：依台灣日期換節慶／季節造型（帽子配件、手上道具、杯子換飲料、場景小物、少量飄落物、台詞），資料與判斷在 ui/buddy-theme.js。
//   只在建立時與恢復動作時（update）看一次日期，跨日才重畫，不另開計時器。
import { THEMES, WEARS, HOLDS, CUPS, SCENES, themeFor, taipeiDay } from './buddy-theme.js';

const W = 32;            // 小 Claude 寬度（px），要和 CSS 一致
const SPEED = 28;        // 散步 px/秒
const RUN = 64;          // 跑去喝水、閃開 px/秒
const MIN_ROOM = 120;    // 跑道比這窄就只散步，不做需要道具的動作
const ACTS = ['type', 'drink', 'doze'];
const HOVERS = ['wave', 'startle', 'dodge', 'peek'];
const HOVER_COOLDOWN = 5000;
const HOVER_LINES = { wave: '嗨～', startle: '哇！', dodge: '抓不到～', peek: '？' };
const LINES = ['今天發文了嗎？', '標題再順一下～', '喝口水再繼續', '數據看了嗎？', '外掛連線中，放心', '休息一下也沒關係'];
const TYPING_HOLD = 3000;   // 最後一次按鍵後幾毫秒才收起筆電／眼鏡
const SVG = 'http://www.w3.org/2000/svg';

function el(parent, tag, attrs) {
  const e = document.createElementNS(SVG, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent.appendChild(e);
  return e;
}
const rect = (parent, x, y, w, h, cls) => el(parent, 'rect', { x, y, width: w, height: h, class: cls || '' });
const pix = (parent, list) => list.forEach(([x, y, w, h, fill]) => el(parent, 'rect', { x, y, width: w, height: h, fill }));
const FALL_N = 5;   // 飄落物預設個數（上限，各主題可再少）
// 煙火：[跑道橫向 %, 離頂 px, 直徑 px, 顏色, 延遲秒]；位置固定，只靠 CSS 做 transform／opacity
const BURSTS = [[20, 3, 36, '#ffd23f', 0], [38, 12, 28, '#ff6fb5', -1.7], [56, 2, 40, '#53d8ff', -.9], [73, 10, 30, '#7cf29a', -2.4], [89, 4, 34, '#c59bff', -1.3]];
// 一朵像素煙火：12 個方向，外圈亮點＋內側尾跡（viewBox 以中心為原點）
function burst(parent, [left, top, size, color, delay]) {
  const s = el(parent, 'svg', { viewBox: '-12 -12 24 24', width: size, height: size });
  s.style.left = `calc(${left}% - ${size / 2}px)`;
  s.style.top = `${top}px`;
  s.style.animationDelay = `${delay}s`;
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, at = (d, w, fill, opacity = 1) => el(s, 'rect', { x: Math.round(Math.cos(a) * d - w / 2), y: Math.round(Math.sin(a) * d - w / 2), width: w, height: w, fill, opacity });
    at(10, 2.5, color); at(7, 1.5, color, .9); at(4.5, 1, '#fff', .8);
  }
}

// theme：固定某個裝扮（THEMES 的鍵，測試／預覽用）；now：取得現在時間（測試用）；compact：矮跑道（外掛側邊欄），場景用 32px 版
export function createBuddy(lane, { random = Math.random, pauseWhen = null, theme = null, now = () => new Date(), compact = false } = {}) {
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false, addEventListener() {}, removeEventListener() {} };
  let reduce = mq.matches;

  lane.textContent = '';
  lane.classList.add('bd-lane');
  // rig 是唯一會動的元素（transform），按鈕、泡泡、z z、筆電都跟著牠；水杯固定在跑道右端
  const rig = document.createElement('div');
  rig.className = 'bd-rig';
  rig.dataset.state = 'idle';
  rig.dataset.dir = '1';
  const buddy = document.createElement('button');
  buddy.type = 'button';
  buddy.className = 'buddy';
  buddy.tabIndex = -1;
  const svg = el(document.createDocumentFragment(), 'svg', { viewBox: '0 0 16 12', 'aria-hidden': 'true' });
  const flip = el(svg, 'g', { class: 'flip' });
  const body = el(flip, 'g', { class: 'body' });
  rect(body, 2, 1, 12, 8, 'b-fill');
  rect(body, 0, 4, 2, 2, 'b-fill armL'); rect(body, 14, 4, 2, 2, 'b-fill armR');
  rect(body, 5, 3, 1, 3, 'eye'); rect(body, 10, 3, 1, 3, 'eye');
  const glasses = el(body, 'g', { class: 'glasses' });   // 打字陪看時才顯示
  el(glasses, 'rect', { x: 4.5, y: 2.5, width: 3, height: 4, class: 'gl-lens' }); el(glasses, 'rect', { x: 9.5, y: 2.5, width: 3, height: 4, class: 'gl-lens' });
  rect(glasses, 7.5, 4, 2, 1, 'gl-bridge');
  const wear = el(body, 'g', { class: 'bd-wear' });   // 節慶／季節配件，畫在身體上：跟著走路、跳、轉向
  const legA = el(flip, 'g', { class: 'legA' }); [3, 6, 9, 12].forEach((x) => rect(legA, x, 9, 1, 2));
  const legB = el(flip, 'g', { class: 'legB' }); [4, 7, 8, 11].forEach((x) => rect(legB, x, 9, 1, 2));
  buddy.appendChild(svg);
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  const zzz = document.createElement('div');
  zzz.className = 'zzz';
  zzz.textContent = 'z z';
  const laptop = el(document.createDocumentFragment(), 'svg', { class: 'prop laptop', viewBox: '0 0 12 8', 'aria-hidden': 'true' });
  rect(laptop, 1, 0, 10, 6, 'lp-frame'); rect(laptop, 2, 1, 8, 4, 'lp-screen'); rect(laptop, 3, 3, 2, 1, 'lp-cursor'); rect(laptop, 0, 6, 12, 2, 'lp-base');
  const cup = el(document.createDocumentFragment(), 'svg', { class: 'prop cup', viewBox: '0 0 6 8', 'aria-hidden': 'true' });
  const hold = el(document.createDocumentFragment(), 'svg', { class: 'bd-hold', 'aria-hidden': 'true' });
  const sky = document.createElement('div');
  sky.className = 'bd-sky';
  const fall = document.createElement('div');
  fall.className = 'bd-fall';
  const fireworks = document.createElement('div');
  fireworks.className = 'bd-fw';
  rig.append(buddy, laptop, hold, bubble, zzz);
  const scene = el(document.createDocumentFragment(), 'svg', { class: 'bd-scene', 'aria-hidden': 'true' });   // 場景小物：站在跑道左邊，在小 Claude 後面
  lane.append(fireworks, scene, sky, fall, cup, rig);

  // ---- 裝扮（跨日才重畫） ----
  let themeKey = '', themeDay = '';
  function dress() {
    let day = '';
    try { day = taipeiDay(now()); } catch { /* 沒有時區資料：當天不換 */ }
    if (day && day === themeDay) return;
    themeDay = day;
    const key = theme && THEMES[theme] ? theme : themeFor(now()).key;
    if (key === themeKey) return;
    themeKey = key;
    const t = THEMES[key];
    lane.dataset.theme = key;
    lane.classList.toggle('bd-hat', (t.wear || []).some((w) => WEARS[w].some((r) => r[1] < 0)));   // 有戴帽子：泡泡往上讓一點，別蓋住帽子
    wear.textContent = '';
    (t.wear || []).forEach((w) => pix(wear, WEARS[w]));
    const h = HOLDS[t.hold];
    hold.textContent = '';
    hold.classList.toggle('on', !!h);
    hold.classList.toggle('swing', !!(h && h.swing));
    if (h) { hold.setAttribute('viewBox', h.vb); pix(hold, h.r); }
    cup.textContent = '';
    const c = CUPS[t.cup];
    if (c) { cup.setAttribute('viewBox', c.vb); pix(cup, c.r); }
    else { cup.setAttribute('viewBox', '0 0 6 8'); rect(cup, 0, 0, 6, 8, 'cup-glass'); rect(cup, 1, 2, 4, 5, 'cup-water'); }
    sky.classList.toggle('on', !!t.sky);
    fireworks.textContent = '';
    if (t.fireworks) BURSTS.forEach(([l, top, size, ...rest]) => burst(fireworks, compact ? [l, top / 2, size * .65, ...rest] : [l, top, size, ...rest]));
    const sc = SCENES[key] && (!compact && SCENES[key].tall || SCENES[key]);
    scene.textContent = '';
    scene.setAttribute('class', 'bd-scene' + (sc ? ' on' : '') + (sc && sc.anim ? ' ' + sc.anim : '') + (sc && sc.outline ? ' outline' : ''));
    if (sc) {
      scene.setAttribute('viewBox', `0 0 ${sc.w} ${sc.h}`);
      scene.setAttribute('width', sc.w * (sc.px || 2)); scene.setAttribute('height', sc.h * (sc.px || 2));
      for (const [x, y, w, h, fill, cls] of sc.r) el(scene, 'rect', { x, y, width: w, height: h, fill, class: cls || '' });
    }
    fall.textContent = '';
    fall.className = 'bd-fall' + (t.up ? ' up' : '');
    const n = t.fall ? Math.min(FALL_N, t.n || FALL_N) : 0;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      p.className = t.fall;
      p.style.left = `${8 + (i * 83) % 90}%`;
      p.style.animationDelay = `${-((i * 1.37) % 6)}s`;
      if (t.fall === 'confetti') p.style.background = ['#f04438', '#fdb022', '#2e90fa', '#12b76a', '#ee46bc'][i % 5];
      fall.appendChild(p);
    }
  }
  const pickLine = () => { const l = THEMES[themeKey]?.lines || LINES; return l[Math.floor(random() * l.length)]; };
  dress();

  let laneW = lane.clientWidth;      // 只在建立時讀一次，之後靠 ResizeObserver
  let x = 40, dir = 1, state = 'idle', since = 0, lastAct = '', hoverOk = 0, lastKey = 0;
  let timer = 0, timerFn = null, remain = 0, timerStart = 0;
  let anim = null, anim0 = 0, animTo = 0, animDur = 0;
  let paused = true, destroyed = false, bubbleT = 0, typingUntil = 0;
  const room = () => Math.max(0, laneW - W);

  // ---- 計時器（可暫停） ----
  const arm = () => { timerStart = performance.now(); timer = setTimeout(fire, remain); };
  function fire() { const f = timerFn; timer = 0; timerFn = null; if (f) f(); }
  function schedule(ms, fn) { clearTimeout(timer); timer = 0; timerFn = fn; remain = ms; if (!paused) arm(); }
  function stopTimer() { clearTimeout(timer); timer = 0; timerFn = null; }

  // ---- 狀態 ----
  function setState(s) {
    state = s;
    rig.dataset.state = s;
    lane.dataset.act = s === 'type' ? 'type' : s === 'run' ? 'cup' : s === 'drink' ? 'sip' : '';   // 決定哪個道具出現
  }
  function face(d) { dir = d; rig.dataset.dir = String(d); }
  function commitX(v) { x = v; rig.style.transform = `translateX(${v}px)`; }
  function hideBubble() { clearTimeout(bubbleT); bubble.classList.remove('on'); }
  function say(text, ms) {
    bubble.textContent = text;
    const w = bubble.offsetWidth;                 // 顯示時才量一次
    bubble.style.transform = `translateX(${-Math.min(x, Math.max(0, x + w + 4 - laneW))}px)`;   // 靠右邊緣時往左靠，不被跑道裁掉
    bubble.classList.add('on');
    clearTimeout(bubbleT);
    bubbleT = setTimeout(hideBubble, ms);
  }

  // ---- 移動（Web Animations，不逐格） ----
  function stopMove() {
    if (!anim) return;
    const a = anim;
    anim = null;
    a.onfinish = null;
    const v = anim0 + (animTo - anim0) * Math.min(1, (a.currentTime || 0) / animDur);
    commitX(v);
    a.cancel();
  }
  function move(to, speed, kind, then) {
    const dist = Math.abs(to - x);
    if (dist < 1) { then(); return; }
    setState(kind);
    face(to >= x ? 1 : -1);
    anim0 = x; animTo = to; animDur = dist / speed * 1000;
    const a = rig.animate([{ transform: `translateX(${x}px)` }, { transform: `translateX(${to}px)` }], { duration: animDur, easing: 'linear', fill: 'forwards' });
    anim = a;
    if (paused) a.pause();
    a.onfinish = () => { anim = null; commitX(to); a.cancel(); then(); };
  }
  const interrupt = () => { stopTimer(); stopMove(); };

  // ---- 行為 ----
  function rest(ms) { setState('idle'); schedule(ms, pick); }
  function endAct() { hideBubble(); rest(800 + random() * 800); }
  function startAct(act) {
    interrupt();
    lastAct = act;
    since = 0;
    if (act === 'type') {
      if (x + W + 24 > laneW) face(-1); else if (x - 24 < 0) face(1);     // 筆電放在有空間的那一側
      setState('type'); schedule(6000 + random() * 3000, endAct);
    } else if (act === 'drink') {
      move(Math.max(0, laneW - 48), RUN, 'run', () => { face(1); setState('drink'); say(THEMES[themeKey]?.sip || '咕嚕咕嚕～', 3000); schedule(3600, endAct); });
    } else { setState('doze'); schedule(6000 + random() * 3000, endAct); }
  }
  function pick() {
    if (room() >= MIN_ROOM && since >= 2 && random() < 0.7) {
      const pool = ACTS.filter((a) => a !== lastAct);
      startAct(pool[Math.floor(random() * pool.length)]);
      return;
    }
    if (random() < 0.35) { rest(1200 + random() * 1500); return; }
    since++;
    move(random() * room(), SPEED, 'walk', () => rest(800 + random() * 1200));
  }
  function react(kind, toward) {
    interrupt();
    face(toward);
    if (kind === 'dodge') {
      const t = Math.min(Math.max(0, x - toward * (50 + random() * 50)), room());
      if (Math.abs(t - x) < 12) kind = 'startle';     // 已經貼牆沒地方躲，改成嚇一跳
      else { say(HOVER_LINES.dodge, 1400); move(t, RUN, 'dash', () => { hideBubble(); rest(600 + random() * 600); }); return; }
    }
    if (kind === 'startle') { setState('hop'); say(HOVER_LINES.startle, 1400); schedule(500, () => rest(600)); return; }
    const ms = kind === 'wave' ? 1400 : 1600;           // wave／peek
    setState(kind); say(HOVER_LINES[kind], ms); schedule(ms, endAct);
  }

  // ---- 使用者打字：陪著打字（拿筆電）或戴眼鏡盯著看；停手 TYPING_HOLD 後收起 ----
  function typingTick() {
    const left = typingUntil - performance.now();
    if (left > 0) { schedule(left, typingTick); return; }   // 還在打：等到最後一次按鍵 + 3 秒再看
    hideBubble();
    rest(800 + random() * 800);
  }
  function startTyping(kind) {
    interrupt();
    hideBubble();
    since = 0;
    if (kind === 'type') { if (x + W + 24 > laneW) face(-1); else if (x - 24 < 0) face(1); }
    setState(kind);
    schedule(TYPING_HOLD, typingTick);
  }
  function typing() {            // 呼叫端自己節流（見 attachTyping）；這裡也只做最少的事
    const now = performance.now();
    typingUntil = now + TYPING_HOLD;
    if (paused || reduce || state === 'type' || state === 'watch' || state === 'hop' || state === 'wave' || state === 'dash') return;
    startTyping(random() < 0.5 ? 'type' : 'watch');
  }

  // ---- 暫停／恢復 ----
  function update() {
    const want = !(destroyed || reduce || document.hidden || laneW <= 0 || (pauseWhen && pauseWhen()));
    if (want === !paused) return;                     // 狀態沒變
    paused = !want;
    lane.classList.toggle('bd-paused', paused);
    if (paused) {
      if (timer) { clearTimeout(timer); timer = 0; remain = Math.max(0, remain - (performance.now() - timerStart)); }
      if (anim) anim.pause();
    } else {
      dress();                                        // 過了午夜回來：換當天的裝扮
      if (timerFn) arm();
      if (anim) anim.play();
      if (!timerFn && !anim) rest(500);               // 第一次啟動，或減少動態解除後
    }
  }
  const onVis = () => update();
  const onFocusChange = () => setTimeout(update, 0);   // 焦點切換完成後再看 activeElement
  document.addEventListener('visibilitychange', onVis);
  if (pauseWhen) { window.addEventListener('blur', onFocusChange); window.addEventListener('focus', onFocusChange); document.addEventListener('focusin', onFocusChange); }
  const onReduce = (e) => { reduce = e.matches; if (reduce) { interrupt(); hideBubble(); setState('idle'); } update(); };
  mq.addEventListener?.('change', onReduce);
  const ro = window.ResizeObserver ? new ResizeObserver((es) => {
    laneW = es[0].contentRect.width;
    if (x > room()) { stopMove(); commitX(room()); }
    update();
  }) : null;
  ro?.observe(lane);

  // ---- 互動 ----
  // 按下時不要取得焦點：焦點會讓瀏覽器把跑道捲到「看得見」的位置，右端的小 Claude 會在按下瞬間被推開、點擊落空
  buddy.addEventListener('mousedown', (e) => e.preventDefault());
  buddy.addEventListener('pointerenter', (e) => {
    const now = performance.now();
    if (paused || reduce || e.pointerType !== 'mouse' || now < hoverOk || state === 'hop') return;
    hoverOk = now + HOVER_COOLDOWN;
    const r = buddy.getBoundingClientRect();
    react(HOVERS[Math.floor(random() * HOVERS.length)], e.clientX < r.left + r.width / 2 ? -1 : 1);
  });
  buddy.addEventListener('click', () => {
    if (paused || reduce) return;
    interrupt();
    setState('hop');
    say(pickLine(), 2200);
    schedule(500, () => rest(600));
  });

  commitX(Math.min(x, room()));
  update();   // laneW 為 0（還沒顯示）時維持暫停，等 ResizeObserver
  return {
    // 在 target（預設整份文件）上掛按鍵監聽，使用者打字時小 Claude 會陪著；回傳解除函式。節流 300ms，被動監聽。
    attachTyping(target = document) {
      const h = () => { const t = performance.now(); if (t - lastKey < 300) return; lastKey = t; typing(); };
      target.addEventListener('keydown', h, { capture: true, passive: true });
      return () => target.removeEventListener('keydown', h, { capture: true });
    },
    typing,
    // 測試與預覽用：立刻進入指定動作（type／drink／doze／watch，或游標反應 wave／startle／dodge／peek）
    force(act) {
      if (reduce || paused) return;
      if (act === 'watch') startTyping('watch');
      else if (ACTS.includes(act)) startAct(act);
      else if (HOVERS.includes(act)) react(act, 1);
    },
    get paused() { return paused; },
    get theme() { return themeKey; },
    destroy() {
      destroyed = true;
      interrupt(); hideBubble();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onFocusChange); window.removeEventListener('focus', onFocusChange); document.removeEventListener('focusin', onFocusChange);
      mq.removeEventListener?.('change', onReduce);
      ro?.disconnect();
      lane.textContent = '';
    },
  };
}
