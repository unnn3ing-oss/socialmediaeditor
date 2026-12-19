// YT 批量下載：外掛背景模組（由工具箱核心載入，匯出的函式就是 op，網頁用 `ytdl.<名稱>` 呼叫）。
// 負責 Native Messaging 連線與下載清單，網頁關著下載也照跑；網頁只是清單的畫面。
// 協定見 tools/ytdl/PROTOCOL.md。模組最上層不碰 chrome.*，需要的都在 init() 裡。
import { HOST_NAME, webBaseOf } from "./lib/constants.js";
import { classifyConnectError } from "./lib/platform.js";
import { applyUpdate, collectUpdateInfo } from "./lib/update-pipeline.js";
import { createCheckRunner, recordCheck, recordFailure } from "./lib/update-state.js";
import { createController } from "./lib/queue-controller.js";
import { OUTPUT_DIR_LOCKED_TEXT } from "./lib/queue.js";
import { NOT_CONNECTED_TEXT, diagnosticsReply } from "./lib/diagnostics.js";
import { injectBridge } from "./lib/inject.js";
import { describeTab } from "./lib/page.js";
import { isYouTubeUrl } from "./lib/urls.js";
import { findCover } from "./lib/cover.js";
import { toBase64 } from "./lib/base64.js";

const NOT_READY = { ok: false, code: "not_ready", error: "下載功能還沒啟動，請重新整理頁面或重新載入外掛" };
const NOT_CONNECTED = "尚未連線下載助手";
const STORAGE_QUEUE = "ytdl-queue";
const UPDATE_ALARM = "ytdl-check-update";

let ctx = null;            // init 之後才有
let port = null;           // Native Messaging 連線
let status = { state: "stopped", ready: null, detail: null };
let controllerReady = null; // Promise<controller>
let updating = false;
let listenersAdded = false;
let checks = null;
let checkedOnConnect = false;
let requestSeq = 0;
const waiting = new Map();
const companyGrants = new Map(); // browser tab -> document and rows explicitly requested there
const nasGrants = new Map(); // browser tab -> document and NAS video tickets that document listed
const MAX_NAS_TICKETS = 300;

const snapshot = () => ({ type: "status", ...status });
const emit = (data) => { try { ctx?.push(data); } catch { /* 沒人訂閱 */ } };

function setStatus(next) {
  status = next;
  emit(snapshot());
}

// ---- 對下載助手發的請求（reqId 前綴 "bg:"，和助手主動送的事件分開）----
const host = {
  connected: () => Boolean(port) && status.state === "running",
  companyTransfer: () => status.ready?.companyTransfer === true,
  nasFolder: () => status.ready?.nasFolder === true,
  companyCleanup: () => status.ready?.companyCleanup === true,
  nasInfo: () => status.ready?.nasInfo === true,
  igPrepare: () => status.ready?.igPrepare === true,
  version: () => status.ready?.hostVersion ?? null,
  outputDir: () => status.ready?.outputDir ?? null,
  send(message) {
    if (!port) throw new Error(NOT_CONNECTED);
    port.postMessage(message);
  },
  request(message, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      if (!port) { reject(new Error(NOT_CONNECTED)); return; }
      const reqId = `bg:${++requestSeq}`;
      const timer = setTimeout(() => {
        waiting.delete(reqId);
        reject(new Error("逾時，沒有收到回應"));
      }, timeoutMs);
      waiting.set(reqId, { resolve, reject, timer });
      port.postMessage({ ...message, reqId });
    });
  },
};

function failWaiting(error) {
  for (const { reject, timer } of waiting.values()) {
    clearTimeout(timer);
    reject(error);
  }
  waiting.clear();
}

// ---- 下載清單：開機時從 storage 還原、最多每 500ms 存一次、最多每 200ms 推給網頁一次 ----
let saveTimer = null;
let latestQueue = null;
function saveQueue(state) {
  latestQueue = state;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const items = latestQueue.items.map(({ fileTicket, ...item }) => item);
    try { Promise.resolve(chrome.storage.local.set({ [STORAGE_QUEUE]: { ...latestQueue, items } })).catch(() => {}); } catch { /* 存不了就算了 */ }
  }, 500);
}

let pushTimer = null;
let lastPush = 0;
function pushQueue() {
  const wait = 200 - (Date.now() - lastPush);
  if (wait > 0) {
    pushTimer ??= setTimeout(() => { pushTimer = null; pushQueue(); }, wait);
    return;
  }
  lastPush = Date.now();
  controllerReady?.then((controller) => emit({ type: "queue_state", state: controller.getState() }));
}

function onHostMessage(msg) {
  if (msg.type === "ready") {
    setStatus({ state: "running", ready: msg, detail: null });
    controllerReady?.then((controller) => controller.onHostConnected(msg));
    if (!checkedOnConnect) {
      checkedOnConnect = true;
      checks?.trigger();
    }
    return;
  }
  const waiter = typeof msg.reqId === "string" && msg.reqId.startsWith("bg:") ? waiting.get(msg.reqId) : null;
  controllerReady?.then((controller) => controller.onHostEvent(msg));
  if (waiter) {
    clearTimeout(waiter.timer);
    waiting.delete(msg.reqId);
    waiter.resolve(msg);
  }
}

function connect() {
  if (port) return;
  const p = chrome.runtime.connectNative(HOST_NAME);
  port = p;
  p.onMessage.addListener(onHostMessage);
  p.onDisconnect.addListener(() => {
    const message = chrome.runtime.lastError?.message;
    const kind = classifyConnectError(message);
    if (port === p) port = null;
    failWaiting(new Error("與下載助手的連線中斷"));
    controllerReady?.then((controller) => controller.onHostDisconnected());
    const state = kind === "not_installed" ? "not_installed" : kind === "forbidden" ? "forbidden" : "stopped";
    setStatus({ state, ready: null, detail: message ?? null });
  });
}

// 主動斷開（更新後要重新啟動下載助手用新檔案），不當成錯誤。
function disconnect() {
  const p = port;
  if (!p) return;
  port = null;
  try { p.disconnect(); } catch { /* 已經斷了 */ }
  failWaiting(new Error("與下載助手的連線中斷"));
  controllerReady?.then((controller) => controller.onHostDisconnected());
  setStatus({ state: "stopped", ready: null, detail: null });
}

// ---- op 外殼：統一回 {ok,data} / {ok:false,error,code?}，init 前呼叫回錯誤不拋例外 ----
function fromReply(reply) {
  if (reply && reply.ok === false) return { ok: false, error: reply.error ?? "失敗", ...(reply.code ? { code: reply.code } : {}) };
  const { ok, ...data } = reply ?? {};
  return { ok: true, data };
}

async function withController(fn) {
  if (!ctx || !controllerReady) return NOT_READY;
  try {
    return await fn(await controllerReady);
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), code: error?.code ?? "op_failed" };
  }
}

const queueOp = (fn) => async (payload = {}) => withController(async (controller) => fromReply(await fn(controller, payload)));

// ---- 狀態與連線 ----
export async function get_status() {
  if (!ctx) return NOT_READY;
  const { type, ...data } = snapshot();
  return { ok: true, data };
}

export async function start() {
  if (!ctx) return NOT_READY;
  try {
    connect();
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
  return { ok: true, data: {} };
}

export async function set_output_dir({ path } = {}) {
  if (!ctx) return NOT_READY;
  if (!host.connected()) return { ok: false, error: "請先連線下載助手" };
  // 一個工作會把影片和封面都寫進開始時的資料夾：換資料夾要等下一個工作
  if ((await controllerReady).outputDirLocked()) return { ok: false, error: OUTPUT_DIR_LOCKED_TEXT };
  try {
    const event = await host.request({ type: "set_config", outputDir: path });
    if (event.type !== "config") return { ok: false, error: event.message ?? "無法使用這個資料夾" };
    status = { ...status, ready: { ...status.ready, outputDir: event.outputDir } };
    emit(snapshot());
    return { ok: true, data: { outputDir: event.outputDir } };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// 「檢查環境」：下載助手看看裝了什麼、什麼能跑；帶 fix 就先修復安全可修的部分。
export async function doctor({ fix } = {}) {
  if (!ctx) return NOT_READY;
  if (!host.connected()) return { ok: false, error: "尚未連線下載助手。連不上的時候，重新執行安裝檔就會自動檢查並修復。" };
  try {
    const event = await host.request({ type: "doctor", extensionId: chrome.runtime.id, fix: fix === true }, 120000);
    if (event.type !== "doctor") return { ok: false, error: event.message ?? "檢查失敗" };
    return { ok: true, data: { checks: event.checks, fixed: event.fixed } };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// 「複製診斷資訊」：下載助手產生純文字報告（版本、環境檢查、近期紀錄），交給網頁複製。
export async function diagnostics() {
  if (!ctx) return NOT_READY;
  if (!host.connected()) return { ok: false, error: NOT_CONNECTED_TEXT };
  try {
    const reply = diagnosticsReply(await host.request({ type: "diagnostics" }, 60000));
    return reply.ok ? { ok: true, data: { text: reply.text } } : { ok: false, error: reply.error };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// 「更新下載引擎（yt-dlp）」：等下載助手回 engine_updated 再回覆。
export async function update_engine() {
  if (!ctx) return NOT_READY;
  if (!host.connected()) return { ok: false, error: NOT_CONNECTED };
  try {
    const event = await host.request({ type: "update_engine" }, 290000);
    if (event.type === "error") return { ok: false, error: event.message ?? "更新失敗" };
    return { ok: true, data: { ytdlpVersion: event.ytdlpVersion ?? null } };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// ---- 下載助手自動更新（只比對 tools/ytdl/host/ 這層的 *.py）----
const hostRequestIfConnected = () => (host.connected() ? (message, timeout) => host.request(message, timeout) : null);

const currentUpdateInfo = () => collectUpdateInfo({ hostRequest: hostRequestIfConnected(), hostVersion: host.version() });

export async function update_info() {
  if (!ctx) return NOT_READY;
  try {
    const info = await currentUpdateInfo();
    await recordCheck(info);
    return {
      ok: true,
      data: {
        current: info.current, hostVersion: info.hostVersion, latestSha: info.sha, date: info.date, message: info.message,
        hostCount: info.hostChanged.length, hostChecked: info.hostChecked, hasUpdate: info.hasUpdate,
      },
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export async function update_apply({ sha } = {}) {
  if (!ctx) return NOT_READY;
  if (updating) return { ok: false, error: "正在更新中" };
  if (!host.connected()) return { ok: false, error: "請先讓下載助手連線（按「啟動」），再更新" };
  updating = true;
  try {
    const info = await currentUpdateInfo();
    if (typeof sha === "string" && sha !== info.sha) return { ok: false, error: "GitHub 上又有更新的版本了，請再按一次「檢查更新」" };
    if (!info.hasUpdate) return { ok: true, data: { count: 0, nothing: true } };
    const result = await applyUpdate({
      info,
      hostRequest: (message, timeout) => host.request(message, timeout),
      onProgress: (p) => emit({ type: "update_progress", ...p }),
    });
    // 下載助手用新檔案重新啟動：斷開後重新連線（不重新載入外掛）。
    disconnect();
    setTimeout(() => { try { connect(); } catch { /* 網頁會顯示未連線，可按啟動 */ } }, 800);
    return { ok: true, data: { count: result.count } };
  } catch (error) {
    return { ok: false, error: error.message, code: error.code ?? undefined };
  } finally {
    updating = false;
  }
}

// ---- 下載清單 ----
export const queue_get = queueOp((c) => ({ ok: true, state: c.getState() }));
export const queue_add = queueOp((c, { url }) => c.add(url));
export const queue_remove = queueOp((c, { uid }) => { c.remove(uid); return { ok: true }; });
export const queue_clear = queueOp((c) => c.clearAll());
export const queue_retry = queueOp((c, { uid }) => { c.retry(uid); return { ok: true }; });
export const queue_start = queueOp((c) => c.start());
export const queue_stop = queueOp((c) => { c.stop(); return { ok: true }; });
export const queue_copy_text = queueOp((c, { uid }) => c.copyText(uid));
export const queue_download_cover = queueOp((c, { uid }) => c.downloadCover(uid));
export const settings_set = queueOp((c, { settings }) => { c.setSettings(settings); return { ok: true }; });

// Company transfers must come from the published video tool and the tab that started the download.
function companyDocument(sender) {
  if (!Number.isInteger(sender?.tab?.id) || !sender.documentId || !URL.canParse(sender.url)) return null;
  const address = new URL(sender.url);
  const base = webBaseOf(address);
  const toolPath = base === null ? null : base + "tools/fbvideo/";
  return toolPath !== null && [toolPath, toolPath + "index.html"].includes(address.pathname)
    ? { tabId: sender.tab.id, documentId: sender.documentId } : null;
}
const companyOp = (op, supported = () => host.companyTransfer()) => async (payload = {}, sender) => withController(async (controller) => {
  const document = companyDocument(sender);
  if (!document) return { ok: false, code: "forbidden", error: "請從小編工具箱的影片發布使用" };
  if (!host.connected()) return { ok: false, code: "host_disconnected", error: "請先連線下載助手" };
  if (!supported()) return { ok: false, code: "host_outdated", error: "請先在 YT 批量下載更新下載助手" };
  return fromReply(await op(payload, controller, document));
});

async function companyRequest(message, eventType, timeout) {
  const event = await host.request(message, timeout);
  if (event.type !== eventType) return { ok: false, code: event.code, error: event.message || "下載助手無法處理公司影片" };
  const { type, reqId, ...result } = event;
  return result;
}

export const company_list = companyOp(({ url, limit }) =>
  companyRequest({ type: "company_list", url, limit }, "company_list_result", 118000));

export const company_download = companyOp(({ url, title, retry }, controller, { tabId, documentId }) => {
  const parsed = isYouTubeUrl(url) ? new URL(url) : null;
  const id = parsed?.pathname === "/watch" && parsed.searchParams.get("v");
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return { ok: false, code: "bad_request", error: "請選取有效的 YouTube 影片" };
  }
  return controller.addCompanyVideo({ id, title: typeof title === "string" ? title.slice(0, 500) : "", retry: retry === true }, (uid) => {
    const previous = companyGrants.get(tabId);
    const grants = previous?.documentId === documentId ? previous.grants : new Set();
    const existing = new Set(controller.getState().items.map((item) => item.uid));
    for (const previous of grants) if (!existing.has(previous)) grants.delete(previous);
    grants.add(uid);
    companyGrants.set(tabId, { documentId, grants });
  });
});

// NAS 資料夾：資料夾由下載助手依「根目錄、月、日、時段」組出，外掛只轉送這四個欄位；
// 列出的影片票證只授權給發出列表請求的那個分頁與文件。
export const nas_list = companyOp(async ({ root, month, day, period }, _controller, { tabId, documentId }) => {
  const result = await companyRequest({ type: "nas_list", root, month, day, period }, "nas_list_result", 55000);
  if (result.ok === false) return result;
  const previous = nasGrants.get(tabId);
  const tickets = previous?.documentId === documentId ? previous.tickets : new Set();
  for (const item of Array.isArray(result.items) ? result.items : []) if (typeof item?.ticket === "string") tickets.add(item.ticket);
  while (tickets.size > MAX_NAS_TICKETS) tickets.delete(tickets.values().next().value);
  nasGrants.set(tabId, { documentId, tickets });
  return result;
}, () => host.nasFolder());

// 影片卡片的片長與預覽圖：只接受這個分頁文件自己列出的 NAS 票證；助手讀影片頭可能很慢，所以逾時給長一點、列表先出來再逐支補。
export const nas_info = companyOp(async ({ ticket }, _controller, { tabId, documentId }) => {
  const grant = nasGrants.get(tabId);
  if (typeof ticket !== "string" || !(grant?.documentId === documentId && grant.tickets.has(ticket))) {
    return { ok: false, code: "stale_ticket", error: "影片讀取期限已結束，請重新讀取資料夾" };
  }
  return companyRequest({ type: "nas_info", ticket }, "nas_info_result", 55000);
}, () => host.nasInfo());

// 上傳完成後把影片與同名 txt 搬進同一個 TO社群 資料夾裡的「已傳」：只接受這個分頁文件自己列出的 NAS 票證，搬完票證即失效。
export const nas_archive = companyOp(async ({ ticket }, _controller, { tabId, documentId }) => {
  const grant = nasGrants.get(tabId);
  if (typeof ticket !== "string" || !(grant?.documentId === documentId && grant.tickets.has(ticket))) {
    return { ok: false, code: "stale_ticket", error: "影片讀取期限已結束，請重新讀取資料夾" };
  }
  const result = await companyRequest({ type: "nas_archive", ticket }, "nas_archive_result", 55000);
  if (result.ok !== false) grant.tickets.delete(ticket);
  return result;
}, () => host.nasFolder());

// 上傳完成後清掉助手自己下載的影片與封面：只接受「這個分頁文件自己下載」的票證（NAS 列出的不行，那邊走 nas_archive）。
const downloadTicket = (controller, { tabId, documentId }, ticket) => {
  const grant = companyGrants.get(tabId);
  return typeof ticket === "string" && ticket.length > 0 && grant?.documentId === documentId
    && controller.getState().items.some((item) => item.fileTicket === ticket && grant.grants.has(item.uid));
};
export const company_cleanup = companyOp(({ ticket }, controller, tab) =>
  downloadTicket(controller, tab, ticket)
    ? companyRequest({ type: "company_cleanup", ticket }, "company_cleanup_result", 30000)
    : badTicket, () => host.companyCleanup());

// YouTube 原圖封面（最大尺寸）：外掛有 i.ytimg.com 的權限，網頁自己抓會被跨來源擋住。只回 base64 的 JPEG。
export const company_cover = async ({ id } = {}, sender) => {
  if (!companyDocument(sender)) return { ok: false, code: "forbidden", error: "請從小編工具箱的影片發布使用" };
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id)) return { ok: false, code: "bad_request", error: "影片編號不正確" };
  const cover = await findCover(id);
  return cover ? { ok: true, data: { data: toBase64(cover.bytes) } } : { ok: false, code: "cover_not_found", error: "找不到封面圖片" };
};

function hasCompanyTicket(controller, { tabId, documentId }, ticket) {
  if (typeof ticket !== "string" || ticket.length === 0) return false;
  const nas = nasGrants.get(tabId);
  if (nas?.documentId === documentId && nas.tickets.has(ticket)) return true;
  const grant = companyGrants.get(tabId);
  return grant?.documentId === documentId && controller.getState().items.some(
    (item) => item.fileTicket === ticket && grant.grants.has(item.uid),
  );
}
// 影片進列表前整理成 Instagram Reels 收得下的格式（助手 igprep）：沒問題回原票證；整理過回指向暫存檔的新票證，
// 新票證同樣只授權給這個分頁文件（讀完最後一段助手就刪掉暫存檔）。重新編碼可能很久，所以逾時給 30 分鐘。
export const ig_prepare = companyOp(async ({ ticket }, controller, tab) => {
  if (!hasCompanyTicket(controller, tab, ticket)) return badTicket;
  const result = await companyRequest({ type: "ig_prepare", ticket }, "ig_prepare_result", 1800000);
  if (result.ok === false) return result;
  if (typeof result.ticket === "string" && result.ticket !== ticket) {
    const previous = nasGrants.get(tab.tabId);
    const tickets = previous?.documentId === tab.documentId ? previous.tickets : new Set();
    tickets.add(result.ticket);
    while (tickets.size > MAX_NAS_TICKETS) tickets.delete(tickets.values().next().value);
    nasGrants.set(tab.tabId, { documentId: tab.documentId, tickets });
  }
  return result;
}, () => host.igPrepare());
const badTicket = { ok: false, code: "stale_ticket", error: "影片讀取期限已結束，請重新準備" };
export const company_file_info = companyOp(({ ticket }, controller, tab) =>
  hasCompanyTicket(controller, tab, ticket)
    ? companyRequest({ type: "company_file_info", ticket }, "company_file_info_result")
    : badTicket);
export const company_file_read = companyOp(({ ticket, offset, length }, controller, tab) =>
  hasCompanyTicket(controller, tab, ticket)
    ? companyRequest({ type: "company_file_read", ticket, offset, length }, "company_file_read_result")
    : badTicket);

// ---- 目前分頁（側邊欄的「目前分頁」卡）：只回 YouTube／Instagram 網址的分頁；其他分頁回 null ----
// 不需要 tabs 權限：這些網站已在 host 權限內，Chrome 才會給網址與標題。
async function activeTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return describeTab(tab?.url, tab?.title);
  } catch { return null; }
}
let tabTimer = null;
function pushTab() {
  clearTimeout(tabTimer);
  tabTimer = setTimeout(async () => emit({ type: "current_tab", tab: await activeTab() }), 150);
}
export async function current_tab() {
  if (!ctx) return NOT_READY;
  return { ok: true, data: { tab: await activeTab() } };
}

// ---- 啟動 ----
async function backgroundCheck() {
  if (updating) return; // 更新正在寫同一批檔案
  try {
    await recordCheck(await currentUpdateInfo());
  } catch (error) {
    await recordFailure(error.message);
  }
}

async function ensureUpdateAlarm() {
  if (!(await chrome.alarms.get(UPDATE_ALARM))) {
    await chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: 360 });
  }
}

export function init(context) {
  ctx = context;
  port = null;
  status = { state: "stopped", ready: null, detail: null };
  checkedOnConnect = false;
  checks = createCheckRunner(backgroundCheck);

  controllerReady = Promise.resolve()
    .then(() => chrome.storage.local.get(STORAGE_QUEUE))
    .catch(() => ({}))
    .then((stored) => createController({
      host,
      save: saveQueue,
      notify: pushQueue,
      fetchFn: (url, options) => fetch(url, options),
      downloads: chrome.downloads,
      initial: stored?.[STORAGE_QUEUE] ?? null,
      prefetchTags: true, // 每支影片的說明文字都先讀好，網頁才能顯示
    }));

  ctx.onSubscribe((send) => {
    send(snapshot());
    controllerReady.then((controller) => send({ type: "queue_state", state: controller.getState() })).catch(() => {});
  });

  if (!listenersAdded) {
    listenersAdded = true;
    // 外掛重新載入後，已開著的工具箱分頁要補上 bridge（核心 bridge 能防重複注入）。
    chrome.runtime.onStartup?.addListener(() => { injectBridge(chrome); checks?.trigger(); });
    chrome.alarms?.onAlarm?.addListener((alarm) => { if (alarm.name === UPDATE_ALARM) checks?.trigger(); });
    chrome.tabs?.onActivated?.addListener(pushTab);
    chrome.tabs?.onRemoved?.addListener((tab) => { companyGrants.delete(tab); nasGrants.delete(tab); });
    chrome.windows?.onFocusChanged?.addListener(pushTab);
    chrome.tabs?.onUpdated?.addListener((_id, change, tab) => { if (tab?.active && (change.url || change.title || change.status === "complete")) pushTab(); });
  }
  injectBridge(chrome);
  ensureUpdateAlarm().catch(() => {});
}
