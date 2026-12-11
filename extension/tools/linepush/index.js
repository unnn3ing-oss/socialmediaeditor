import { _saveDraft } from './super8-editor.js';
import { _createDraft, _openTemplateList } from './super8-template.js';
import { _composeDraft } from './super8-compose.js';

const ORIGIN = 'https://console.no8.io';
const ACCESS = { origins: [ORIGIN + '/*'] };
// 兩個網站並存：GitHub Pages（子路徑）與 Cloudflare（根路徑）。
const SOURCE_PATHS = { 'https://unnn3ing-oss.github.io': '/socialmediaeditor/tools/linepush/', 'https://toolbox-site.19jpz-3.workers.dev': '/tools/linepush/' };
const fromLinepush = (address) => { const base = Object.hasOwn(SOURCE_PATHS, address?.origin) ? SOURCE_PATHS[address.origin] : null; return base !== null && [base, base + 'index.html'].includes(address.pathname); };
const MAX_BYTES = 2 * 1024 * 1024;
const activeTabs = new Set();

const fail = (code, error) => ({ ok: false, code, error });

function httpsLink(value) {
  if (typeof value !== 'string' || value.length > 4096 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

export function _validatePayload(input) {
  const { image, width, height, areas } = input || {};
  if (width !== 1040 || !Number.isInteger(height) || height < 520 || height > 2080) return null;
  if (typeof image !== 'string' || !image.startsWith('/9j/') || image.length > 4 * Math.ceil(MAX_BYTES / 3)) return null;
  if (!Array.isArray(areas) || !areas.length || areas.length > 6) return null;
  const values = [];
  for (const area of areas) {
    if (!area || !httpsLink(area.url)) return null;
    const { x, y, width: w, height: h, url } = area;
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height) return null;
    if (values.some((a) => x < a.x + a.width && x + w > a.x && y < a.y + a.height && y + h > a.y)) return null;
    values.push({ x, y, width: w, height: h, url });
  }
  try { if (atob(image).length > MAX_BYTES) return null; } catch { return null; }
  return { image, width, height, areas: values };
}

export async function super8_save_draft(input, sender) {
  const address = URL.canParse(sender?.url) ? new URL(sender.url) : null;
  if (!fromLinepush(address)
      || !Number.isInteger(sender?.tab?.id)) return fail('forbidden', '請從小編工具箱的 LINE 推播使用。');
  const payload = _validatePayload(input);
  if (!payload) return fail('bad_request', '推播圖片或每格網址不符合 Super8 規格。');
  if (!await chrome.permissions.contains(ACCESS)) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('tools/linepush/super8-access.html') });
    return fail('super8_permission', '請在新分頁允許外掛存取 Super8，完成後回 LINE 推播再按一次。');
  }
  const tabs = (await chrome.tabs.query({ url: ACCESS.origins, windowId: sender.tab.windowId })).filter((tab) => Number.isInteger(tab.id));
  if (!tabs.length) return fail('super8_no_tab', '請在同一個 Chrome 視窗開啟 Super8 的空白「圖文訊息」編輯器。');
  if (tabs.length !== 1) return fail('super8_many_tabs', '請在這個 Chrome 視窗只保留要代填的一個 Super8 分頁。');
  const [tab] = tabs;
  if (activeTabs.has(tab.id)) return fail('super8_busy', '正在儲存 Super8 草稿，請稍候。');
  activeTabs.add(tab.id);
  try {
    const [response] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: _saveDraft, args: [payload] });
    if (response?.result?.saved === true) {
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      return { ok: true, data: { saved: true } };
    }
    if (response?.result?.editor) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    return fail('super8_editor', response?.result?.message || '請開啟 Super8 的空白「圖文訊息」編輯器再試。');
  } catch {
    return fail('super8_editor', '無法確認 Super8 是否已儲存草稿。請先查看 Super8 草稿，確認後再重試。');
  } finally {
    activeTabs.delete(tab.id);
  }
}

export function _templatePayload(input) {
  const { target, name, mode, cards } = input || {};
  const orgName = input?.orgName === undefined ? '' : input.orgName;
  if (typeof orgName !== 'string' || [...orgName].length > 40 || /[\x00-\x1f\x7f<>]/.test(orgName)) return null;
  if (typeof target !== 'string' || target.length > 150 || !URL.canParse(target)) return null;
  const url = new URL(target);
  const match = /^\/broadcast\/([A-Za-z0-9_-]{4,40})\/?$/.exec(url.pathname);
  if (url.origin !== ORIGIN || url.username || url.password || !match || url.search || url.hash) return null;
  const slots = mode === 'news' ? 6 : mode === 'ent' ? 4 : 0;
  if (!slots || typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f]/.test(name)
      || !Array.isArray(cards) || cards.length !== 2) return null;
  const checked = cards.map(_validatePayload);
  if (checked.some((card) => !card || card.areas.length !== slots)) return null;
  const method = input.method === undefined ? 'copy' : input.method;
  if (!['copy', 'new'].includes(method)) return null;
  const base = { method, org: match[1], orgName: orgName.trim().replace(/\s+/g, ' '), name: name.trim() };
  if (method === 'copy') return { ...base, cards: checked.map((card) => ({ image: card.image, urls: card.areas.map(({ url }) => url) })) };
  // 新增群發：推播通知最多 100 字、單行；快速回覆最多 5 個，按鈕文字與回傳內容各 20 字
  const notice = input.notice === undefined ? '' : input.notice;
  const replies = input.quickReplies === undefined ? [] : input.quickReplies;
  const plain = (value, max) => typeof value === 'string' && value.trim() === value && [...value].length <= max && !/[\x00-\x1f\x7f]/.test(value);
  if (!plain(notice, 100) || !Array.isArray(replies) || replies.length > 5
      || !replies.every((r) => r && plain(r.label, 20) && plain(r.text, 20) && r.label && r.text)) return null;
  return { ...base, notice, quickReplies: replies.map(({ label, text }) => ({ label, text })), cards: checked };
}

let creatingTemplateDraft = false;
export async function super8_create_draft(input, sender) {
  const address = URL.canParse(sender?.url) ? new URL(sender.url) : null;
  if (!fromLinepush(address)
      || !Number.isInteger(sender?.tab?.id)) return fail('forbidden', '請從小編工具箱的 LINE 推播使用。');
  const payload = _templatePayload(input);
  if (!payload) return fail('bad_request', '請確認群發列表網址、名稱及兩頁的完整圖卡和網址。');
  if (creatingTemplateDraft) return fail('super8_busy', '正在建立 Super8 草稿，請稍候。');
  creatingTemplateDraft = true;
  let tab;
  try {
    if (!await chrome.permissions.contains(ACCESS)) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('tools/linepush/super8-access.html'), windowId: sender.tab.windowId });
      return fail('super8_permission', '請在新分頁完成首次授權，再回 LINE 推播開始建立草稿。');
    }
    const url = ORIGIN + '/broadcast/' + payload.org;
    tab = await chrome.tabs.create({ url, windowId: sender.tab.windowId });
    if (!Number.isInteger(tab?.id)) return fail('super8_tab', '無法開啟 Super8 群發分頁。');
    activeTabs.add(tab.id);
    // Super8 會沿用上次的組織（例如停在娛樂），先切組織、回到指定群發列表，確認後才開始複製範本。
    // 切組織或換頁可能讓頁面重新載入，所以每次載入完成就重跑一次確認步驟，最多 6 次。
    const deadline = Date.now() + 60000;
    let passes = 0;
    while (Date.now() < deadline && passes < 6) {
      const current = await chrome.tabs.get(tab.id);
      if (current.status === 'complete' && current.url && URL.canParse(current.url)) {
        const destination = new URL(current.url);
        if (destination.origin === ORIGIN && /\/login(?:\/|$)/.test(destination.pathname)) {
          return fail('super8_login', '請先登入 Super8，再回 LINE 推播重新建立草稿。');
        }
        if (destination.origin === ORIGIN) {
          passes++;
          let opened = null;
          try {
            [{ result: opened } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: _openTemplateList, args: [{ org: payload.org, orgName: payload.orgName }] });
          } catch { opened = { retry: true }; }   // 換頁時腳本會中斷，等下一次載入完成再確認
          if (opened?.ready === true) {
            const func = payload.method === 'new' ? _composeDraft : _createDraft;
            const [response] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: [payload] });
            return response?.result?.saved === true ? { ok: true, data: { saved: true } }
              : fail('super8_draft', response?.result?.message || '無法確認草稿結果，請先查看 Super8。');
          }
          if (opened && !opened.retry) return fail('super8_tab', opened.message || '指定的 Super8 群發列表未載入，請檢查登入和權限。');
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return fail('super8_tab', '指定的 Super8 群發列表未載入，請檢查登入和權限。');
  } catch {
    return fail('super8_draft', '無法確認草稿結果，請先查看 Super8，再決定是否重試。');
  } finally {
    if (tab?.id != null) activeTabs.delete(tab.id);
    creatingTemplateDraft = false;
  }
}
