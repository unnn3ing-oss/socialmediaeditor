// 每支影片一個內容區（從 <template> 複製；切換影片只隱藏，內容保留）
// 由上而下：上傳狀態、類型、影片標題、影片內文、標籤（按鈕＋自訂）、授權、發布粉專（各自立即／排程）、留言、RD SLUG
import * as fx from '../../ui/fx.js';
import { threadsPicker } from './threads.js';
import { createDateTime } from '../../ui/datetime.js';
import { createWarnPicker } from '../../ui/warnings.js';
import { titleFromName, isReelsName, defaultText, setTitle, toggleTag, tagsIn, setLicense, relayout, stripLead, stripEmptyLead, slugOf, q2359At, q2359Within, q2359Label, routeOf, routeText } from './rules.js';
import { igWhy, IG_MIN_LEAD, IG_MAX_LEAD, igRangeText, isIg, igUsernames, igCollaborators, igJobs } from './ig.js';
import { segmented, sizeText, fmt, failureTime, toLocalInput, MIN_S, MAX_S, rangeText } from './util.js';
import { timingText, uploadMode, dur, speed } from './timing.js';

const MAX_COMMENTS = 3;
const FIRST_DELAYS = [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440];
const DELAYS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 90, 120, 180, 240, 360, 720, 1440];
const minText = (m) => (m < 60 ? `${m} 分鐘` : m % 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m / 60} 小時`);

export const STATE_TEXT = {
  uploading: '上傳中', uploaded: '已上傳，等送出', finishing: '送出中', processing: '臉書處理中', scheduled: '已排程',
  published: '已發布', draft: '已存草稿', failed: '失敗', unknown: '待確認（結果不明，請到臉書確認，不會自動重送）', stopped: '已停止', canceled: '已取消'
};
export const jobText = (j) => {
  let t = STATE_TEXT[j.state] || j.state;
  if (j.state === 'uploaded' && j.sent) t = '已上傳';
  if (j.state === 'uploading') t += ' ' + Math.floor((j.uploaded / Math.max(1, j.size)) * 100) + '%' + (j.sent ? '（已送出，傳完自動發布）' : '');
  if (j.state === 'scheduled' && j.at) t += ' ' + fmt(j.at * 1000);
  if (j.error) t += '：' + j.error;
  if (j.state === 'failed') t += failureTime(j.failedAt);
  return t;
};
export const CROSS_TEXT = { pending: '等待多文', posting: '多文中', done: '已多文', failed: '多文失敗', unknown: '多文結果不明（請到臉書確認）', canceled: '多文已取消' };
// 發布方式：立即／排程／草稿／多文發佈（只限橫式）
export const MODES = [['now', '立即'], ['sched', '排程'], ['draft', '草稿'], ['q2359', '排2359']];
const MODE_NAMES = new Map(MODES);
const MAX_CROSS = 10; // 和 server/fb/video.js 的上限一致。
const COVER_MAX = 10 * 1024 * 1024;
// 自訂 hashtag：去空白、補 #
export const normTag = (s) => { const t = String(s || '').replace(/\s+/g, '').replace(/^#+/, ''); return t ? '#' + t : ''; };

export function createEditor(v, ctx) {
  const el = document.getElementById('edTpl').content.firstElementChild.cloneNode(true);
  const q = (s) => el.querySelector(s);
  const title = q('.title'), msg = q('.msg'), lic = q('.lic'), slug = q('.slug');
  const taiwanOnly = q('.fb-taiwan-only');
  // RD 類型：純影／Reels（照影片類型）⇄ 業配；每支影片各自記
  const rdKind = q('.rd-kind');
  function paintRdKind() {
    const ad = rdKind.dataset.kind === 'ad', label = ad ? '業配' : v.kind === 'reel' ? 'Reels' : '純影';
    rdKind.textContent = label;
    rdKind.setAttribute('aria-label', `RD 類型：${label}（按一下切換業配）`);
    slug.placeholder = ad ? '業配名稱' : slugOf('', title.value) || '依標題自動';
  }
  rdKind.addEventListener('click', () => { rdKind.dataset.kind = rdKind.dataset.kind === 'ad' ? 'default' : 'ad'; paintRdKind(); });
  function renderTaiwanOption() { taiwanOnly.parentElement.hidden = ctx.settings().taiwanOnly !== true && !taiwanOnly.checked; }
  renderTaiwanOption();

  const st = ctx.settings();
  const t0 = v.sourceTitle || titleFromName(v.name, st);
  title.value = t0;
  // 內文排法：橫式＝【標題】／小編文／hashtag；Reels＝小編文／【標題】／hashtag（切類型時搬動小編文）
  const layoutOf = () => (v.kind === 'video' ? 'video' : 'reel');
  let layout = layoutOf();
  msg.value = defaultText(t0, isReelsName(v.name) && st.reelsTag ? st.reelsTag : '', '', layout);
  slug.placeholder = slugOf('', t0) || '依標題自動';
  let prevLic = '';

  const warn = q('.msg-warn');
  const fallback = (on) => {
    warn.hidden = !on;
    warn.textContent = !on ? '' : layout === 'video' ? '找不到【標題】行，hashtag／授權改放最後' : '找不到【標題】行，hashtag／授權改放第 3／4 行';
  };

  title.addEventListener('input', () => {
    const t = title.value.replace(/[\r\n]+/g, ' ');
    if (t !== title.value) title.value = t;
    msg.value = setTitle(msg.value, t.trim(), layout);
    slug.placeholder = slugOf('', t) || '依標題自動';
    paintRdKind();
    ctx.changed(v);
  });

  // ===== 標籤：Reels 自動那個＋管理頁設定的＋這支影片自訂的 =====
  const tagBox = q('.tags'), tagIn = q('.tag-in');
  const custom = [];
  function renderTags() {
    const s = ctx.settings();
    const list = [...new Set([s.reelsTag, ...s.tags, ...custom].filter(Boolean))];
    tagBox.textContent = '';
    for (const tg of list) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tag'; b.textContent = tg; b.dataset.tag = tg;
      tagBox.append(b);
    }
    syncTags();
  }
  function syncTags() {
    const on = new Set(tagsIn(msg.value, layout));
    for (const b of tagBox.querySelectorAll('.tag')) b.setAttribute('aria-pressed', String(on.has(b.dataset.tag)));
  }
  function flip(tag) { const r = toggleTag(msg.value, tag, layout, prevLic); msg.value = r.text; fallback(r.fallback); syncTags(); }
  tagBox.addEventListener('click', (e) => { const b = e.target.closest('.tag'); if (b && !b.disabled) flip(b.dataset.tag); });
  function addCustom() {
    const tag = normTag(tagIn.value);
    if (!tag) return;
    if (![...tagBox.querySelectorAll('.tag')].some((b) => b.dataset.tag === tag)) { custom.push(tag); renderTags(); }
    if (!tagsIn(msg.value, layout).includes(tag)) flip(tag);
    tagIn.value = '';
    tagIn.focus();
  }
  q('.tag-add-btn').addEventListener('click', addCustom);
  tagIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addCustom(); } });
  msg.addEventListener('input', () => { syncTags(); fallback(false); });
  // 授權文字來自 NAS 的 txt 時，顯示來源檔，手動改過會標示並可還原
  const licSrc = q('.lic-src'), licChip = q('.lic-src-chip'), licEdited = q('.lic-src-edited'), licRestore = q('.lic-src-restore');
  let licNote = null;
  function renderLicSrc() {
    licSrc.hidden = !licNote;
    if (!licNote) return;
    licChip.textContent = '來自 NAS：' + licNote.file;
    const edited = lic.value.replace(/[\r\n]+/g, ' ').trim() !== licNote.text;
    licEdited.hidden = !edited; licRestore.hidden = !edited;
  }
  lic.addEventListener('input', () => {
    const r = setLicense(msg.value, lic.value, prevLic, layout);
    msg.value = r.text; prevLic = lic.value.replace(/[\r\n]+/g, ' ').trim(); fallback(r.fallback);
    renderLicSrc();
  });
  const putLicense = (text) => { lic.value = text; lic.dispatchEvent(new Event('input')); };
  licRestore.addEventListener('click', () => { if (licNote) putLicense(licNote.text); });
  renderTags();

  // ===== 類型 =====
  const why = q('.kind-why'), kwarn = q('.kind-warn');
  const setKindBtn = segmented(q('.kind'), 'kind', (k) => (k === v.kind ? false : ctx.setKind(v, k)));
  function kindInfo() {
    setKindBtn(v.kind);
    if (layoutOf() !== layout) {
      layout = layoutOf();
      if (!v.sent) { msg.value = relayout(msg.value, layout, prevLic); syncTags(); }
    }
    why.textContent = v.kindManual ? '手動選擇' : /^(reels|shorts)_/i.test(v.name) ? '自動判斷：檔名' : v.width ? `自動判斷：${v.height > v.width ? '直式' : '橫式'}畫面` : '';
    // 不再擋 90 秒：超過就自動改走一般影片上傳（臉書後台不分直橫），這裡只說明用哪種上傳方式
    kwarn.hidden = false;
    kwarn.className = 'kind-warn hint';
    kwarn.textContent = routeText(v.kind, v.duration);
  }

  // ===== 發佈粉專：左側勾選，右側開啟該粉專的獨立設定 =====
  const pgList = q('.pg-list'), igList = q('.pg-list-ig'), pgTip = q('.pg-tip');
  const rows = new Map();
  let activePage = '';
  const igMerge = q('.ig-merge'), igMain = q('.ig-main'), igInput = q('.ig-collab-input');
  const igShortcuts = q('.ig-collab-shortcuts'), igAuto = q('.ig-collab-auto');
  const th = threadsPicker(el, v, { thAccounts: () => ctx.thAccounts(), changed: () => summary(), isTall: () => isTall() });
  // 已送出的社群（粉專 id、'ig:…'、'th:帳號'）：反灰鎖住，補送出時不再帶
  const sent = new Set();
  const pickedIg = () => ctx.pages().filter((p) => p.ig && !sent.has(p.id) && rows.get(p.id)?.cb.checked);
  igMerge.addEventListener('change', summary);
  igMain.addEventListener('change', summary);
  taiwanOnly.addEventListener('change', summary);

  function syncCollab(picked, preferredMain = igMain.value) {
    const active = picked.length > 0 && igMerge.checked;
    q('.ig-collab').hidden = !picked.length;
    q('.ig-collab-fields').hidden = !active;
    const main = picked.some((p) => p.id === preferredMain) ? preferredMain : picked[0]?.id;
    if (active) {
      if (Array.from(igMain.options).map((o) => o.value).join() !== picked.map((p) => p.id).join()) {
        igMain.replaceChildren(...picked.map((p) => new Option((p.name || p.short) + (p.username ? ' @' + p.username : ''), p.id)));
      }
      igMain.value = main;
      const guests = picked.filter((p) => p.id !== main);
      igAuto.hidden = !guests.length;
      igAuto.textContent = guests.length ? '勾選的其他帳號會受邀：' + guests.map((p) => p.username ? '@' + p.username : p.short).join('、') : '';
      const ids = new Set(picked.map((p) => p.igId));
      const choices = ctx.pages().filter((p) => p.ig && p.username && !ids.has(p.igId));
      if (Array.from(igShortcuts.children).map((b) => b.textContent).join() !== choices.map((p) => '@' + p.username).join()) {
        igShortcuts.replaceChildren(...choices.map((p) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.textContent = '@' + p.username;
          b.onclick = () => {
            if (!igUsernames(igInput.value).includes(p.username.toLowerCase())) igInput.value = [igInput.value.trim(), b.textContent].filter(Boolean).join(', ');
          };
          return b;
        }));
      }
      igShortcuts.hidden = !choices.length;
    }
    return active ? main : '';
  }

  // 預設發布方式（2026-12-30）：直式（高大於寬）一律排2359，橫式＝草稿；IG 沒有草稿，橫式＝排程但時間留空。
  //   過了 23:49 排不了 2359：臉書改草稿、IG 改排程留空。任何社群都不預設立即
  const igQAt = () => q2359Within(Date.now(), MIN_S, IG_MAX_LEAD);
  const canQ = (ig) => isTall() && (ig ? igQAt() : q2359At(Date.now(), MIN_S)) !== null;
  const defaultMode = (ig) => canQ(ig) ? 'q2359' : ig ? 'sched' : 'draft';
  // 點選單外面就收起（選單內、同一顆按鈕、日期欄的彈出層都不算外面）
  document.addEventListener('pointerdown', (event) => {
    if (!el.isConnected) return;
    if (!activePage || event.target.closest?.('.pg.is-editing, .pg-settings, [role=dialog], [role=listbox]')) return;
    // 只收起選單，不整份重畫：重畫會把正要被點到的列換掉，這一下點擊就落空了
    const r = rows.get(activePage); activePage = '';
    if (r) { r.li.classList.remove('is-editing'); r.panel.hidden = true; r.open.setAttribute('aria-expanded', 'false'); r.open.textContent = r.open.textContent.replace(/ ▴$/, ' ▾'); }
  });
  function renderPages() {
    const pages = ctx.pages();
    const available = new Set(pages.map((p) => p.id));
    for (const [id, r] of rows) {
      if (available.has(id)) continue;
      r.li.remove();
      r.panel.remove();
      rows.delete(id);
    }
    for (const p of pages) {
      if (rows.has(p.id)) continue;
      const li = document.createElement('li'); li.className = 'pg'; li.dataset.page = p.id;
      if (p.ig) li.classList.add('pg-ig');
      const lab = document.createElement('label'); lab.className = 'pg-nm';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.page = p.id;
      lab.append(cb, document.createTextNode(p.name || p.short));
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'pg-open'; open.hidden = true;

      const panel = document.createElement('section');
      const panelId = `pg-settings-${v.id}-${p.id}`;
      const heading = document.createElement('h3');
      heading.textContent = p.short + '的發佈設定';
      heading.id = panelId + '-title';
      panel.id = panelId;
      panel.className = 'pg-settings';
      panel.dataset.page = p.id;
      panel.setAttribute('aria-labelledby', heading.id);
      panel.hidden = true;
      open.setAttribute('aria-controls', panelId);

      const controls = document.createElement('div'); controls.className = 'pg-controls';
      const when = document.createElement('label'); when.className = 'pg-choice'; when.textContent = '發佈方式';
      const mode = document.createElement('select'); mode.className = 'pg-mode'; mode.setAttribute('aria-label', p.short + '發佈方式');
      for (const [value, label] of MODES) {
        if (p.ig && value === 'draft') continue;
        mode.append(new Option(label, value));
      }
      mode.value = defaultMode(!!p.ig);
      when.append(mode);
      const schedule = document.createElement('div'); schedule.setAttribute('role', 'group'); schedule.setAttribute('aria-label', p.short + '排程時間');
      schedule.className = 'pg-choice'; schedule.textContent = '排程時間'; schedule.hidden = true;
      const dt = createDateTime({ label: p.short + '排程', className: 'pg-dt' });   // 日期、時間兩欄；dt.value 仍是 'YYYY-MM-DDTHH:mm'
      schedule.append(dt.el);
      controls.append(when, schedule);
      panel.append(heading, controls);

      const crossPanel = document.createElement('div'); crossPanel.className = 'pg-cross-panel'; crossPanel.hidden = true;
      const crossLabel = document.createElement('span'); crossLabel.className = 'pg-cross-label'; crossLabel.textContent = '多文發佈到';
      crossLabel.id = panelId + '-cross';
      const crossChoices = document.createElement('div'); crossChoices.className = 'pg-cross';
      crossChoices.setAttribute('role', 'group'); crossChoices.setAttribute('aria-labelledby', crossLabel.id);
      const crossNote = document.createElement('p'); crossNote.className = 'hint pg-cross-note';
      crossPanel.append(crossLabel, crossChoices, crossNote);
      if (!p.ig) panel.append(crossPanel);

      const r = { li, cb, open, panel, mode, dt, schedule, crossPanel, crossChoices, crossNote, cross: [], auto: true, ig: !!p.ig, fallback: p.ig ? 'sched' : 'draft' };   // fallback：不能用原方式時改成什麼（不可變立即）；auto：使用者還沒自己選過
      rows.set(p.id, r);
      cb.addEventListener('change', async () => {
        if (sent.has(p.id) || !ctx.canChangePages(v)) { cb.checked = !cb.checked; return; }
        const picked = cb.checked;
        if (picked) {
          v.pagesPicked = true;
          dropTarget(p.id);
          const free = new Set(crossFree(p.id));
          r.cross = r.cross.filter((page) => free.has(page));
        } else {
          r.canceling = true;
          cb.disabled = true;
          if (activePage === p.id) activePage = '';
        }
        summary();
        try { await ctx.pagesChanged(v, p.id, picked); } finally {
          if (!picked) {
            r.canceling = false;
            cb.disabled = false;
          }
        }
      });
      open.addEventListener('click', () => {
        activePage = activePage === p.id ? '' : p.id;
        syncQ();
        summary();
      });
      li.addEventListener('keydown', (event) => {   // 按鈕或選單裡按 Esc 都收起，焦點回按鈕
        if (event.key !== 'Escape' || activePage !== p.id) return;
        activePage = '';
        summary();
        open.focus();
      });
      mode.addEventListener('focus', syncQ);
      mode.addEventListener('pointerdown', syncQ);
      mode.addEventListener('change', () => {
        r.auto = false;
        if (mode.value === 'sched' && !dt.value) dt.value = toLocalInput(Math.ceil((Date.now() + 30 * 60000) / 600000) * 600000);
        summary();
      });
      dt.addEventListener('input', () => { r.auto = false; summary(); });
      li.append(lab, open, panel);   // 設定選單是按鈕的一部分：點右半展開，浮在按鈕下方，不佔版面
      (p.ig ? igList : pgList).append(li);
    }
    igList.parentElement.hidden = !igList.children.length;   // Facebook 粉專、Instagram 帳號各一列
    th.render();
    syncKind();
    syncIg();
    summary();
  }

  // 不符合 IG 素材限制也照樣可勾：IG 那筆自己失敗並顯示原因，不影響臉書
  function syncIg() {
    const why = igWhy(v);
    for (const r of rows.values()) {
      if (!r.ig) continue;
      r.cb.disabled = !!r.canceling || sent.has(r.cb.dataset.page);
      r.li.title = why;
    }
    paintIgHint();
  }
  let igProblems = [];
  function paintIgHint() {
    const why = igWhy(v);
    const list = why ? [why, ...igProblems] : igProblems;
    const hint = q('.pg-ig-hint');
    hint.hidden = !list.length;
    hint.textContent = list.length ? 'Instagram 可能拒收這支影片（臉書不受影響）：' + list.join('；') + '。' : '';
  }

  const name = (id) => ctx.pages().find((p) => p.id === id)?.short || id;
  function crossFree(src) {
    const used = new Set();
    for (const [id, r] of rows) {
      if (id !== src && r.cb.checked) for (const page of r.cross) used.add(page);
    }
    return [...rows.entries()].filter(([id, r]) => !r.ig && id !== src && !r.cb.checked && !used.has(id) && !sent.has(id)).map(([id]) => id);
  }
  function dropTarget(id) {
    for (const r of rows.values()) r.cross = r.cross.filter((page) => page !== id);
  }
  function paintCross(src, r) {
    r.crossPanel.hidden = r.ig || r.panel.hidden || v.kind === 'reel';
    if (r.crossPanel.hidden) return;
    const choices = crossFree(src);
    const controls = [...r.crossChoices.querySelectorAll('input')];
    if (choices.length !== controls.length || choices.some((page, i) => page !== controls[i].value)) {
      r.crossChoices.replaceChildren(...choices.map((page) => {
        const label = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.value = page;
        cb.addEventListener('change', () => {
          if (cb.checked) r.cross.push(page);
          else r.cross = r.cross.filter((id) => id !== page);
          summary();
        });
        label.append(cb, document.createTextNode(name(page)));
        return label;
      }));
    }
    for (const cb of r.crossChoices.querySelectorAll('input')) {
      cb.checked = r.cross.includes(cb.value);
      cb.disabled = !cb.checked && r.cross.length >= MAX_CROSS;
    }
    r.crossNote.textContent = !choices.length ? '沒有其他可多文發佈的粉專。'
        : r.mode.value === 'draft' ? `請在 7 天內正式發佈${name(src)}的影片，系統確認後會發佈至勾選的粉專。`
          : taiwanOnly.checked ? '來源影片發佈後，會多文發佈至勾選的粉專，並同樣限定台灣觀看。'
            : '來源影片發佈後，會多文發佈至勾選的粉專。';
  }

  function openPicker({ focus = false, page = '' } = {}) {
    if (v.sent && !focus) return false;
    const first = rows.get(page) || [...rows.values()].find((r) => !r.cb.disabled);
    if (page && first?.cb.checked) activePage = page;
    summary();
    if (focus) {
      const target = first && !first.panel.hidden ? first.mode : first?.cb;
      if (target) target.focus();
      else pgList.scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (v.pagesPicked || [...rows.values()].some((r) => r.cb.checked)) return false;
    const ae = document.activeElement;
    const typing = ae && ae !== document.body && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable) && !['file', 'checkbox'].includes(ae.type);
    if (first && !typing) first.cb.focus({ preventScroll: true });
    return !!first;
  }

  function syncKind() {
    const reel = v.kind === 'reel', tall = isTall();
    for (const [id, r] of rows) {
      if (reel) r.cross = [];
      if (sent.has(id)) continue;
      if (r.auto) r.mode.value = defaultMode(r.ig);   // 長寬可能晚一點才讀到：使用者沒選過的跟著重算
      else if (!tall && r.mode.value === 'q2359') r.mode.value = r.fallback;
    }
    th.syncKind();
    syncQ();
  }
  // 排2359 只給直式：讀到長寬就看長寬（高＞寬），不看檔名；讀不到長寬才退回類型
  function isTall() { return v.width > 0 && v.height > 0 ? v.height > v.width : v.kind === 'reel'; }
  function syncQ() {
    const tall = isTall(), late = q2359At(Date.now(), MIN_S) === null, early = !late && igQAt() === null;
    for (const r of rows.values()) {
      const option = r.mode.querySelector('option[value="q2359"]');
      const why = late ? 'late' : r.ig && early ? 'early' : '';
      option.hidden = !tall;
      option.disabled = !tall || !!why;
      option.textContent = q2359Label(tall ? why : '');
    }
  }
  const modeText = (r) => r.mode.value === 'sched' && r.dt.value ? '排程 ' + fmt(Date.parse(r.dt.value))
    : r.mode.value === 'q2359' ? '排2359' : MODE_NAMES.get(r.mode.value) || '立即';
  function summary() {
    const selected = [...rows.entries()].filter(([, r]) => r.cb.checked);
    if (sent.has(activePage)) activePage = '';
    const igHost = syncCollab(pickedIg());
    const isInvite = (id, r) => !!igHost && r.ig && id !== igHost;
    if (activePage && (!rows.get(activePage)?.cb.checked || isInvite(activePage, rows.get(activePage)))) activePage = '';
    for (const [id, r] of rows) {
      const invite = isInvite(id, r);
      const editing = activePage === id;
      r.li.classList.toggle('on', r.cb.checked);
      r.li.classList.toggle('is-editing', editing);
      r.li.classList.toggle('pg-sent', sent.has(id));
      r.cb.disabled = !!r.canceling || sent.has(id);
      r.mode.disabled = sent.has(id);
      r.open.hidden = !r.cb.checked;
      r.open.disabled = invite || sent.has(id);
      r.panel.hidden = !editing;
      r.schedule.hidden = r.mode.value !== 'sched';
      const mode = invite ? '協作邀請' : modeText(r) + (r.cross.length ? `・多文 ${r.cross.length}` : '');
      r.open.textContent = mode + (invite ? '' : editing ? ' ▴' : ' ▾');
      r.open.setAttribute('aria-label', `${name(id)}發佈設定（${mode}）`);
      r.open.setAttribute('aria-expanded', String(editing));
      paintCross(id, r);
    }
    pgTip.hidden = !rows.size || selected.length > 0 || th.selected().length > 0;
    const drafts = selected.filter(([, r]) => r.mode.value === 'draft').map(([id]) => name(id));
    const note = q('.cm-note');
    note.hidden = !drafts.length;
    note.textContent = drafts.length ? `存草稿的粉專（${drafts.join('、')}）不會留言；被多文的粉專也不會留言。` : '';
    ctx.changed(v);
  }
  q('.apply-all').addEventListener('click', (e) => { const b = e.currentTarget; if (ctx.applyAll(v) !== false) fx.ok(b, '已套用', '發布方式全套用'); });

  // ===== 留言 =====
  const cmList = q('.cm-list'), cmAdd = q('.cm-add');
  function presetOptions(sel) {
    const cur = sel.value;
    sel.textContent = '';
    const own = document.createElement('option'); own.value = ''; own.textContent = '自行輸入'; sel.append(own);
    ctx.presets().forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = '活動：' + p.name; sel.append(o); });
    sel.value = cur && ctx.presets()[+cur] ? cur : '';
  }
  function renumber() {
    [...cmList.children].forEach((row, i) => {
      row.querySelector('.cm-title').textContent = `第 ${i + 1} 則留言`;
      const d = row.querySelector('select.delay');
      const first = i === 0, was = d.dataset.first === '1';
      if (first !== was) {
        const keep = +d.value;
        d.textContent = '';
        for (const m of first ? FIRST_DELAYS : DELAYS) { const o = document.createElement('option'); o.value = String(m); o.textContent = (first ? '發布後 ' : '距上一則 ') + minText(m); d.append(o); }
        d.dataset.first = first ? '1' : '0';
        d.value = String((first ? FIRST_DELAYS : DELAYS).includes(keep) ? keep : (first ? 0 : 5));
        d.setAttribute('aria-label', first ? '發布後幾分鐘留言' : '距上一則留言幾分鐘');
      }
    });
    cmAdd.disabled = cmList.children.length >= MAX_COMMENTS || el.classList.contains('locked');
  }
  cmAdd.addEventListener('click', () => {
    if (cmList.children.length >= MAX_COMMENTS) return;
    const row = document.createElement('div'); row.className = 'cm-row';
    const head = document.createElement('div'); head.className = 'cm-head';
    const t = document.createElement('strong'); t.className = 'cm-title';
    const preset = document.createElement('select'); preset.className = 'preset'; preset.setAttribute('aria-label', '留言內容來源');
    presetOptions(preset);
    const delay = document.createElement('select'); delay.className = 'delay'; delay.dataset.first = '';
    const del = document.createElement('button'); del.type = 'button'; del.className = 'btn btn-secondary btn-sm cm-del'; del.textContent = '刪除';
    head.append(t, preset, delay, del);
    const ta = document.createElement('textarea'); ta.rows = 3; ta.placeholder = '輸入留言內容'; ta.setAttribute('aria-label', '留言內容');
    preset.addEventListener('change', () => { const p = ctx.presets()[+preset.value]; if (preset.value !== '' && p) ta.value = p.body; });
    del.addEventListener('click', () => { row.remove(); renumber(); });
    row.append(head, ta);
    cmList.append(row);
    renumber();
    ta.focus();
  });
  renumber();
  // 警語留言：獨立一則、與第 1 則同時（沒有留言＝發布後就留），不佔 3 則名額
  const warnCm = createWarnPicker({ button: q('.warn-btn'), box: q('.warn-box'), textarea: q('.warn-text'), clear: q('.warn-del'), load: ctx.loadWarnings });

  // ===== 上傳進度與各粉專狀態：畫在底部工具列（只畫目前選中的影片） =====
  // 這支影片的上傳狀態（編輯區「發布粉專」下方）：一行總結＋每個粉專一行
  const upBox = q('.up-box'), upMsg = q('.up-msg'), upList = q('.up-list'), upRestart = q('.up-restart'), upTime = q('.up-time');
  upRestart.addEventListener('click', async () => {
    fx.busy(upRestart, '重新上傳中');
    try { await ctx.restart(v); } finally { if (ctx.canRestart(v)) fx.fail(upRestart, '重新上傳'); else fx.idle(upRestart, '重新上傳'); renderUpload(); }
  });
  // 重新上傳 IG：只重跑失敗的 IG，從斷掉的地方接著傳，不重發臉書
  const upIgRetry = q('.up-ig-retry');
  upIgRetry.addEventListener('click', async () => {
    fx.busy(upIgRetry, '重新上傳中');
    try { await ctx.retryIg(v); } finally { if (ctx.igRetryable(v)) fx.fail(upIgRetry, '重新上傳 IG'); else fx.idle(upIgRetry, '重新上傳 IG'); renderUpload(); }
  });
  // 傳完才發現排程太近的粉專：列內直接改時間。欄位建一次重用，重畫清單時不會清掉已填的值
  const retimeBoxes = new Map();
  function retimeBox(page) {
    let box = retimeBoxes.get(page);
    if (box) return box;
    box = document.createElement('div'); box.className = 'up-retime'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', ctx.pageName(page) + '改排程時間');
    const dt = createDateTime({ label: ctx.pageName(page) + '新的排程', className: 'pg-dt' });
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.textContent = '改時間發布';
    b.addEventListener('click', async () => {
      const ms = dt.value ? Date.parse(dt.value) : NaN;
      if (!Number.isFinite(ms)) { ctx.toast('請選新的排程時間'); return; }
      b.disabled = true;
      try { await ctx.retime(v, page, Math.floor(ms / 1000)); } finally { b.disabled = false; }
    });
    box.append(dt.el, b);
    retimeBoxes.set(page, box);
    return box;
  }
  function renderUpload() {
    const ig = igJobs(v).filter((j) => j.state !== 'canceled');
    const jobs = v.jobs.filter((j) => j.state !== 'canceled');
    const up = jobs.filter((j) => j.state === 'uploading');
    const failed = jobs.filter((j) => j.state === 'failed').length;
    const unknown = jobs.filter((j) => j.state === 'unknown').length;
    const stopped = jobs.filter((j) => j.state === 'stopped').length;
    const done = jobs.length ? Math.min(...jobs.map((j) => (j.state === 'uploading' ? j.uploaded : j.size))) : 0;
    const pct = jobs.length ? Math.floor((done / Math.max(1, v.size)) * 100) : 0;
    let text;
    if (v.upload === 'stopped') text = '已停止上傳' + (v.sent ? '（已送出的不會發布，可按「重新上傳」）' : '');
    else if (v.upload === 'error') text = '上傳失敗：' + (v.err || '') + failureTime(v.errorAt) + (v.sent ? '（按「重新上傳」從中斷處接著傳，傳完會用已送出的內容自動發布）' : '（按「重新上傳」從中斷處接著傳）');
    else if (!jobs.length) text = '';
    else if (up.length) text = `上傳中 ${pct}%（${sizeText(done)}／${sizeText(v.size)}）` + (failed ? `・${failed} 個粉專上傳失敗` : '');
    else if (failed === jobs.length) text = 'Facebook 上傳失敗';
    else if (failed || unknown || stopped) text = [failed && `${failed} 個粉專上傳失敗`, unknown && `${unknown} 個粉專結果待確認`, stopped && `${stopped} 個粉專已停止`].filter(Boolean).join('・');
    else text = '上傳完成';
    upMsg.textContent = text;
    // 計時（找瓶頸用）：這次上傳（同一個 uploadId）的累計
    const tm = v.timing && v.timing.id === v.uploadId && jobs.length ? timingText(v.timing, { done: !up.length }) : '';
    upTime.textContent = tm; upTime.hidden = !tm;
    const bad = v.upload === 'error' || failed || unknown || jobs.some((j) => (j.cross || []).some((c) => ['failed', 'unknown'].includes(c.status)));
    upMsg.classList.toggle('bad', bad);
    upList.textContent = '';
    for (const j of jobs) {
      const li = document.createElement('li');
      li.className = ['failed', 'unknown'].includes(j.state) ? 'bad' : '';
      li.textContent = ctx.pageName(j.page) + '：' + jobText(j) + (j.cover === 'failed' ? '（封面未套用' + (j.coverError ? '：' + j.coverError : '') + '）' : '')
        + (j.cross || []).map((c) => `．${ctx.pageName(c.page)} ${c.waitingForSource ? '等待原影片發佈' : CROSS_TEXT[c.status] || c.status}${c.error ? '：' + c.error : ''}`).join('');
      if (j.needsTime) li.append(retimeBox(j.page));
      upList.append(li);
    }
    for (const j of ig) {
      const li = document.createElement('li');
      li.className = ['failed', 'unknown'].includes(j.state) ? 'bad' : '';
      const busy = j.state === 'uploading';
      const mode = uploadMode(j.t) || (['url', 'video_url', 'verify'].includes(j.via) ? '伺服器取片' : '');
      const igT = j.t && j.t.n ? ['', (busy ? '已花 ' : '耗時 ') + dur((busy ? Date.now() : j.t.t1) - j.t.t0), speed(j.t.bytes, j.t.t1 - j.t.t0)].filter((x, i) => !i || x).join('．') : '';
      const waiting = j.waiting && j.state === 'uploading';
      const via = waiting && j.sent ? '（等臉書傳完，Instagram 再從伺服器取片）' : j.via === 'url' ? '（Instagram 從伺服器取片，不用再傳）' : j.urlError ? '（' + j.urlError + '）' : '';
      const verifying = j.state === 'verifying';
      const progress = verifying
        ? (j.checking ? '正在確認 Instagram 處理結果' : j.checkDraft ? 'Instagram 處理結果待確認' : '等待 Instagram 確認（每分鐘查詢，最多 5 次）') + (j.checkNote ? '・' + j.checkNote : '')
        : busy && j.lastPending ? '最後一段傳送中，等待 Instagram 回應'
        : waiting ? '等待上傳' : j.state === 'processing' ? 'Instagram 處理中（處理完成才發布）' : jobText(j);
      li.textContent = (mode ? '【' + mode + '】' : '') + ctx.pageName(j.page) + '：' + progress + via + igT
        + (j.cover === 'done' ? '（封面已套用）' : j.cover === 'failed' ? '（封面未套用' + (j.coverError ? '：' + j.coverError : '') + '）' : '');
      if (verifying && j.checkDraft) {
        const check = document.createElement('button');
        check.type = 'button'; check.className = 'btn'; check.textContent = '重新確認';
        check.disabled = j.checking;
        check.onclick = j.checkDraft;
        li.append(' ', check);
      }
      if (j.state === 'published' && j.permalink) {
        const a = document.createElement('a'); a.href = j.permalink; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = '開啟 IG 貼文 ↗'; a.className = 'log-open';
        li.append(' ', a);
      }
      upList.append(li);
    }
    if (ig.length) {
      const igFailed = ig.filter((j) => j.state === 'failed').length;
      const igUnknown = ig.filter((j) => j.state === 'unknown').length;
      const igStopped = ig.filter((j) => j.state === 'stopped').length;
      if (igFailed || igUnknown || igStopped) {
        upMsg.classList.add('bad');
        upMsg.textContent = [text === '上傳完成' ? 'Facebook 上傳完成' : text, igFailed && `Instagram ${igFailed} 個帳號失敗`, igUnknown && `Instagram ${igUnknown} 個帳號結果待確認`, igStopped && `Instagram ${igStopped} 個帳號已停止`].filter(Boolean).join('・');
      } else if (ig.some((j) => j.state === 'verifying')) {
        upMsg.textContent = [text === '上傳完成' ? 'Facebook 上傳完成' : text, '等待 Instagram 確認'].filter(Boolean).join('・');
      } else if (!text) upMsg.textContent = ig.some((j) => j.state === 'uploading') ? 'Instagram 上傳中' : v.sent ? 'Instagram 已送出' : 'Instagram 已上傳，等送出';
    }
    upBox.hidden = !upMsg.textContent && !jobs.length && !ig.length;
    upRestart.hidden = !ctx.canRestart(v) && upRestart.getAttribute('aria-busy') !== 'true';
    if (!upIgRetry.classList.contains('fx-busy') && upIgRetry.getAttribute('aria-busy') !== 'true') upIgRetry.hidden = !ctx.igRetryable(v);
    ctx.footChanged();
  }

  // ===== 封面：類型右側小圖＋從影片選封面 =====
  const coverImg = q('.cover-img'), coverBtn = q('.cover-btn'), coverUp = q('.cover-up'), coverFile = q('.cover-file'), coverNote = q('.cover-note');
  function renderCover() {
    coverImg.textContent = '';
    if (v.cover) { const img = document.createElement('img'); img.src = v.cover.url; img.alt = ''; coverImg.append(img); }
    else { const t = document.createElement('span'); t.textContent = '自動'; coverImg.append(t); }
    const uploaded = !!(v.cover && v.cover.file);
    coverBtn.textContent = v.cover && !uploaded ? '更換封面' : '從影片選封面';
    coverUp.textContent = uploaded ? '換一張圖片' : '上傳圖片';
    coverNote.hidden = !uploaded;
    coverNote.textContent = uploaded ? `已上傳 ${v.cover.file}（JPG／PNG，最大 10MB）` : v.cover?.auto ? '已帶入 YouTube 原圖封面（臉書與 Instagram 都會套用，可按「更換封面」改）' : '';
  }
  coverBtn.addEventListener('click', () => ctx.pickCover(v));
  // 手動上傳封面圖：JPG／PNG、最大 10MB（臉書封面上限；後端也會再檢查檔頭）
  coverUp.addEventListener('click', () => coverFile.click());
  coverFile.addEventListener('change', () => {
    const f = coverFile.files && coverFile.files[0];
    coverFile.value = '';
    if (!f) return;
    if (!/^image\/(jpeg|png)$/.test(f.type) && !/\.(jpe?g|png)$/i.test(f.name)) { ctx.toast('封面只收 JPG 或 PNG'); return; }
    if (f.size > COVER_MAX) { ctx.toast(`封面圖片超過 10MB（這張 ${sizeText(f.size)}）`); return; }
    ctx.setCover(v, { blob: f, url: URL.createObjectURL(f), t: null, file: f.name });
  });
  renderCover();
  paintRdKind();

  const descriptionText = () => stripEmptyLead(stripLead(msg.value)).replace(/\s+$/, '');
  return {
    el,
    kindInfo() { paintRdKind(); kindInfo(); syncKind(); syncIg(); summary(); }, renderTags, renderUpload, renderPages, renderCover, renderTaiwanOption,
    setMeta() { renderCover(); },
    // 影片檔不符合 Instagram 規格時的提醒（臉書不受影響）；list 空＝沒有問題
    setIgHint(list) {
      igProblems = list;
      paintIgHint();
    },
    // NAS 同名 txt 的內容當授權：填進授權欄（內文照現有規則放在 hashtag 下一行）
    setLicenseNote(text, file) { licNote = { text, file }; putLicense(text); },
    refreshPresets() { cmList.querySelectorAll('select.preset').forEach(presetOptions); },
    titleText: () => title.value.trim(),
    descriptionText,
    slugText: () => slugOf(slug.value, title.value),
    rdAd: () => rdKind.dataset.kind === 'ad',
    thSelected: () => th.selected(),
    // 送出後又勾的、還沒送過的社群
    extra: () => [...[...rows.entries()].filter(([id, r]) => r.cb.checked && !sent.has(id)).map(([id]) => id), ...th.selected().filter((id) => !sent.has('th:' + id)).map((id) => 'th:' + id)],
    hasSent: (id) => sent.has(id),
    thForSend: () => th.forSend(),
    drawThreads: (onCancel) => th.drawState(onCancel),
    selected: () => [...rows.entries()].filter(([, r]) => r.cb.checked).map(([id]) => id),
    cancelPending: () => [...rows.values()].some((r) => r.canceling),
    // 發布方式全套用：[{ page, mode, dt, cross }]
    getPages: () => [...rows.entries()].filter(([, r]) => r.cb.checked).map(([page, r]) => ({ page, mode: r.mode.value, dt: r.dt.value, cross: [...r.cross] })),
    getIgCollab: () => ({ enabled: igMerge.checked && pickedIg().length > 0, main: igMain.value, input: igInput.value }),
    openPicker,
    restorePage(id) {
      const r = rows.get(id);
      if (!r) return;
      r.cb.checked = true;
      dropTarget(id);
      summary();
    },
    setPages(list, collab) {
      if (list.length) v.pagesPicked = true;
      const settings = new Map(list.map((item) => [item.page, item]));
      const used = new Set();
      for (const [id, r] of rows) {
        let x = settings.get(id);
        if (x && r.ig && x.mode === 'draft') x = undefined;
        r.cb.checked = !!x;
        r.cross = [];
        if (!x) continue;
        const wanted = x.mode ?? r.mode.value;
        const usable = MODE_NAMES.has(wanted) && (wanted !== 'q2359' || canQ(r.ig));
        r.mode.value = usable ? wanted : defaultMode(r.ig);
        if (x.mode !== undefined) r.auto = !usable;
        if (x.dt !== undefined) r.dt.value = usable ? x.dt : '';
        if (!r.ig && v.kind !== 'reel') {
          for (const c of x.cross || []) {
            if (r.cross.length >= MAX_CROSS) break;
            if (used.has(c) || settings.has(c) || !rows.has(c) || rows.get(c).ig) continue;
            used.add(c);
            r.cross.push(c);
          }
        }
      }
      if (!rows.get(activePage)?.cb.checked) activePage = [...rows.entries()].find(([, r]) => r.cb.checked)?.[0] || '';
      if (collab) {
        igMerge.checked = collab.enabled && pickedIg().length > 0;
        igInput.value = collab.input;
        syncCollab(pickedIg(), collab.main);
      }
      summary();
    },
    // 送出用：[{ page, at, draft?, cross?, q2359? }] 或 { error }（q2359 後端不看，前端寫 RD 用）
    pagesForSend() {
      const out = [];
      const now = Math.floor(Date.now() / 1000);
      const picked = pickedIg();
      const host = igMerge.checked && picked.find((p) => p.id === igMain.value);
      const collab = host ? igCollaborators(host, picked.filter((p) => p.id !== host.id), igInput.value) : {};
      if (collab.error) return collab;
      for (const [page, r] of rows) {
        if (!r.cb.checked || sent.has(page)) continue;
        if (r.ig) {
          if (host && page !== host.id) continue;
          if (r.mode.value === 'q2359') {
            if (!isTall()) return { page, error: `${ctx.pageName(page)}：排2359 只能用在直式（高大於寬）影片` };
            const at = igQAt();
            if (at === null) return { page, error: `${ctx.pageName(page)}：現在不能排2359（Instagram 要在 5 分鐘後、23 小時內，且 23:49 前）` };
            out.push({ page, at, ...collab });
            continue;
          }
          if (r.mode.value !== 'sched') { out.push({ page, at: null, ...collab }); continue; }
          const ms = Date.parse(r.dt.value);
          if (!Number.isFinite(ms)) return { page, error: `${ctx.pageName(page)} 請選排程時間` };
          const at = Math.floor(ms / 1000);
          if (at < now + IG_MIN_LEAD || at > now + IG_MAX_LEAD) return { page, error: `${ctx.pageName(page)}：${igRangeText}` };
          out.push({ page, at, ...collab });
          continue;
        }
        const free = new Set(crossFree(page));
        const cross = r.cross.filter((c) => free.has(c));
        if (cross.length && v.kind === 'reel') return { page, error: 'Reels 不能多文發佈' };
        const destinations = cross.length ? { page, cross } : { page };
        if (r.mode.value === 'draft') { out.push({ ...destinations, at: null, draft: true }); continue; }
        if (r.mode.value === 'q2359') {
          if (!isTall()) return { error: `${ctx.pageName(page)}：排2359 只能用在直式（高大於寬）影片` };
          const at = q2359At(Date.now(), MIN_S);
          if (at === null) return { page, error: `${ctx.pageName(page)}：已過 23:49，不能排2359（臉書排程至少要提前 10 分鐘）` };
          out.push({ page, at, q2359: true });
          continue;
        }
        if (r.mode.value !== 'sched') { out.push({ ...destinations, at: null }); continue; }
        const ms = Date.parse(r.dt.value);
        if (!Number.isFinite(ms)) return { page, error: `${ctx.pageName(page)} 請選排程時間` };
        const at = Math.floor(ms / 1000);
        const route = routeOf(v.kind, v.duration);
        if (at < now + MIN_S || at > now + MAX_S[route]) return { page, error: `${ctx.pageName(page)}：${rangeText(route)}` };
        out.push({ ...destinations, at });
      }
      if (!out.length && !th.selected().some((id) => !sent.has('th:' + id))) return { error: '請勾選發布粉專' };
      if (!sent.size && taiwanOnly.checked && out.every((x) => isIg(x.page))) return { error: '僅限台灣觀看適用於 Facebook，請勾選 Facebook 粉專。' };
      return { pages: out, taiwanOnly: taiwanOnly.checked };
    },
    // 送出前收集；不合法回 { error }
    collect() {
      const t = title.value.trim();
      if (!t) return { error: '沒有影片標題' };
      const description = descriptionText();
      if (!description) return { error: '沒有影片內文' };
      const comments = [];
      for (const [i, row] of [...cmList.children].entries()) {
        const m = row.querySelector('textarea').value.trim();
        if (!m) return { error: `第 ${i + 1} 則留言沒有內容（不需要就按刪除）` };
        comments.push({ message: m, delay: +row.querySelector('select.delay').value });
      }
      return { title: t, description, comments, warn: warnCm.value() };
    },
    // ids：這次實際送出的社群；內容欄位鎖住，沒送過的社群仍可勾選補送
    lock(ids) {
      for (const id of ids) sent.add(id);
      el.classList.add('locked');
      q('.ed-rest').disabled = true;
      q('.apply-all').disabled = true;
      th.lock((id) => sent.has('th:' + id));
      summary();
    }
  };
}
