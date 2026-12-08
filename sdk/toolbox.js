// 工具唯一的入口：工具只能用這裡匯出的 tb。
import * as files from './files.js';
import { download, stampName } from './download.js';
import { createLog } from './log.js';
import { createExt } from './bridge.js';
import { createApi } from './api.js';
import { createAssets } from './assets.js';
import { createStatus } from './status.js';

const api = createApi();

// tool.json 只抓一次：同時要好幾個素材時共用同一個請求。
let toolSpec = null;
async function getSpec(key) {
  if (!toolSpec) {
    toolSpec = fetch(new URL('tool.json', location.href)).then((r) => r.json()).then((j) => j.assets || {}).catch(() => ({}));
  }
  return (await toolSpec)[key] || null;
}
// 已登入，或外殼還在確認存著的憑證（pending）：拿公司素材（憑證無效時後端拒絕，assets.js 自動退回通用版）
function isCompany() {
  try { const c = window.parent !== window && window.parent.tbxShell?.company(); return Boolean(c && (c.unlocked || c.pending)); } catch { return false; }
}
// 網站用管理密碼登入（公司憑證帶 adm:1）：素材公司版與通用版都列出來
function isAdmin() {
  try { const c = window.parent !== window && window.parent.tbxShell?.company(); return Boolean(c && c.unlocked && c.admin); } catch { return false; }
}

// 員工登入的資料 { id, name, group }；沒登入（或舊版管理員憑證）回 null
function staffInfo() {
  try { const c = window.parent !== window && window.parent.tbxShell?.company(); const s = c && c.unlocked && c.staff; return s ? { id: s.id, name: s.name, group: s.group } : null; } catch { return null; }
}
// 請外殼跳出登入視窗（單獨開啟工具頁時無效，靜默）
function login() {
  try { window.parent.dispatchEvent(new window.parent.CustomEvent('tbx:company-login', { detail: { fresh: true } })); } catch { /* 靜默 */ }
}

// 工具正在做不能中斷的事（例：影片上傳中）：關分頁／重新整理／離開網站前先由瀏覽器確認。
//   在外殼裡交給外殼（外殼切工具時 iframe 只是隱藏、不會中斷）；單獨開啟工具頁時自己掛 beforeunload。
let busyMsg = null;
function onUnload(e) { if (!busyMsg) return; e.preventDefault(); e.returnValue = busyMsg; return busyMsg; }
function busy(msg) {
  busyMsg = msg ? String(msg) : null;
  let viaShell = false;
  try {
    if (window.parent !== window && window.parent.tbxShell?.setBusy) { window.parent.tbxShell.setBusy(tb.toolId || 'unknown', busyMsg); viaShell = true; }
  } catch { viaShell = false; }
  window.removeEventListener('beforeunload', onUnload);
  if (!viaShell && busyMsg) window.addEventListener('beforeunload', onUnload);
}

// 使用紀錄（後端 /usage → 管理頁操作紀錄）：只有員工編號登入時才送；失敗一律靜默，不影響工具
//   act：open 進入工具頁／download 下載／super8 載入 Super8；extra：{ n 張數或支數, mode LINE 推播版型 'news'|'ent'|'grid4' }
function makeLog(toolId) {
  const log = createLog(toolId);
  const send = (body) => { try { api.call('/usage', { method: 'POST', body }).catch(() => {}); } catch { /* 靜默 */ } };
  // 工具頁剛載入時外殼可能還在確認憑證（pending）：每 0.5 秒再看一次，最多等 10 秒
  const whenStaff = (fn, tries = 20) => {
    if (staffInfo()) return fn();
    if (tries > 0 && isCompany()) setTimeout(() => whenStaff(fn, tries - 1), 500);
  };
  log.use = (act, extra = {}) => {
    try {
      const body = { tool: toolId, act };
      if (Number.isInteger(extra.n) && extra.n > 0) body.n = Math.min(extra.n, 999);
      if (extra.mode) body.mode = extra.mode;
      whenStaff(() => send(body));
    } catch { /* 靜默 */ }
  };
  return log;
}

export const tb = {
  toolId: null,
  init(toolId) {
    tb.toolId = toolId;
    tb.log = makeLog(toolId);
    return tb;
  },
  files,
  download,
  stampName,
  log: makeLog('unknown'),
  ext: createExt(),
  api,
  assets: createAssets({ api, getSpec, isCompany, isAdmin }),
  status: createStatus(),
  company: { staff: staffInfo, login },
  busy,
};

globalThis.tb = tb;
