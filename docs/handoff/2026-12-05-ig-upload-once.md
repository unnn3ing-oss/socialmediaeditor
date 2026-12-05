# IG 400 修正＋影片只傳一次（IG 用 file_url 自己抓）
- 狀態：已併入 main　- 分支：claude/zealous-pascal-4a6tna　- 最後更新：2026-12-05
- 使用者原始需求：IG「112MB 處上傳失敗：臉書上傳失敗（HTTP 400）」；計時顯示臉書 1 分 44 秒（傳到伺服器 65 秒｜轉給臉書 38 秒）、IG 又 1 分 48 秒。使用者選「2」＝修 400＋方案 F。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 400 原因顯示 | `ruploadPart` 讀官方失敗格式 `debug_info{retriable,type,message}` | 官方文件（resumable-uploads）有寫，程式只讀 error |
| 失敗接續 | 失敗時查 `GET /{container}?fields=video_status` 的 `uploading_phase.bytes_transferred`：≥這段尾＝當成功、介於＝從那裡接、retriable 再試一次 | 官方文件寫的接續方法 |
| 重新上傳 IG | 從 bytes_transferred 接續（讀不到才用 next_start） | 同上 |
| 方案 F | 有勾 IG（≤300MB）時臉書分段帶 `keep=1`，後端每段另存 R2 `tmp/igv/<HMAC>/<start 12 位>`；IG start 時檔案完整就 rupload `file_url`＝`/pubv/<HMAC>.mp4`（Worker 依序串接 R2 物件，支援 Range）；不完整、file_url 失敗、重新上傳 IG（noUrl）→ 照舊瀏覽器分段 | 使用者上傳頻寬是瓶頸（約 2.1MB/秒），IG 重傳 108 秒；cover_url 已證實 IG 抓得到我們的 R2 網址 |
| IG 等臉書傳完 | 前端 startIg：有 keep 且臉書還在上傳就等傳完再 start | 否則 R2 不完整 |
| 清除 | 該 ref 的 IG 全部結束就刪；cron 刪超過 1 天 | R2 免費 10GB |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/video.js` `ruploadPart` | debug_info 解析、retriable、原文 | ✅ |
| `server/core/pubvideo.js`（新） | keepChunk／fullVideo／handlePubVideo／dropVideo／cleanupVideo | ✅ |
| `server/fb/index.js` | chunk 帶 keep 時另存（不走串流） | ✅ |
| `server/index.js` | `/pubv/` 路由、cron 清除 | ✅ |
| `server/fb/ig.js` | chunkIg 失敗查 video_status；startIg file_url＋接續；結束刪暫存 | ✅ |
| `tools/fbvideo/app.js`、`ig.js` | chunk 帶 keep；IG 等臉書傳完；retry 帶 noUrl；顯示「Instagram 從伺服器取片」（臉書傳完前顯示「等待中」） | ✅ |
| 測試 | ig.test.js 新增 5 項、fbvideo e2e 新增「影片只傳一次」 | ✅ |

## 下一步
- [x] 上表（測試：ig.test.js 新增 5 項；e2e 進行中）
- [x] npm test 979／981（2 項既有）、fbvideo e2e 25、build --check、獨立審查（修 2 Important＋2 Minor）
- [x] 使用者確認「推」，已併入 main
- [ ] 後端部署（正式＋測試）後實測有勾 IG 的影片

## 注意事項
- 未實測：IG 抓 Worker 串接網址的速度與是否用 Range；Workers 免費方案每請求子請求上限（R2 get 每段一次，300MB／8MB≈38 次）。
- 刪暫存只在全部發布或取消時（失敗的留著給重新上傳，但重新上傳一律 noUrl＝瀏覽器傳），cron 1 天後清。
- 新欄位 `fb_ig_jobs.via`、`url_error`（自動補）；前端顯示 via＝url「Instagram 從伺服器取片，不用再傳」、url_error「改由瀏覽器上傳（網址上傳失敗：…）」。
- /pubv 不需登入，網址為 HMAC(SESSION_SECRET, ref) 32 hex，猜不到。
- keep=1 的時機：只要有 IG 帳號可選且影片符合 Reels 限制就帶（上傳在勾臉書粉專時就開始，晚勾 IG 前面的段會漏存）；沒發 IG 的暫存靠 cron 1 天清。
- 後端只存「有影片工作」的段（防亂塞 R2）；段數 >60 時改回瀏覽器分段（/pubv 每段一次 R2 讀取）。
- 審查 Minor 未修：全部 IG 發布後才刪暫存，理論上第二個 IG 帳號還沒 start 時第一個就發布完會先刪（前端同一秒內依序 start、發布至少要處理 30 秒，實務上不會發生；萬一發生＝退回瀏覽器分段）。

## 部署後修正：臉書 Reels 分段全部失敗（HTTP 206）
- 現象：部署後臉書 Reels 每個粉專「0MB 處上傳失敗：上傳被拒：Partial request (did not match length of file)（PartialRequestError）（HTTP 206）」。
- 原因（本版造成的回歸）：`ruploadPart` 新加的判斷把「回應有 `debug_info`」一律當失敗；臉書 Reels 分段上傳中間段本來就回 206＋`debug_info` type `PartialRequestError`（＝這段收到、整支還沒收完），是正常回應。
- 修正：`server/fb/video.js` `ruploadPart`、`server/fb/ig.js` `uploadByUrl` 只在 HTTP 非 2xx、沒回應內容、`error` 或 `success:false` 才算失敗；`ruploadError` 解析 debug_info 不變（真的失敗時仍顯示原因）。
- 測試：`test/server/fb-video.test.js` 新增「中間段回 206＋PartialRequestError 照常前進」（舊程式重現失敗）；npm test 983／985（2 項既有）、fbvideo e2e 25、build --check。
- **後端需重新部署（正式＋測試）**。

## 再修正：帶 keep 的分段 Failed to fetch → 暫停「只傳一次」
- 現象：206 修正部署後，臉書分段「0MB 處上傳失敗：Failed to fetch」（原本沒問題的臉書上傳也壞了）。
- 已知：206 那次分段有到後端（keepChunk 只在臉書成功才跑，所以那次沒跑）；修好 206 後 keepChunk 開始跑，就 Failed to fetch。
- 推論（未看 Cloudflare 紀錄）：keep=1 會跳過實驗「串流上傳」改整段讀進記憶體，再加 8MB 寫 R2，超出 Worker CPU／記憶體，Worker 被中止、沒回 CORS → 瀏覽器只看到 Failed to fetch。
- 處理：`tools/fbvideo/app.js` `KEEP_ON = false`，分段不再帶 keep（回到原本做法；IG 照舊由瀏覽器分段，保留 400 修正與斷點續傳）。純前端，不用重新部署後端。後端 keep／`/pubv` 程式留著但不會被用到。
- 要重開前：先用 `wrangler tail` 看帶 keep 的分段錯誤原文，再決定做法。
