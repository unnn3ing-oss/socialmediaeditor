# 排程發布／影片發布穩定性（A 批）

- 目標與驗收：取消後不再發出、對臉書／Threads 的送出請求有逾時、UTM 查詢失敗不影響送出、Threads 重送不排出第二個工作。
- 狀態：等待確認（未併入 `main`、未部署）。分支 `claude/intelligent-feynman-gdcsgf`。
- 已完成：
  - `server/fb/jobs.js`：工作執行期間收到取消或重排，結束時不覆蓋；handler 發布前用 `ctx.canceled()` 再問一次（`threads.js`、`ig.js`）。
  - 後端逾時：Graph 讀 60／寫 120／帶檔 180 秒（串流不加）、rupload 180 秒、Threads 60／120 秒。
  - 前端逾時：發文 300 秒；影片分段依大小（`timing.js` 的 `chunkTimeout`）、發布 600 秒。
  - `post.js` UTM 查詢失敗視為空字串；`threads.js` 工作 ID 由 sendId 推出。
- 驗證：`npm test` 1430 項、e2e `fbpost`／`fbpost-threads`／`fbvideo` 166 項、`node build.js --check` 通過。
- 未驗：正式環境與真實臉書／Threads；逾時秒數是估計值，沒有依實際耗時量測。沒有做獨立審查。
- 已知限制：取消時若發布請求已送出，擋不下來（IG 會記回已發布）；Threads 主貼文剛好在這個瞬間發出時仍顯示已取消。分段逾時後重新上傳仍從 0 開始（B 批）。
- 下一步：使用者決定併入與部署 `toolbox-site`；B 批（續傳、限流重試、Reels 取片重試、改排程時間、卡住紀錄結案）。
