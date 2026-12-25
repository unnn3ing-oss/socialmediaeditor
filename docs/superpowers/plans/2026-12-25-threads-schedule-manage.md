# Threads 排程改時間／刪除 實作計畫

**Spec:** docs/superpowers/specs/2026-12-25-threads-schedule-manage-design.md（本 session 原生實作）

1. `server/fb/jobs.js`：`job-detail`、`job-edit`（取消或改時間；發布前 10 秒起拒絕）；執行中被改過的工作，alarm 收尾不得覆蓋（`rev`）。測試 `test/server/fb-jobs.test.js`。
2. `server/fb/threads.js`：`GET /fb/threads/scheduled?account=`（從 `fb_audit` 找工作，再向工作確認）、`POST /fb/threads/reschedule`、`cancel` 改用防呆版並刪暫存圖。測試 `test/server/threads.test.js`。
3. `server/core/pubimg.js`：暫存圖保留 2 天 → 32 天（排程上限 30 天）。
4. `tools/fbpost/manage.js`、`app.js`：「已排程」粉專下拉加 Threads 帳號；改時間（含 RD 搬移）、刪除。測試 `test/e2e/fbpost-threads.e2e.js`。
