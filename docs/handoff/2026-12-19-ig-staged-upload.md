# Instagram 分段上傳被拒：改成「分段先存 R2，最後用 file_url 讓 Instagram 抓」

分支 `claude/ecstatic-babbage-sk83m9`（尚未併入 main、**後端需部署（正式＋測試）**，網站與外掛不動）。

## 症狀（使用者 2026-12-19 三張截圖）
| 影片 | 大小 | 失敗位置 | 錯誤 |
|---|---|---|---|
| 橘白浪貓 | 27,595 KB | 16MB 處 | HTTP 400 ProcessingFailedError，已收到 0 位元組 |
| 板橋轉運站 | 117,181 KB | 112MB 處 | HTTP 400 ProcessingFailedError，已收到 0 位元組 |
| 足球小將 | 101,489 KB | 96MB 處 | HTTP 412 OffsetInvalidError：`Maximum accepted offset: 0, offset received: 100663296` |

## 證據與推論
- **事實**：三支的失敗位置都剛好是**最後一段**（27.6MB＝16＋11.6；114.4MB＝7×16＋2.4；99.1MB＝6×16＋3.1）。前面各段都被接受，Instagram 卻說「已收到 0 位元組、最大可接受 offset＝0」。
- **事實**：官方文件（Meta「Upload Video to Meta Servers」）只寫兩種上傳：本機檔整檔單次 POST（`offset` 通常 0，中斷後才用 `bytes_transferred` 續傳）、或 header `file_url` 讓 Meta 抓公開網址；**沒有寫同一容器多次 POST 分段**。`ig.js` 檔頭註解也自承分段是推論。
- **推論**：Instagram 不累計多次分段 POST，最後一段才被拒。Worker 單一請求本文上限（100MB，依方案）使「瀏覽器整檔單次送進 Worker」不可行。

## 修法（最小）
`server/fb/ig.js`：影片大於一段（`IG_CHUNK`＝16MB）時，`chunkIg` 不再逐段轉 rupload，改用既有的 `keepChunk` 把每段存 R2（`tmp/igv/<HMAC>/<start>`）；最後一段到了用既有的 `uploadByUrl`（rupload `file_url`＝`/pubv/<HMAC>.mp4`）叫 Instagram 自己抓。失敗標「Instagram 從伺服器取片失敗：…（影片已暫存，可按「重新上傳 IG」重試）」；重新上傳（含前端送的 `noUrl`）在超過一段時直接重試網址，不重傳影片。一段以內（≤16MB）維持單次 POST（文件寫法）。預傳草稿（公司 IG）最後一步只標「已上傳」，不排工作。前端不動。
重用 2026-12-05 已寫好的 `server/core/pubvideo.js`（`/pubv` 串接 R2、支援 Range／HEAD）；該版是掛在臉書分段（`keep=1`）造成臉書端壞掉才停用，這次完全獨立在 IG 分段端點，不碰臉書上傳。

## 驗證
- `test/server/ig.test.js` 新增 2 項（超過一段：中間段不轉 rupload、最後一段用 `file_url` 不帶 offset、網址失敗標失敗、重新上傳不重傳；一段以內照舊）。`npm test` 1353 項 3 項失敗，與未改動時相同。
- **未驗證（最重要）**：Instagram 是否真的接受從我們的 `/pubv` 網址取片（速度、Range、300MB）；Worker 免費方案每請求子請求上限（/pubv 每段一次 R2 讀取，300MB／16MB≈19 次）；最後一段請求要等 Instagram 取完片，時間可能較長。`cover_url` 已證實 Instagram 抓得到我們的 R2 網址，但影片尚未實測。

## 部署後請回報
實傳一支 >16MB 並勾 IG 的影片：IG 列是否進到「處理中」；失敗請貼紅字原文，並用 `wrangler tail` 抓 `ig upload rejected`／`/pubv` 的紀錄。
若 file_url 也被拒，下一步是改用 Graph 標準 `video_url`（不走 resumable），或單次串流（需確認 Worker 方案的請求本文上限）。

## 12/27 預傳取片失敗後確認原容器

分支 codex/upload-mode，基準 4da9567，已併入 main，待部署。保留 FB 轉送及 R2 串流開關，未改帳號設定。模式依回應標記，尾段不覆蓋 R2 串流。最後一段超過 1 秒提示傳輸及等待 IG，無法精確切分兩階段。

預傳收到取片拒絕時，容器未確認終止就進 verifying。POST /fb/ig/draft-status 只供草稿本人或管理員查原容器，不能發布。依 [Meta Content Publishing](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/) 的查詢建議，頁面開啟時每分鐘查一次，最多五次，之後手動確認。FINISHED 才改為已上傳待送出。ERROR、EXPIRED 回報失敗，PUBLISHED 擋住重複送出。查詢不佔 IG 上傳佇列；取消停止查詢，條件更新避免覆蓋取消。既有正式發布工作不變。無資料表變更。網站和後端需配套更新，舊頁面需重新載入。回復版本前應先確認沒有 verifying 中的預傳。

AI-01、REVIEW-01 沿用既有狀態列與按鈕，Node 22 模擬後端及 Chromium 測試。未操作真實社群帳號，未確認個案最終處理結果。

取片被拒時，診斷與狀態判斷共用一次回應。若詳細欄位不支援，仍改查基本狀態。Node 22 相關測試 98 項、影片瀏覽器測試 6 項及組裝檢查通過。

## 12/28 取片失敗改走備用上傳

- 事實（正式 D1 紀錄）：281MB 影片 3 個容器等滿 15 分鐘，`uploading_phase` 為 error、0 位元組。12/23 有 40MB、70MB 兩支改走 `video_url` 後發布成功。12/23 加入的確認流程使 `IN_PROGRESS` 不再改道。
- 做法：start 時把內文與封面網址存 KV `ig:alt:<ref>:<page>`（1 天），排程工作確認 60 秒仍是 0 位元組就改建 `video_url` 容器，重新計 15 分鐘。容器 ERROR 且 0 位元組立即改道。一般與分段上傳路徑皆適用，預傳草稿不變。
- 未驗證：真實 Instagram 是否接受大檔 `video_url`；`file_url` 被拒的原因仍未知。部署前已建立的工作沒有備用資料，需按「重新上傳 IG」（暫存只保留約 1 天）。
