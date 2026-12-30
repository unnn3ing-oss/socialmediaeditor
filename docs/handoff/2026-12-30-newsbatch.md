# 新聞批次排程（tools/newsbatch）交接 2026-12-30

- 狀態：工作分支 `claude/gracious-hamilton-yla7wi`，未併入 `main`、未部署。併入時同一個 commit 更新 `PROJECT_STATUS.md`。
- 規格／計畫：`docs/superpowers/specs/2026-12-30-news-autopost-design.md`、`docs/superpowers/plans/2026-12-30-newsbatch.md`。
- 上線前：套用 `server/migrations/0006_newsbatch.sql`（或靠執行時建表）；在管理後台確認恰好一個粉專設為「國際」RD 區段。
- 已驗：`npm test`、`test/e2e/newsbatch.e2e.js`（假後端）、`build-dist`。未驗：真實臉書／RD／發文紀錄、真公司素材套版。
- 未做：2B 全自動、其他分類與 Threads、每日上限。
