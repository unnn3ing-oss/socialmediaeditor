# 後端部署說明（toolbox-api）

這份說明帶你把「小編工具箱」的後端放到 Cloudflare。全部照順序做，每一步都有「看到什麼代表成功」。
做完大約 30 分鐘。**只需要做一次**，以後換素材在管理頁操作就好，不用再部署。

> 後端用到你現有的 Cloudflare 帳號。舊的 `snn-images` 不會被動到。

## 事前準備

| 需要什麼 | 怎麼確認 |
|---|---|
| 電腦裝了 Node.js 22 以上 | 開終端機輸入 `node -v`，看到 `v22.` 開頭的數字 |
| 有這個專案的資料夾 | 終端機進到專案資料夾，裡面看得到 `server/` |
| 一個 Cloudflare 帳號 | 能登入 https://dash.cloudflare.com |

**成功的樣子：** `node -v` 印出 `v22.x.x` 或更新的版本。

以下所有指令，**都在專案裡的 `server` 資料夾**執行：

```
cd server
```

第一次用要先登入 Cloudflare：

```
npx wrangler login
```

瀏覽器會跳出授權頁，按「Allow」。

**成功的樣子：** 終端機印出 `Successfully logged in.`

---

## 步驟 1：建立資料庫、檔案空間、快取

三個都在終端機建立，依序執行：

```
npx wrangler d1 create toolbox
npx wrangler r2 bucket create toolbox-files
npx wrangler kv namespace create toolbox-cache
```

**成功的樣子：**
- 第一個指令會印出一段設定，裡面有一行 `database_id = "xxxxxxxx-xxxx-..."`，把那串英數字複製起來。
- 第二個指令印出 `Created bucket 'toolbox-files'`。
- 第三個指令印出一段設定，裡面有一行 `id = "xxxxxxxx..."`，把那串英數字複製起來。

接著用文字編輯器打開 `server/wrangler.toml`，把兩個「填入你的 ID」換掉：

| 找到這一段 | 把「填入你的 ID」換成 |
|---|---|
| `[[d1_databases]]` 底下的 `database_id` | 第一個指令的 `database_id` |
| `[[kv_namespaces]]` 底下的 `id` | 第三個指令的 `id` |

**成功的樣子：** 存檔後，`wrangler.toml` 裡搜尋「填入你的 ID」找不到任何結果。

> 也可以在 Cloudflare 網頁後台建立（左側選單的 Storage & databases），名稱要一樣：D1 `toolbox`、R2 `toolbox-files`、KV `toolbox-cache`。ID 在各自的詳細頁。

---

## 步驟 2：建立資料表

```
npx wrangler d1 execute toolbox --remote --file schema.sql
```

**成功的樣子：** 印出 `Executed 3 queries`（或類似文字），沒有紅色錯誤。重複執行也沒關係，不會弄壞資料。

---

## 步驟 3：設定 Secrets

要設三個，每個指令執行後，終端機會請你貼上值，貼完按 Enter（貼上時畫面不會顯示字，這是正常的）。

| 名稱 | 用途 | 怎麼決定 |
|---|---|---|
| `SYS_STAFF_ID` | 系統管理者的員工編號（你自己的），不寫進 repo | 你的員工編號 |
| `ADMIN_PASSWORD` | 管理頁解鎖敏感卡片的密碼，只有你知道；系統管理者第一次設密碼時也可以用它代替設定碼 | 自己決定，至少 8 個字 |
| `SESSION_SECRET` | 簽發登入憑證用的金鑰，不用記 | 用下面的指令產生一組 |

先產生金鑰（Mac 或 Linux；Windows 請用 Git Bash）：

```
openssl rand -hex 32
```

**成功的樣子：** 印出一串 64 個字的英數字，複製它。

然後依序執行：

```
npx wrangler secret put SYS_STAFF_ID
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
```

`SESSION_SECRET` 貼剛剛產生的那串。

如果出現「There doesn't seem to be a Worker called "toolbox-api". Do you want to create a new Worker...」，輸入 `y` 再按 Enter。

**成功的樣子：** 每個指令都印出 `Success! Uploaded secret ...`。

> 同事登入＝員工編號＋自己的密碼（管理頁「授權名單」新增人員或按「重置密碼」時給 6 碼設定碼，本人第一次登入時自己設密碼）。
> 想讓所有人的登入立刻失效：重新執行 `npx wrangler secret put SESSION_SECRET`（換金鑰）。單一個人：管理頁按「重置密碼」或停用。
> 舊版的 `COMPANY_PASSWORD` 已不再使用，可以刪掉：`npx wrangler secret delete COMPANY_PASSWORD`。
>
> **部署後第一件事**：到首頁用 `SYS_STAFF_ID` 那個員工編號登入 →「設定碼」欄輸入 `ADMIN_PASSWORD` → 設定自己的密碼。名單裡沒有這個人會自動建立（姓名「系統管理者」，可在管理頁改）。

---

## 步驟 4：部署

```
npx wrangler deploy
```

**成功的樣子：** 最後幾行印出 `Deployed toolbox-api triggers` 與一個網址，長得像
`https://toolbox-api.19jpz-3.workers.dev`。下面的步驟都用這個網址（以下簡稱「後端網址」）。

---

## 步驟 5：自我檢查

用瀏覽器打開：

```
後端網址/assets/manifest
```

**成功的樣子：** 畫面出現 `{"ok":true,"data":[]}`（還沒上傳素材，所以清單是空的）。

如果看到 `"code":"misconfigured"`：代表步驟 3 的 Secrets 沒設好，回去重做。
如果看到 `Error 1101` 或空白：回到步驟 4 確認部署有成功。

---

## 步驟 6：上傳公司素材

1. 用瀏覽器打開管理後台 `https://unnn3ing-oss.github.io/socialmediaeditor/admin/`（舊網址 `後端網址/admin` 會自動轉過來，後端已不內建管理頁）。
   **成功的樣子：** 看到「管理登入」。
2. 輸入 `ADMIN_PASSWORD` 按「登入」，再點左側「素材設定」。
   **成功的樣子：** 出現「上傳或替換素材」和「目前的素材」。密碼打錯會顯示「密碼不正確。」
3. 填「素材名稱」（小寫英文、數字、點、底線、減號，例如 `logo-white.png`），等級選 `company`，選檔案，按「上傳」。
   **成功的樣子：** 顯示「已上傳「logo-white.png」。」，下方清單多一列。
4. 要換 Logo 就用同一個名稱再上傳一次，或按那一列的「替換」。要移除就按「刪除」，再按「刪除這個素材」確認。

> 素材名稱要和各工具 `tool.json` 裡 `assets.<key>.company` 寫的代號一致。公司素材只放在這裡，**不要放進 GitHub**。

**成功的樣子（全部）：** 重新整理 `後端網址/assets/manifest`，沒登入時看不到 `company` 的素材，只看到 `public` 的。

---

## 步驟 6-2：排程發布（2026-11-16 重寫版）

測試期間只有在網站用**管理密碼**登入的人能用（其他人看到「功能停用」）。

1. **D1 建新表 `fb_pages`、`fb_presets`**（粉專簡稱／UTM／RD 區段／順序／顯示；活動留言；在 `server` 資料夾執行，重跑不會動到舊資料）：

   ```bash
   npx wrangler d1 execute toolbox --remote --file=./schema.sql
   ```

2. **Secrets**（`FB_USER_TOKEN` 要用**長效** user token，約 60 天到期；到期後再執行一次同一行換新）：

   ```bash
   npx wrangler secret put FB_USER_TOKEN
   npx wrangler secret put RUNDOWN_URL
   npx wrangler secret put RUNDOWN_TOKEN
   ```

   - token 需要的權限：`pages_show_list`、`pages_manage_posts`、`pages_read_engagement`、`pages_manage_engagement`、`pages_read_user_content`（管理頁「臉書連線」會列出缺少的）。
   - 數據報表另需 `read_insights`，且授權者在粉專要有「分析」任務（ANALYZE）；缺少時報表的瀏覽／點擊顯示「—」（臉書回空資料不報錯）。系統管理者可在「數據報表」按「欄位檢查」確認。報表結果只在 KV 快取（清單 60 秒、批次最長 10 分鐘），不進 D1。
   - `RUNDOWN_URL`＝FB RUNDOWN 試算表 Apps Script 的 `/exec` 網址；`RUNDOWN_TOKEN`＝同一支 Apps Script 指令碼屬性 `TOKEN`（前後空白會自動去掉）。
   - 發文紀錄試算表（選用，2026-12-07）：`npx wrangler secret put POSTLOG_URL`、`npx wrangler secret put POSTLOG_TOKEN`（新站 `toolbox-site` 在專案根目錄加 `-c wrangler.cloudflare.toml`，見 [deploy-cloudflare.md](deploy-cloudflare.md)）。設定步驟見 [發文紀錄 Apps Script](postlog-gs/README.md)。沒設定時排程發布照常送出，只是不寫紀錄。

   **建議改用管理頁換權杖＋自動延長**（2026-11-19 起）：主管在 Graph API Explorer 產生的短效權杖直接貼到管理頁「臉書連線」→「驗證並儲存」，後端會自動延長成長效、換好各粉專權杖（永不過期）加密存進 D1，之後 60 天到期也不影響發文。自動延長需要 **App 密鑰**：

   - **由 App 管理員（主管）在管理頁「臉書連線」最下方「App 密鑰」輸入一次** App ID（應用程式設定 → 基本資料 的「應用程式編號」）與 App Secret（同頁「應用程式密鑰」），驗證通過才加密存 D1，之後不再顯示。管理頁存的優先於 Secrets `FB_APP_ID`／`FB_APP_SECRET`（也可以用 `wrangler secret put` 設，二選一）。
   - 權杖必須是**同一個 App** 產生的，否則管理頁會拒存；App Secret 換過要重新輸入。
   - 沒設 App 密鑰也能用：貼權杖前先到「存取權杖偵錯工具」按 Extend，再貼延長後的權杖（短效權杖會被拒存）。
   - 管理頁會顯示「資料存取期限」（約 90 天），14 天內或發文遇到權杖失效時，管理頁與排程發布／影片發布（管理員）會出現提醒；主管改密碼、失去粉專角色、移除 App 授權時都要重新換一次。

3. **本機 `server/wrangler.toml` 加留言計時器**（repo 版已有，照抄到本機那份）。公司電腦已有的 `v1`、`v2` 兩段 `[[migrations]]` **保留**，`v3` 接在後面：

   ```toml
   [[durable_objects.bindings]]
   name = "FB_TIMER"
   class_name = "FbCommentTimer"

   [[migrations]]
   tag = "v3"
   new_sqlite_classes = ["FbCommentTimer"]
   ```

   `crons` 改成 `["17 19 * * *", "* * * * *"]`（2026-12-11 起改成每分鐘一條：有人看趨勢頁／社群 PV 跑馬燈時輪詢 GA4 共用快取，並每 4 分鐘跑一次背景巡檢，見步驟 6-4；cron 總數不變，仍是每環境 2 條）。

4. `npx wrangler deploy`，到管理頁「臉書發文」：看 token 狀態 → 粉專設定填簡稱、UTM、RD 區段、順序、顯示 → 儲存；需要的話在「活動留言」存好第 2、3 則留言要用的內容；「Rundown」按「測試連線」。

---

## 步驟 6-3：測試後端（toolbox-api-dev，用自己的粉專開發測試）

和正式後端完全分開（自己的 D1／KV／R2、自己的密碼與臉書權杖），同事不會連到。網站要先在正式後端用**管理員密碼**登入，才看得到切換入口。以下都在 `server` 資料夾執行，指令都多一個 `--env dev`。

1. **建立測試用資料庫、檔案空間、快取**：

   ```bash
   npx wrangler d1 create toolbox-dev
   ```

   ```bash
   npx wrangler r2 bucket create toolbox-files-dev
   ```

   ```bash
   npx wrangler kv namespace create toolbox-cache-dev
   ```

   把印出的 `database_id` 與 KV 的 `id` 填進 `wrangler.toml` 最下面 `[env.dev]` 那段的兩個「填入測試用…」（**不要**填正式的 ID）。

2. **建立資料表**：

   ```bash
   npx wrangler d1 execute toolbox-dev --remote --file schema.sql
   ```

3. **Secrets**（第一次會問要不要建立 `toolbox-api-dev`，輸入 `y`）。三組都要和正式**不同**：

   ```bash
   npx wrangler secret put SYS_STAFF_ID --env dev
   ```

   ```bash
   npx wrangler secret put ADMIN_PASSWORD --env dev
   ```

   ```bash
   npx wrangler secret put SESSION_SECRET --env dev
   ```

   要測 Rundown 再加 `RUNDOWN_URL`、`RUNDOWN_TOKEN`（同樣帶 `--env dev`，建議接一份測試用試算表）。臉書權杖與 App 密鑰不用設 Secret，等一下在管理頁輸入。

4. **部署**：

   ```bash
   npx wrangler deploy --env dev
   ```

   **成功的樣子：** 印出 `https://toolbox-api-dev.19jpz-3.workers.dev`。`[[migrations]]` 會沿用上面那幾段，不用另外寫。網址不同（例如換了 Cloudflare 帳號）就要改 `shell/config.js` 的 `DEV_API_BASE`。

5. **切過去使用**：網站用正式管理員密碼登入 → 點頂列「公司素材已解鎖（管理員）」→ 登出視窗左邊「切到測試後端」→ 頁面重新載入，頂列出現橘色「測試後端」→ 用**測試後端的**管理員密碼登入。管理頁（`admin/`）頁首也會標「測試後端」，在那裡輸入自己 App 的 App 密鑰、貼權杖、設定粉專。
6. **切回正式**：點頂列「測試後端」→「切回正式後端」。兩邊的登入狀態各自保留。

> 外掛側邊欄一律連正式後端，不受切換影響。之後正式後端更新程式時，測試後端要另外 `npx wrangler deploy --env dev` 才會更新（通常先部署測試、確認沒問題再部署正式）。

---

## 步驟 6-4：趨勢與留言巡檢（2026-12-04）

### 背景巡檢（cron 每 4 分鐘）
1. 本機 `server/wrangler.toml` 正式與 `[env.dev]` 的 `crons` 都改成 `["17 19 * * *", "* * * * *"]`（Workers 免費版每個帳號最多 5 個 cron，正式＋測試共 4 個）。
2. 先 `npx wrangler deploy --env dev`，管理頁（切到測試後端）「發文設定 → 趨勢設定」打開背景採樣 → 等 10 分鐘，看卡片「上次巡檢」有數字、Cloudflare 紀錄沒有 `exceeded CPU`。
3. 沒問題再 `npx wrangler deploy`（正式）→ 同樣打開背景採樣。兩個開關（趨勢設定的背景採樣、留言管理的排程巡檢）都關時，巡檢不打臉書。
4. 留言管理：「留言管理 → 設定」模式選觀察、勾「排程巡檢」、打開要巡的粉專 → 儲存 → 按「立即巡檢一次」確認有讀到留言。舊的 Webhook 不再用來處理留言（Meta 後台的 Page `feed` 訂閱可以取消）。

### GA4（總站流量）
使用者在 GA4 只有檢視權限也可以：用自己的公司 Google 帳號授權。
1. Google Cloud Console 建專案 →「API 和服務 → 程式庫」啟用 **Google Analytics Data API**。
2. 「OAuth 同意畫面」：使用者類型**優先選「內部」**（公司 Workspace 帳號才有；授權不會過期）。選不到才用「外部」並維持「測試」狀態、把自己加成測試使用者——**這種情況每 7 天要到管理頁重新連結一次**。範圍加 `analytics.readonly`；要用「值班流量」自動寫入試算表時再加 `spreadsheets`（2026-12-08 起連結時會一併請求，舊連結需重新連結）。
3. 「憑證 → 建立憑證 → OAuth 用戶端 ID」：類型「網頁應用程式」，「已授權的重新導向 URI」填管理頁「進階設定 → GA4 連線」顯示的回呼網址（正式、測試後端各一個，形如 `https://<後端網址>/ga4/callback`）。
4. 管理頁「進階設定 → GA4 連線」填用戶端 ID、用戶端密鑰、GA4 資源 ID（GA4「管理 → 資源設定」的純數字）→ 儲存 →「連結 Google 帳號」→ 登入並同意 → 結果頁顯示「連結成功、現在活躍使用者 N」。
5. 之後數據報表「趨勢 → 總站流量」就有資料；看到「GA4 授權已失效」就回第 4 步重新連結。

### 發文紀錄查詢（新工具「發文紀錄」，2026-12-17）
新增工具 `tools/postlog/`（公司層級），讀「發文紀錄」試算表現查現讀，不建表、不寫 KV。部署順序：
1. **先更新 Apps Script**：把 `docs/postlog-gs/postlog.gs` 整份貼上，「部署 → 管理部署作業」編輯**同一個部署**、版本選「新版本」（網址不變，`POSTLOG_URL`／`POSTLOG_TOKEN` 不用改）。沒做完前，後端查詢會回 `postlog_failed`。
2. 部署後端（`server` 資料夾 `npx wrangler deploy`）與網站。沒有新的 D1 資料表要建，只有管理者改設定或開關時才寫 `fb_settings`（`postlog_cfg`、`postlog_on`）。
3. **權限組要手動勾**：D1 內既有「管理」權限組存的是舊權限清單，系統管理者到管理頁「權限組」在「發文紀錄」區勾「使用發文紀錄查詢」（`postlog`）與「修改發文紀錄的發文者別名與粉專名稱」（`postlog_set`）；系統管理者本人不受影響；其他權限組預設兩項都沒有，沒勾的人首頁與上方選單都不會出現這個工具。
4. 全站開關在管理頁「發文紀錄 開放／關閉」卡（系統管理者解鎖後切換），預設為開。
5. 設定或開關變更後，其他執行個體的記憶體快取最多 60 秒才更新。

---

## 步驟 7：開啟網站（併入 main 之後才做）

這一步等程式併入 `main` 之後再做：

1. 到 GitHub 專案頁 → **Settings** → **Pages**。
2. **Source** 選 `Deploy from a branch`，Branch 選 `main`、資料夾 `/ (root)`，按 **Save**。
3. 等 1～2 分鐘，重新整理這頁。

**成功的樣子：** 頁面上方出現 `Your site is live at https://unnn3ing-oss.github.io/socialmediaeditor/`，點開看得到小編工具箱。

---

## 之後的日常

| 想做的事 | 怎麼做 |
|---|---|
| 換 Logo、版型 | 管理後台「素材設定」上傳同名檔案 |
| 看有沒有人回報錯誤 | 登入管理後台，點「錯誤日誌」按「查看最近 7 天」（日誌只保留 30 天，不含任何內容） |
| 更新後端程式 | 先 `git pull --autostash origin main` 抓最新程式（做法見根目錄 `README.md`），再在 `server` 資料夾執行 `npx wrangler deploy`。`server/wrangler.toml` 的 `crons` 要 `["17 19 * * *", "* * * * *"]`（每日清理＋背景巡檢，步驟 6-4）；要有 `FB_TIMER` 綁定與 migration `v3`（步驟 6-2） |
| 網站網址改了 | 修改 `wrangler.toml` 的 `ALLOWED_ORIGIN`，再部署一次 |

每天台灣時間 03:17 後端會自動清掉 30 天前的日誌，不用管。

## 出問題時

| 看到什麼 | 可能原因 | 怎麼辦 |
|---|---|---|
| 工具箱顯示公司素材載不到、瀏覽器主控台有 CORS 錯誤 | 網站網址和 `ALLOWED_ORIGIN` 不一致 | 檢查 `wrangler.toml` 的 `ALLOWED_ORIGIN`（不要結尾斜線），重新部署 |
| 登入一直失敗 | 密碼打錯（連錯 5 次鎖 15 分鐘），或設定碼過期 | 管理頁「授權名單」按「重置密碼」給新的設定碼 |
| `/assets/manifest` 出現 `misconfigured` | `SESSION_SECRET` 少於 32 字，或密碼沒設 | 重新產生金鑰並重設 |
| 步驟 2 說找不到資料庫 | `database_id` 填錯 | 回步驟 1 檢查 `wrangler.toml` |
