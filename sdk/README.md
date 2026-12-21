# 工具 SDK

**工具只能用這裡列出的功能。** 工具頁一開始 `import { tb } from '../../sdk/toolbox.js'; tb.init('工具id');`。

## 內容保留規則

- 工具內切換功能（分頁、模式）一律用 `hidden` 隱藏切換，**不重建畫面**，內容才不會消失。
- 不要把使用者填的內容寫進 localStorage 或硬碟；重新整理或關閉分頁可以清除內容。
- 只有工具自己的「清空」按鈕可以刪除內容。範例見 `tools/sample/`。

## 基礎

| 函式 | 說明 | 範例 |
|---|---|---|
| `tb.init(toolId)` | 設定工具 id，日誌、素材、後端呼叫都帶這個 id | `tb.init('sample')` |
| `tb.files.bind(el, opts)` | 點擊選檔、拖曳放入、Ctrl+V 貼上；`opts = { accept, multiple, max, passRejected, onFiles(files, { truncated }) }`；`passRejected` 會把格式不符的檔案也交給 `onFiles`（排在後面），由工具顯示略過原因 | `tb.files.bind(drop, { accept: 'image/*', max: 20, onFiles })` |
| `tb.stampName(date, n)` | 產生下載檔名 `YYMMDDHHMM_n` | `tb.stampName(new Date(), 1)` |
| `tb.download(blob, name)` | 下載單一檔案 | `tb.download(blob, tb.stampName(new Date(), 1) + '.png')` |
| `tb.download.batch(items, { rng })` | 批次下載，每張間隔 500～1000ms | `await tb.download.batch([{ blob, name }])` |
| `tb.log.error(code)` | 回報錯誤代碼（只留小寫英數與 `_.-`，最長 60 字），失敗靜默 | `tb.log.error('save-failed')` |
| `tb.log.use(act, { n, mode })` | 使用紀錄（管理頁操作紀錄「使用」類）：`act` 為 `open` 進入／`download` 下載／`super8` 載入 Super8，`n` 張數或支數，`mode` 為 LINE 推播版型 `news`／`ent`／`grid4`。只有員工編號登入才送，工具與動作要先加進 `server/core/usage.js` 白名單；`open` 同一人 30 分鐘只記一次；失敗靜默 | `tb.log.use('download', { n: 3 })` |

## 連線

| 函式 | 說明 | 範例 |
|---|---|---|
| `tb.ext.call(op, payload, { timeout })` | 呼叫外掛；3 秒沒回應就 reject，`code === 'no_extension'`；外掛回報失敗時 reject 帶 `code`、`error` | `await tb.ext.call('ping')` |
| `tb.ext.on(tool, cb)` | 訂閱外掛推播：工具背景模組（`ext.dir` 的 `init(ctx)`）用 `ctx.push(data)` 推來的資料交給 `cb(data)`；回傳取消訂閱函式；外掛重新載入後自動再訂閱 | `const off = tb.ext.on('ytdl', (s) => draw(s))` |
| `tb.api.call(path, { method, body, raw })` | 呼叫後端，自動帶公司憑證；`ok: false` 時 reject 帶 `code`；`body` 是 `FormData` 時以 multipart 原樣送出（回應照樣解析 JSON） | `await tb.api.call('/logs', { method: 'POST', body })` |
| `tb.api.call` 的錯誤分類／逾時／重試 | reject 的錯誤多帶 `kind`：`network`／`timeout`／`auth`／`rate_limit`／`http_4xx`／`http_5xx`／`unknown_state`（原有 `code`、`message`、`detail` 不變，新增 `status`、`attempts`）。**寫入類（非 GET）遇到連不上／逾時／5xx 一律是 `unknown_state`（可能已執行，原分類在 `e.cause`），不可自動重送**；`tb.api.isUnknownState(e)` 統一判斷「結果不明」。選項：`timeout`（毫秒，預設不逾時）、`retry`（次數）。GET 預設重試 1 次（只重試 network／timeout／5xx／429）；寫入類預設不重試，`retry` 要搭配 `idempotent: true`（後端有 sendId 之類去重）才生效。失敗與重試會以結構化物件 `console.warn('[tbx.api]', {…})`（不含 token 與 query），也可用 `globalThis.__tbxApiTelemetry = (event) => …` 接收 | `await tb.api.call('/fetch/article?url=…', { timeout: 20000 })` |
| `tb.assets.get(key)` | 取素材：公司模式先抓後端版，失敗退回通用版；回傳 `{ url }`、`{ upload: true }` 或 `null` | `const logo = await tb.assets.get('logo')` |
| `tb.assets.getPublic(key)` | 一律取通用版（不打後端），回傳同 `get` | 管理員要同時列出通用版時用 |
| `tb.assets.admin()` | 是否為網站管理密碼登入（`adm:1`）；是的話工具可把公司版與通用版都列出來（目前用在貼圖） | `if (tb.assets.admin()) …` |
| `tb.company.staff()` | 員工編號登入時回 `{ id, name, group }`，其他登入方式或未登入回 `null` | `const me = tb.company.staff()` |
| `tb.company.login()` | 請外殼跳出登入視窗（員工編號＋密碼） | `tb.company.login()` |
| `tb.busy(訊息或 null)` | 正在做不能中斷的事（例：上傳中）：關分頁、重新整理、離開網站前由瀏覽器確認；傳 `null` 解除。外殼切換工具不會中斷工具（iframe 只隱藏） | `tb.busy('影片上傳中')` |
| `tb.status.get(id)` | 讀外殼狀態（`{ state, text }`）；單獨開啟工具頁時回「請從小編工具箱開啟」 | `tb.status.get('extension')` |
| `tb.status.on(fn)` | 狀態改變時通知，回傳取消函式 | `const off = tb.status.on((id, v) => {})` |

## 新聞規則（網新快速排程同一套）
純函式、可單獨 import（不經過 `tb`），排程發布與圖片套版共用：
- `sdk/news-rules.js`：`autoLines(title)` 標題自動換行、`charWidth`、`frameForUrl(url)`（`/entertainment/` → `'ent'`，其他 `'news'`）、`buildLink(url, utm)`、`articleId`
- `sdk/news-article.js`：`parseArticle(html, url)` → `{ title, tags, images:[{url,caption}], fallbackCaption }`、`formatCopy({title, caption, tags})`（【標題】／圖說／#標籤）、`mainCaption`、`replaceTitleLine`、`bindTitle`＋`learnSeps`＋`titleAsOneLine`
- `sdk/news-sched.js`：排程時間（臉書範圍 10 分鐘～30 天）`defaultAt`、`combine`、`validate`、`formatTyping`、`step`、`fmtWhen`

文章 HTML 用後端 `tb.api.call('/fetch/article?url=…')` 取得，主圖用 `/fetch/image?url=…`。來源是 `unnn3ing-oss/schedulenewnet` 的 `web/rules.js`、`article.js`、`sched.js`，改動要和網新同步。
