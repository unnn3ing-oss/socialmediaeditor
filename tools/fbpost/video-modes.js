import { $ } from './util.js';

// 影片工具延遲到首次使用才載入，切換貼文時保留同一份編輯器與下載工作。
export function initVideoModes() {
  if (document.documentElement.classList.contains('is-side')) return;
  const post = $('tab-new'), frame = $('postVideoFrame');
  const modes = $('videoModes'), buttons = [...modes.querySelectorAll('[data-video]')];
  const mobile = matchMedia('(max-width: 820px)');
  const box = $('postModes'), logBtn = $('videoLogBtn');   // 桌面：送出紀錄放在切換鈕同一列最右邊（手機仍用影片工具裡那顆）
  let active = false, lastVideo = 'youtube', inLog = false;

  // 兩組放不下時，沒在用的那組收成一顆鈕（手機維持整列橫滑）
  function fit() {
    box.classList.remove('is-compact', 'is-tight');
    const over = () => box.scrollWidth > box.clientWidth + 1;
    if (mobile.matches || !box.clientWidth || !over()) return;
    if (active) box.classList.add('is-tight');   // 影片模式多一顆「送出紀錄」：先收窄內距，放不下才收合另一組
    if (!active || over()) box.classList.add('is-compact');
  }

  function paint(mode) {
    post.classList.toggle('video-open', active);
    frame.hidden = !active;
    if (active && mode && mode !== 'log') lastVideo = mode;
    logBtn.hidden = !active || mobile.matches;
    logBtn.textContent = inLog ? '返回列表' : '送出紀錄';
    fit();
    for (const button of $('modeSeg').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(!active && button.classList.contains('is-on')));
    }
    for (const button of buttons) {
      const on = active && button.dataset.video === mode;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', String(on));
      if (on) {
        const target = modes.offsetWidth <= $('postModes').clientWidth ? modes : button;
        target.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      }
    }
  }
  function select(mode) {
    inLog = mode === 'log';
    frame.dataset.mode = mode;
    paint(mode);
    if (!frame.hasAttribute('src')) {
      // 同源子工具沿用外殼的公司登入與忙碌狀態。
      if (parent !== window && !window.tbxShell && parent.tbxShell) {
        const shell = parent.tbxShell;
        window.tbxShell = {
          company: () => shell.company(),
          onCompany: fn => shell.onCompany?.(fn),
          ...(shell.setBusy && { setBusy: (id, msg) => shell.setBusy('fbpost/' + id, msg) }),
        };
      }
      frame.src = '../fbvideo/index.html';
    } else {
      frame.dispatchEvent(new Event('select-video'));
    }
  }
  modes.addEventListener('click', event => {
    const button = event.target.closest('[data-video]');
    if (!button || button.hidden) return;
    active = true;
    select(button.dataset.video);
  });
  logBtn.addEventListener('click', () => { active = true; select(inLog ? 'new' : 'log'); });
  frame.addEventListener('video-mode', event => {
    inLog = event.detail === 'log';
    frame.dataset.mode = event.detail === 'log' ? 'new' : event.detail;
    paint(frame.dataset.mode);
  });
  // 收合鈕展開時，整組由左滑入（只在按鈕展開時加，避免量寬度時重播）
  const slideIn = (el) => { el.classList.add('mode-in'); el.addEventListener('animationend', () => el.classList.remove('mode-in'), { once: true }); };
  $('videoPill').addEventListener('click', () => {
    active = true;
    select(lastVideo);
    slideIn(modes);
  });
  // 回發文類＝點原本選著的那一顆，狀態和直接點分段鈕一樣
  $('postPill').addEventListener('click', () => {
    slideIn($('modeSeg'));
    const raw = $('sideRawMode');
    (raw.classList.contains('is-on') ? raw : $('modeSeg').querySelector('[data-mode].is-on') || $('modeSeg').querySelector('button')).click();
  });
  let queued = 0;
  const watch = new ResizeObserver(() => { cancelAnimationFrame(queued); queued = requestAnimationFrame(fit); });
  for (const el of [box, $('modeSeg'), modes]) watch.observe(el);
  $('modeSeg').addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    active = false;
    paint();
  }, true);
  function resize() {
    modes.querySelector('[data-video=nas]').hidden = mobile.matches;
    if (mobile.matches && frame.dataset.mode === 'nas') select('new');
    paint(frame.dataset.mode);
  }
  mobile.addEventListener('change', resize);
  resize();
  paint();
}
