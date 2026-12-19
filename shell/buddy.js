// 頂欄空白處的小 Claude（預覽：docs/design/previews/2026-12-19-header-claude-buddy.html）。
// 純裝飾：在導覽與狀態之間的跑道左右散步、發呆；偶爾拿出筆電打字、跑去喝水、打瞌睡；點牠會跳一下冒一句話。
// 位置只改 transform；分頁在背景、跑道被隱藏（≤820px）或使用者要求減少動態時不動。

const W = 32;            // 小 Claude 寬度（px），要和 CSS 一致
const SPEED = 28;        // 散步 px/秒
const RUN = 64;          // 跑去喝水 px/秒
const MIN_ROOM = 120;    // 跑道比這窄就只散步，不做需要道具的動作
const ACTS = ['type', 'drink', 'doze'];
const HOVERS = ['wave', 'startle', 'dodge', 'peek'];   // 游標移過去的隨機反應
const HOVER_COOLDOWN = 5000;                            // 兩次反應至少隔幾毫秒，避免一直晃游標一直觸發
const HOVER_LINES = { wave: '嗨～', startle: '哇！', dodge: '抓不到～', peek: '？' };
const LINES = ['今天發文了嗎？', '標題再順一下～', '喝口水再繼續', '數據看了嗎？', '外掛連線中，放心', '休息一下也沒關係'];
const SVG = 'http://www.w3.org/2000/svg';

function rect(parent, x, y, w, h, cls) {
  const r = document.createElementNS(SVG, 'rect');
  r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', h);
  if (cls) r.setAttribute('class', cls);
  parent.appendChild(r);
  return r;
}
function group(parent, cls) {
  const g = document.createElementNS(SVG, 'g');
  g.setAttribute('class', cls);
  parent.appendChild(g);
  return g;
}

export function createBuddy(lane, { random = Math.random } = {}) {
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false, addEventListener() {} };
  let reduce = mq.matches;
  mq.addEventListener?.('change', (e) => { reduce = e.matches; if (reduce) { setState('idle'); bubble.classList.remove('on'); } });

  lane.textContent = '';
  const buddy = document.createElement('button');
  buddy.type = 'button';
  buddy.className = 'buddy';
  buddy.tabIndex = -1;
  buddy.dataset.state = 'idle';
  buddy.dataset.dir = '1';
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 12');
  svg.setAttribute('aria-hidden', 'true');
  const flip = group(svg, 'flip');
  const body = group(flip, 'body');
  rect(body, 2, 1, 12, 8, 'b-fill');
  rect(body, 0, 4, 2, 2, 'b-fill armL'); rect(body, 14, 4, 2, 2, 'b-fill armR');
  rect(body, 5, 3, 1, 3, 'eye'); rect(body, 10, 3, 1, 3, 'eye');
  const legA = group(flip, 'legA'); [3, 6, 9, 12].forEach((x) => rect(legA, x, 9, 1, 2));
  const legB = group(flip, 'legB'); [4, 7, 8, 11].forEach((x) => rect(legB, x, 9, 1, 2));
  buddy.appendChild(svg);
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  const zzz = document.createElement('div');
  zzz.className = 'zzz';
  zzz.textContent = 'z z';
  // 道具：筆電（打字時在身旁）、水杯（喝水時在跑道右端）
  const laptop = document.createElementNS(SVG, 'svg');
  laptop.setAttribute('class', 'prop laptop'); laptop.setAttribute('viewBox', '0 0 12 8'); laptop.setAttribute('aria-hidden', 'true');
  rect(laptop, 1, 0, 10, 6, 'lp-frame'); rect(laptop, 2, 1, 8, 4, 'lp-screen'); rect(laptop, 3, 3, 2, 1, 'lp-cursor'); rect(laptop, 0, 6, 12, 2, 'lp-base');
  const cup = document.createElementNS(SVG, 'svg');
  cup.setAttribute('class', 'prop cup'); cup.setAttribute('viewBox', '0 0 6 8'); cup.setAttribute('aria-hidden', 'true');
  rect(cup, 0, 0, 6, 8, 'cup-glass'); rect(cup, 1, 2, 4, 5, 'cup-water');
  lane.append(laptop, cup, buddy, bubble, zzz);

  let x = 40, dir = 1, state = 'idle', until = 0, target = 0, last = 0, since = 0, lastAct = '', raf = 0, bt = 0;
  function setState(s) {
    state = s;
    buddy.dataset.state = s;
    lane.dataset.act = s === 'type' ? 'type' : s === 'run' ? 'cup' : s === 'drink' ? 'sip' : '';   // 決定哪個道具出現
    zzz.classList.toggle('on', s === 'doze');
  }
  const room = () => Math.max(0, lane.clientWidth - W);
  const face = (d) => { dir = d; buddy.dataset.dir = String(d); };
  const cupX = () => room() + W - 12;          // 水杯在跑道最右端
  function place() {
    buddy.style.transform = `translateX(${x}px)`;
    bubble.style.transform = `translateX(${Math.min(Math.max(0, x - 8), Math.max(0, lane.clientWidth - bubble.offsetWidth))}px)`;
    zzz.style.left = (x + 20) + 'px';
    laptop.style.transform = `translateX(${dir > 0 ? x + W - 2 : x - 22}px)`;
    cup.style.transform = `translateX(${cupX()}px)`;
  }
  function startAct(act, now) {
    lastAct = act;
    since = 0;
    if (act === 'type') {
      // 筆電放在有空間的那一側
      if (x + W + 24 > lane.clientWidth) face(-1); else if (x - 24 < 0) face(1);
      setState('type'); until = now + 6000 + random() * 3000;
    } else if (act === 'drink') {
      target = Math.max(0, cupX() - W - 4); face(1);
      if (Math.abs(target - x) < 2) { setState('drink'); until = now + 3600; bubble.textContent = '咕嚕咕嚕～'; showBubble(3000); }
      else { if (target < x) face(-1); setState('run'); }
    } else { setState('doze'); until = now + 6000 + random() * 3000; }
  }
  function pick(now) {
    if (room() >= MIN_ROOM && since >= 2 && random() < 0.7) {
      const pool = ACTS.filter((a) => a !== lastAct);
      startAct(pool[Math.floor(random() * pool.length)], now);
      return;
    }
    if (random() < 0.35) { setState('idle'); until = now + 1200 + random() * 1500; return; }
    target = random() * room();
    face(target >= x ? 1 : -1);
    since++;
    setState('walk');
  }
  function showBubble(ms) {
    bubble.classList.add('on');
    clearTimeout(bt);
    bt = setTimeout(() => bubble.classList.remove('on'), ms);
  }
  function rest(now, ms) { setState('idle'); until = now + ms; }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden || !lane.offsetParent) return;   // 分頁在背景或跑道被隱藏
    if (reduce) { if (state !== 'idle') setState('idle'); x = Math.min(x, room()); place(); return; }
    if (state === 'walk' || state === 'run' || state === 'dash') {
      x += dir * (state === 'walk' ? SPEED : RUN) * dt;
      if ((dir > 0 && x >= target) || (dir < 0 && x <= target)) {
        x = target;
        if (state === 'run') { face(1); setState('drink'); until = now + 3600; bubble.textContent = '咕嚕咕嚕～'; showBubble(3000); }
        else if (state === 'dash') { bubble.classList.remove('on'); rest(now, 600 + random() * 600); }
        else rest(now, 800 + random() * 1200);
      }
    } else if (state === 'hop') {
      if (now >= until) rest(now, 600);
    } else if (state === 'type' || state === 'drink' || state === 'doze' || state === 'wave' || state === 'peek') {
      if (now >= until) { bubble.classList.remove('on'); rest(now, 800 + random() * 800); }
    } else if (now >= until) pick(now);
    x = Math.min(Math.max(0, x), room());
    place();
  }
  // 按下時不要取得焦點：焦點會讓瀏覽器把跑道捲動到「看得見」的位置，右端的小 Claude 會在按下瞬間被推開、點擊落空
  buddy.addEventListener('mousedown', (e) => e.preventDefault());
  // 游標移過去：滑鼠才觸發（觸控、鍵盤不會），有冷卻；會打斷目前的動作，面向游標
  let hoverOk = 0;
  function react(kind, toward) {
    const now = performance.now();
    face(toward);
    bubble.textContent = HOVER_LINES[kind];
    if (kind === 'dodge') {
      const t = Math.min(Math.max(0, x - toward * (50 + random() * 50)), room());
      if (Math.abs(t - x) < 12) kind = 'startle';       // 已經貼牆沒地方躲，改成嚇一跳
      else { target = t; face(t >= x ? 1 : -1); setState('dash'); showBubble(1400); return; }
    }
    if (kind === 'startle') { setState('hop'); until = now + 500; showBubble(1400); return; }
    setState(kind);                                      // wave／peek
    until = now + (kind === 'wave' ? 1400 : 1600);
    showBubble(until - now);
  }
  buddy.addEventListener('pointerenter', (e) => {
    const now = performance.now();
    if (reduce || e.pointerType !== 'mouse' || now < hoverOk || state === 'hop') return;
    hoverOk = now + HOVER_COOLDOWN;
    const r = buddy.getBoundingClientRect();
    react(HOVERS[Math.floor(random() * HOVERS.length)], e.clientX < r.left + r.width / 2 ? -1 : 1);
  });
  buddy.addEventListener('click', () => {
    if (reduce) return;
    setState('hop');
    until = performance.now() + 500;
    bubble.textContent = LINES[Math.floor(random() * LINES.length)];
    showBubble(2200);
  });
  raf = requestAnimationFrame((t) => { last = t; tick(t); });
  return {
    // 測試與預覽用：立刻進入指定動作（type／drink／doze，或游標反應 wave／startle／dodge／peek）
    force(act) {
      if (reduce) return;
      if (ACTS.includes(act)) startAct(act, performance.now());
      else if (HOVERS.includes(act)) react(act, 1);
    },
    destroy() { cancelAnimationFrame(raf); clearTimeout(bt); lane.textContent = ''; },
  };
}
