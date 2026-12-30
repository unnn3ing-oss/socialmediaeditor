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
