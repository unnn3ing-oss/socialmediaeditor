// 影片發布：NAS 資料夾的純邏輯（路徑顯示、日期與時段、根目錄檢查、授權狀態文字、錯誤說明）。
// 真正組資料夾與讀檔都在下載助手（tools/ytdl/host/nas.py）；這裡的路徑只用來顯示。
export const PERIODS = ['午間', '晚間'];
export const NOON_CUTOFF_HOUR = 16;   // 16:00 前預設午間，之後晚間；畫面上可手動切換
const STORE_KEY = 'tbx.fbvideo.nasRoot';
const ARCHIVE_KEY = 'tbx.fbvideo.nasArchive';
const MAX_ROOT = 400;
const pad = (n) => String(n).padStart(2, '0');

export const defaultPeriod = (now = new Date()) => (now.getHours() < NOON_CUTOFF_HOUR ? '午間' : '晚間');
export const dayText = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? { month, day } : null;
}

// 只用來顯示：月份資料夾不補零（12月、1月），日期碼補零（1219、0105）
export function folderText(root, month, day, period) {
  const sep = root.includes('\\') || /^[A-Za-z]:/.test(root) ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  return [base, `${month}月`, `${pad(month)}${pad(day)}${period}`, '網新自製純影', 'TO社群'].join(sep);
}

export function rootProblem(root) {
  const text = String(root || '').trim();
  if (!text) return '請先填 NAS 根目錄。';
  if (text.length > MAX_ROOT) return 'NAS 根目錄太長。';
  if ([...text].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return 'NAS 根目錄含有不能用的字元。';
  if (text.split(/[\\/]+/).includes('..')) return 'NAS 根目錄不能含有「..」。';
  if (/^\\\\[^\\/]+[\\/][^\\/]+/.test(text) || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('/')) return '';
  return '請填 \\\\伺服器\\資料夾、Z:\\ 或 /Volumes/ 開頭的完整路徑。';
}

export function loadRoot(store) {
  try { return String(store?.getItem(STORE_KEY) || '').trim(); } catch { return ''; }
}
export function saveRoot(store, root) {
  try {
    const text = String(root || '').trim();
    if (text) store?.setItem(STORE_KEY, text); else store?.removeItem(STORE_KEY);
  } catch { /* 瀏覽器不讓存就只用這次 */ }
}

// 上傳完成後自動把影片與 txt 搬進同資料夾的「已傳」；預設開，取消勾選存 '0'
export function loadArchive(store) {
  try { return store?.getItem(ARCHIVE_KEY) !== '0'; } catch { return true; }
}
export function saveArchive(store, on) {
  try { store?.setItem(ARCHIVE_KEY, on ? '1' : '0'); } catch { /* 瀏覽器不讓存就只用這次 */ }
}

// 確定上傳完成：臉書每個工作都已被接受（處理中／已排程／已發布／草稿，或已上傳且已送出），沒有還在傳的，Instagram 也都結束且沒失敗
const DONE_STATES = new Set(['processing', 'scheduled', 'published', 'draft']);
//   送出時勾選的每個平台（video.expectPages，臉書粉專＋IG）都必須有對應的工作；少一個（例如 IG 沒建起來）就不算完成
export function uploadConfirmed(video, igJobs = []) {
  const jobs = Array.isArray(video?.jobs) ? video.jobs : [];
  if (!video?.sent || !(jobs.length || igJobs.length)) return false;
  const ok = (j) => DONE_STATES.has(j.state) || (j.state === 'uploaded' && j.sent === true);
  const expected = Array.isArray(video.expectPages) ? video.expectPages : [];
  const have = new Set([...jobs, ...igJobs].map((j) => j.page));
  return expected.every((page) => have.has(page)) && jobs.every(ok) && igJobs.every(ok);
}

// 授權狀態：ok＝帶入 txt 內容；none＝沒有同名 txt；warn＝有問題，不自動配對
export function licenseState(item) {
  if (item?.license) return { kind: 'ok', text: item.license };
  switch (item?.licenseNote) {
    case 'name_conflict': return { kind: 'warn', text: '有多支影片名稱太像，授權文字未配對' };
    case 'many_notes': return { kind: 'warn', text: '對到多個 txt，授權文字未配對' };
    case 'unreadable': return { kind: 'warn', text: '同名 txt 無法讀取，請自行填授權' };
    default: return { kind: 'none', text: '沒有同名 .txt，授權欄留空' };
  }
}

export function nasMessage(error) {
  switch (error?.code) {
    case 'nas_folder_missing': return '找不到這一天的資料夾。可能還沒建立，或根目錄不對。可以改日期、換午間／晚間，或檢查「NAS 路徑設定」。';
    case 'nas_no_access': return '下載助手沒有權限讀取這個資料夾。請先在檔案總管開啟同一路徑確認可以進入。';
    case 'nas_unreachable': return '下載助手連不到這個資料夾，請確認這台電腦連得到 NAS。';
    case 'host_outdated': return '請到「YT 批量下載」更新下載助手後重試。';
    case 'host_disconnected': return '請到「YT 批量下載」安裝並啟動下載助手。';
    case 'no_extension':
    case 'unknown_op': return '請到「YT 批量下載」確認小編工具箱外掛已安裝且為最新版本。';
    case 'nas_dest_exists': return '「已傳」資料夾裡已有同名檔案，沒有移動。請自行整理。';
    case 'nas_changed': return 'NAS 上的影片已被改動或移走，沒有移動。';
    case 'nas_partial': return '影片已移到「已傳」，但文字檔沒有移動，請自行處理。';
    case 'nas_move_failed': return '無法移動檔案，請確認 NAS 連線。';
    case 'bad_request': return '日期、時段或 NAS 根目錄不正確。';
    case 'company_file_unavailable':
    case 'stale_ticket': return '影片讀取期限已結束，請按「重新讀取」。';
    default: return error?.message || '讀取失敗，請重試。';
  }
}

export const itemKey = (folder, item) => [folder, item.name, item.size, item.mtime].join('|');

// 卡片標題：去掉副檔名與開頭的 Reels_／Shorts_（和影片進列表後的顯示一致）
export const cardTitle = (name) => String(name || '').replace(/\.(mp4|mov)$/i, '').replace(/^(reels|shorts)_/i, '').trim() || String(name || '');
