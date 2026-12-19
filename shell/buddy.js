// 頂欄空白處的小 Claude（預覽：docs/design/previews/2026-12-19-header-claude-buddy.html）。
// 純裝飾：在導覽與狀態之間的跑道左右散步、發呆、睡覺；點牠會跳一下冒一句話。
// 位置只改 transform；分頁在背景、跑道被隱藏（≤820px）或使用者要求減少動態時不動。

const W = 32;            // 小 Claude 寬度（px），要和 CSS 一致
const SPEED = 28;        // px/秒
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
  rect(body, 2, 1, 12, 8, 'b-fill'); rect(body, 0, 4, 2, 2, 'b-fill'); rect(body, 14, 4, 2, 2, 'b-fill');
  rect(body, 5, 3, 1, 3, 'eye'); rect(body, 10, 3, 1, 3, 'eye');
  const legA = group(flip, 'legA'); [3, 6, 9, 12].forEach((x) => rect(legA, x, 9, 1, 2));
  const legB = group(flip, 'legB'); [4, 7, 8, 11].forEach((x) => rect(legB, x, 9, 1, 2));
  buddy.appendChild(svg);
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  const zzz = document.createElement('div');
  zzz.className = 'zzz';
  zzz.textContent = 'z z';
  lane.append(buddy, bubble, zzz);

  let x = 40, dir = 1, state = 'idle', until = 0, target = 0, last = 0, walks = 0, raf = 0, bt = 0;
  function setState(s) { state = s; buddy.dataset.state = s; zzz.classList.toggle('on', s === 'sleep'); }
  const room = () => Math.max(0, lane.clientWidth - W);
  function place() {
    buddy.style.transform = `translateX(${x}px)`;
    bubble.style.transform = `translateX(${Math.min(Math.max(0, x - 8), Math.max(0, lane.clientWidth - bubble.offsetWidth))}px)`;
    zzz.style.left = (x + 20) + 'px';
  }
  function pick(now) {
    if (walks >= 3) { walks = 0; setState('sleep'); until = now + 4000 + random() * 2000; return; }
    if (random() < 0.35) { setState('idle'); until = now + 1200 + random() * 1500; return; }
    target = random() * room();
    dir = target >= x ? 1 : -1;
    buddy.dataset.dir = String(dir);
    walks++;
    setState('walk');
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden || !lane.offsetParent) return;   // 分頁在背景或跑道被隱藏
    if (reduce) { if (state !== 'idle') setState('idle'); x = Math.min(x, room()); place(); return; }
    if (state === 'walk') {
      x += dir * SPEED * dt;
      if ((dir > 0 && x >= target) || (dir < 0 && x <= target)) { x = target; setState('idle'); until = now + 800 + random() * 1200; }
    } else if (state === 'hop') {
      if (now >= until) { setState('idle'); until = now + 600; }
    } else if (now >= until) pick(now);
    x = Math.min(Math.max(0, x), room());
    place();
  }
  buddy.addEventListener('click', () => {
    if (reduce) return;
    setState('hop');
    until = performance.now() + 500;
    bubble.textContent = LINES[Math.floor(random() * LINES.length)];
    bubble.classList.add('on');
    clearTimeout(bt);
    bt = setTimeout(() => bubble.classList.remove('on'), 2200);
  });
  raf = requestAnimationFrame((t) => { last = t; tick(t); });
  return { destroy() { cancelAnimationFrame(raf); clearTimeout(bt); lane.textContent = ''; } };
}
