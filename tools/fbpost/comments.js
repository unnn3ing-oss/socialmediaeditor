// 第 2、3 則留言：「＋ 再新增一則留言」最多到第 3 則；每則可選管理頁存的活動留言帶入（帶入後可再改）、
// 距上一則幾分鐘（5 的倍數，預設 5）。不帶連結。
import { $ } from './util.js';
import { createWarnPicker } from '../../ui/warnings.js';

const MAX_EXTRAS = 2;   // 第 1 則以外最多 2 則（共 3 則）
const DELAYS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 90, 120, 180, 240, 360, 720, 1440];
const delayLabel = (m) => (m === 0 ? '同時發布' : m < 60 ? `${m} 分鐘` : m % 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m / 60} 小時`);
// 側邊欄留言預覽的時間：從貼文發布起算的累計延遲
export const agoLabel = (m) => (m <= 0 ? '剛剛' : m < 60 ? `${m} 分鐘` : m % 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分鐘` : `${m / 60} 小時`);

export function createComments({ tb }) {
  const side = document.documentElement.classList.contains('comment-bubbles');
  let presets = [];
  const box = $('extras');
  const addBtn = $('addComment');

  tb.api.call('/fb/presets').then((list) => { presets = Array.isArray(list) ? list : []; refreshPresets(); }).catch(() => {});

  function fillPresetOptions(sel) {
    const cur = sel.value;
    sel.textContent = '';
    const own = document.createElement('option'); own.value = ''; own.textContent = '自行輸入'; sel.append(own);
    presets.forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = '活動：' + p.name; sel.append(o); });
    sel.value = cur && presets[+cur] ? cur : '';
  }
  const refreshPresets = () => { box.querySelectorAll('select.preset').forEach(fillPresetOptions); refreshPick(); };

  // 側邊欄：每則留言長得像臉書留言（頭像＋粉專名稱＋灰泡泡＋「時間 讚 回覆」），泡泡裡的文字直接改
  const fit = (ta) => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; };
  function bubble(ta) {
    const row = document.createElement('div'); row.className = 'cm-row';
    const av = document.createElement('span'); av.className = 'cm-av'; av.setAttribute('aria-hidden', 'true');
    const main = document.createElement('div'); main.className = 'cm-main';
    const bub = document.createElement('div'); bub.className = 'cm-bubble';
    const name = document.createElement('strong'); name.className = 'cm-name'; name.setAttribute('aria-hidden', 'true');
    const meta = document.createElement('p'); meta.className = 'cm-meta'; meta.setAttribute('aria-hidden', 'true');
    const time = document.createElement('span'); time.className = 'cm-time'; time.textContent = '剛剛';
    meta.append(time, '　讚　回覆');
    ta.rows = 1; ta.classList.add('cm-text');
    ta.addEventListener('input', () => fit(ta));
    bub.append(name, ta); main.append(bub, meta); row.append(av, main);
    return row;
  }
  // 粉專名稱、頭像跟著首則留言（選的粉專改了就更新）；時間依延遲累計
  function syncLook() {
    if (!side) return;
    const name = $('leadBubbleHead').textContent, av = $('leadAvatar').textContent;
    document.querySelectorAll('.cm-name').forEach((el) => { el.textContent = name; });
    document.querySelectorAll('.cm-av').forEach((el) => { el.textContent = av; });
    let sum = 0;
    for (const el of box.children) {
      const n = Number(el.querySelector('.delay').value);
      sum += Number.isFinite(n) && n > 0 ? n : 0;
      el.querySelector('.cm-time').textContent = agoLabel(sum);
    }
  }
  if (side) {
    new MutationObserver(syncLook).observe($('leadBubbleHead'), { childList: true, characterData: true, subtree: true });
    box.addEventListener('input', syncLook); box.addEventListener('change', syncLook);
  }
  // 側邊欄：「＋ 新增留言」旁的活動留言下拉，最後一項是警語留言
  let pick = null;
  function refreshPick() {
    if (!pick) return;
    pick.textContent = '';
    pick.add(new Option('活動留言', ''));
    const full = box.children.length >= MAX_EXTRAS;
    presets.forEach((p, i) => { const o = new Option('活動：' + p.name, String(i)); o.disabled = full; pick.add(o); });
    pick.add(new Option('警語留言', 'warn'));
    pick.value = '';
  }

  function delayInput() {
    const label = document.createElement('label');
    label.className = 'extra-delay';
    const before = document.createElement('span'), after = document.createElement('span');
    before.textContent = '晚'; after.textContent = '分鐘發';
    const input = document.createElement('input');
    Object.assign(input, { type: 'number', className: 'delay', min: '0', max: '1440', step: '5', value: '5' });
    input.setAttribute('aria-label', '距上一則留言的分鐘數');
    const zero = document.createElement('span');
    zero.className = 'extra-delay-zero'; zero.textContent = '同時發布';
    zero.setAttribute('aria-hidden', 'true');
    const sync = () => {
      const same = input.valueAsNumber === 0;
      label.classList.toggle('is-zero', same);
      input.setAttribute('aria-valuetext', same ? '同時發布' : `晚 ${input.value} 分鐘發`);
    };
    input.addEventListener('input', sync);
    input.addEventListener('change', () => {
      const n = input.valueAsNumber;
      input.value = String(Number.isFinite(n) ? Math.min(1440, Math.max(0, Math.round(n / 5) * 5)) : 5);
      sync();
    });
    input.addEventListener('wheel', (event) => {
      if (!event.deltaY || event.ctrlKey) return;
      event.preventDefault();
      if (event.deltaY < 0) input.stepUp(); else input.stepDown();
      sync();
    }, { passive: false });
    label.title = '滾輪每格調整 5 分鐘，輸入 0 為同時發布';
    label.append(before, input, after, zero);
    sync();
    return label;
  }

  function renumber() {
    [...box.children].forEach((el, i) => { el.querySelector('.extra-title').textContent = side ? (i === 0 ? '第二則' : '第三則') : `第 ${i + 2} 則留言`; });
    addBtn.disabled = box.children.length >= MAX_EXTRAS;
    refreshPick();
  }

  function add(presetIndex) {
    if (box.children.length >= MAX_EXTRAS) return;
    const el = document.createElement('div'); el.className = 'extra';
    const head = document.createElement('div'); head.className = 'extra-head';
    const title = document.createElement('strong'); title.className = 'extra-title';
    const preset = document.createElement('select'); preset.className = 'preset'; preset.setAttribute('aria-label', '留言內容來源');
    fillPresetOptions(preset);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'extra-del'; del.textContent = '刪除';
    if (side) {
      del.textContent = '×';
      del.setAttribute('aria-label', '刪除留言');
      del.title = '刪除留言';
      head.append(del, title, preset, delayInput());
    }
    else {
      const label = document.createElement('label'); label.className = 'extra-delay'; label.textContent = '距上一則 ';
      const delay = document.createElement('select'); delay.className = 'delay'; delay.setAttribute('aria-label', '距上一則留言');
      for (const m of DELAYS) delay.add(new Option(delayLabel(m), String(m)));
      delay.value = '5';
      label.append(delay);
      head.append(title, preset, label, del);
    }
    const ta = document.createElement('textarea'); ta.rows = 3; ta.placeholder = '輸入留言內容（不帶連結）'; ta.setAttribute('aria-label', '留言內容');
    preset.addEventListener('change', () => { const p = presets[+preset.value]; if (preset.value !== '' && p) { ta.value = p.body; if (side) fit(ta); } });
    del.addEventListener('click', () => { el.remove(); renumber(); syncLook(); (pick || addBtn).focus(); });
    el.append(head, side ? bubble(ta) : ta);
    box.append(el);
    if (Number.isInteger(presetIndex) && presets[presetIndex]) { preset.value = String(presetIndex); ta.value = presets[presetIndex].body; }
    renumber(); syncLook();
    if (side) fit(ta);
    ta.focus();
  }
  addBtn.addEventListener('click', () => add());
  renumber();
  // 警語留言：獨立一則、與第 1 則同時，不佔第 2、3 則名額
  if (side) {   // 警語入口併進活動留言下拉（警語按鈕隱藏，選單仍掛在同一個位置）
    pick = document.createElement('select'); pick.id = 'presetPick'; pick.className = 'preset-pick';
    pick.setAttribute('aria-label', '加入活動留言或警語留言');
    $('warnBtn').before(pick); $('warnBtn').hidden = true;
    refreshPick();
    // 警語泡泡：× 在最前、說明在標頭，內容放進泡泡
    const head = $('warnBox').querySelector('.warn-head'), del = $('warnDel');
    del.textContent = '×'; del.setAttribute('aria-label', '移除警語留言'); del.title = '移除警語留言'; del.classList.add('extra-del');
    head.querySelector('small').textContent = '與第一則同時發，不佔 3 則名額';
    head.prepend(del);
    $('warnBox').append(bubble($('warnText')));
    $('warnText').addEventListener('input', () => fit($('warnText')));
  }
  const warn = createWarnPicker({ button: $('warnBtn'), box: $('warnBox'), textarea: $('warnText'), clear: $('warnDel'), load: () => tb.api.call('/fb/warnings'),
    focus: () => pick, onChange: () => { if (side) requestAnimationFrame(() => fit($('warnText'))); } });
  if (pick) pick.addEventListener('change', () => {
    const v = pick.value; pick.value = '';
    if (v === 'warn') warn.open();
    else if (v !== '') add(+v);
  });
  syncLook();

  return {
    // 回傳 { comments: [{ message, delay }], warn } 或 { error }
    collect() {
      const comments = [];
      for (const [i, el] of [...box.children].entries()) {
        const message = el.querySelector('textarea').value.trim();
        if (!message) return { error: `第 ${i + 2} 則留言沒有內容（不需要就按刪除）。` };
        const control = el.querySelector('.delay'), delay = Number(control.value);
        if (!control.value || !Number.isInteger(delay) || delay < 0 || delay > 1440 || delay % 5) return { error: `第 ${i + 2} 則留言的延遲須為 0～1440 分鐘，並以 5 分鐘為單位。` };
        comments.push({ message, delay });
      }
      return { comments, warn: warn.value() };
    },
    // 背景送出／重新編輯：第 2、3 則（內容、延遲）＋警語
    state() {
      return { extras: [...box.children].map((el) => ({ message: el.querySelector('textarea').value, delay: el.querySelector('.delay').value })), warn: warn.value() };
    },
    load(s) {
      this.reset();
      if (!s) return;
      for (const x of (s.extras || []).slice(0, MAX_EXTRAS)) {
        add();
        const el = box.lastElementChild; if (!el) break;
        const ta = el.querySelector('textarea'), d = el.querySelector('.delay');
        ta.value = x.message || ''; d.value = String(x.delay ?? '5');
        d.dispatchEvent(new Event('input')); d.dispatchEvent(new Event('change'));
        if (side) fit(ta);
      }
      if (s.warn) warn.set(s.warn);
      syncLook();
    },
    reset() { box.textContent = ''; renumber(); warn.reset(); if (side) $('warnText').style.height = ''; }
  };
}
