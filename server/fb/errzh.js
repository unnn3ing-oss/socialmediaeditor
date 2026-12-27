// 臉書錯誤訊息轉中文（2026-11-23）：依錯誤碼／子碼對照；對照不到＝「臉書回應錯誤（臉書碼 N）：原文」
//   程式判斷一律看錯誤碼（isRateLimit、isTokenError…），不看文字，所以改中文不影響邏輯。原文另存 GraphError.raw。
const TOKEN_SUB = {
  458: '使用者已移除這個 App 的授權',
  459: '使用者帳號需要到臉書確認身分',
  460: '使用者改過密碼，權杖已失效',
  463: '權杖已過期',
  464: '使用者帳號未驗證',
  467: '權杖無效'
};
const CODES = {
  1: '臉書暫時發生未知錯誤，請稍後再試',
  2: '臉書服務暫時無法使用，請稍後再試',
  3: '這個 App 沒有使用這項功能的權限',
  4: 'App 呼叫太頻繁，臉書暫時限流',
  10: '權限不足，App 沒有這項權限',
  12: '臉書已停用這項功能',
  17: '使用者帳號呼叫太頻繁，臉書暫時限流',
  32: '粉專呼叫太頻繁，臉書暫時限流',
  102: '登入工作階段已失效，請到管理頁更新權杖',
  190: '權杖失效或過期，請到管理頁更新權杖',
  341: '已達臉書發文上限，請稍後再試',
  368: '被臉書判定為濫用或違反社群守則，暫時封鎖這個動作',
  324: '缺少圖片檔，或圖片格式不符',
  351: '影片檔有問題，臉書無法讀取',
  352: '影片格式不支援',
  382: '影片檔太小',
  506: '重複貼文：臉書不接受和剛才相同的內容',
  613: '呼叫太頻繁，臉書暫時限流',
  803: '找不到這個物件（可能已刪除或沒有權限）',
  6000: '影片上傳失敗',
  6001: '影片上傳失敗，請重新上傳',
  80001: '粉專流量超過上限，臉書暫時限流',
  // 商業用途限流（graph-api/overview/rate-limiting）
  80000: '廣告洞察呼叫超過上限，臉書暫時限流', 80002: 'Instagram 呼叫超過上限，暫時限流', 80003: '自訂受眾呼叫超過上限，臉書暫時限流', 80004: '廣告管理呼叫超過上限，臉書暫時限流',
  80005: '名單型廣告呼叫超過上限，臉書暫時限流', 80006: 'Messenger 呼叫超過上限，臉書暫時限流', 80008: 'WhatsApp 管理呼叫超過上限，暫時限流', 80009: '商品目錄呼叫超過上限，臉書暫時限流', 80014: '商品目錄批次呼叫超過上限，臉書暫時限流'
};
// 子碼比主碼具體，優先用。來源（developers.facebook.com，2026-12-28 查閱）：
//   instagram-platform/instagram-graph-api/reference/error-codes（2207xxx）、video-api/guides/reels-publishing（13630xx、13631xx）、pages-api/error-codes
const SUB = {
  2207001: 'Instagram 伺服器錯誤，請稍後再試', 2207003: '下載素材逾時，請重試', 2207004: '圖片太大（上限 8 MB）', 2207005: '圖片格式不支援',
  2207006: '找不到素材，可能缺少權限或權杖過期', 2207008: '素材容器不存在或已過期，請稍後重試或重新上傳', 2207009: '圖片比例不符（需介於 4:5 與 1.91:1）',
  2207010: '內文超過上限（2,200 字、30 個主題標籤、20 個 @標註）', 2207020: '素材已過期，請重新上傳', 2207023: '媒體類型不正確',
  2207026: '影片格式不支援（請用 MOV 或 MP4）', 2207027: '素材還沒處理好，請稍後再發布', 2207028: '輪播需要 2～10 個項目', 2207032: '建立素材失敗，請重試',
  2207035: '影片不能指定商品標籤位置', 2207036: '圖片商品標籤必須指定位置', 2207037: '部分商品標籤無效或沒有權限', 2207040: '@標註超過 20 個',
  2207042: '已達 Instagram 每日發布上限', 2207050: 'Instagram 帳號受限（未啟用、需驗證或被限制）', 2207051: '被判定為垃圾訊息，暫時限制這個動作',
  2207052: '平台無法讀取素材網址', 2207053: '上傳發生未知錯誤，請重新上傳', 2207057: '封面時間點超出影片長度',
  1363040: '影片比例不支援（需介於 16:9 與 9:16）', 1363127: '影片解析度不足（至少 540×960）', 1363128: 'Reels 長度需為 3～90 秒', 1363129: '影片影格率需為 24～60 fps',
  2069030: '這個接口不支援', 2069031: '這個欄位不支援', 2069032: '這個呼叫需要粉專權杖', 2069033: '這項功能已停用或無法使用', 2853006: '這個身分沒有執行此工作的權限',
  2874008: '粉專追蹤者未滿 100，沒有洞察數據', 2932001: '只有公開貼文有洞察數據', 2932003: '分享的貼文只有原作者能看洞察或加強推廣', 2932004: '必須是貼文建立者',
  2932005: '提及粉專的貼文必須是自己發的才能操作', 2932006: '大頭貼照不支援洞察或加強推廣', 2932007: '封面照片不支援洞察或加強推廣', 2932009: '直播影片不支援洞察或加強推廣', 2932010: '這則貼文目前沒有洞察數據'
};
function zh100(subcode, raw) {
  if (/invalid cursor/i.test(raw)) return '翻頁位置失效，請重新整理後再查';
  if (subcode === 33 || /does not exist|cannot be loaded due to missing permissions/i.test(raw)) return '找不到這個物件（可能已刪除或沒有權限）';
  if (/scheduled publish time/i.test(raw)) return '排程時間不在允許範圍（至少 10 分鐘後、30 天內）';
  if (/too long|exceeds/i.test(raw)) return '內容太長';
  return '參數不正確';
}
export function zhError(code, subcode, raw) {
  raw = String(raw || '');
  const c = Number(code);
  const sub = Number(subcode) || 0;
  let zh = null;
  if (Object.hasOwn(SUB, sub)) zh = SUB[sub];
  else if (c === 190 && TOKEN_SUB[sub]) zh = TOKEN_SUB[sub] + '，請到管理頁更新權杖';
  else if (c === 100) zh = zh100(sub, raw);
  else if (c >= 200 && c <= 299) zh = '權限不足（缺少粉專發文或管理權限）';
  else if (CODES[c]) zh = CODES[c];
  const tag = c > 0 ? '（臉書碼 ' + c + (sub ? '-' + sub : '') + '）' : '';
  if (zh) return zh + tag;
  return '臉書回應錯誤' + tag + (raw ? '：' + raw : '');
}

// ---- Threads／Instagram 登入介面（2026-12-28）----
// 錯誤碼沿用 Graph API 的對照（developers.facebook.com/docs/graph-api/guides/error-handling/）；中文後面保留碼與原文供追查
const META = {
  1: '平台暫時發生未知錯誤，請稍後再試', 2: '服務暫時無法使用，請稍後再試', 3: '這個 App 沒有使用這項功能的權限',
  4: '呼叫太頻繁，暫時限流，請稍後再試', 10: '權限不足，請重新連結帳號並同意全部權限', 17: '這個帳號呼叫太頻繁，暫時限流，請稍後再試',
  102: '權杖失效或過期，請到管理頁重新連結', 190: '權杖失效或過期，請到管理頁重新連結', 341: '已達發文上限，請稍後再試',
  368: '被判定違反社群守則，暫時封鎖這個動作', 506: '重複貼文：不接受和剛才相同的內容', 613: '呼叫太頻繁，暫時限流，請稍後再試'
};
export function zhMeta(label, code, raw) {
  const text = String(raw || '').slice(0, 120);
  const c = Number(code);
  let zh = META[c] || (c >= 200 && c <= 299 ? '權限不足，請重新連結帳號並同意全部權限' : '');
  if (c === 100) zh = /at most|too long|exceeds/i.test(text) ? '內容太長' : '參數不正確或找不到物件';
  if (!zh && /^fatal$/i.test(text)) zh = '平台內部錯誤，未提供原因';
  if (!zh && /unknown error/i.test(text)) zh = '平台發生未知錯誤';
  if (!zh && /media download has failed/i.test(text)) zh = '平台下載圖片或影片失敗';
  if (!zh && /^HTTP 5\d\d$/.test(text)) zh = '平台暫時沒有回應，請稍後再試';
  return label + '：' + (zh || '回應錯誤') + (c > 0 ? '（碼 ' + c + '：' + text + '）' : '（' + text + '）');
}
// 容器的 error_message 代碼（developers.facebook.com/docs/threads/troubleshooting 只列代碼，中文依名稱翻譯）
const CONTAINER = {
  FAILED_DOWNLOADING_VIDEO: '影片下載失敗', FAILED_PROCESSING_AUDIO: '音訊處理失敗', FAILED_PROCESSING_VIDEO: '影片處理失敗',
  INVALID_ASPEC_RATIO: '影片長寬比不符', INVALID_BIT_RATE: '位元率不符', INVALID_DURATION: '影片長度不符', INVALID_FRAME_RATE: '影格率不符',
  INVALID_AUDIO_CHANNELS: '音訊聲道數不符', INVALID_AUDIO_CHANNEL_LAYOUT: '音訊聲道配置不符', UNKNOWN: '平台未說明原因'
};
export const zhContainer = (v) => { const s = String(v || '').slice(0, 100); return Object.hasOwn(CONTAINER, s) ? CONTAINER[s] + '（' + s + '）' : s; };
