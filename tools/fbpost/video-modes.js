import { $ } from './util.js';

// 影片工具延遲到首次使用才載入，切換貼文時保留同一份編輯器與下載工作。
export function initVideoModes() {
  if (document.documentElement.classList.contains('is-side')) return;
  const post = $('tab-new'), frame = $('postVideoFrame');
  const modes = $('videoModes'), buttons = [...modes.querySelectorAll('[data-video]')];
  const mobile = matchMedia('(max-width: 820px)');
  const box = $('postModes'), logBtn = $('videoLogBtn');   // 桌面：送出紀錄放在切換鈕同一列最右邊（手機仍用影片工具裡那顆）
  let active = false, lastVideo = 'youtube', inLog = false;

  // 送出紀錄：擠的時候只寫兩個字，完整名稱留在 aria-label／提示
  function logLabel(short) {
    const full = inLog ? '返回列表' : '送出紀錄';
    logBtn.textContent = short ? (inLog ? '返回' : '紀錄') : full;
    logBtn.title = full;
    logBtn.setAttribute('aria-label', full);
  }
  // 這一列放得下就兩組都展開；差一點先收緊間距（is-tight），還是放不下才把沒在用的那組收成一顆鈕
  // （手機維持整列橫滑、兩組都展開）。每次都從完全展開量起；同步量完，畫面不會閃
  function fit() {
    const over = () => box.scrollWidth > box.clientWidth + 1;
    const set = (tight, compact) => {
      box.classList.toggle('is-tight', tight);
      box.classList.toggle('is-compact', compact);
      logLabel(tight);
    };
    set(false, false);
    if (mobile.matches || !over()) return;
    set(true, false);
    if (over()) set(false, true);
  }

  function paint(mode) {
    post.classList.toggle('video-open', active);
    frame.hidden = !active;
    if (active && mode && mode !== 'log') lastVideo = mode;
    logBtn.hidden = !active || mobile.matches;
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
