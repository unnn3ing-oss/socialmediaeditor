import { _saveDraft } from './super8-editor.js';

const ORIGIN = 'https://console.no8.io';
const ACCESS = { origins: [ORIGIN + '/*'] };
const SOURCE_ORIGIN = 'https://unnn3ing-oss.github.io';
const SOURCE_PATH = '/socialmediaeditor/tools/linepush/';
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
  if (address?.origin !== SOURCE_ORIGIN || ![SOURCE_PATH, SOURCE_PATH + 'index.html'].includes(address.pathname)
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
