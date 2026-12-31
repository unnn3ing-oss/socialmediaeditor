# 搬到 Cloudflare 的安全處理：發布包、CSP、預覽網址
- 狀態：進行中（開發分支 `claude/modest-pasteur-oxiyku`，未併入 main）　- 最後更新：2026-12-11
- 使用者需求：選方案 B（網站與 API 合併成單一 Worker）、風險處理照建議、用 `_headers` 加 CSP、預覽網址加 Cloudflare Access。GitHub 上現有網站不動，另建獨立的新專案。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 網站放哪 | 單一 Worker（靜態資源＋API），網址是 `*.workers.dev`，不是 `*.pages.dev` | `pages.dev` 只屬於 Pages 專案；Cloudflare 建議新專案用 Workers，cron 與 Durable Object 本來就在 Worker |
| 資源目錄 | `dist/`，由 `build-dist.js` 白名單產生，絕不使用 repo 根目錄 | 靜態資源是公開的，根目錄會連 `server/`、`docs/`、`test/`、`wrangler.toml` 一起公開 |
| 資料 | 新專案用全新 D1／KV／R2／Secrets（含新的 `SESSION_SECRET`） | 舊權杖以舊 `SESSION_SECRET` 加密，複製到新環境也解不開；共用正式 D1 會讓 cron 重複執行 |
| CSP | 用 `_headers`，腳本不允許 `unsafe-inline`，行內腳本用 sha256 | 使用者要求 |
| 預覽網址 | 加 Cloudflare Access（後台設定，見下） | 預覽網址預設公開，且綁同一資源就共用資料 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `build-dist.js` | 白名單複製到 `dist/`、自檢、產生 `_headers` 與 `.assetsignore`；`npm run build:dist`／`check:dist` | ✅ |
| `.gitignore` | 補 `.dev.vars`、`.dev.vars.*`、`.env`、`.env.*`、`dist/` | ✅ |
| `test/build-dist.test.js` | 12 項：白名單、自檢、CSP、`_headers`、相對 import 閉包 | ✅ |
| `test/helpers/serve.js` | 可選 `TBX_DIST_ONLY=1`、`TBX_CSP=report\|enforce`、`TBX_CSP_LOG`；預設關閉，行為不變 | ✅ |
| `server/core/http.js`、`server/index.js` | `/api` 前綴：`stripApiPrefix`／`setApiPrefix`／`selfBase`（WeakMap，不信任請求標頭）；有 `ASSETS` 時 `/api/*` 進 API、其餘交給靜態網站；沒有 `ASSETS`（舊部署）路徑照舊 | ✅ |
| `server/core/ga4.js`、`server/fb/threads.js`、`server/fb/webhook.js`、`server/fb/ig.js`、`server/core/admin.js` | Worker 自己的網址（GA4／Threads 回呼、Webhook、公開圖片、管理頁轉址）改用 `selfBase(request)`，單一 Worker 版會帶 `/api` | ✅ |
| `server/index.js` cron | 每分鐘 cron 內分流：GA4 輪詢、每 4 分鐘巡檢（`sweepDue`）、UTC 19:17 每日清理（`dailyDue`，沿用 `dailyOnce` 一天一次）；新環境只需一條 cron | ✅ |
| `shell/deploy.js`、`shell/config.js`、`shell/company.js` | 網址類設定抽成 `deploy.js`（GitHub 版預設不變）；`HAS_DEV_API` 為假時不顯示「切到測試後端」、`readApiEnv` 固定 prod；dist 版由 `build-dist.js` 覆蓋成 `api: '/api'`、`apiDev: ''` | ✅ |
| `wrangler.cloudflare.toml` | 新 Worker `toolbox-site`：`[assets]`（`./dist`、`ASSETS`、`run_worker_first = ["/api/*"]`）、新資源占位、DO migration v1、單一 cron、`[build]` 先建置自檢 | ✅ 未部署 |
| `docs/deploy-cloudflare.md` | 8 步部署說明（建資源、Secrets、建置自檢、部署、驗證、Access、外部服務網址、刪測試後端） | ✅ |
| `test/server/api-prefix.test.js`、`test/e2e/cloudflare-site.e2e.js` | 前綴與分流、網址帶前綴、每日清理 cron；真 Worker＋真 dist 同網域整合（同源呼叫、CSP 無違規、標頭、不該公開的檔案 404） | ✅ |

## 白名單的兩個例外（e2e 實測發現）
- `tools/ytdl/ext/lib/*`：下載助手網頁端 `import` 外掛共用模組，其餘 `ext/` 不發布。
- `docs/fb-text-backgrounds/extract-fb-backgrounds.js`：`admin/admin.js` 會 `fetch('../docs/…')`，只放這一個檔案。
- `tools/ytdl/installers/*`：網站提供下載的安裝檔。

## CSP 內容與取捨（事實）
- `script-src 'self'` ＋ 行內腳本雜湊（目前 `tools/fbpost/index.html`、`tools/ytdl/index.html` 各一段）。
- `style-src` 保留 `'unsafe-inline'`：HTML 內有 `<style>` 與大量 `style=""`，腳本比樣式危險得多，先不處理。
- `img-src` 允許 `https:`：圖片來源有 Facebook、新聞站、YouTube 縮圖等，無法列舉。
- `font-src` 含 `blob:`：公司字型下載後以 `FontFace` 載入（`ui/compose/assets.js`），e2e 回報時實測發現。
- `connect-src`：`'self'`、`config.js` 的 `PROD_API_BASE`、`linepush` 的 `IMAGE_PROXY`、`api.github.com` 與 `raw.githubusercontent.com`（網頁「安裝外掛」取檔用，2026-12-31 補上；漏掉時畫面會顯示「連不上 GitHub」）。**不含測試後端**。
- `frame-ancestors 'self'` 只加在 `/`、`/index.html`、`/admin`、`/admin/*`。工具頁與 `panel.html` 會被外掛側邊欄（`chrome-extension://`）嵌入，不能加。
- `_headers` 只套用在靜態檔；Worker 程式產生的回應（API）要在程式裡自己設標頭（Cloudflare 文件）。

## 預覽網址加 Cloudflare Access（使用者要在後台操作）
依 Cloudflare 文件：預覽網址預設公開；Access 可單獨保護預覽網址、workers.dev 正式網址或兩者；後台入口是 Worker 的 **Settings → Domains & Routes**，有「Enable Cloudflare Access」。
1. 新 Worker 建好後，進該 Worker 的 Settings → Domains & Routes。
2. 在 **Preview URLs** 旁按 Enable Cloudflare Access（**只開預覽，不要連 workers.dev 正式網址一起開**，否則整個網站要登入）。
3. 設定允許的人（你的公司信箱或 Google 帳號），儲存。
4. 預覽版綁的資源一律用測試用 D1／KV／R2，**不要綁正式資源**。
- 後台按鈕名稱與位置可能與文件略有出入，以實際畫面為準；此步驟我無法代做。

## 部署前檢查清單
- [ ] `npm run check:dist` 通過；`dist/` 內沒有 `server/`、`test/`、`docs/`（除上述單一檔案）、`wrangler.toml`
- [ ] `curl -I https://<新網址>/server/wrangler.toml`、`/.dev.vars`、`/docs/deploy.md` 都回 404
- [ ] 新專案的 Secrets 全為新值，`SESSION_SECRET` 不沿用
- [ ] 預覽網址已啟用 Access，且預覽版沒有綁正式 D1／KV／R2
- [ ] 新專案上線前，留言巡檢與背景巡檢保持關閉
- [ ] Meta 與 Google 後台的網址（隱私權政策、資料刪除、OAuth 回呼）更新時程已確認
- [ ] 外掛 manifest 的 `host_permissions`、`content_scripts.matches` 與寫死的 `/socialmediaeditor/` 路徑更新（外掛升版）

## 帳號盤點（2026-12-11，唯讀）
- Workers：`toolbox-api`、`toolbox-api-dev`、`og-image-proxy`、`snn-images`、`qpt-article-proxy`、`hottopic`。
- D1：`toolbox`、`toolbox-dev`；KV：`toolbox-cache`、`toolbox-cache-dev`；R2：`toolbox-files`、`toolbox-files-dev`、`snn-images`、`imagecache`。
- 測試與正式資源 ID 各自獨立。刪除測試後端要分別刪 Worker、D1、KV、R2 共四項。
- 未能確認：帳號 cron 總數、「第二份權杖」存在正式還是測試 D1、目前部署的版本內容。

## 驗證結果（2026-12-11，沙盒內全量 e2e 463 項）
| 模式 | 通過／失敗 | 說明 |
|---|---|---|
| 基準（不開任何開關） | 449／14 | 14 項為改動前就有（沙盒擋掉外部網址、版面斷言等），清單存在驗證時的暫存檔，不入庫 |
| 只服務白名單檔案＋CSP 只回報 | 401／62 | 多出的失敗都是漏發檔案：`tools/ytdl/ext/lib/*`（影片發布與 YT 下載共 48 項）與 `docs/…/extract-fb-backgrounds.js`；補進白名單後消失 |
| 只服務白名單檔案＋CSP 強制執行（修正後） | 445／18 | 比基準多 4 項，見下 |
- 多出的 4 項：
  - 「測試後端」2 項（`shell/company` 切到測試後端）：**預期**。CSP 刻意不放行 `toolbox-api-dev`，該後端預計刪除；新專案要一併移除「切到測試後端」入口（階段二）。
  - 「左欄 RD：每 5 分鐘一列」、「opens on showcase」2 項：**與 CSP 無關**。兩項各在一般與強制執行模式單獨重跑都通過，是全量執行時的時間性不穩定。
- CSP 違規紀錄（強制執行全程）只有 3 筆，全是 `toolbox-api-dev`。其餘頁面、工具、iframe 沒有違規。
- 未驗證：真實 Cloudflare 上 `_headers` 的路徑比對（`/`、`/admin/*` 是否如預期套用）、`frame-ancestors` 與外掛側邊欄實機嵌入、真實 FB／新聞圖片與 YouTube 縮圖在 `img-src https:` 下的載入（沙盒擋外部網址）。

## 下一步
- [x] 階段二主體：Worker 合併網站與 API、`/api` 前綴（已解決 `/admin/` 靜態頁與 API 路徑衝突）、`wrangler` 設定（程式與測試完成，**尚未部署**）
- [ ] 使用者部署（`docs/deploy-cloudflare.md`）；**部署前要先處理帳號 cron 上限**（舊 2＋2 條，新增 1 條共 5 條；免費版上限 5，需確認方案）
- [ ] 外掛新網域支援（`manifest.base.json` 的 `host_permissions`／`content_scripts.matches`、寫死的 `/socialmediaeditor/` 路徑）＋升版
- [ ] 實機驗證：真實 Cloudflare 上 `run_worker_first` 陣列寫法、`_headers` 路徑比對、外掛側邊欄嵌入、Meta／Google 後台網址更新
- [ ] 使用者決定：刪除測試後端的時機、Meta／Google 後台網址更新時程
