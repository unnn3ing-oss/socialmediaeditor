// 影片發布（測試版，只給管理員）：多支影片，每支各自選粉專與立即／排程。
//   左 1/3 影片列表（縮圖左、標題右），右 2/3 選中影片的內容（editor.js）。
//   影片勾了粉專就在背景上傳（每支只傳一次，後端轉給各粉專，見 server/fb/video.js）；上傳時可以繼續填文案。
//   按「全部送出」把文案交給後端：已傳完的馬上發布，還沒傳完的等最後一段傳完由後端發布。
//   上傳中：取消勾粉專、移除／取消勾影片、切換類型都擋下；關分頁先確認（tb.busy）；可手動「停止上傳」。
// 工具內切換一律用 hidden，不重建畫面。
import { rdLabel, setRdPages, setRdThreads } from '../../sdk/rdnames.js';
import { tb } from '../../sdk/toolbox.js';
import { readCompany } from '../../sdk/api.js';
import { initConnPill } from '../../ui/connpill.js';
import { initUpPill } from './up-pill.js';
import { autoKind, rdFields, routeOf, titleFromSource } from './rules.js';
import { createEditor, STATE_TEXT, CROSS_TEXT } from './editor.js';
import { pickCover } from './cover.js';
import { analyzeMp4 } from './mp4check.js';
import { fixMp4 } from './mp4fix.js';
import { problem, initNotices } from './notices.js';
import { rovingTabs } from '../../ui/tabs.js';
import { $, errText, toast, confirmBox, newId, sizeText, durText, dateStr, timeStr, fmt, failureTime } from './util.js';
import * as fx from '../../ui/fx.js';
import { loadThAccounts, sendThreads, pollThreads, cancelThreads } from './threads.js';
import { isIg, igWhy, loadIgPages, runIg, retryIg, igRetryable, pollIg, igBusy, uploadIgDraft, discardIgDraft, igJob, igJobs } from './ig.js';
import { fbPostUrl } from '../../shell/notices.js';
import { igSchedControls } from './igsched.js';
import { newTiming, addChunk, chunkTimeout } from './timing.js';
import { initCompanyYt } from './company-yt.js';
import { initNas } from './nas-ui.js';
import { nasMessage, uploadConfirmed } from './nas.js';
const KEEP_ON = false;   // 影片只傳一次（後端存 R2、IG 用 file_url）：暫停中

tb.init('fbvideo');

const RD_KEY = 'tbx.fbvideo.rd';
const MAX_SIZE = 10 * 1024 * 1024 * 1024;
const BUSY_MSG = '影片上傳中，離開會中斷上傳。';
const S = {
  pages: [], settings: { prefixes: [], suffixes: [], reelsTag: '#焦點新聞影音都在TVBS', tags: [] }, presets: [],
  videos: [], cur: null, canPost: true, igPages: [], thAccounts: []
};
const pageName = (id) => (S.pages.concat(S.igPages).find((p) => p.id === id) || {}).short || id;
// 臉書粉專（IG 的「ig:」項目另外走 IG 流程，不進臉書上傳）
const wantPages = (v) => (v.checked ? v.ed.selected().filter((p) => !isIg(p)) : []);
const isUploading = (v) => v.jobs.some((j) => j.state === 'uploading') && v.upload !== 'stopped' && v.upload !== 'error';
const anyUploading = () => S.videos.some((v) => isUploading(v) || igBusy(v) || v.thBusy);
// Threads 還沒送完或失敗：先別搬移／清除來源檔
const thHold = (v) => v.thBusy || !!v.th?.some((j) => j.state === 'failed');
const companyIgBusy = (v) => !!v.igDraft && !v.sent && igBusy(v);
let companyPreparing = false, nasPreparing = false;
function setCompanyPreparing(active) {
  companyPreparing = active;
  updateBusy();
}
function setNasPreparing(active) {
  nasPreparing = active;
  updateBusy();
}

// ===== 分頁 =====
const embedded = window.frameElement?.id === 'postVideoFrame';
const mobileLayout = (embedded ? window.parent : window).matchMedia('(max-width: 820px)');
function showTab(name) {
  if (name === 'nas' && mobileLayout.matches) name = 'new';
  for (const t of $('tabs').querySelectorAll('[data-tab]')) {
    const on = t.dataset.tab === name;
    t.classList.toggle('is-on', on);
    if (!embedded) t.setAttribute('aria-selected', String(on));
  }
  const panel = name === 'shorts' ? 'youtube' : name;
  for (const pane of ['new', 'youtube', 'nas', 'log']) $('tab-' + pane).hidden = pane !== panel;
  $('tab-youtube').setAttribute('aria-labelledby', name === 'shorts' ? 'videoTabShorts' : 'videoTabYoutube');
  $('companyYtVideos').setAttribute('aria-label', name === 'shorts' ? 'Shorts' : 'YouTube 影片');
  if (embedded) {
    const head = $('tabs').parentElement;
    const pill = $('connPill').parentElement;
    if (panel === 'youtube') $('companyYtBar').append(pill);
    else head.prepend(pill);
    head.hidden = panel === 'youtube';
    $('tabs').hidden = !['new', 'log'].includes(name);
    $('videoTabLog').hidden = name === 'log';
    $('videoTabNew').hidden = name !== 'log';
    window.frameElement.dispatchEvent(new CustomEvent('video-mode', { detail: name }));
  }
  $('foot').hidden = name !== 'new';
  if (name === 'log' && !logLoaded) loadLog();
  document.dispatchEvent(new CustomEvent('fbvideo:tab', { detail: name }));
}
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
if (!embedded) rovingTabs($('tabs'), { panelPrefix: 'tab-' });   // ←→ 換分頁、面板關聯

// ===== 啟動：權限同排程發布 =====
// 骨架收掉：ok＝能用（顯示內容），否則顯示停用卡片
initConnPill({ pill: $('connPill'), tip: $('connTip'), label: $('connLbl'), state: $('pagesState') });
// 停用頁只顯示其中一張卡片
const netDown = (e) => !e || !e.code || /^http_5/.test(e.code) || e.code === 'bad_response' || e.code === 'misconfigured';
const offOnly = (id) => { for (const b of document.querySelectorAll('#offMain .off-box')) b.hidden = b.id !== id; };
// 沒登入時：外殼（網站或外掛側邊欄）登入成功就重新整理工具，直接進可用畫面
function reloadOnLogin() {
  // 15 秒內只重新整理一次：外殼說已登入、工具自己查卻仍未登入時不會一直重整
  const again = () => { try { const k = 'tbx.loginReload', t = Number(sessionStorage.getItem(k)) || 0; if (Date.now() - t < 15000) return false; sessionStorage.setItem(k, String(Date.now())); } catch { /* 讀不到照樣重整 */ } return true; };
  try { window.parent.tbxShell?.onCompany((c) => { if (c && c.unlocked && again()) location.reload(); }); } catch { /* 單獨開啟時沒有外殼 */ }
}
const booted = (ok) => { $('bootSk').hidden = true; if (!ok) $('offMain').hidden = false; };
const ready = (async () => {
  let st;
  // 本機已有登入憑證就先同時送出 /fb/pages 與 /fb/me（同數據報表），不必等前一個回來才送下一個。
  //   判斷順序不變：仍然先看 /auth/status，再看 /fb/pages，最後 /fb/me；沒憑證（沒登入）時不多送。
  let earlyPages = null, earlyMe = null;
  try {
    if (readCompany(localStorage)) {
      earlyPages = tb.api.call('/fb/pages'); earlyPages.catch(() => {});
      earlyMe = tb.api.call('/fb/me'); earlyMe.catch(() => {});
    }
  } catch { /* 讀不到 localStorage 就走原本的順序 */ }
  // 連不上後端、沒登入：各自顯示專屬卡片，不顯示「功能停用」（免得以為被關閉）
  //   沒登入或憑證失效時後端回 401（unauthorized）會丟例外，要和連不上（沒有錯誤碼、5xx、回應格式不對）分開
  try { st = await tb.api.call('/auth/status'); } catch (e) {
    if (netDown(e)) { offOnly('netFail'); $('netFailBtn').onclick = () => location.reload(); booted(false); return; }
    st = null;
  }
  if (!st || !st.company) { offOnly('needLogin'); $('needLoginBtn').onclick = () => tb.company.login(); reloadOnLogin(); booted(false); return; }
  let pages;
  try { pages = await (earlyPages || tb.api.call('/fb/pages')); } catch (e) {
    // 自行註冊、還沒指派權限組：專屬頁面「尚未開通」（不顯示功能停用）
    if (e && e.code === 'fb_self_pending') {
      document.querySelector('#offMain .off-box:not(#selfPend)').hidden = true;
      $('selfPend').hidden = false;
      $('selfPendBtn').onclick = () => location.reload();
      booted(false); return;
    }
    if (e && e.code === 'fb_need_staff') { $('needStaff').hidden = false; $('needStaffBtn').onclick = () => tb.company.login(); booted(false); return; }
    const why = e && e.code === 'fb_forbidden' ? ((e.detail && e.detail.reason) || '') : errText(e);
    if (why) { $('offReason').textContent = '原因：' + why; $('offReason').hidden = false; }
    booted(false); return;
  }
  // 權限：影片發布用 vview（檢視）／vpost（上傳發布）；系統管理者（me.admin）＝全部；/fb/me 讀不到先放行，後端仍會擋
  let me0 = null;
  try { me0 = await (earlyMe || tb.api.call('/fb/me')); } catch { me0 = null; }
  const perms0 = me0 ? (me0.admin ? ['vview', 'vpost'] : (me0.perms || [])) : null;
  if (perms0 && !perms0.includes('vview')) {
    $('offTitle').textContent = '影片發布 沒有權限'; $('offDesc').textContent = '你的權限組沒有「檢視影片發布」，請找管理者。';
    booted(false); return;
  }
  booted(true);
  $('app').hidden = false;
  S.pages = [...pages].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  setRdPages(S.pages);
  $('pagesState').textContent = `已連線 ${S.pages.length} 個粉專`;
  S.videos.forEach((v) => v.ed.renderPages());
  // Instagram：有連結 IG 的粉專多一列「〇〇 IG」（讀不到＝沒有選項，不影響臉書）
  const igReady = loadIgPages(tb, S.pages).then(({ list, problems }) => {
    S.igPages = list;
    if (list.length) S.videos.forEach((v) => v.ed.renderPages());
    if (problems.length) $('pagesState').title = 'Instagram 無法使用：' + problems.join('；');
  });
  loadThAccounts(tb).then((list) => {
    S.thAccounts = list; setRdThreads(list);
    if (list.length) S.videos.forEach((v) => v.ed.renderPages());
  });
  tb.api.call('/fb/access').then((a) => { if (a && a.mode === 'company') for (const el of document.querySelectorAll('.test-pill')) el.hidden = true; }).catch(() => {});
  const postAccess = (me0 ? Promise.resolve(me0) : tb.api.call('/fb/me')).then((me) => {
    if (!me) return;
    const perms = me.admin ? ['vview', 'vpost'] : (me.perms || []);
    S.canPost = perms.includes('vpost');
    $('sendBtn').hidden = !S.canPost;
    const who = me.admin ? '管理員' : [me.name, me.group].filter(Boolean).join('．');
    if (who) { $('whoAmI').textContent = who; $('whoAmI').hidden = false; }
    if (me.tokenWarn && me.tokenWarn.text) { const w = $('tokWarn'); w.textContent = me.tokenWarn.text; w.classList.toggle('bad', me.tokenWarn.level === 'bad'); w.hidden = false; }
    return perms.includes('vview') && perms.includes('vpost');
  }).catch(() => {});
  const settingsReady = tb.api.call('/fb/video/settings').then((s) => {
    if (!s) return;
    S.settings = s;
    for (const v of S.videos) { v.ed.renderTags(); v.ed.renderTaiwanOption(); }
  }).catch(() => {});
  tb.api.call('/fb/presets').then((l) => { S.presets = Array.isArray(l) ? l : []; S.videos.forEach((v) => v.ed.refreshPresets()); }).catch(() => {});
  const [allowed] = await Promise.all([postAccess, igReady, settingsReady]);
  return allowed === true;
})();

export async function companyDestinations() {
  if (!await ready) throw new Error('請使用開通「影片發布」上傳權限的公司帳號。');
  return S.pages.concat(S.igPages).map(({ id, short, ig }) => ({ id, short, ig: !!ig }));
}

// ===== RD 開關 =====
try { $('rdOn').checked = localStorage.getItem(RD_KEY) === '1'; } catch { /* 無痕等 */ }
$('rdOn').addEventListener('change', () => { try { localStorage.setItem(RD_KEY, $('rdOn').checked ? '1' : '0'); } catch { /* 忽略 */ } syncRd(); });
function syncRd() { for (const v of S.videos) v.ed.el.querySelector('.rd-slug-l').hidden = !$('rdOn').checked; }

// ===== 加影片 =====
$('pickBtn').addEventListener('click', () => $('fileIn').click());
$('fileIn').addEventListener('change', () => { addFiles([...$('fileIn').files]); $('fileIn').value = ''; });
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });

function fileProblem(f) {
  if (!/\.(mp4|mov)$/i.test(f.name) && !/^video\/(mp4|quicktime)$/.test(f.type)) return '只收 mp4／mov';
  if (f.size > MAX_SIZE) return '超過 10GB';
  return '';
}

function addVideo(f, { title = '', duration = NaN, dispose = null, selectOnAdd = true, fromChannel = false } = {}) {
  const v = { id: newId(), file: f, url: URL.createObjectURL(f), name: f.name, size: f.size, width: 0, height: 0, duration, thumb: '',
    sourceTitle: title, dispose, fromChannel, kind: autoKind(f.name, 0, 0), kindManual: false, checked: true, uploadId: newId(),
    upload: 'idle', jobs: [], sent: false, rdDone: false, err: '' };
  v.ed = createEditor(v, edCtx);
  v.ed.renderPages();
  $('editors').append(v.ed.el);
  v.fxIn = true;
  S.videos.push(v);
  v.metaP = readMeta(v);
  // 官方規格檢查（moov 位置、edit list、編碼）：只讀檔頭，結果顯示成提醒，不擋上傳
  analyzeMp4(f).then(({ problems }) => { v.igProblems = problems; v.ed.setIgHint(problems); }).catch(() => {});
  v.metaP.finally(() => { v.metaDone = true; renderQueue(); });
  v.ed.kindInfo(); v.ed.renderUpload();
  if (selectOnAdd || !S.cur) select(v);
  else v.ed.el.hidden = true;
  return v;
}

// 檔案進列表前的最後一關（不論從哪裡來：手動、YouTube、NAS）：容器不合 Instagram 規格就在瀏覽器內修好，改不了回原檔
async function repairContainer(file) {
  const { file: fixed, actions } = await fixMp4(file);
  return { file: fixed || file, formatted: fixed ? actions : [] };
}

async function addFiles(files) {
  const bad = [];
  const ready = [];
  for (const picked of files) {
    const problem = fileProblem(picked);
    if (problem) { bad.push(picked.name + '（' + problem + '）'); continue; }
    // Instagram 不收「moov 在檔尾／有 edit list」的 MP4：在瀏覽器內只重寫檔頭整理好，影片本體不重新編碼
    const { file: repaired, actions } = await fixMp4(picked);
    ready.push({ file: repaired || picked, formatted: repaired ? actions : [] });
  }
  for (const { file, formatted } of ready) addVideo(file).formatted = formatted;   // 全部整理完才一次加入，列表不會邊加邊重繪
  if (bad.length) toast('沒有加入：' + bad.join('、'));
  syncRd();
  renderQueue();
}

export async function addCompanyVideo({ file, title, duration, destinations = [], dispose, ticket = '', cover = null, formatted = [] }) {
  if (!(file instanceof File) || !file.size) throw new Error('下載檔案是空的。');
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const allowed = new Set((await companyDestinations()).map((p) => p.id));
  if (!Array.isArray(destinations) || destinations.some((id) => !allowed.has(id))) {
    throw new Error('所選平台已無法使用，請重新勾選。');
  }
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  const sourceTitle = titleFromSource(raw, S.settings) || raw;   // 依管理頁「檔名與標籤」後綴去尾巴（例：｜TVBS新聞 @TVBSNEWS01）
  const repaired = await repairContainer(file);
  file = repaired.file;
  const v = addVideo(file, { title: sourceTitle, duration: Number.isFinite(duration) ? duration : NaN, dispose, selectOnAdd: false, fromChannel: true });
  v.formatted = [...formatted, ...repaired.formatted];
  v.igDraft = { ref: newId(), caption: v.ed.descriptionText(), jobs: [] };
  if (ticket) v.ytTicket = ticket;   // 上傳完成後用它清掉助手下載的影片與封面
  if (cover?.blob && cover.url) { v.cover = cover; v.ed.renderCover(); }   // YouTube 原圖封面先帶入，可在編輯區更換
  const pages = [...new Set(destinations)].map((page) => ({ page, cross: [] }));
  v.ed.setPages(pages);
  prepareCompanyIg(v, pages.filter(({ page }) => isIg(page)).map(({ page }) => page));
  syncRd();
  renderQueue();
  void sync();
  return v;
}

// NAS 資料夾來的影片：和手動加影片一樣進列表；同名 txt 的內容各自填進那支影片的授權欄
export async function addNasVideo({ file, license = '', licenseFile = '', ticket = '', dispose = null, formatted = [] }) {
  if (!(file instanceof File) || !file.size) throw new Error('NAS 影片是空的。');
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const repaired = await repairContainer(file);
  const v = addVideo(repaired.file, { dispose, selectOnAdd: false });
  v.formatted = [...formatted, ...repaired.formatted];
  if (ticket) v.nasTicket = ticket;
  if (license) v.ed.setLicenseNote(license, licenseFile || '同名 txt');
  syncRd();
  renderQueue();
  return v;
}

// 長寬、長度、縮圖：用不放進畫面的 <video> 讀；讀到後重判類型（沒手動改過、還沒開始上傳時）
// 回傳 Promise：讀到（或讀不到、逾時 4 秒）才 resolve；開始上傳前要等它，類型才不會在上傳後才被改判
function readMeta(v) {
  const pv = document.createElement('video');
  pv.muted = true; pv.preload = 'metadata'; pv.playsInline = true; pv.src = v.url;
  const settled = new Promise((res) => { pv.addEventListener('loadedmetadata', res, { once: true }); pv.addEventListener('error', res, { once: true }); setTimeout(res, 4000); });
  pv.addEventListener('loadedmetadata', () => {
    v.width = pv.videoWidth; v.height = pv.videoHeight; v.duration = pv.duration;
    const k = autoKind(v.name, v.width, v.height);
    if (!v.kindManual && k !== v.kind && !v.jobs.length) v.kind = k;
    v.ed.setMeta(); v.ed.kindInfo(); renderQueue();
    try { pv.currentTime = Math.min(1, (pv.duration || 0) / 3); } catch { /* 不能跳就用第一格 */ }
  }, { once: true });
  pv.addEventListener('seeked', () => {
    try {
      const w = 224, h = Math.max(1, Math.round((w * (pv.videoHeight || 9)) / (pv.videoWidth || 16)));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(pv, 0, 0, w, h);
      v.thumb = c.toDataURL('image/jpeg', 0.7);
    } catch { v.thumb = ''; }
    pv.removeAttribute('src'); pv.load();
    renderQueue();
  }, { once: true });
  return settled;
}

const edCtx = {
  loadWarnings: () => tb.api.call('/fb/warnings'),
  settings: () => S.settings,
  presets: () => S.presets,
  pages: () => S.pages.concat(S.igPages),
  thAccounts: () => S.thAccounts,
  pageName,
  toast,
  changed: () => { renderQueue(); if (S.cur) S.cur.ed.renderUpload(); if (S.cur?.sent) updateFoot(); },
  isCurrent: (v) => S.cur === v,
  indexOf: (v) => S.videos.indexOf(v),
  async pickCover(v) {
    if (v.sent) return;
    const r = await pickCover(v);
    if (r === null) return;
    if (v.cover) URL.revokeObjectURL(v.cover.url);
    v.cover = r === 'auto' ? null : r;
    v.ed.renderCover(); renderQueue();
    fx.flash(v.ed.el.querySelector('.cover-img'));
  },
  // 手動上傳的封面圖
  setCover(v, c) {
    if (v.sent) return;
    if (v.cover) URL.revokeObjectURL(v.cover.url);
    v.cover = c;
    v.ed.renderCover(); renderQueue();
    fx.flash(v.ed.el.querySelector('.cover-img'));
  },
  toast,
  // 切換類型：上傳中擋；已開始上傳（還沒送出）就停掉舊的、用新類型重傳
  setKind(v, k) {
    if (v.sent) return false;
    if (v.dropping) { toast('正在取消粉專，請稍後再切換類型。'); return false; }
    if (v.starting || isUploading(v)) { toast('影片上傳中，等上傳完成才能切換類型（或先按「停止上傳」）'); return false; }
    v.kind = k; v.kindManual = true;
    restartUpload(v, true);
    v.ed.kindInfo(); renderQueue();
    return true;
  },
  canChangePages(v) {
    return !sending && !v.removing;   // 送出後仍可勾「還沒送過」的社群（已送出的由編輯區鎖住）
  },
  async pagesChanged(v, page, on) {
    if (!on && !await dropPage(v, page)) v.ed.restorePage(page);
    void sync();
  },
  applyAll(v) {
    if (sending) return false;
    const list = v.ed.getPages();
    const collab = v.ed.getIgCollab();
    const want = new Set(list.map((x) => x.page));
    const skipped = [];
    for (const o of S.videos) {
      if (o === v || o.sent) continue;
      const removing = o.ed.selected().filter((p) => !want.has(p));
      if (o.dropping || o.ed.cancelPending() || (removing.length && (o.starting || isUploading(o) || companyIgBusy(o)))) {
        skipped.push(o.ed.titleText() || o.name);
        continue;
      }
      o.ed.setPages(list, collab);
      if (removing.length) void Promise.all(removing.map(async (page) => {
        if (!await dropPage(o, page)) o.ed.restorePage(page);
      })).then(sync);
    }
    toast(skipped.length ? `已套用；上傳中沒套用：${skipped.join('、')}` : '已套用發布方式到全部影片');
    sync();
  },
  restart: (v) => restartUpload(v, false),
  canRestart: (v) => !v.starting && !v.dropping && (v.upload === 'error' || v.upload === 'stopped' || v.jobs.some((j) => j.state === 'failed' && !j.needsTime)),
  retime: (v, page, at) => retimeVideo(v, page, at),
  retryIg: (v) => retryIgFor(v),
  igRetryable: (v) => v.sent ? igRetryable(v) : retryableDrafts(v).length > 0,
  footChanged: () => renderFoot()
};
// 取消的粉專先離開選取清單，Facebook 在目前的分段結束後取消它的工作階段。
async function dropPage(v, page) {
  if (!v.sent && isIg(page)) {
    const j = v.igDraft?.jobs.find((job) => job.page === page && job.state !== 'canceled');
    if (j) {
      const done = discardIgDraft(tb, v.igDraft, j);
      drawIg(v);
      await done;
    }
    return true;
  }
  if (v.sent && !v.jobs.some((j) => j.page === page && !j.sent)) return true;   // 補送出前取消勾選：沒開過工作階段就不用收
  const before = v.dropping || Promise.all([v.starting, v.pumpTask]);
  const drop = before.then(async () => {
    if (!v.jobs.some((j) => j.page === page && ['uploaded', 'uploading'].includes(j.state))) return true;
    const r = await tb.api.call('/fb/video/drop', { method: 'POST', body: { uploadId: v.uploadId, page } });
    v.next = r.next;
    apply(v, r);
    if (r.jobs.some((j) => j.page === page && ['uploaded', 'uploading'].includes(j.state))) throw new Error('工作階段仍在使用中');
    return true;
  }).catch((error) => {
    problem(`${pageName(page)}取消失敗：${errText(error)}`);
    return false;
  });
  v.dropping = drop;
  updateFoot();
  try { return await drop; } finally {
    if (v.dropping === drop) {
      v.dropping = null;
      v.ed.renderUpload();
      pump();
    }
  }
}
const publishVideo = (body, taiwanOnly) => tb.api.call(taiwanOnly ? '/fb/video/publish/tw' : '/fb/video/publish', { method: 'POST', body, timeout: 600000 });
// 傳完才發現排程時間太近：改時間後直接發布；RD 照新時間寫
async function retimeVideo(v, page, at) {
  try {
    const r = await tb.api.call('/fb/video/retime', { method: 'POST', body: { uploadId: v.uploadId, page, at }, timeout: 600000 });
    for (const x of v.sentBody?.pages || []) if (x.page === page) { x.at = at; delete x.q2359; }
    v.rdDone = false;
    apply(v, r); poll();
    return true;
  } catch (e) { toast('改時間沒有成功：' + errText(e)); return false; }
}
// 已送出的影片沿用工作 ID，只有失敗或停止的粉專會重開工作階段。
async function restartUpload(v, quiet) {
  // 上傳中斷（斷網、逾時）的：伺服器那邊還在，問到哪裡就從哪裡接著傳
  if (v.sent || (!quiet && v.jobs.length && (v.igDraft || v.upload === 'error'))) {
    try {
      let r = await tb.api.call('/fb/video/status?u=' + v.uploadId, { timeout: 90000 });
      const wanted = new Set(wantPages(v));
      const pages = r.jobs.filter((j) => (v.sent || wanted.has(j.page)) && ['failed', 'stopped'].includes(j.state) && !j.needsTime).map((j) => j.page);
      if (pages.length) {
        r = await tb.api.call('/fb/video/retry', { method: 'POST', body: { uploadId: v.uploadId, name: v.name, size: v.size, kind: routeOf(v.kind, v.duration), pages }, timeout: 600000 });
        if (v.sent) v.rdDone = false;
      }
      const pending = new Set(r.jobs.filter((j) => !j.sent && ['uploading', 'uploaded'].includes(j.state)).map((j) => j.page));
      const unsent = (v.sentBody?.pages || []).filter((x) => pending.has(x.page));
      if (unsent.length) r = await publishVideo({ ...v.sentBody, pages: unsent }, v.sentTaiwanOnly);
      v.upload = 'idle'; v.err = ''; v.stopReq = false; v.next = r.next;
      apply(v, r); pump(); poll();
      if (!v.sent) await sync();   // 上次沒開成工作階段的粉專也一併補開
    } catch (e) { v.upload = 'error'; v.errorAt = Date.now(); v.err = errText(e); v.ed.renderUpload(); renderQueue(); }
    return;
  }
  if (v.jobs.length) { try { await tb.api.call('/fb/video/stop', { method: 'POST', body: { uploadId: v.uploadId } }); } catch { /* 沒 finish 就不會發布 */ } }
  v.uploadId = newId(); v.jobs = []; v.upload = 'idle'; v.err = ''; v.stopReq = false; v.next = null;
  v.ed.renderUpload(); renderQueue();
  if (!quiet) toast('重新上傳：' + (v.ed.titleText() || v.name));
  await sync();
}

// ===== 左欄影片列表 =====
function select(v) {
  S.cur = v;
  for (const x of S.videos) x.ed.el.hidden = x !== v;
  renderQueue();
  if (v) { v.ed.renderUpload(); v.ed.openPicker(); }
  renderFoot();
}
// 底部只放總進度一行：「上傳中 42%・已上傳 1／3 支」；各粉專細節在每支影片自己的編輯區
function renderFoot() {
  const list = S.videos.filter((v) => (v.checked || v.sent) && visibleUploadJobs(v).length);
  const fill = $('stFill'), text = $('stText');
  let total = 0, done = 0, ok = 0, bad = 0;
  for (const v of list) {
    const jobs = visibleUploadJobs(v);
    const live = jobs.filter((j) => !['failed', 'unknown', 'stopped'].includes(j.state));
    total += v.size;
    done += live.length ? Math.min(...live.map((j) => (j.state === 'uploading' ? j.uploaded : j.size))) : 0;
    if (v.upload === 'error' || v.upload === 'stopped' || live.length < jobs.length) bad++;
    else if (!jobs.some((j) => j.state === 'uploading' || j.state === 'verifying')) ok++;
  }
  const pct = total ? Math.floor((done / total) * 100) : 0;
  const up = S.videos.filter((v) => isUploading(v) || companyIgBusy(v)).length;
  let msg = '';
  if (up && list.every((v) => !visibleUploadJobs(v).some((j) => j.state === 'uploading'))) msg = '等待 Instagram 確認';
  else if (up) msg = `上傳中 ${pct}%・已上傳 ${ok}／${list.length} 支`;
  else if (list.length) msg = ok === list.length ? `上傳完成 ${ok}／${list.length} 支` : `已上傳 ${ok}／${list.length} 支`;
  if (bad) msg += `・${bad} 支失敗或停止（看左側列表）`;
  fill.style.width = (list.length ? pct : 0) + '%';
  const track = $('stTrack');
  if (track) { track.setAttribute('aria-valuenow', String(list.length ? pct : 0)); track.setAttribute('aria-valuetext', msg || '沒有上傳中的影片'); }
  text.textContent = msg; text.title = msg;
  text.classList.toggle('bad', !!bad);
}
// 封面：先傳到後端暫存（發布成功後由後端換到各粉專的影片）；失敗不擋送出
// igOnly：只發 Instagram 的影片臉書那邊沒有上傳紀錄，/fb/video/cover 會回「找不到」；改存到 IG 自己的封面路徑（同一個暫存鍵，建立 IG 容器時讀）
async function sendCover(v, { igOnly = false, ref = v.uploadId } = {}) {
  if (!v.cover) return;
  try { await tb.api.call((igOnly ? '/fb/ig/cover?u=' : '/fb/video/cover?u=') + ref, { method: 'POST', body: v.cover.blob, binary: true }); }
  catch (e) { problem(`「${v.ed.titleText()}」封面沒有送出（${errText(e)}），會用${igOnly ? ' Instagram ' : '臉書'}自動封面`); }
}
// 下載／讀取中的影片（YouTube 下載、網新影讀取）：還沒有檔案，先用占位列顯示在影片排序裡，和手動加的影片同一個列表；
// 檔案好了由 addCompanyVideo／addNasVideo 換成真的影片列（預覽圖等讀完再自動產生）。進度更新只改那一列，不整份重畫。
const pendingRows = new Map();   // id → { info, li, name, sub, fill }
function setPendingVideo(id, info) {
  const row = pendingRows.get(id);
  if (!info) { if (row) { pendingRows.delete(id); renderQueue(); } return; }
  if (row && row.li.isConnected && !!row.info.failed === !!info.failed) {
    row.info = info; paintPending(row); return;
  }
  pendingRows.set(id, { info, li: null });
  renderQueue();
}
function paintPending(row) {
  const { info } = row;
  row.name.textContent = info.title;
  row.sub.textContent = info.label || '';
  row.sub.dataset.error = String(!!info.failed);
  const pct = info.progress && info.progress.max > 0 ? Math.min(100, Math.round(info.progress.value / info.progress.max * 100)) : null;
  row.bar.hidden = info.failed || pct === null && !info.waiting;
  row.bar.classList.toggle('indeterminate', pct === null);
  row.fill.style.width = pct === null ? '' : pct + '%';
  row.bar.setAttribute('aria-valuenow', pct === null ? '' : String(pct));
}
function pendingItem(id, row) {
  const { info } = row;
  const li = document.createElement('li'); li.className = 'vq-item vq-pending';
  const pick = document.createElement('span'); pick.className = 'vq-pick';
  const th = document.createElement('span'); th.className = 'vq-thumb fx-sk';
  const tx = document.createElement('span'); tx.className = 'vq-text';
  const name = document.createElement('span'); name.className = 'vq-name';
  const sub = document.createElement('span'); sub.className = 'vq-file vq-pending-note'; sub.setAttribute('role', 'status');
  const bar = document.createElement('span'); bar.className = 'vq-bar'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', info.title + ' 進度');
  const fill = document.createElement('i'); bar.append(fill);
  tx.append(name, sub, bar); pick.append(th, tx);
  li.append(pick);
  if (info.failed) {
    const side = document.createElement('span'); side.className = 'vq-side';
    if (info.retry) { const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'vq-rm'; retry.textContent = '重試'; retry.addEventListener('click', () => info.retry()); side.append(retry); }
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'vq-rm'; rm.textContent = '移除'; rm.setAttribute('aria-label', '移除 ' + info.title);
    rm.addEventListener('click', () => { pendingRows.delete(id); renderQueue(); info.dismiss?.(); });
    side.append(rm); li.append(side);
  }
  Object.assign(row, { li, name, sub, bar, fill });
  paintPending(row);
  return li;
}
function renderQueue() {
  S.videos.forEach(afterUpload);   // Instagram 結束不經 apply，這裡補檢查（有旗標，每支只搬一次）
  const list = $('vqList'); list.textContent = '';
  $('emptyHint').hidden = !!S.videos.length;
  S.videos.forEach((v, i) => {
    if (v.removing && v.li && v.li.classList.contains('fx-gone')) { list.append(v.li); return; }   // 收合中：沿用正在收合的那一列，不重畫成完整高度
    const li = document.createElement('li'); li.className = 'vq-item' + (v === S.cur ? ' is-cur' : '') + (v.fxIn ? ' fx-enter' : '');
    v.fxIn = false; v.li = li;
    if (v.formatted?.length) li.dataset.formatted = v.formatted.join('、');   // IG 格式整理不寫在列表上，只留紀錄供查問題
    const pick = document.createElement('button'); pick.type = 'button'; pick.className = 'vq-pick';
    pick.setAttribute('aria-current', String(v === S.cur));
    const th = document.createElement('span'); th.className = 'vq-thumb' + (v.height > v.width ? ' tall' : '');
    const src = v.cover ? v.cover.url : v.thumb;
    if (src) { const img = document.createElement('img'); img.src = src; img.alt = ''; th.append(img); }
    else if (!v.metaDone) th.classList.add('fx-sk');
    if (Number.isFinite(v.duration)) { const d = document.createElement('span'); d.className = 'vq-dur'; d.textContent = durText(v.duration); th.append(d); }
    const tx = document.createElement('span'); tx.className = 'vq-text';
    const nm = document.createElement('span'); nm.className = 'vq-name'; nm.textContent = v.ed.titleText() || v.name;
    const meta = document.createElement('span'); meta.className = 'vq-meta';
    const badge = document.createElement('span'); badge.className = 'badge' + (v.kind === 'reel' ? ' reel' : ''); badge.textContent = v.kind === 'reel' ? 'Reels' : '橫式';
    meta.append(badge, document.createTextNode(queueState(v)));
    const file = document.createElement('span'); file.className = 'vq-file';
    file.textContent = [v.name, sizeText(v.size), v.width ? `${v.width}×${v.height}` : ''].filter(Boolean).join('．');
    tx.append(nm, file, meta);
    const errs = visibleUploadJobs(v).filter((j) => ['failed', 'unknown'].includes(j.state)).map((j) => `${pageName(j.page)}：${j.error || STATE_TEXT[j.state]}`);
    if (v.upload === 'error' && v.err) errs.unshift(v.err);
    if (errs.length) { const er = document.createElement('span'); er.className = 'vq-err'; er.textContent = errs[0] + (errs.length > 1 ? `（另 ${errs.length - 1} 項）` : ''); er.title = errs.join('\n'); tx.append(er); }
    const pct = uploadPct(v);
    if (pct !== null) { const bar = document.createElement('span'); bar.className = 'vq-bar'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', `${v.name} 上傳進度`); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(pct)); const f = document.createElement('i'); f.style.width = pct + '%'; bar.append(f); tx.append(bar); }
    pick.append(th, tx);
    pick.addEventListener('click', () => select(v));
    const side = document.createElement('span'); side.className = 'vq-side';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = v.checked; cb.disabled = v.sent; cb.setAttribute('aria-label', `送出第 ${i + 1} 支：${v.name}`);
    cb.addEventListener('change', () => {
      if (!cb.checked && (v.starting || isUploading(v) || companyIgBusy(v))) { cb.checked = true; toast('影片上傳中，等上傳完成才能取消勾選（或先按「停止上傳」）'); return; }
      v.checked = cb.checked; v.ed.renderUpload(); renderQueue(); sync();
    });
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'vq-rm'; rm.textContent = '移除'; rm.setAttribute('aria-label', '移除 ' + v.name);
    rm.addEventListener('click', () => removeVideo(v));
    side.append(cb, rm);
    li.append(pick, side);
    list.append(li);
  });
  for (const [id, row] of pendingRows) list.append(pendingItem(id, row));
  $('emptyHint').hidden = !!S.videos.length || pendingRows.size > 0;
  $('clearBtn').disabled = !S.videos.length;
  $('vqSum').textContent = `影片 ${S.videos.length} 支` + (S.videos.length ? `（勾選 ${S.videos.filter((v) => v.checked).length}）` : '') + (pendingRows.size ? `．讀取中 ${pendingRows.size} 支` : '');
  updateFoot();
}
const visibleUploadJobs = (v) => v.jobs.concat(v.igDraft && !v.sent ? igJobs(v) : []).filter((j) => j.state !== 'canceled');
function uploadPct(v) {
  const jobs = visibleUploadJobs(v);
  if (!jobs.length) return null;
  return Math.floor((Math.min(...jobs.map((j) => (j.state === 'uploading' ? j.uploaded : j.size))) / Math.max(1, v.size)) * 100);
}
function queueState(v) {
  if (!v.checked && !v.sent) return '未勾選';
  if (v.upload === 'stopped') return '已停止';
  if (v.upload === 'error') return '上傳失敗';
  if (v.sent) return [...new Set(v.jobs.filter((j) => j.sent).map((j) => STATE_TEXT[j.state] || j.state))].join('／') || '已送出';
  if (!isUploading(v) && igJobs(v).some((j) => j.state === 'verifying')) return '等待 IG 確認';
  if (isUploading(v) || companyIgBusy(v)) return `上傳中 ${uploadPct(v)}%`;
  if (visibleUploadJobs(v).some((j) => j.state === 'uploaded')) return '已上傳';
  return v.ed.selected().length || v.ed.thSelected().length ? '' : '未選粉專';   // 含 Instagram（只發 IG 也算選了）
}
// 清除列表：有「已傳（已按送出＝已排程／發布）」又有「未傳」時，只問要不要清已傳的，未傳的留著；只有一種就整批清。
//   上傳中、取消粉專中、移除中的影片不動（同單支「移除」的限制）；一支一支清，避免同時改選取的影片
const clearable = (v) => !v.removing && !v.dropping && !v.starting && !isUploading(v) && !igBusy(v) && !v.thBusy;
async function clearList() {
  if (!S.videos.length) return;
  const sent = S.videos.filter((v) => v.sent), unsent = S.videos.filter((v) => !v.sent);
  let target, ok;
  if (sent.length && unsent.length) {
    target = sent;
    ok = await confirmBox('清除已傳的影片？', `列表有 ${sent.length} 支已傳（已排程／發布）、${unsent.length} 支還沒傳。只清除已傳的 ${sent.length} 支，沒傳的會留著。`, '清除已傳', { danger: true });
  } else if (sent.length) {
    target = sent;
    ok = await confirmBox('清除列表？', `會清除 ${sent.length} 支已傳（已排程／發布）的影片，不影響已發出的貼文。`, '清除列表', { danger: true });
  } else {
    target = unsent;
    ok = await confirmBox('清除列表？', `會移除 ${unsent.length} 支還沒傳的影片，未送出的內容不會發布，也不能復原。`, '全部清除', { danger: true });
  }
  if (!ok) return;
  const list = target.filter(clearable);
  const btn = $('clearBtn'); btn.disabled = true;
  for (const v of list) if (S.videos.includes(v)) await removeVideo(v);
  const skipped = target.length - list.length;
  if (skipped) toast(`有 ${skipped} 支正在上傳或處理中，沒有清除；等完成或先按「停止上傳」後再清。`);
  btn.disabled = !S.videos.length;
}
$('clearBtn').addEventListener('click', clearList);
async function removeVideo(v) {
  if (v.dropping) { toast('正在取消粉專，請稍後再移除影片。'); return; }
  if (v.starting || isUploading(v) || igBusy(v) || v.thBusy) { if (v.li) fx.shake(v.li); toast('影片上傳中，等上傳完成才能移除（或先按「停止上傳」）'); return; }
  if (v.removing) return;
  v.removing = true;
  if (v.li) { const rm = v.li.querySelector('.vq-rm'); if (rm) { rm.disabled = true; rm.textContent = '移除中'; } }
  if (v.jobs.length && !v.sent) { try { await tb.api.call('/fb/video/stop', { method: 'POST', body: { uploadId: v.uploadId } }); } catch { /* 沒送出就不會發布 */ } }
  if (v.igDraft && !v.sent) await Promise.all(v.igDraft.jobs.map((j) => discardIgDraft(tb, v.igDraft, j)));
  await fx.collapse(v.li);   // 那一列收合後才拿掉
  const i = S.videos.indexOf(v);
  S.videos.splice(i, 1);
  v.ed.el.remove();
  URL.revokeObjectURL(v.url);
  if (v.cover) URL.revokeObjectURL(v.cover.url);
  if (v.dispose) void Promise.resolve().then(v.dispose).catch(() => {});
  dropDownloadRow(v).catch(() => {});   // 移不掉就留在下載清單，不影響這裡
  if (S.cur === v) S.cur = null;
  if (!S.cur && S.videos.length) select(S.videos[Math.min(i, S.videos.length - 1)]);
  if (!S.videos.length) renderFoot();
  renderQueue();
  updateBusy();
}

// ===== 上傳 =====
function apply(v, r) {
  if (!r || !Array.isArray(r.jobs)) return r;
  v.jobs = r.jobs;
  if (r.next?.direct) v.directId = v.uploadId;
  drawDirect(v);
  // 平行上傳：傳完後臉書拒絕抓檔，後端改回分段上傳（送出或查狀態的回應才帶回下一段）→ 接著傳
  if (r.next && v.directId === v.uploadId && !v.pumping && !v.stopReq) { v.next = r.next; pump(); }
  v.ed.renderUpload();
  renderQueue();
  updateBusy();
  if (v.sent) { maybeRd(v); afterUpload(v); }
  return r;
}
// NAS 來的影片：確定上傳完成後，把影片與同名 txt 搬進同一個 TO社群 資料夾裡的「已傳」。失敗只提示，不影響發布，也不重試（避免重複搬）
let nasApi = null;
// 上傳確定完成後的收尾：NAS 影片搬到「已傳」，YouTube 下載的影片清掉助手那份的影片與封面（各自一支只做一次）
function afterUpload(v) { maybeArchiveNas(v); maybeCleanupDownload(v); }
function maybeCleanupDownload(v) {
  if (!v.ytTicket || v.ytCleaned) return;
  if (!uploadConfirmed(v, igJobs(v)) || isUploading(v) || igBusy(v) || thHold(v)) return;
  v.ytCleaned = 'running';
  const name = v.ed.titleText() || v.name;
  v.ytCleanup = tb.ext.call('ytdl.company_cleanup', { ticket: v.ytTicket }, { timeout: 35000 }).then((r) => {
    v.ytCleaned = 'done';
    toast(`已清掉助手下載的「${name}」影片${r?.removed?.length > 1 ? '與封面' : ''}`, null, 6000);
  }).catch((e) => {
    v.ytCleaned = 'failed';
    problem(`「${name}」已上傳，但沒有清掉助手下載的檔案：${e?.message || '請到下載資料夾手動刪除'}`);
  });
}
// 從列表清掉已傳的影片時，外掛下載清單那一列也一起移除。只移「下載檔已經清掉」的；沒清成的留著讓人找得到檔案
async function dropDownloadRow(v) {
  if (!v.ytTicket || !v.sent) return;
  await v.ytCleanup;
  if (v.ytCleaned !== 'done') return;
  const { state } = await tb.ext.call('ytdl.queue_get', undefined, { timeout: 5000 });
  const row = state?.items?.find((item) => item.fileTicket === v.ytTicket);
  if (row) await tb.ext.call('ytdl.queue_remove', { uid: row.uid }, { timeout: 5000 });
}
function maybeArchiveNas(v) {
  if (!nasApi || !v.nasTicket || v.nasArchived || !nasApi.archiveEnabled()) return;
  if (!uploadConfirmed(v, igJobs(v)) || isUploading(v) || igBusy(v) || thHold(v)) return;
  v.nasArchived = 'running';
  const name = v.ed.titleText() || v.name;
  nasApi.archive(v.nasTicket).then((r) => {
    v.nasArchived = 'done';
    toast(`已把「${name}」${r?.moved?.length > 1 ? '和文字檔' : ''}移到「${r?.to || '已傳'}」`, null, 6000);
  }).catch((e) => {
    v.nasArchived = 'failed';
    problem(`「${name}」已上傳，但沒有移到「已傳」：${nasMessage(e)}`);
  });
}
// 開工作階段（便宜，全部影片一起）；分段上傳一次一支
function ensureStarted(v) {
  if (v.starting) return v.starting.then(() => ensureStarted(v));
  const needed = () => wantPages(v).filter((p) => !v.jobs.some((j) => j.page === p && !['stopped', 'failed', 'canceled'].includes(j.state)));
  if (!needed().length || v.stopReq || v.upload === 'stopped' || v.upload === 'error' || v.sent || v.dropping || v.removing) return;
  v.starting = Promise.resolve().then(start);
  updateBusy();
  return v.starting;

  async function start() {
    try {
      if (v.metaP) { await v.metaP; v.metaP = null; }
      const pages = needed();
      if (v.stopReq || !pages.length) return;
      const uploadId = v.uploadId;
      const r = await tb.api.call('/fb/video/start', { method: 'POST', body: { uploadId, name: v.name, size: v.size, kind: routeOf(v.kind, v.duration), pages, direct: true }, timeout: 180000 });
      if (v.stopReq) {
        const stopped = await tb.api.call('/fb/video/stop', { method: 'POST', body: { uploadId } });
        apply(v, stopped);
        return;
      }
      apply(v, r);
      v.next = r.next;
    } catch (e) {
      if (v.stopReq) return;
      v.upload = 'error'; v.errorAt = Date.now(); v.err = errText(e); v.ed.renderUpload(); renderQueue();
    } finally {
      v.starting = null;
      if (v.stopReq) { v.ed.renderUpload(); renderQueue(); updateBusy(); }
    }
  }
}
// 一次上傳 PARALLEL 支影片（2026-11-27 改 1：兩支長影片同時傳容易失敗）；每支一段一段傳（臉書要依 offset 順序）
// 單段遇到連線／HTTP 錯誤自動重試 CHUNK_RETRY 次（間隔 2、4 秒）；後端回的粉專失敗不在這裡重試（後端已試過）
const PARALLEL = 1, CHUNK_RETRY = 2;
let pumpers = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 已要求停止的不再撿（停止請求還在路上時，最後一段剛好傳完會帶回 next；不擋會在 pump 裡無限撿起又立刻結束，整頁卡死）
const pumpable = (x) => x.next && !x.pumping && !x.dropping && !x.stopReq && x.upload !== 'stopped' && x.upload !== 'error' && isUploading(x);
// 計時：v.timing 跟著 uploadId（重新上傳＝新的計時）；只算成功的那次請求，重試次數另計
async function sendChunk(v, id, start, end) {
  // 回應遺失後重送同一段，仍使用第一次送出時的共用條件。
  if (v.chunkScope?.id !== id || v.chunkScope.start !== start) {
    v.chunkScope = { id, start, shared: !v.igDraft && v.ed.selected().some(isIg) };
  }
  const shared = v.chunkScope.shared ? '&sharedIg=1' : '&sharedIg=0';
  for (let i = 0; ; i++) {
    const t0 = performance.now();
    try {
      // 這支可能發 Instagram（有 IG 帳號可選、符合 Reels 限制）：請後端順便存一份（keep=1），IG 之後從伺服器取片，不用再傳一次
      //   不等勾 IG：上傳在勾臉書粉專時就開始，晚勾 IG 前面的段就沒存到；沒發 IG 的暫存 1 天內自動清
      // 2026-12-05 暫停：帶 keep 的分段在正式環境 Failed to fetch（推論：關掉串流＋存 R2 超出 Worker 資源），先回原本做法，IG 由瀏覽器分段
      const keep = KEEP_ON && S.igPages.length && !igWhy(v) ? '&keep=1' : '';
      const r = await tb.api.call(`/fb/video/chunk?u=${id}&start=${start}${keep}${shared}`, { method: 'POST', body: v.file.slice(start, end), binary: true, timeout: chunkTimeout(end - start, end >= v.size) });
      if (r?.ms?.fbOnly && id === v.uploadId) v.fbOnlyId = id;
      if (v.timing && v.timing.id === id) addChunk(v.timing, { bytes: end - start, total: performance.now() - t0, ms: r && r.ms, retries: i });
      return r;
    }
    catch (e) {
      // 權限／驗證類錯誤重試也沒用
      if (i >= CHUNK_RETRY || id !== v.uploadId || v.stopReq || (e && ['unauthorized', 'forbidden', 'bad_request', 'not_found', 'too_large', 'unsupported'].includes(e.code))) throw e;
      await sleep(2000 * (i + 1));
    }
  }
}
// 平行上傳（實驗，後端開了才會回 next.direct）：影片分段同時傳到伺服器暫存，全部到齊後臉書自己抓
const DIRECT_PARALLEL = 4;
// 進度：伺服器在全部到齊前只回 0，用本機已傳的量顯示
function drawDirect(v) {
  const st = v.directState;
  if (!st || st.id !== v.uploadId) return;
  for (const j of v.jobs) if (j.state === 'uploading' && v.next?.direct) j.uploaded = st.bytes;
}
async function sendDirect(v, id, part) {
  if (v.directState?.id !== id) v.directState = { id, done: new Set(), bytes: 0 };
  const st = v.directState, todo = [];
  for (let s = 0; s < v.size; s += part) if (!st.done.has(s)) todo.push(s);
  const halted = () => v.stopReq || v.dropping || id !== v.uploadId;
  let failed = null;
  const worker = async () => {
    while (todo.length && !failed && !halted()) {
      const start = todo.shift(), end = Math.min(start + part, v.size);
      for (let i = 0; ; i++) {
        const t0 = performance.now();
        try {
          await tb.api.call(`/fb/video/direct/part?u=${id}&start=${start}`, { method: 'POST', body: v.file.slice(start, end), binary: true, timeout: chunkTimeout(end - start, false) });
          st.done.add(start); st.bytes += end - start;
          if (v.timing?.id === id) addChunk(v.timing, { bytes: end - start, total: performance.now() - t0, ms: { direct: true }, retries: i });
          drawDirect(v); v.ed.renderUpload(); renderQueue();
          break;
        } catch (e) {
          if (i >= CHUNK_RETRY || halted() || (e && ['unauthorized', 'forbidden', 'bad_request', 'not_found'].includes(e.code))) { failed = e; break; }
          await sleep(2000 * (i + 1));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: DIRECT_PARALLEL }, worker));
  if (halted()) return null;
  if (failed) {
    if (['unauthorized', 'forbidden'].includes(failed.code)) throw failed;
    return tb.api.call('/fb/video/direct/abort?u=' + id, { method: 'POST', body: {}, timeout: 180000 });   // 改回分段上傳
  }
  return tb.api.call('/fb/video/direct/done?u=' + id, { method: 'POST', body: {}, timeout: 600000 });
}
async function pumpOne(v) {
  v.pumping = true; v.upload = 'uploading';
  try {
    while (v.next && !v.stopReq && !v.dropping) {
      const { start = 0, end, direct } = v.next;
      const id = v.uploadId;
      if (!v.timing || v.timing.id !== id) v.timing = { ...newTiming(), id };
      try {
        const r = direct ? await sendDirect(v, id, direct) : await sendChunk(v, id, start, end);
        if (id !== v.uploadId) break;   // 途中重新上傳了
        if (v.stopReq) { v.next = null; break; }   // 傳的時候按了停止：不再接下一段
        if (!r) break;   // 平行上傳途中取消勾選某粉專：已傳的段保留，稍後接著傳
        v.next = r.next;
        apply(v, r);
      } catch (e) {
        if (id !== v.uploadId) break;   // 舊上傳的錯誤（已重新上傳），不要蓋掉新的狀態
        v.upload = 'error'; v.errorAt = Date.now(); v.err = `${direct ? '' : Math.floor(start / 1048576) + 'MB 處'}上傳失敗：${errText(e)}`; v.next = null; v.ed.renderUpload(); renderQueue();
      }
    }
  } finally {
    v.pumping = false;
    if (v.upload === 'uploading') v.upload = 'idle';
  }
}
function pump() {
  while (pumpers < PARALLEL) {
    const v = S.videos.find(pumpable);
    if (!v) break;
    pumpers++;
    v.pumpTask = pumpOne(v).finally(() => { v.pumpTask = null; pumpers--; updateBusy(); renderQueue(); pump(); });
  }
  updateBusy();
}
async function sync() {
  for (const v of S.videos) if (v.checked && !v.sent && !v.removing && v.igDraft) prepareCompanyIg(v, v.ed.selected().filter(isIg));
  await Promise.all(S.videos.filter((v) => v.checked).map(ensureStarted));
  pump();
  updateFoot();
}

// 停止上傳：上傳中的全部停（已送出但還沒傳完的也會停，不會發布）
const canStopFb = (v) => !v.stopReq && (v.starting || isUploading(v));
const canStopUpload = (v) => canStopFb(v) || companyIgBusy(v);
$('stopBtn').addEventListener('click', async () => {
  const list = S.videos.filter(canStopUpload);
  if (!list.length) return;
  const sentOnes = list.filter((v) => v.sent).length;
  const ok = await confirmBox('停止上傳？', `會停止 ${list.length} 支影片的上傳${sentOnes ? `（其中 ${sentOnes} 支已按送出，停止後不會發布）` : ''}。影片與文字會留著，可以按「重新上傳」。`, '停止上傳', { danger: true });
  if (!ok) return;
  const sb = $('stopBtn');
  fx.busy(sb, '停止中');
  const stopFb = list.filter(canStopFb);
  const fb = stopFb.filter(isUploading);
  for (const v of stopFb) {
    v.stopReq = true;
    v.next = null;
    if (!fb.includes(v)) { v.upload = 'stopped'; v.ed.renderUpload(); }
  }
  const stops = fb.map(async (v) => {
    try { apply(v, await tb.api.call('/fb/video/stop', { method: 'POST', body: { uploadId: v.uploadId } })); } catch { /* 忽略 */ }
    v.upload = 'stopped'; v.ed.renderUpload();
  });
  for (const v of list.filter(companyIgBusy)) {
    const draft = v.igDraft;
    for (const j of draft.jobs.filter((j) => j.state === 'uploading' || j.state === 'verifying')) stops.push(discardIgDraft(tb, draft, j, 'stopped'));
    drawIg(v);
  }
  await Promise.all(stops);
  fx.idle(sb, '停止上傳');
  renderQueue(); updateBusy();
  toast(`已停止 ${list.length} 支影片的上傳，可以按「重新上傳」`);
});

function updateBusy() {
  const busy = anyUploading() || S.videos.some((v) => v.starting && !v.stopReq);
  tb.busy(busy ? BUSY_MSG : companyPreparing ? '公司影片下載或準備中，離開會中斷這次工作。' : nasPreparing ? 'NAS 影片讀取中，離開會中斷這次工作。' : null);
  $('stopBtn').hidden = !S.videos.some(canStopUpload);
}

// ===== 送出 =====
let sending = false;
// 送出後還在上傳的影片：按鈕顯示「已送出，等上傳完成 N 支…」，全部傳完打勾、有失敗抖一下
let waitSet = null;
let hold = false;   // 打勾／抖動顯示中（1.5 秒）不要被重畫蓋掉
const failedV = (v) => v.upload === 'error' || v.jobs.some((j) => ['failed', 'unknown'].includes(j.state));
let holdTimer = 0;
function holdFoot() { hold = true; clearTimeout(holdTimer); holdTimer = setTimeout(() => { hold = false; updateFoot(); }, 1600); }
// 已送出、又勾了還沒送過的社群＝可補送出
const extraOf = (v) => (v.sent && !v.removing ? v.ed.extra() : []);
const noReady = () => !S.videos.some((v) => (v.checked && !v.sent) || extraOf(v).length);
const socialName = (id) => (id.startsWith('th:') ? (S.thAccounts.find((a) => a.id === id.slice(3))?.short || '') + ' Threads' : pageName(id));
function updateFoot() {
  if (sending) return;   // 送出中由送出流程自己更新按鈕
  const btn = $('sendBtn');
  const ready = S.videos.filter((v) => v.checked && !v.sent);
  const extras = S.videos.filter((v) => extraOf(v).length);
  const n = ready.length + extras.length;
  const dropping = [...ready, ...extras].some((v) => v.dropping);
  if (waitSet) {
    const live = [...waitSet].filter((v) => S.videos.includes(v) && v.upload !== 'stopped');
    const still = live.filter(isUploading);
    if (!still.length) {
      waitSet = null;
      const bad = live.filter(failedV);
      if (bad.length) { fx.fail(btn, '全部送出', { disabled: !n }); problem(`${bad.length} 支影片上傳失敗（看左側紅字），可以按「重新上傳」`); holdFoot(); }
      else if (live.length) { fx.ok(btn, `全部上傳完成（${live.length} 支）`, '全部送出', null, { disabled: !n }); holdFoot(); }
    } else if (!n && !hold) fx.busy(btn, `已送出，等上傳完成 ${still.length} 支`, { dots: true });
  }
  const label = extras.length && !ready.length
    ? `補送出（${extras.length > 1 ? extras.length + ' 支' : extraOf(extras[0]).map(socialName).join('、')}）`
    : n > 1 ? `全部送出（${n} 支）` : '全部送出';
  if (!hold && !(waitSet && !n)) fx.idle(btn, label, { disabled: !n || dropping });
  const parts = [];
  if (ready.length) parts.push(`${ready.length} 支待送出`);
  if (extras.length) parts.push(`${extras.length} 支可補送出`);
  if (dropping) parts.push('正在取消粉專');
  $('footMsg').textContent = parts.join('・');
  renderFoot();
}
// 送出失敗的原因常駐顯示（toast 幾秒就消失）；下次按送出才清掉
$('sendBtn').addEventListener('click', async () => {
  const list = S.videos.filter((v) => (v.checked && !v.sent) || extraOf(v).length);
  if (sending || !list.length || list.some((v) => v.dropping)) return;
  const forms = [];
  for (const v of list) {
    const label = `第 ${S.videos.indexOf(v) + 1} 支（${v.ed.titleText() || v.name}）`;
    // 補送出沿用第一次送出的標題、內文、留言
    const c = v.sent ? v.sentBody : v.ed.collect();
    if (c.error) { select(v); problem(label + '：' + c.error); return; }
    const p = v.ed.pagesForSend();
    if (p.error) { select(v); v.ed.openPicker({ focus: true, page: p.page }); problem(label + '：' + p.error); return; }
    const th = v.ed.thForSend();
    if (th.error) { select(v); problem(label + '：' + th.error); return; }
    const published = v.igDraft?.jobs.find((j) => j.state === 'published' && p.pages.some((x) => x.page === j.page));
    if (published) {
      select(v);
      problem(label + '：' + pageName(published.page) + ' 已發布，請取消勾選該帳號，以免重複發布。');
      return;
    }
    if (companyIgBusy(v)) { select(v); problem(label + '：Instagram 還在上傳或確認處理結果，完成後就能送出。'); return; }
    if (v.upload === 'error' || (v.upload === 'stopped' && !v.sent)) { select(v); problem(label + '：上傳已停止或失敗，請按「重新上傳」'); return; }
    const fbPages = p.pages.filter((x) => !isIg(x.page));   // 只勾 Instagram 時 fbPages 空：不呼叫臉書，直接走 IG 流程
    // 實際送出的社群（IG 協作者、多文目標也算送過），送出後鎖住
    const ids = [...v.ed.selected().filter((id) => !v.ed.hasSent(id)), ...fbPages.flatMap((x) => x.cross || []), ...th.items.map((x) => 'th:' + x.account)];
    forms.push({ v, ids, again: v.sent, th: th.items, taiwanOnly: v.sent ? !!v.sentTaiwanOnly : p.taiwanOnly, ig: p.pages.filter((x) => isIg(x.page)), body: { uploadId: v.uploadId, title: c.title, description: c.description, comments: c.comments, ...(c.warn ? { warn: c.warn } : {}), pages: fbPages } });
  }
  sending = true;
  const btn = $('sendBtn');
  fx.busy(btn, forms.length > 1 ? `送出中（第 1／${forms.length} 支）` : '送出中');
  const fails = [];
  let okN = 0, waitN = 0;
  try {
    await sync();   // 確保每支都開好工作階段
    for (const [i, { v, body, ig, th, taiwanOnly, ids, again }] of forms.entries()) {
      fx.busy(btn, forms.length > 1 ? `送出中（第 ${i + 1}／${forms.length} 支）` : '送出中');
      const name = v.ed.titleText() || v.name;
      if (again) {
        try { await resend(v, { pages: body.pages, ig, th, ids, taiwanOnly }); okN++; if (isUploading(v)) waitN++; }
        catch (e) { fails.push(`「${name}」${errText(e)}`); }
        continue;
      }
      if (!body.pages.length) {   // 只發 Instagram：不送臉書、不寫 RD
        body.uploadId = v.uploadId;
        await sendCover(v, { igOnly: true });
        v.sent = true; v.sentAt = Date.now(); v.sentBody = body; v.sentRef = body.uploadId; v.rdDone = true;
        v.expectPages = ig.map((x) => x.page);
        if ($('rdOn').checked && !th.some((x) => S.thAccounts.find((a) => a.id === x.account)?.rd)) toast(`「${name}」沒有發臉書，不寫 RD`, null, 8000);   // 本來就不寫，但不要讓人以為漏了
        v.ed.lock(ids);
        okN++;
        if (th.length) startThreads(v, th, body.description);
        if (ig.length) startIg(v, ig, body.description);
        continue;
      }
      if (!v.jobs.length) { fails.push(`「${name}」還沒開始上傳`); continue; }
      body.uploadId = v.uploadId;
      await sendCover(v);
      try {
        const r = await publishVideo(body, taiwanOnly);
        v.sent = true; v.sentAt = Date.now(); v.sentBody = body; v.sentRef = body.uploadId;
        v.expectPages = [...body.pages.map((x) => x.page), ...ig.map((x) => x.page)];   // 搬檔／清除要等這些平台都上傳完成
        v.sentTaiwanOnly = taiwanOnly;
        v.ed.lock(ids);
        apply(v, r);
        okN++;
        if (th.length) startThreads(v, th, body.description);
        if (ig.length) startIg(v, ig, body.description);
        if (isUploading(v)) waitN++;
      } catch (e) { fails.push(`「${name}」${errText(e)}`); }
    }
  } finally {
    sending = false;
    const waiting = forms.map((f) => f.v).filter((v) => v.sent && isUploading(v));
    if (waiting.length) waitSet = new Set([...(waitSet || []), ...waiting]);
    else if (fails.length) { fx.fail(btn, '全部送出', { disabled: noReady() }); holdFoot(); }
    else if (okN) { fx.ok(btn, `已送出 ${okN} 支`, '全部送出', null, { disabled: noReady() }); holdFoot(); }
    updateFoot();
  }
  renderQueue();
  poll();
  // 結果一次說清楚：幾支送出、幾支傳完後自動發布、哪幾支失敗
  const parts = [];
  if (okN) parts.push(`已送出 ${okN} 支` + (waitN ? `（其中 ${waitN} 支還在上傳，傳完會自動發布）` : ''));
  if (fails.length) { problem(`${fails.length} 支沒送出：${fails.join('；')}`); }
  if (okN || !fails.length) toast(parts.join('。') || '沒有送出任何影片', null, 6000);
});

// 補送出：已送出的影片再發到還沒送過的社群。標題、內文、留言沿用第一次；RD 只寫這次新增的粉專
async function resend(v, { pages, ig, th, ids, taiwanOnly }) {
  const base = v.sentBody, ref = v.sentRef;
  let done = ids, failed = [];
  if (pages.length) {
    Object.assign(v, { upload: 'idle', err: '', stopReq: false, timing: null, directState: null, chunkScope: null });
    await tb.api.call('/fb/video/start', { method: 'POST', body: { uploadId: ref, name: v.name, size: v.size, kind: routeOf(v.kind, v.duration), pages: pages.map((x) => x.page), direct: true }, timeout: 180000 });
    await sendCover(v);
    const r = await publishVideo({ ...base, uploadId: ref, pages }, taiwanOnly);
    // 開工作階段就失敗的粉專沒有送出，維持可勾選
    const ok = pages.filter((x) => r.jobs.some((j) => j.page === x.page && j.sent));
    failed = r.jobs.filter((j) => !j.sent && j.state === 'failed' && pages.some((x) => x.page === j.page));
    const missed = new Set(pages.filter((x) => !ok.includes(x)).flatMap((x) => [x.page, ...(x.cross || [])]));
    done = ids.filter((id) => !missed.has(id));
    // 先前已有結果的粉專 RD 已處理過（或當時沒開 RD），不再寫
    v.rdSkip = new Set([...(v.rdSkip || []), ...v.jobs.filter((j) => j.sent && OK_STATES.includes(j.state)).map((j) => j.page)]);
    const now = Date.now();
    v.sentBody = { ...base, pages: [...base.pages.filter((x) => !ok.some((y) => y.page === x.page)), ...ok.map((x) => ({ ...x, sentAt: now }))] };
    v.rdDone = false;
    v.ed.lock(done);
    apply(v, r);
    const resume = () => { v.next = r.next; pump(); };
    if (v.pumpTask) v.pumpTask.then(resume); else resume();
  } else {
    if (ig.length) await sendCover(v, { igOnly: true, ref });
    v.ed.lock(done);
  }
  // 搬檔／清除要等新增的平台也上傳完成
  v.expectPages = [...new Set([...(v.expectPages || []), ...pages.filter((x) => done.includes(x.page)).map((x) => x.page), ...ig.map((x) => x.page)])];
  if (th.length) startThreads(v, th, base.description);
  if (ig.length) startIg(v, ig, base.description);
  if (failed.length) throw new Error(failed.map((j) => `${pageName(j.page)}：${j.error}`).join('；'));
}

// Instagram：臉書送出成功後在背景傳（一次一支影片）；進度、結果顯示在編輯區上傳狀態與送出紀錄
let igChain = Promise.resolve();
function drawIg(v) { v.ed.renderUpload(); renderQueue(); updateBusy(); }
function retryableDrafts(v) {
  const selected = new Set(v.ed.selected());
  return (v.igDraft?.jobs || []).filter((j) => ['failed', 'stopped'].includes(j.state) && selected.has(j.page) && !j.ineligible);
}
// 預傳的 IG 容器建立時就要有封面（Instagram 只能在建立時指定）：先把目前封面存到這份預傳的 ref，再開始預傳。
// 送出時封面沒變才沿用這份預傳（見 ig.js runIg），否則重傳。失敗（例如 PNG）不擋預傳，只是送出時改走一般上傳。
async function sendDraftCover(v, draft) {
  if (!v.cover?.blob || draft.coverBlob) return;
  try {
    await tb.api.call('/fb/ig/cover?u=' + draft.ref, { method: 'POST', body: v.cover.blob, binary: true });
    draft.coverBlob = v.cover.blob;
  } catch { /* 送出時封面不一致，會重傳 */ }
}
function queueIgDraft(v, j) {
  const draft = v.igDraft;
  const task = igChain.then(async () => {
    if (v.metaP) await v.metaP;
    if (j.stopRequested) return;
    const why = igWhy(v);
    if (why) {
      Object.assign(j, { state: 'failed', ineligible: true, error: why });
      drawIg(v);
      return;
    }
    j.waiting = false;
    drawIg(v);
    await sendDraftCover(v, draft);
    await uploadIgDraft(tb, v, draft, j, () => drawIg(v));
  });
  j.pending = task;
  igChain = task.catch(() => {});
  return task;
}
function prepareCompanyIg(v, pages) {
  const draft = v.igDraft;
  for (const page of pages) {
    const old = draft.jobs.find((j) => j.page === page);
    if (old && old.state !== 'canceled') continue;
    if (old) draft.jobs.splice(draft.jobs.indexOf(old), 1);
    const job = { ...igJob(v, page), waiting: true, sent: false };
    draft.jobs.push(job);
    if (old?.discarding) igChain = igChain.then(() => old.discarding);
    queueIgDraft(v, job);
  }
  drawIg(v);
}

// Threads：和 IG 同一條佇列、排在 IG 前面（先讓後端保留暫存影片，IG 發完才不會刪掉）
function startThreads(v, items, caption) {
  v.thBusy = true;
  updateBusy();
  const rdOn = $('rdOn').checked, sentAt = Date.now();
  const draw = () => { v.ed.drawThreads((j) => cancelThreads(tb, j, draw)); updateBusy(); };
  igChain = igChain.then(async () => {
    while (v.jobs.length && (isUploading(v) || v.pumping)) await sleep(1000);
    try { await sendThreads(tb, v, items, caption, draw); } finally { v.thBusy = false; draw(); renderQueue(); }
    if (rdOn) await rdThreads(v, items, sentAt);
    const bad = v.th.filter((j) => j.state === 'failed');
    if (bad.length) problem(`Threads 沒有發出：${bad.map((j) => j.name + '（' + j.error + '）').join('；')}`);
    pollThreads(tb, v, draw).catch(() => {});
  }).catch(() => {});
}
function startIg(v, items, caption) {
  igChain = igChain.then(async () => {
    const draw = () => drawIg(v);
    // 臉書那份還在傳：等它傳完（停止或失敗也結束等待，後端會改回瀏覽器分段）
    const waitFb = async () => {
      while (v.jobs.length && (isUploading(v) || v.pumping)) await sleep(1000);
      // 晚勾 IG 時已有 FB 專用分段。另用一組 IG 代號，重試與查詢沿用，不能覆寫 FB 暫存。
      if (v.fbOnlyId && v.fbOnlyId === v.sentRef) {
        v.igRef = newId();
        v.prepareIgCover = () => sendCover(v, { igOnly: true, ref: v.igRef });
      }
    };
    await runIg(tb, v, items, { caption, onChange: draw, waitFb: v.jobs.length || v.fbOnlyId ? waitFb : null });
    await igDone(v, draw);
  }).catch(() => {});
}
// 重新上傳 IG（編輯區按鈕）：排在同一條 IG 佇列；回傳的 promise 在傳完（還沒追蹤處理進度）時結束，按鈕才不會一直轉圈
function retryIgFor(v) {
  if (!v.sent) {
    const tasks = retryableDrafts(v).filter((j) => !j.retrying).map(async (j) => {
      j.retrying = true;
      try {
        await j.discarding;
        if (v.removing || v.sent || !retryableDrafts(v).includes(j)) return;
        Object.assign(j, { stopRequested: false, state: 'uploading', waiting: true, error: '', failedAt: null, t: null });
        drawIg(v);
        await queueIgDraft(v, j);
      } finally { j.retrying = false; }
    });
    return Promise.all(tasks);
  }
  let uploaded;
  const done = new Promise((res) => { uploaded = res; });
  igChain = igChain.then(async () => {
    const draw = () => drawIg(v);
    try { await retryIg(tb, v, draw); } finally { uploaded(); }
    await igDone(v, draw);
  }).catch(() => {});
  return done;
}
async function igDone(v, draw) {
  draw();
  const bad = (v.ig || []).filter((j) => ['failed', 'unknown'].includes(j.state));
  if (bad.length) problem(`Instagram 沒有發出：${bad.map((j) => pageName(j.page) + '（' + j.error + '）').join('；')}`);
  else toast('Instagram 已送出：' + (v.ed.titleText() || v.name), null, 5000);
  pollIg(tb, v, draw).catch(() => {});   // 追蹤處理進度不佔 IG 上傳佇列（重新上傳不用等它）
}
const crossOpen = (j) => (j.cross || []).some((c) => c.status === 'posting' || (c.status === 'pending' && !c.waitingForSource));
// 送出後追蹤：處理中的每 6 秒問一次，最多 15 分鐘（多文等臉書處理影片，最多再等到 45 分鐘）
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  const t0 = Date.now();
  try {
    for (;;) {
      const crossing = S.videos.some((v) => v.sent && v.jobs.some(crossOpen));
      if (Date.now() - t0 > (crossing ? 45 : 15) * 60000) break;
      const list = S.videos.filter((v) => v.sent && v.jobs.some((j) => j.sent && (['processing', 'finishing'].includes(j.state) || j.cover === 'pending' || crossOpen(j))));
      if (!list.length && !S.videos.some((v) => v.sent && isUploading(v))) break;
      await new Promise((r) => setTimeout(r, 6000));
      for (const v of list) { try { apply(v, await tb.api.call('/fb/video/status?u=' + v.uploadId, { timeout: 90000 })); } catch { /* 下次再問 */ } }
    }
  } finally { polling = false; }
}

// RD：每支影片等所有已送出的粉專都有結果才寫一次；成功的粉專有 RD 區段才寫
// 時間：排程的粉專＝排程時間；立即＝按送出當下
// 草稿：slot 'draft'（今天欄右邊「純影已上傳／草稿內／2359」下的預留格）；
// 被多文的粉專：原粉專發布成功就寫，slot 'cross'（「多文／多文內」下的「純影/」），時間＝按送出當下
const OK_STATES = ['processing', 'scheduled', 'published', 'draft'];
// RD 填入有任何問題都要讓人看到：進通知中心，不會自己消失
function rdProblem(text, action = null) { problem('RD 有問題：' + text, action); }
const RD_NOT_SENT = ['failed', 'unknown', 'stopped', 'canceled'];
async function maybeRd(v) {
  if (v.rdDone || !$('rdOn').checked) return;
  const sent = v.jobs.filter((j) => j.sent && !v.rdSkip?.has(j.page));
  if (!sent.length || sent.some((j) => ['uploading', 'uploaded', 'finishing'].includes(j.state))) return;
  v.rdDone = true;
  const title = v.ed.titleText() || v.name;
  const slug = v.ed.slugText();
  const ad = v.ed.rdAd();
  if (!slug) { rdProblem(`「${title}」沒有 SLUG，RD 未寫入`); return; }
  const entries = [];
  const skipped = [];
  const attempted = v.rdEntries ||= new Set();
  const addEntry = (entry) => {
    const key = `${entry.page}:${entry.date}:${entry.time}:${entry.slot || ''}`;
    if (attempted.has(key)) return;
    attempted.add(key);
    entries.push(entry);
  };
  for (const j of sent) {
    const p = S.pages.find((x) => x.id === j.page);
    const label = pageName(j.page) || j.page;
    if (RD_NOT_SENT.includes(j.state)) { skipped.push(`${label}沒有發出（${STATE_TEXT[j.state] || j.state}）`); continue; }
    if (!OK_STATES.includes(j.state)) continue;
    if (!p) { skipped.push(`${label}找不到粉專設定`); continue; }
    if (!p.rd) continue;   // 管理頁沒設 RD 區段＝這個粉專本來就不寫 RD（例：擠看看），不算問題
    const at = ((v.sentBody && v.sentBody.pages) || []).find((x) => x.page === j.page);
    const sentAt = at?.sentAt || v.sentAt;   // 補送出的粉專用補送當下
    const ms = at && at.at ? at.at * 1000 : sentAt;
    // 排2359：時間＝按送出當下（找最接近的時段），不是 23:59
    const e = at && at.q2359
      ? { page: p.rd, date: dateStr(sentAt), time: timeStr(sentAt), ...rdFields({ kind: v.kind, slug, ad, q2359: v.name }) }
      : { page: p.rd, date: dateStr(ms), time: timeStr(ms), ...rdFields({ kind: v.kind, slug, ad, draft: j.state === 'draft' }) };
    addEntry(e);
    if (j.state === 'draft' || at?.at != null) continue; // 等待原片公開的多文不先寫成已處理的 RD
    for (const c of (at && at.cross) || []) {
      const cp = S.pages.find((x) => x.id === c);
      if (!cp) { skipped.push(`多文的${pageName(c) || c}找不到粉專設定`); continue; }
      if (!cp.rd) continue;   // 同上：沒有 RD 區段的粉專不寫 RD
      addEntry({ page: cp.rd, date: dateStr(sentAt), time: timeStr(sentAt), ...rdFields({ kind: 'video', slug, ad, cross: true }) });
    }
  }
  if (skipped.length) {
    const why = `「${title}」${skipped.join('、')}，這部分 RD 不會寫入`;
    rdProblem(why);
  }
  await writeRd(entries, title);
}
// Threads 的 RD：帳號在管理頁設了「RD 區段」才寫；排程寫排程時間，立即寫按送出當下，排2359 同臉書（送出當下、slot q2359）。maybeRd 只管臉書粉專
async function rdThreads(v, items, sentAt) {
  const sent = (v.th || []).filter((j) => ['scheduled', 'processing', 'published'].includes(j.state)
    && items.some((x) => x.account === j.account));
  const entries = [];
  const attempted = v.rdEntries ||= new Set();
  const title = v.ed.titleText() || v.name;
  for (const j of sent) {
    const code = S.thAccounts.find((a) => a.id === j.account)?.rd;
    if (!code) continue;
    const slug = v.ed.slugText();
    if (!slug) { if (!v.jobs.length) rdProblem(`「${title}」沒有 SLUG，RD 未寫入`); return; }
    const ms = j.at ? j.at * 1000 : sentAt;
    const e = j.q2359
      ? { page: code, date: dateStr(sentAt), time: timeStr(sentAt), ...rdFields({ kind: v.kind, slug, ad: v.ed.rdAd(), q2359: v.name }) }
      : { page: code, date: dateStr(ms), time: timeStr(ms), ...rdFields({ kind: v.kind, slug, ad: v.ed.rdAd() }) };
    const key = `${e.page}:${e.date}:${e.time}:${e.slot || ''}`;
    if (attempted.has(key)) continue;
    attempted.add(key);
    entries.push(e);
  }
  await writeRd(entries, title);
}
async function writeRd(entries, title) {
  if (!entries.length) return;
  // 失敗時複製的文字：第一個失敗粉專那筆的（排2359 可能是 Shorts/）
  const textOf = (bad) => (entries.find((e) => bad.some((x) => x.page === e.page)) || entries[0]).text;
  try {
    const d = await tb.api.call('/rundown', { method: 'POST', body: { entries } });
    const results = Array.isArray(d?.results) ? d.results : [];
    const bad = results.filter((x) => !x.ok);
    if (results.length < entries.length) {   // 伺服器沒有逐筆回報：不能當成功
      rdFail(entries[0].text, `伺服器只回報 ${results.length}／${entries.length} 筆，請到 RD 確認`, title);
    } else if (bad.length) rdFail(textOf(bad), bad.map((x) => (x.page ? rdLabel(x.page) + '：' : '') + (x.error || '失敗')).join('；'), title);
    else toast(`RD 已寫入：${[...new Set(entries.map((e) => e.text))].join('、')}`);
  } catch (e) { rdFail(entries[0].text, errText(e), title); }
}
// RD 失敗：顯示原因＋一鍵複製，讓使用者手動貼
function rdFail(text, why, title = '') {
  rdProblem(`${title ? `「${title}」` : ''}RD 沒有寫入（${why}），請手動貼「${text}」`, {
    label: '複製',
    async onClick(e) { const b = e.currentTarget; try { await navigator.clipboard.writeText(text); b.textContent = '已複製'; } catch { b.textContent = '複製失敗'; } }
  });
}

// ===== 送出紀錄 =====
// 每支影片一張卡片：預設收合（標題、類型、送出時間、大小＋狀態膠囊），點開才列出粉專／狀態／發布時間／開啟貼文
//   展開過的卡片記在 logOpen（刷新後維持展開；重新整理頁面清除）
const logOpen = new Set();
// 膠囊分類：[class, 文字]；同類合併計數
const PILL = {
  published: ['ok', '已發布'], done: ['ok', '已多文'], scheduled: ['sch', '已排程'], draft: ['sch', '草稿'],
  processing: ['wait', '處理中'], uploading: ['wait', '上傳中'], uploaded: ['wait', '等送出'], finishing: ['wait', '送出中'],
  pending: ['wait', '等待多文'], posting: ['wait', '多文中'],
  failed: ['bad', '失敗'], unknown: ['warn', '待確認'], stopped: ['muted', '已停止'], canceled: ['muted', '已取消']
};
// 發布時間（方案 A）：排程＝排程時間；立即與草稿＝送出時間；沒發出去＝—
function pubTime(j) {
  if (['failed', 'stopped', 'canceled', 'uploading', 'uploaded'].includes(j.state)) return '—';
  if (j.at) return fmt(j.at * 1000);
  return j.created ? fmt(j.created) : '—';
}
function logCard(list) {
  const j0 = list[0];
  const li = document.createElement('li'); li.className = 'log-card';
  const head = document.createElement('button'); head.type = 'button'; head.className = 'log-head';
  const bodyId = 'log-' + j0.uploadId;
  head.setAttribute('aria-controls', bodyId);
  const chev = document.createElement('span'); chev.className = 'log-chev'; chev.setAttribute('aria-hidden', 'true');
  const txt = document.createElement('span'); txt.className = 'log-txt';
  const h = document.createElement('span'); h.className = 'log-title'; h.textContent = j0.title || j0.name;
  const m = document.createElement('span'); m.className = 'log-meta';
  const format = { reel: 'Reels', ig: 'Instagram Reels', threads: 'Threads 影片' }[j0.kind] || '橫式影片';
  m.textContent = [format, '送出 ' + fmt(j0.created), sizeText(j0.size)].join('．');
  txt.append(h, m);
  // 膠囊：各粉專＋多文目標的狀態數量
  const counts = new Map();
  const bump = (k) => { const p = PILL[k] || ['muted', k]; const key = p.join('|'); counts.set(key, (counts.get(key) || 0) + 1); };
  for (const j of list) { bump(j.state); for (const c of j.cross || []) bump(c.status); }
  const pills = document.createElement('span'); pills.className = 'log-pills';
  for (const [key, n] of counts) { const [cls, t] = key.split('|'); const p = document.createElement('span'); p.className = 'log-pill p-' + cls; p.textContent = `${t} ${n}`; pills.append(p); }
  head.append(chev, txt, pills);
  // 展開內容
  const body = document.createElement('div'); body.className = 'log-body'; body.id = bodyId;
  const table = document.createElement('table'); table.className = 'log-table';
  const thead = document.createElement('thead'); const hr = document.createElement('tr');
  for (const t of ['粉專', '狀態', '發布時間', '貼文']) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = t; hr.append(th); }
  thead.append(hr);
  const tbody = document.createElement('tbody');
  const row = (name, cls, state, time, link) => {
    const tr = document.createElement('tr');
    const a = document.createElement('td'); a.textContent = name;
    const b = document.createElement('td'); b.className = 'job s-' + cls; b.textContent = state;
    const c = document.createElement('td'); c.textContent = time;
    const d = document.createElement('td'); if (link) d.append(link);
    tr.append(a, b, c, d); tbody.append(tr);
  };
  for (const j of list.filter((x) => x.kind !== 'ig' && x.kind !== 'threads')) {
    row(pageName(j.page), j.state, (STATE_TEXT[j.state] || j.state) + (j.error ? '（' + j.error + '）' : '') + (j.state === 'failed' ? failureTime(j.failedAt) : ''), pubTime(j),
      LINK_STATES.includes(j.state) ? openLink(j.videoId, j.state === 'published' ? '' : '草稿、排程或處理中的影片只有粉專管理員看得到') : null);
    for (const c of j.cross || []) {
      row(`${pageName(c.page)}（多文自 ${pageName(j.page)}）`, c.status === 'done' ? 'published' : c.status,
        (c.waitingForSource ? '等待原影片發佈' : CROSS_TEXT[c.status] || c.status) + (c.error ? '（' + c.error + '）' : ''), c.status === 'done' ? '同原粉專' : '—',
        c.status === 'done' ? openLink(c.videoId, '') : null);
    }
  }
  for (const j of list.filter((x) => x.kind === 'ig')) {
    const sched = j.state === 'scheduled' && j.at * 1000 > Date.now()
      ? igSchedControls({ tb, job: j, name: pageName(j.page), onDone: (next) => {
        Object.assign(j, next, { page: j.page });
        syncIgJob(j);
        li.replaceWith(logCard(list));
      } }) : null;
    row(pageName(j.page), j.state, (STATE_TEXT[j.state] || j.state) + (j.error ? '（' + j.error + '）' : '') + (j.state === 'failed' ? failureTime(j.failedAt) : '') + (j.cover === 'done' ? '（封面已套用）' : j.cover === 'failed' ? '（封面未套用）' : ''), pubTime(j),
      j.state === 'published' && j.permalink ? igLink(j.permalink) : null);
    if (sched) tbody.append(sched);
  }
  for (const j of list.filter((x) => x.kind === 'threads')) {
    row(j.pageName, j.state, (STATE_TEXT[j.state] || j.state) + (j.error ? '（' + j.error + '）' : ''), pubTime(j),
      j.state === 'published' && /^https:\/\/(www\.)?threads\.(com|net)\//.test(j.permalink || '') ? threadsLink(j.permalink) : null);
  }
  table.append(thead, tbody); body.append(table);
  const set = (on) => { head.setAttribute('aria-expanded', String(on)); body.hidden = !on; li.classList.toggle('open', on); };
  set(logOpen.has(j0.uploadId));
  head.addEventListener('click', () => { const on = body.hidden; if (on) logOpen.add(j0.uploadId); else logOpen.delete(j0.uploadId); set(on); });
  li.append(head, body);
  return li;
}
// 送出紀錄改了時間或取消：同一頁編輯區的上傳狀態跟著更新
function syncIgJob(j) {
  for (const v of S.videos) {
    const own = v.ig?.find((x) => x.uploadId === j.uploadId && x.igPage === j.igPage);
    if (own) { Object.assign(own, j, { page: own.page }); drawIg(v); }
  }
}
// 有貼文的狀態才給「開啟貼文」連結（另開分頁）；ID 格式不對不顯示
function igLink(href) {
  const a = document.createElement('a'); a.className = 'log-open'; a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = '開啟 IG 貼文 ↗';
  return a;
}
function threadsLink(href) {
  const a = igLink(href); a.textContent = '開啟 Threads 貼文 ↗';
  return a;
}
const LINK_STATES = ['published', 'scheduled', 'processing', 'draft'];
function openLink(id, tip) {
  const href = fbPostUrl(id);
  if (!href) return null;
  const a = document.createElement('a'); a.className = 'log-open'; a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  a.textContent = '開啟貼文 ↗';
  if (tip) a.title = tip;
  return a;
}
let logLoaded = false;
async function loadLog() {
  logLoaded = true;
  const b = $('logReload'); fx.busy(b, '刷新中');
  $('logHint').textContent = '讀取中…';
  const ulOld = $('logList'), keep = [...ulOld.childNodes];
  ulOld.textContent = '';
  for (let k = 0; k < 3; k++) { const li = document.createElement('li'); li.className = 'fx-skrow'; li.setAttribute('aria-hidden', 'true'); li.append(document.createElement('span'), document.createElement('span')); ulOld.append(li); }
  let okLoad = false;
  try {
    const jobs = await tb.api.call('/fb/video/jobs');
    const groups = new Map();
    const add = (job) => {
      if (!groups.has(job.uploadId)) groups.set(job.uploadId, []);
      groups.get(job.uploadId).push(job);
    };
    for (const job of jobs) add(job);
    try { for (const job of await tb.api.call('/fb/ig/jobs')) add(job); } catch { /* 沒有 IG 或舊後端 */ }
    try { for (const job of await tb.api.call('/fb/threads/video/jobs')) add(job); } catch { /* 沒有 Threads 或舊後端 */ }
    const ul = $('logList'); ul.textContent = '';
    for (const list of [...groups.values()].sort((a, b) => b[0].created - a[0].created)) ul.append(logCard(list));
    $('logHint').textContent = groups.size ? `最近 7 天 ${groups.size} 筆送出紀錄` : '最近 7 天沒有送出的影片';
    okLoad = true;
  } catch (e) { $('logHint').textContent = '讀取失敗：' + errText(e) + (keep.length ? '（保留上次的內容）' : ''); $('logList').replaceChildren(...keep); }
  finally { if (okLoad) fx.ok(b, '已更新', '刷新'); else fx.fail(b, '刷新'); }
}
$('logReload').addEventListener('click', loadLog);
updateFoot();

initNotices();
function syncNasLayout() {
  $('videoTabNas').hidden = embedded || mobileLayout.matches;
  if (mobileLayout.matches) {
    if (!$('tab-nas').hidden) showTab('new');
    return;
  }
  if (!nasApi) nasApi = initNas({ tb, addNasVideo, setPending: setPendingVideo, toast, onActive: setNasPreparing, onAdded: () => showTab('new') });
}
mobileLayout.addEventListener('change', syncNasLayout);
syncNasLayout();
initCompanyYt({
  setPending: setPendingVideo,
  tb, companyDestinations, addCompanyVideo, onActive: setCompanyPreparing,
  cleanTitle: (t) => titleFromSource(t, S.settings),
  getCompanySources: () => Array.isArray(S.settings.youtubeSources)
    ? S.settings.youtubeSources.filter(({ enabled }) => enabled)
    : S.settings.youtubeSource ? [{ name: '公司 YouTube', url: S.settings.youtubeSource }] : [],
});

// 中欄沿用同一份影片工具與下載佇列。只在權限與設定讀取完成後接收切換。
if (embedded) {
  document.documentElement.classList.add('in-post');
  $('videoTabYoutube').hidden = $('videoTabShorts').hidden = true;
  $('tabs').setAttribute('role', 'group');
  for (const button of $('tabs').querySelectorAll('button')) {
    button.removeAttribute('role');
    button.removeAttribute('aria-selected');
  }
  $('videoTabNew').textContent = '返回發布列表';
  // 載入骨架跟著外層選的模式換版型
  const bootMode = () => {
    const mode = window.frameElement.dataset.mode || 'new';
    $('bootSk').dataset.mode = mode === 'nas' && mobileLayout.matches ? 'new' : mode;
  };
  bootMode();
  window.frameElement.addEventListener('select-video', bootMode);
  initUpPill({ head: $('tabs').parentElement, before: $('tabs'), panel: $('tab-new'), mobile: mobileLayout });
  ready.then(() => {
    if ($('app').hidden) return;
    const frame = window.frameElement;
    const select = () => showTab(frame.dataset.mode);
    frame.addEventListener('select-video', select);
    select();
  });
}
