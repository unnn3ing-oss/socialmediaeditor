# 已排程的 IG 影片改時間／取消
- 目標：影片發布「送出紀錄」裡，還沒發出的 IG 排程可改時間、取消；不得重複發布。
- 狀態：已併入 main（使用者同意），待部署 `toolbox-site`。分支 `claude/project-thread-vfv0fy`。
- 已完成：`POST /fb/ig/reschedule`、`/fb/ig/unschedule`（發布前 10 秒起拒絕、換工作世代避免重發）；`tools/fbvideo/igsched.js`；操作紀錄 `ig_reschedule`／`ig_cancel`。
- 限制：新時間要在 5 分鐘後、且在原上傳後 23 小時內；RD 不自動搬移。
- 驗證：`npm test`、`fbvideo.e2e`（假後端）；真實 Instagram 未驗。
- 下一步：使用者部署 `toolbox-site`（網站與後端同一個 Worker），部署後用一支測試影片驗改時間與取消。外掛不升版。
