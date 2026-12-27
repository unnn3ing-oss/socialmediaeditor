# 影片上傳效能與安全回復

基準 main 4a249c6，分支 codex/video-upload-safe。已併入 main，未部署或發文。Workers Free，不增加付費服務。

## 預設行為

- 同次請求內 FB 多粉專共用寫入 Promise。防止同一 R2 key 重複寫入，跨請求仍由既有進度及重試機制處理。舊測試只計物件數，新增 put 次數斷言已重現兩次寫入。
- FB 原串流共用路由剛讀取的工作列。若改讀完整本文，仍重新查詢工作狀態以反映取消。保留條件式更新。
- 分段回應 ms.r2 為 R2 put 經過時間，串流時包含等待電腦傳輸，不能與總時間相加。ms.r2Stream 代表該段串流至 R2，含此類段的影片僅顯示總時間與速度。

## 預設關閉的後端實驗

- VIDEO_R2_STREAM_STAFF 是逗號分隔的員工編號。未設定即關閉，與原 FB 串流開關獨立。只對本人、已知長度、符合預期大小的非尾段 FB Reels 或 IG 多段 R2 工作使用。尾段沿用原取片與發布流程。失敗回 busy，由瀏覽器重送，禁止重新消費原請求。
- VIDEO_KEEP_FB_RETRY 設為 1 才在 IG 清理時檢查 FB 工作。若仍可能重試，留待既有 cron 清理超過一天的分段。當下若未再觸發 IG 清理，FB 完成後仍會等 cron。這會提高每日峰值，無法確認全帳號額度時維持關閉。
- 回復時移除兩個變數；完整回復部署基準版，無資料表或物件格式遷移。正式開啟前需授權，檢查 Workers CPU、記憶體、R2 每日峰值與操作量、D1 用量，測串流斷線重送、多人同傳、取消、Meta 真實取片。免費額度不等於硬性停用。尚未加入跨來源檔案共用、容量預留、直傳或多段並行。

## 官方依據

[Workers Free](https://developers.cloudflare.com/workers/platform/limits/) · [R2 put](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) · [R2 同鍵限制](https://developers.cloudflare.com/r2/platform/limits/) · [R2 峰值計費](https://developers.cloudflare.com/r2/pricing/)。沿用 Graph v27.0 與現有 file_url 取片方式。

## 本機驗證

Node 22.24.0，影片相關 88 項通過，組裝檢查與 git diff --check 通過。全套 1442 項中 1436 項通過，6 項 sidepanel 被 Chromium 政策封鎖 file URL，改用暫存測試副本與專案 localhost HTTP 伺服器補驗 6 項通過。影片 E2E 使用系統 Chromium 與模擬平台，57/58，唯一送出紀錄排序失敗也在未修改基準重現。測試固定兩張卡片建立時間後該項重跑通過。獨立審查後已處理計時、段長與未消費的請求本文。尚無正式成本、吞吐量、壓力或真實平台數據。

## 管理後台勾選 R2 串流（codex/r2-lab，已併入 main，待部署）

進階設定 → 實驗功能 → 新版影片串流上傳（R2 暫存）。解鎖管理員後透過 /admin/fb/r2-stream-opts 儲存至 fb_settings.r2_stream_opts。首次未儲存才沿用 VIDEO_R2_STREAM_STAFF，沒有名單預設關閉、指定員工。儲存後約 1 分鐘生效，關閉不回讀環境變數，讀取失敗沿用原上傳。獨立於 video_opts 與 VIDEO_KEEP_FB_RETRY。先部署後端再更新管理頁。

AI-01、REVIEW-01 通過。沿用 lab-item、makeLab 和既有表單樣式，未新增 Token 例外。Node 22 後端 84 項、Chromium 管理頁實驗功能 5 項通過（模擬 API，1280／390px 指定員工、儲存、關閉與原開關獨立），組裝檢查通過。未連線正式服務。

## R2 平台分流（codex/r2-platform，已併入 main，待部署）

AI-01／REVIEW-01。沿用既有設定與 R2 API，無資料庫遷移。先更新 Worker 再更新管理頁和影片頁。既有啟用名單未設 platforms 時維持兩平台，新設定預選 FB。儲存指定員工與僅 Facebook Reels 後等約一分鐘，以新加入的本機多段直式影片測試。未指定者、僅開 FB 的 IG 均走緩衝。先選 IG 再選 FB 共用緩衝，先傳 FB 專用串流後加 IG 則另傳一份，增加該次傳輸與暫存量。公司預傳仍有獨立代號。關閉新版可回復緩衝，原 FB 轉送獨立。
代理複核後補上舊頁面缺 sharedIg 時保守緩衝、同段重試維持共用條件、草稿釋出失效改一般上傳時沿用獨立 IG 代號及封面。建置檢查、100 項本地測試與桌機／手機管理頁及影片分流模擬通過。未實測 Meta，尚無證據證明 HTTP 400 由串流造成。
