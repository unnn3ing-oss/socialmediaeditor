// 手機版「新增發文」① 編輯的互動補強（≤820px、不是外掛側邊欄；樣式在 fbpost.css「手機新增發文」段）
//   · 文章網址：進來先在下方跳出輸入卡片，填好收起，頂部留網址膠囊可再打開
//   · 版型切換：左右滑預覽下方的圓點列（輕點圓點也行），預覽區本身不搶手勢（留給拖曳照片、連點兩下選照片）
//   · 圖片設定：預覽下方一顆圖示鈕，展開原本的底色、T寶／馬賽克（沿用原元件，不重做）
//   · 貼文內容裡的【標題】改了，預覽標題跟著換（電腦版原本只有標題→貼文內容單向）
// 只加外層互動，不改 compose.js 的資料流；一律點原本的按鈕／觸發原本的事件。
import { $ } from './util.js';
import { stepMode } from './steps.js';

const SVG_LINK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
const SVG_SLIDERS = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>';

export function initMobileNew() {
  const post = $('tab-new'), head = post.querySelector('.post-head'), box = post.querySelector('.link-box');
  const link = $('link'), veil = $('postDlg');
  if (!post || !head || !box || !link || !veil) return;

  // ---- 文章網址：下方輸入卡片＋頂部膠囊 ----
  const chip = document.createElement('button');
  chip.type = 'button'; chip.id = 'mUrlChip'; chip.className = 'm-url-chip'; chip.setAttribute('aria-controls', 'link'); chip.setAttribute('aria-expanded', 'false');
  chip.innerHTML = `${SVG_LINK}<span class="m-url-t"></span>`;
  head.insertBefore(chip, $('dlgClose'));
  const ok = document.createElement('button');
  ok.type = 'button'; ok.className = 'btn btn-primary btn-sm m-link-ok'; ok.textContent = '確定';
  box.append(ok);
  box.classList.add('m-toast');
  // 卡片的位置（手機放在 .post 底下、避開捲動漸層遮罩）由 dialog.js 的 placeLink 管

  const valid = () => !!link.value.trim() && link.checkValidity();
  const host = () => { try { return new URL(link.value.trim()).host.replace(/^www\./, ''); } catch { return ''; } };
  const sync = () => {
    const v = valid();
    chip.classList.toggle('miss', !v);
    chip.querySelector('.m-url-t').textContent = v ? host() || '已填網址' : '網址必填';
    chip.setAttribute('aria-label', v ? `文章網址：${link.value.trim()}，點一下修改` : '文章網址（必填），點一下輸入');
  };
  const setOpen = (open) => {
    box.classList.toggle('is-open', open);
    chip.setAttribute('aria-expanded', String(open));
    if (open && stepMode()) requestAnimationFrame(() => link.focus({ preventScroll: true }));
  };
  chip.addEventListener('click', () => setOpen(!box.classList.contains('is-open')));
  ok.addEventListener('click', () => { if (valid()) setOpen(false); else link.focus(); });
  link.addEventListener('input', (e) => { sync(); if (e.inputType === 'insertFromPaste' && valid()) setTimeout(() => setOpen(false), 0); });
  link.addEventListener('change', () => { sync(); if (valid()) setOpen(false); });
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter' && valid()) { e.preventDefault(); setOpen(false); } });
  const onOpen = () => { sync(); if (stepMode()) setOpen(!valid()); };
  // 新增發文全螢幕編輯時，請外殼收起最上方的工具列（外殼不在或舊版沒這個 API 就略過）
  const chrome = () => { try { window.parent !== window && window.parent.tbxShell?.setChrome?.('fbpost', !veil.hidden && stepMode()); } catch { /* 跨來源：略過 */ } };
  new MutationObserver(() => { if (!veil.hidden) onOpen(); else setOpen(false); chrome(); }).observe(veil, { attributes: true, attributeFilter: ['hidden'] });
  matchMedia('(max-width: 820px)').addEventListener('change', chrome);
  addEventListener('pagehide', () => { try { window.parent.tbxShell?.setChrome?.('fbpost', false); } catch { /* 略過 */ } });
  document.addEventListener('fbpost:cleared', () => setTimeout(onOpen, 0));
  setInterval(() => { if (!veil.hidden) sync(); }, 800);   // 程式帶入網址（再發一次、列表帶入）沒有 input 事件
  sync();

  // 鍵盤：卡片貼在鍵盤上方；底部工具列高度給卡片避開
  const vv = window.visualViewport;
  const kb = () => post.style.setProperty('--m-kb', `${vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0}px`);
  if (vv) { vv.addEventListener('resize', kb); vv.addEventListener('scroll', kb); }
  new ResizeObserver(() => post.style.setProperty('--m-foot', `${$('postFoot').offsetHeight}px`)).observe($('postFoot'));

  // ---- 版型圓點＋圖片設定鈕 ----
  const frameRow = $('frameRow'), wrap = $('cvWrap');
  const tools = document.createElement('div');
  tools.className = 'm-tools';
  tools.innerHTML = `<span class="m-dots" role="status" aria-live="polite"></span><button type="button" class="soft-btn m-more-btn" id="mMore" aria-expanded="false" aria-label="圖片設定（底色、T寶／馬賽克）" title="圖片設定（底色、T寶／馬賽克）">${SVG_SLIDERS}</button>`;
  frameRow.after(tools);
  const dots = tools.querySelector('.m-dots'), more = $('mMore');
  const frames = () => [...frameRow.querySelectorAll('[data-frame]')].filter((b) => !b.hidden);
  const frameName = (b) => b.textContent.trim();
  const drawDots = () => {
    const list = frames(), cur = list.findIndex((b) => b.classList.contains('is-on'));
    dots.hidden = frameRow.hidden || list.length < 2;
    dots.replaceChildren(...list.map((_, i) => Object.assign(document.createElement('i'), { className: i === cur ? 'on' : '' })));
    dots.setAttribute('aria-label', cur >= 0 ? `版型 ${cur + 1}／${list.length}：${frameName(list[cur])}，左右滑動圓點列可切換` : '');
  };
  new MutationObserver(drawDots).observe(frameRow, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] });
  drawDots();
  // 圖示鈕就是「圖片設定」入口：展開＝打開原本的 T寶／馬賽克列（原 T寶／馬賽克按鈕手機隱藏，不再多一顆）；純文字圖也一併顯示底色
  more.addEventListener('click', () => {
    const o = !post.classList.contains('m-more');
    post.classList.toggle('m-more', o); more.setAttribute('aria-expanded', String(o));
    if ($('fxBar').hidden === o) $('fxBtn').click();
  });
  // 「今日 RD」提示不佔頂部：手機搬到預覽下方、貼文內容上面（電腦版放回標題列）
  const rd = $('rdCheck'), rdHome = { parent: rd.parentElement, next: rd.nextSibling }, right = post.querySelector('.compose .right');
  const mqPhone = matchMedia('(max-width: 820px)');
  const placeRd = () => {
    if (mqPhone.matches && !document.documentElement.classList.contains('is-side')) { if (rd.parentElement !== right) right.prepend(rd); }
    else if (rd.parentElement !== rdHome.parent) rdHome.parent.insertBefore(rd, rdHome.next && rdHome.next.parentElement === rdHome.parent ? rdHome.next : null);
  };
  // 模式切換（照片套版／純文字圖／純文字）：手機搬進內容區最上面、跟著捲走，固定的頂部只剩一排
  const modeSeg = $('modeSeg'), modeHome = { parent: modeSeg.parentElement, next: modeSeg.nextSibling }, body = post.querySelector('.post-body');
  const placeMode = () => {
    if (mqPhone.matches && !document.documentElement.classList.contains('is-side')) { if (modeSeg.parentElement !== body) body.prepend(modeSeg); }
    else if (modeSeg.parentElement !== modeHome.parent) modeHome.parent.insertBefore(modeSeg, modeHome.next && modeHome.next.parentElement === modeHome.parent ? modeHome.next : null);
  };
  mqPhone.addEventListener('change', () => { placeRd(); placeMode(); }); placeRd(); placeMode();

  // ---- 左右滑「圓點列」切版型（預覽區本身留給拖曳照片、點兩下選照片，不搶手勢）----
  const go = (dir) => {
    const list = frames(), cur = list.findIndex((b) => b.classList.contains('is-on')), next = list[cur + dir];
    if (cur >= 0 && next) next.click();
  };
  let sw = null;
  tools.addEventListener('pointerdown', (e) => {
    sw = null;
    if (!stepMode() || frameRow.hidden || !e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    sw = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  const end = (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y; sw = null;
    if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {              // 輕點：點到哪個點就切到哪個版型
      const list = frames(), pts = [...dots.children].map((d) => d.getBoundingClientRect());
      if (!pts.length) return;
      const k = pts.reduce((best, r, n) => Math.abs(e.clientX - (r.left + r.width / 2)) < Math.abs(e.clientX - (pts[best].left + pts[best].width / 2)) ? n : best, 0);
      if (list[k] && !list[k].classList.contains('is-on')) list[k].click();
    }
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', () => { sw = null; });
  dots.tabIndex = 0;                                                // 鍵盤替代：圓點列有焦點時左右鍵
  dots.addEventListener('keydown', (e) => {
    if (!stepMode() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
  });

  // ---- 貼文內容【標題】→ 預覽標題 ----
  $('msg').addEventListener('input', () => {
    if (!stepMode()) return;
    const mode = $('modeSeg').querySelector('[data-mode].is-on')?.dataset.mode;
    if (mode === 'text') return;
    const lines = $('msg').value.split('\n'), i = lines.findIndex((l, k) => k > 0 && /^【.*】$/.test(l.trim()));
    if (i < 0) return;
    const t = lines[i].trim().slice(1, -1).trim();
    if (!t || t.replace(/\s+/g, '') === $('title').value.replace(/\s+/g, '')) return;   // 只差空白／換行：不動（保留預覽的分行）
    $('title').value = t;
    $('title').dispatchEvent(new Event('input', { bubbles: true }));
  });
}
