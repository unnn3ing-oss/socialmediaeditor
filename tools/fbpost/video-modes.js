import { $ } from './util.js';

// 影片工具延遲到首次使用才載入，切換貼文時保留同一份編輯器與下載工作。
export function initVideoModes() {
  if (document.documentElement.classList.contains('is-side')) return;
  const post = $('tab-new'), frame = $('postVideoFrame');
  const modes = $('videoModes'), buttons = [...modes.querySelectorAll('[data-video]')];
  const mobile = matchMedia('(max-width: 820px)');
  let active = false;

  function paint(mode) {
    post.classList.toggle('video-open', active);
    frame.hidden = !active;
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
  frame.addEventListener('video-mode', event => {
    frame.dataset.mode = event.detail === 'log' ? 'new' : event.detail;
    paint(frame.dataset.mode);
  });
  $('modeSeg').addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    active = false;
    paint();
  }, true);
  function resize() {
    modes.querySelector('[data-video=nas]').hidden = mobile.matches;
    if (mobile.matches && frame.dataset.mode === 'nas') select('new');
  }
  mobile.addEventListener('change', resize);
  resize();
  paint();
}
