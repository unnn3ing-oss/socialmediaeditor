# 排程發布／影片發布穩定性（A 批）

- 目標與驗收：取消後不再發出、對臉書／Threads 的送出請求有逾時、UTM 查詢失敗不影響送出、Threads 重送不排出第二個工作。
- 狀態：已完成（已併入 `main`，待部署）。分支 `claude/intelligent-feynman-gdcsgf`。
- 已完成：
  - `server/fb/jobs.js`：工作執行期間收到取消或重排，結束時不覆蓋；handler 發布前用 `ctx.canceled()` 再問一次（`threads.js`、`ig.js`）。
  - 後端逾時：Graph 讀 60／寫 120／帶檔 180 秒（串流不加）、rupload 180 秒、Threads 60／120 秒。
  - 前端逾時：發文 300 秒；影片分段依大小（`timing.js` 的 `chunkTimeout`）、發布 600 秒。
  - `post.js` UTM 查詢失敗視為空字串；`threads.js` 工作 ID 由 sendId 推出。
- 驗證：`npm test` 1430 項、e2e `fbpost`／`fbpost-threads`／`fbvideo` 166 項、`node build.js --check` 通過。
- 未驗：正式環境與真實臉書／Threads；逾時秒數是估計值，沒有依實際耗時量測。沒有做獨立審查。
- 已知限制：取消時若發布請求已送出，擋不下來（IG 會記回已發布）；Threads 主貼文剛好在這個瞬間發出時仍顯示已取消。分段逾時後重新上傳仍從 0 開始（B 批）。
- 下一步：使用者部署 `toolbox-site`；B 批（續傳、限流重試、Reels 取片重試、改排程時間、卡住紀錄結案）。

## B 批（成功率）
- 狀態：等待確認（在 `claude/intelligent-feynman-gdcsgf`，未併入 `main`、未部署）。網站＋後端，外掛不動，無資料表變更。
- 已完成：
  - 續傳：未送出的影片上傳中斷後，「重新上傳」沿用原工作從中斷處接著傳。
  - 限流：留言與多文隔 15／30／60 分鐘再試；重試中就先提醒，用完次數才標失敗。
  - Reels 重試：整支影片還暫存在 R2（1 天內）就叫臉書重抓，瀏覽器不重傳。
  - 改排程時間：傳完才發現太近的粉專，列內可改時間直接發布（`POST /fb/video/retime`）。
  - 卡住紀錄：已送出、6 小時沒進度的上傳，讀列表時標失敗。
- 驗證：`npm test` 1434 項、e2e `fbvideo`／`fbpost`／`fbpost-threads` 168 項通過。合跑時「送出紀錄」測試偶發失敗 2 次（單獨跑與最後一次合跑通過，原因未查）。
- 未驗：真實臉書；改時間時臉書上傳工作階段能保留多久；重新整理頁面後沒有改時間欄位。
