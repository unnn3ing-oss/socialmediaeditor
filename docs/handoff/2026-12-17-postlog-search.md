# 發文紀錄查詢
- 目標：新工具「發文紀錄」（`tools/postlog/`，公司層級），把「發文紀錄」試算表當資料庫現查現讀（不建表、不同步、不碰 KV），可依日期、時間、發文者、文章網址、文章ID、關鍵字搜尋，結果依文章歸組並附貼文連結按鈕。權限組沒勾就不顯示，另有全站開關。
- 狀態：**已實作並自測完成，已於 2026-12-18 併入 main（分支 claude/wizardly-cray-zzlaqf），尚未部署（要先在 Apps Script 同一個部署發新版本，再部署後端與網站，最後到權限組勾新權限）**。
- 設計：`docs/superpowers/specs/2026-12-17-postlog-search-design.md`；預覽：`docs/design/previews/2026-12-17-postlog.html`（2026-12-17 使用者確認）；計畫：`docs/superpowers/plans/2026-12-17-postlog-search.md`。

## 做了什麼
- 後端：`POST /fb/postlog/search`、`GET／POST /fb/postlog/config`、`GET／POST /admin/postlog/switch`；Apps Script 新增 `search` 動作（`docs/postlog-gs/postlog.gs`）。
- 權限 `postlog`（檢視）、`postlog_set`（改設定）；後端算出 `hide` 清單，外殼同時過濾首頁功能卡與上方選單。
- 管理頁新卡「發文紀錄 開放／關閉」（敏感卡，系統管理者解鎖後切換）。
- 前端：查詢頁、結果依文章歸組、「設定」頁籤（發文者別名表、粉專名稱對照）。
- 行為：開啟時查「前一個整點」（台北時間）；沒資料不自動放寬；最多 92 天、200 列；結果在 Worker 記憶體快取 60 秒（每個執行個體各自一份，改設定或開關後其他執行個體最多延遲 60 秒）；不用 KV、不新增 D1 資料表（只在管理者改動時寫 `fb_settings` 的 `postlog_cfg`、`postlog_on`）。
- 隱私頁補了發文者別名表與快取說明；資料刪除頁只補了別名表一行（快取說明只在隱私頁）。不動 `extension/`，不升外掛版號、不改 `changelog.json`。

## 部署後步驟（照順序，細節見 `docs/deploy.md`）
1. Apps Script：管理部署作業 → 編輯**同一個部署** → 新版本（網址不變）。沒做完前後端會回 `postlog_failed`。
2. 部署後端與網站。
3. D1 內既有「管理」權限組存舊權限清單，系統管理者要到「權限組」手動在「發文紀錄」區勾「使用發文紀錄查詢」「修改發文紀錄的發文者別名與粉專名稱」；系統管理者本人不受影響；其他組預設都沒有。
4. 全站開關預設為開。

## 【我的決定】請檢查
1. 範圍上限 92 天、單次 200 列（Worker 向 Apps Script 要 201 列以判斷是否超過；Apps Script 的 limit 上限為 201）。起訖時間是「每天同一段時間窗」，不是「起始日期時間到結束日期時間」，所以查不了跨午夜的時段；timeFrom>timeTo 會被拒。
2. 兩個權限 `postlog`／`postlog_set`，預設只給管理組。
3. 全站開關預設「開」。
4. 文章網址搜尋同時以尾端數字比對文章ID。
5. 唯讀，不做改列、刪列。
6. 隱私頁補別名表一列。
7. （實作時加）未登入時頁面顯示「需要登入」面板與登入按鈕。
8. （實作時加）「清除」在日期都空時不送請求，顯示「請先選擇日期」。
另：發文紀錄只受自己的開關 `postlog_on`（加員工登入與 `postlog`／`postlog_set` 權限）控制，**不受排程發布開放／關閉影響**（三條路由用 `route(..., { ignoreMode: true })` 只略過 accessMode 檢查，自行註冊待審者、需權限仍照舊擋）。設定儲存（POST config）不受全站開關限制，系統管理者與管理組在關閉期間仍可編輯設定；舊式非員工憑證一律隱藏此工具。

## 驗證（2026-12-17 實跑）
- 新增 4 個測試檔 `node --test test/postlog-gs.test.js test/postlog-calc.test.js test/shell-visible.test.js test/server/fb-postlog-search.test.js`：44 項全過。
- `npm test`：1313 項，1310 過、3 失敗，皆為已知先前就有（robots noindex、管理頁 IG 粉專列表、updater sidepanel）。
- `node build.js --check`：產生檔都是最新。
- e2e `postlog`／`shell`／`company`／`admin` 共 120 項，118 過、2 失敗，皆為已知先前就有（趨勢設定：讀摘要、首頁欄數）；shell 的 mobile tool panel 這次通過。
- 安全掃描：`grep script.google.com|POSTLOG_TOKEN` 於 `tools/postlog`、`shell` 無命中；`admin/admin.js:1716` 命中的是既有 Rundown 連線的提示文字（`RUNDOWN_URL` 格式說明），與發文紀錄無關，前端沒有試算表網址或權杖。
- 版面：Playwright 看過 1280 與 390 寬（見 `docs/design/README.md` 驗收紀錄）。

## 未驗證
- 真實 Apps Script／試算表讀取（測試只用假的 SpreadsheetApp）、真實回應時間與 Apps Script 配額、正式 D1 行為。
- 「正在開啟的工具在 `/auth/status` 回來後才變成隱藏」的外殼行為：只有 `toolShown` 單元測試（`test/shell-visible.test.js`）涵蓋判斷邏輯，沒有 e2e 實際走這個時序。
- 部署後 Worker 與 Apps Script 的實際整合。
## 已知小問題（不影響使用，未修）
- 已修：D1 讀設定失敗時不再快取預設值；`GET /fb/postlog/config` 回 502 `postlog_cfg_failed`（設定頁籤不顯示），查詢仍可用預設顯示名。
- `GET /fb/postlog/config` 會把整份授權名單（編號→姓名，最多 500 筆）回給有 `postlog_set` 的人，即使沒有 `card:staff`；預設只有「管理」組有此權限，之後可考慮收斂。
- 快取沒命中（冷執行個體）時，每次查詢都會用 getValues 讀整個月分頁（含預設的前一小時查詢）；沒有實作逾時截斷，慢了再最佳化。
- 設計文件寫 `GET /fb/me` 的 hiddenTools；實作改在登入與 `/auth/status` 回應加 `hide`（功能等同，依計畫設計）。已登入但被隱藏的人直接開工具網址會看到「沒有使用權限」面板（不外洩資料）。
- 設定儲存沒有前端檢查代碼格式與數量上限；網路中斷時伺服器可能已存、畫面卻還原（可能造成覆蓋舊值）。
- 頁籤沒有方向鍵操作；toast 底色寫死（見設計索引）。
- Apps Script 沒有自己的 92 天上限（由 Worker 擋）；日期 2026/13/45 的進位行為；`fresh:true` 不節流；`normalizeUrl('https://?x')`；admin e2e 的 ALL_CARDS mock 沒有 postlog 卡；開關關閉在 `/auth/status` 層級沒有測試。
## 回復
還原本分支 `ebfe361`～本文件提交（`git revert`）；Apps Script 可回到前一個部署版本；D1 的 `postlog_cfg`、`postlog_on` 可留著不影響其他功能。
