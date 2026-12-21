// 外殼進入點：載入工具目錄，串起版面狀態機、櫥窗、工具列、窗格與拖曳。
import * as L from './layout.js';
import { toolShown } from './visible.js';
import { renderSkeleton, renderShowcase } from './showcase.js';
import { createToolbar } from './toolbar.js';
import { createPanes } from './panes.js';
import { initStatus } from './status.js';
import { createBuddy } from '../ui/buddy.js';
import { initCompany } from './company.js';
import { initApiEnv } from './apienv.js';
import { API_BASE } from './config.js';
import { HANDOFF_ORIGIN, HANDOFF_TOOL, NONCE_TTL_MS, acceptHandoff, newNonce } from './handoff.js';
import { readCompany } from '../sdk/api.js';

const $ = (id) => document.getElementById(id);
const showcaseEl = $('showcase');
const workEl = $('work');

let state = L.initial();
// 專注編輯：工具進入全螢幕編輯（例：手機新增發文）時請外殼收起頂部工具列；只在手機寬度生效（shell.css），換工具／回首頁自動還原
const focusChrome = new Set();
function applyChrome() { document.documentElement.classList.toggle('tbx-focus', state.view === 'work' && focusChrome.has(state.tool)); }

let catalog = [];           // 目錄裡全部的工具
let loaded = false;

// ---- 狀態列資料（SDK 與狀態列共用） ----
const statuses = new Map();
const statusSubs = new Set();
// ---- 公司模式資料（Task 10 的 company.js 會更新） ----
let companyState = { unlocked: false, exp: null, admin: false, staff: null, hide: [] };
const companySubs = new Set();

// 安裝教學（程式與樣式約 74KB）按了才載入，首頁不先下載。
let installMod = null;
let installCss = null;
function openInstall() {
  // 樣式先到位再開，避免閃一下沒樣式的畫面；樣式載入失敗也照開。
  installCss ||= new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'shell/install.css';
    link.onload = link.onerror = resolve;
    document.head.appendChild(link);
  });
  installMod ||= import('./install.js');
  return Promise.all([installMod, installCss]).then(([m]) => m.openInstall());
}

const byId = (id) => catalog.find((t) => t.id === id) || null;
// 未登入時隱藏的工具（管理頁「進階設定」由系統管理者切換，GET /site/vis）：讀不到＝全部顯示
//   有存憑證、還在確認登入狀態時先照已登入顯示，避免登入者看到工具閃一下才出現
let guestHide = new Set();
let authPending = true;
const hasCred = () => { try { return Boolean(readCompany(window.localStorage)); } catch { return false; } };
const guestHidden = (id) => guestHide.has(id) && !companyState.unlocked && !authPending;
const shownTools = () => catalog.filter((t) => toolShown(t, { unlocked: companyState.unlocked, hide: companyState.hide, guestHide, authPending }));
// 直接開被隱藏的工具網址（沒登入）：照開該工具頁面，並跳出登入框
function promptIfHidden() {
  if (!loaded || state.view !== 'work' || !guestHidden(state.tool)) return;
  window.dispatchEvent(new CustomEvent('tbx:company-login', { detail: { fresh: true } }));
}
async function loadGuestHide() {
  try {
    const r = await fetch(API_BASE + '/site/vis');
    const j = await r.json();
    const hide = j && j.ok && j.data && Array.isArray(j.data.hide) ? j.data.hide : [];
    guestHide = new Set(hide.filter((x) => typeof x === 'string'));
  } catch { guestHide = new Set(); }
}

const toolbar = createToolbar($('toolbar'), {
  // 從選單選工具：開工具後把焦點移到工具內容（不留在已收起的選單）
  onOpen: (id) => { set(L.open(state, id)); focusTool(); },
  onHome: () => { set(L.home(state)); $('stage').focus(); },
  statusEl: $('status'),
});
// 頂欄小 Claude：使用者在外層或工具（iframe，同源）打字時會陪著打字／戴眼鏡看。只監聽 keydown（被動、節流 300ms），不影響工具操作
const buddy = createBuddy($('buddy-lane'));
buddy.attachTyping(document);
const panes = createPanes(workEl, {
  onFrame: (f) => f.addEventListener('load', () => { try { buddy.attachTyping(f.contentDocument); } catch { /* 跨來源就不陪了 */ } }),
});

// ---- 外部帶入（熱門新聞庫「直接產圖」）：只收熱門新聞庫 origin 的 postMessage，驗證見 shell/handoff.js ----
let hnNonce = '';            // 目前有效的一次性碼（空＝不收）
let hnPending = null;        // 驗證過、等排程發布 iframe 準備好就送進去的 { url, title }
let toolReady = false;       // 排程發布 iframe 已回報 tool-ready
function flushHandoff() {
  const p = panes.get(HANDOFF_TOOL);
  if (!hnPending || !toolReady || !p || !p.frame.contentWindow) return;
  const data = { source: 'tbx-shell', type: 'tool-handoff', url: hnPending.url, title: hnPending.title };
  hnPending = null;
  p.frame.contentWindow.postMessage(data, location.origin);
}
function applyHandoff() {
  const tool = byId(HANDOFF_TOOL);
  if (!hnPending || !loaded || !tool) return;
  panes.ensure(tool);
  set(L.open(state, tool.id));
  flushHandoff();
}
window.addEventListener('message', (e) => {
  // 排程發布 iframe（同源）載好後回報；每次重新載入都會再報一次
  const p = panes.get(HANDOFF_TOOL);
  if (p && e.source === p.frame.contentWindow && e.origin === location.origin && e.data && e.data.source === 'tbx-tool' && e.data.type === 'tool-ready' && e.data.tool === HANDOFF_TOOL) {
    toolReady = true;
    flushHandoff();
    return;
  }
  let opener = null;
  try { opener = window.opener; } catch { opener = null; }
  const got = acceptHandoff(e, { opener, nonce: hnNonce });
  if (!got) return;
  hnNonce = '';              // 一次性：用過就作廢
  hnPending = got;
  applyHandoff();
});
(function announceToOpener() {
  let opener = null;
  try { opener = window.opener; } catch { opener = null; }
  if (!opener || opener === window) return;
  hnNonce = newNonce();
  const mine = hnNonce;
  setTimeout(() => { if (hnNonce === mine) hnNonce = ''; }, NONCE_TTL_MS);
  // targetOrigin 指定熱門新聞庫：其他網站就算開了本站當 opener，也收不到這則（瀏覽器直接丟掉）
  try { opener.postMessage({ source: 'tbx-shell', type: 'handoff-ready', v: 1, nonce: hnNonce }, HANDOFF_ORIGIN); } catch { /* opener 已關 */ }
})();

function set(next) { state = next; render(); syncHash(); }

// ---- 網址記住目前開著的工具（#pattern）：重新整理留在原工具，上一頁／下一頁可用。舊的並排網址 #甲+乙 只開甲 ----
const hashOf = (s) => { const ids = L.visible(s); return ids.length ? `#${ids.join('+')}` : ''; };
function syncHash() {
  const want = hashOf(state);
  if (want === location.hash) return;
  try { history.pushState(null, '', want || location.pathname + location.search); } catch { /* 不支援就不記 */ }
}
function stateFromHash() {
  let raw = '';
  try { raw = decodeURIComponent(location.hash.slice(1)); } catch { raw = ''; }
  const id = raw.split('+').find((x) => byId(x));
  return id ? L.open(state, id) : L.home(state);
}
function applyHash() {
  if (hashOf(state) === location.hash) return;
  state = stateFromHash();
  render();
  promptIfHidden();
  const want = hashOf(state);
  if (want && want !== location.hash) { try { history.replaceState(null, '', want); } catch { /* 不支援就不改 */ } }
}
window.addEventListener('popstate', applyHash);

function render() {
  const showing = state.view === 'work';
  showcaseEl.hidden = showing;
  workEl.hidden = !showing;
  panes.sync(showing ? byId(state.tool) : null);
  toolbar.setPressed(L.visible(state));
  // 瀏覽器分頁與歷史紀錄看得出目前在哪個工具
  const cur = showing ? byId(state.tool) : null;
  document.title = cur && cur.name ? cur.name + '｜小編工具箱' : '小編工具箱';
  applyChrome();
}

function renderCatalog() {
  const tools = shownTools();
  renderShowcase(showcaseEl, tools, { onOpen: (id) => { set(L.open(state, id)); focusTool(); }, apiBase: API_BASE });
  toolbar.render(tools);
  toolbar.setPressed(L.visible(state));
}

$('brand').addEventListener('click', () => set(L.home(state)));

function focusTool() {
  const frame = state.view === 'work' && panes.get(state.tool)?.frame;
  if (frame) frame.focus(); else $('stage').focus();
}

// 跳至主要內容：不改網址（網址記的是工具），直接把焦點移到目前的工具或櫥窗
document.querySelector('.skip').addEventListener('click', (e) => {
  e.preventDefault();
  focusTool();
});

// 工具回報「忙碌中」（tb.busy）：有任何工具忙碌時，關分頁／重新整理／離開網站先確認
const busyTools = new Map();
window.addEventListener('beforeunload', (e) => {
  if (!busyTools.size) return;
  e.preventDefault();
  e.returnValue = [...busyTools.values()][0];
});

window.tbxShell = {
  getStatus: (id) => statuses.get(id) || { state: 'checking', text: '' },
  setStatus(id, value) {
    statuses.set(id, value);
    for (const fn of statusSubs) fn(id, value);
  },
  onStatus(fn) { statusSubs.add(fn); return () => statusSubs.delete(fn); },
  // pending：有存憑證、還在確認登入（或連不上後端）。工具載入公司素材時視同已登入，直接帶憑證去拿（無效時後端拒絕、退回通用版）
  company: () => ({ ...companyState, pending: !companyState.unlocked && authPending && hasCred() }),
  onCompany(fn) { companySubs.add(fn); return () => companySubs.delete(fn); },
  focusTool: (id) => { if (byId(id)) set(L.open(state, id)); },
  openInstall: () => openInstall(),
  setChrome(id, hidden) { if (hidden) focusChrome.add(String(id)); else focusChrome.delete(String(id)); applyChrome(); },
  setBusy(id, msg) { if (msg) busyTools.set(String(id), String(msg)); else busyTools.delete(String(id)); },
  // 內部掛點：給 company.js 等外殼模組使用，不屬於 SDK。
  _internal: {
    panes,
    getCatalog: () => catalog,
    setCompany(next) {
      companyState = { ...next };
      authPending = false;   // 登入／登出／過期都是確定的狀態
      if (loaded) renderCatalog();
      for (const fn of companySubs) fn({ ...companyState });
    },
    rerender: render,
  },
};

async function start() {
  renderSkeleton(showcaseEl);
  render();
  // 最多等 1.5 秒：後端慢或掛掉就先全部顯示，讀到再重畫
  const vis = API_BASE ? loadGuestHide().then(() => { if (loaded) { renderCatalog(); promptIfHidden(); } }) : Promise.resolve();
  try {
    const res = await fetch('shell/catalog.json');
    catalog = (await res.json()).tools || [];
  } catch {
    catalog = [];
  }
  // 有存憑證（登入者）：隱藏清單對他們沒影響，不等，直接開網址上的工具
  if (!hasCred()) await Promise.race([vis, new Promise((r) => setTimeout(r, 1500))]);
  loaded = true;
  renderCatalog();
  if (hnPending) applyHandoff(); else applyHash();
  render();
  promptIfHidden();
}

// ---- 狀態列與安裝教學 ----
const status = initStatus({ root: $('status'), shell: window.tbxShell, openInstall });
// 手機狀態收在「工具」面板裡：有需要注意的狀態時在「工具」鈕上加提示點
window.tbxShell.onStatus(() => toolbar.setAlert(statuses.get('company')?.state === 'warn'));
initApiEnv({ shell: window.tbxShell });
Promise.resolve(initCompany({ shell: window.tbxShell, button: $('company-btn') }))
  .catch(() => {})
  // 有存憑證但連不上後端（狀態列「無法確認登入狀態」）：不當訪客，工具照常顯示、不跳登入框
  .then(() => { authPending = statuses.get('company')?.state === 'warn'; if (loaded) { renderCatalog(); promptIfHidden(); } });
// 偵測不到外掛時不自動跳出教學；使用者按頂列膠囊／「安裝外掛」才開。
status.runAll();

start();
