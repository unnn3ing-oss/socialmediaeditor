# Cloudflare 單一 Worker 版部署說明（toolbox-site）

網站與 API 放在**同一個 Worker、同一個網址**：網址是 `https://toolbox-site.19jpz-3.workers.dev`，`/api/*` 是後端，其餘是網站。
這份**完全獨立**於 GitHub Pages 的網站與現有的 `toolbox-api`：不同的 Worker 名稱、**全新的** D1／KV／R2／密鑰，GitHub 上的網站和外掛照舊運作，不受影響。

> 依 `AGENTS.md`，部署、建立資源、刪除資源都屬於正式環境操作，由你自己在終端機或 Cloudflare 後台執行。
> 以下指令都在**專案根目錄**執行（不是 `server/`）。需要 Node.js 22 以上與 Wrangler 4.20.0 以上（`npx wrangler --version`）。

## 先看清楚這幾件事

| 項目 | 說明 |
|---|---|
| 網址 | 預設用 `toolbox-site`。改名要同步改 `wrangler.cloudflare.toml` 的 `name` 與 `ALLOWED_ORIGIN` |
| 資料全新 | 新的 D1、KV、R2、Secrets。舊權杖以舊 `SESSION_SECRET` 加密，**複製過來也解不開**，FB 權杖要在新管理頁重新「驗證並儲存」 |
| cron | 只用**一條每分鐘**的 cron（輪詢 GA4、每 4 分鐘背景巡檢、台灣 03:17 每日清理）。免費版全帳號上限 5 條；現有 `toolbox-api`、`toolbox-api-dev` 各 2 條共 4 條，加上這條剛好 5 條。**帳號裡其他舊 Worker（`snn-images`、`hottopic` 等）若也有 cron 就會超過**，部署前到後台逐一確認；不夠就先刪除測試後端，或改付費版 |
| 巡檢先關 | 新環境的「留言巡檢」「背景巡檢」預設關閉，確認前不要打開，避免兩邊同時處理同一批粉專留言 |
| 外掛 | 外掛目前只認 GitHub 上的網站與舊後端。要讓外掛連新網站是另一次外掛升版（見最後一節） |

## 步驟 1：建立新資源

```
npx wrangler d1 create toolbox-site
npx wrangler r2 bucket create toolbox-site-files
npx wrangler kv namespace create toolbox-site-cache
```

**成功的樣子：** 第一個指令印出 `database_id`，第三個印出 `id`，各複製起來。

把 `wrangler.cloudflare.toml` 裡兩個「填入你的 ID」換掉：`[[d1_databases]]` 的 `database_id`、`[[kv_namespaces]]` 的 `id`。
**成功的樣子：** 搜尋「填入你的 ID」找不到任何結果。

> 這個檔案放你自己電腦上的版本即可，真正的 ID 不要提交回公開 repo。

## 步驟 2：建立資料表

```
npx wrangler d1 execute toolbox-site --remote --file server/schema.sql -c wrangler.cloudflare.toml
```

**成功的樣子：** 沒有紅色錯誤。其他資料表由程式第一次使用時自動建立（與舊後端相同）。

## 步驟 3：設定 Secrets（全部用新的值）

```
npx wrangler secret put SYS_STAFF_ID -c wrangler.cloudflare.toml
npx wrangler secret put ADMIN_PASSWORD -c wrangler.cloudflare.toml
npx wrangler secret put SESSION_SECRET -c wrangler.cloudflare.toml
```

- `SESSION_SECRET` 要**全新**的長隨機字串，不可沿用舊的。
- 其餘（`FB_USER_TOKEN`、`RUNDOWN_URL`、`RUNDOWN_TOKEN`、`POSTLOG_URL`、`POSTLOG_TOKEN`）依需要再設，用途同 `docs/deploy.md` 步驟 3。

## 步驟 4：先建置並自檢（不部署）

```
npm run build:dist
```

**成功的樣子：** 印出「已寫出 dist：N 個檔案」。失敗會列出原因（例如出現設定檔或密鑰），**不會**寫出 `dist/`。
再用下面兩個指令確認網站與 API 的整合（用假的資料庫，不連任何外部服務）：

```
node --test test/server/api-prefix.test.js test/build-dist.test.js
node --test test/e2e/cloudflare-site.e2e.js
```

> **長快取**：`build-dist.js` 會把 JS／CSS／字型／圖片原封不動多複製一份到 `dist/_v/<12 碼內容雜湊>/`，HTML 的 `<script src>`、`<link rel=stylesheet>` 改指向這份副本（手寫的 `?v=` 自動消失），`_headers` 對 `/_v/*` 設 `public, max-age=31536000, immutable`。HTML 與原路徑檔案不設 Cache-Control，仍每次驗證。
> 取捨：版本是整包雜湊，每次部署所有副本網址都會換；部署後仍開著舊頁面的分頁，若再延遲載入模組會 404，重新整理即可。程式用字串動態載入的少數檔案（pattern 的 app／stickers／quickfill／layout、design-ui、shell/install.css）仍走原路徑、每次驗證。

## 步驟 5：部署

```
npx wrangler deploy -c wrangler.cloudflare.toml
```

`wrangler.cloudflare.toml` 的 `[build]` 會先自動執行 `node build.js && node build-dist.js`，自檢失敗就中止部署。
**成功的樣子：** 印出 `https://toolbox-site.19jpz-3.workers.dev`。

## 步驟 6：部署後檢查（用 curl 與瀏覽器）

```
curl -I https://toolbox-site.19jpz-3.workers.dev/
curl -s -o /dev/null -w "%{http_code}\n" https://toolbox-site.19jpz-3.workers.dev/server/wrangler.toml
curl -s -o /dev/null -w "%{http_code}\n" https://toolbox-site.19jpz-3.workers.dev/.dev.vars
curl -s -o /dev/null -w "%{http_code}\n" https://toolbox-site.19jpz-3.workers.dev/docs/deploy.md
curl -s https://toolbox-site.19jpz-3.workers.dev/api/site/vis
```

| 要看到什麼 | 代表 |
|---|---|
| 第一個回應標頭有 `content-security-policy`、`x-content-type-options: nosniff` | `_headers` 有套用 |
| 三個檔案都是 `404` | 資源目錄是 `dist/`，沒有誤公開 |
| 最後一個回 `{"ok":true,…}` | `/api` 路由正常 |

再用瀏覽器打開網站，開啟開發者工具的 Console，確認**沒有** `Content Security Policy` 的紅字；開幾個工具，並到 `/admin/` 用新的管理員密碼登入。

## 步驟 7：預覽網址加 Cloudflare Access（你在後台操作）

預覽網址預設是公開的，而且綁到同一個資源就共用資料。
1. Cloudflare 後台 → Workers & Pages → `toolbox-site` → Settings → Domains & Routes。
2. 在 **Preview URLs** 旁選 **Enable Cloudflare Access**。**只開預覽，不要連 `workers.dev` 正式網址一起開**，否則整個網站都要登入。
3. 設定允許登入的人（你的信箱或 Google 帳號），儲存。
4. 不需要預覽網址的話，也可以在同一頁直接關掉。
> 按鈕名稱與位置可能與實際畫面略有不同，以後台為準。預覽版不要另外綁正式的 D1／KV／R2。

## 步驟 8：串接外部服務（網址要換成新的）

| 服務 | 要改的地方 | 新網址 |
|---|---|---|
| Meta：Webhook | 開發者後台的回呼網址 | 管理頁「Webhook」卡片會顯示（`https://…/api/fbhook`） |
| Meta：Threads 回呼、解除安裝、刪除 | 開發者後台 | 管理頁「Threads 連線」卡片會顯示（`/api/threads/callback`、`/api/threads/uninstall`、`/api/threads/delete`） |
| Meta：隱私權政策、資料刪除說明 | 開發者後台 | `https://toolbox-site.19jpz-3.workers.dev/privacy/`、`/data-deletion/` |
| Google：GA4 OAuth 回呼 | Google Cloud 的 OAuth 用戶端授權網址 | 管理頁「GA4 連線」卡片會顯示（`/api/ga4/callback`） |
> 各平台後台欄位名稱與格式以官方畫面為準，我沒有逐項核對官方文件。

## 刪除測試後端（你自己決定時機，不可回復）

先確認新環境運作正常，再依序刪除：Worker `toolbox-api-dev`、D1 `toolbox-dev`、KV `toolbox-cache-dev`、R2 `toolbox-files-dev`。
刪 Worker 不會自動刪 D1／KV／R2，要分別刪。刪除前先確認「第二份權杖」是否存在測試 D1（管理頁「權杖組別」），有的話先備妥原始權杖與 App 密鑰。

## 外掛要另外處理（本次沒做）

外掛 manifest 的 `host_permissions`、`content_scripts.matches`，以及 `extension/tools/ytdl/lib/constants.js`、`linepush/index.js` 寫死的 `/socialmediaeditor/` 路徑，都還是 GitHub 版網站。
要讓外掛連新網站，需要新增新網域並升版外掛（`AGENTS.md` 的版本號規則）。在那之前，外掛繼續連舊後端、舊網站。
