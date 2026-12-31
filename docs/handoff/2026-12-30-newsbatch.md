# 新聞批次排程（tools/newsbatch）交接 2026-12-30

- 狀態：2026-12-30 經使用者確認後併入 `main`，未部署。
- 規格／計畫：`docs/superpowers/specs/2026-12-30-news-autopost-design.md`、`docs/superpowers/plans/2026-12-30-newsbatch.md`。
- 上線前：套用 `server/migrations/0006_newsbatch.sql`（或靠執行時建表）；在管理後台確認恰好一個粉專設為「國際」RD 區段。
- 已驗：`npm test`、`test/e2e/newsbatch.e2e.js`（假後端）、`build-dist`。未驗：真實臉書／RD／發文紀錄、真公司素材套版。
- 未做：2B 全自動、其他分類與 Threads、每日上限。

## 追加：社群帳號與分類設定（2026-12-30）

- 使用者確認原型後實作（一次選一個帳號）。臉書粉專＋Threads；無新資料表（`fb_settings`）。
- 2026-12-30 經使用者確認後併入 `main`，未部署。
- 未驗：真實 Threads 圖文排程、真實臉書／RD、粉框套版。

## 另：後台首頁 GA4 授權倒數（2026-12-30）

- 首頁項目 `ga4`。Google 只在限時授權時回到期秒數（[官方文件](https://developers.google.com/identity/protocols/oauth2)「Refresh token expiration」，2026-12-30 查閱）；「外部＋測試中」固定 7 天，由 GA4 授權卡勾選。
- 之前已儲存過「後台首頁項目」的話，要到進階設定把「GA4 授權」勾起來。

## 2027-01-01 多社群新聞工作台

- 使用者選定 A 圖卡牆＋C 右欄編輯，補上社群連動的 RD 左欄、單篇及批次分轉、拖曳及滾輪縮放，授權審查通過後推 main。工作分支 work，未部署。
- tools/newsbatch/app.js 管理單次頁面的帳號工作狀態，board.js 借用 fbpost/rdgrid.js 計算空檔，send.js 回傳成功寫入的 RD 列。server/fb/newsbatch.js 為 GET /fb/news 增加可選 include 稿號，查核不在目標分類的既有紀錄。沿用原權限與認領流程，沒有新資料表或外掛改動。
- 目前資料源提供文章主圖，預設按分類套框，無主粉已合成成品來源。只讀取該社群可用的帳號與 RD 區段。分轉加入目前瀏覽頁面的待排清單，不同步給其他人。發布後 RD 寫入失敗沿用手動補填提示。
- 驗收用假後端、假圖與公開字型。未對真實社群、公司素材或 RD 執行發文測試。下一步由 Claude 依設計索引校準樣式，保留帳號隔離、分轉去重、折疊與窄版操作。發布須包含網站及後端更新。
- 已完成。新聞排程 E2E 12 項通過，建置與發布包檢查通過。全站 1572 項有 7 項未在原環境通過。6 項外掛測試受 Chromium 封鎖 file:// 影響，暫以本機 HTTP 載入同頁驗證，更新器 16 項皆過。GA4 跨午夜查詢順序測試在未改的 54cabfdc 也偶發失敗，單跑該測試檔 7 項皆過。未改動上述兩份測試。

## 2027-01-01 視覺對齊排程發布（分支 claude/compassionate-lamport-3ihyxr，未併 main、未部署）

- 範圍與驗收見 `docs/design/README.md` 同日紀錄。排程、送出、寫入 RD 的邏輯未改。
- 行為變更：沒有 RD 的帳號整欄隱藏；RD 每 5 分鐘自動重讀（重讀失敗時沿用原本的擋送出）。
- `KIND`／`kindOf` 由 `rdboard.js` 移到 `rdgrid.js`，兩個工具共用。
- `npm test` 1572 項、`node build.js --check` 通過。發布只需更新網站。
- 同日追加：右欄比照排程發布網頁版。送出多帶 `commentLead`、`comments`、`warn`（後端既有欄位，沒有後端改動）。待使用者看預覽確認。
- 同日追加：排程順位與提前／延後移到右欄底部按鈕列的上一行（固定不捲）；預覽圖置中。
