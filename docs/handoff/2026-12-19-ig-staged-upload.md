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
