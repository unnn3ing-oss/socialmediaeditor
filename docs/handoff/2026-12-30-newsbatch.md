# 新聞批次排程（tools/newsbatch）交接 2026-12-30

- 狀態：2026-12-30 經使用者確認後併入 `main`，未部署。
- 規格／計畫：`docs/superpowers/specs/2026-12-30-news-autopost-design.md`、`docs/superpowers/plans/2026-12-30-newsbatch.md`。
- 上線前：套用 `server/migrations/0006_newsbatch.sql`（或靠執行時建表）；在管理後台確認恰好一個粉專設為「國際」RD 區段。
- 已驗：`npm test`、`test/e2e/newsbatch.e2e.js`（假後端）、`build-dist`。未驗：真實臉書／RD／發文紀錄、真公司素材套版。
- 未做：2B 全自動、其他分類與 Threads、每日上限。

## 追加：社群帳號與分類設定（2026-12-30）

- 使用者確認原型後實作（一次選一個帳號）。臉書粉專＋Threads；無新資料表（`fb_settings`）。
- 工作分支上，併入 `main` 前需使用者說「推」。
- 未驗：真實 Threads 圖文排程、真實臉書／RD、粉框套版。
