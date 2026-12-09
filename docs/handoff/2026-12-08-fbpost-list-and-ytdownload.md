# 排程發布列表少量讀取＋下載助手預設資料夾與讀檔修正
- 狀態：已併入 main（待部署 Worker、網站與下載助手更新後實測）　- 分支：claude/intelligent-volta-q53e2m　- 最後更新：2026-12-08
- 使用者原始需求：
  1. 新聞粉專已排程出現「臉書碼 1」→「直接改為全部都少量讀取，依照當前顯示的已排程／已發佈／草稿先讀取 25 個，其餘背景緩慢讀取，不用一次全讀。」
  2. 「下載助手無法順利從影片下載位置讀取影片。預設下載影片資料夾在下載外掛插件時，裡面創一個 ytdownload，如：/toolbox-ext/ytdownload」（截圖路徑 ~/Documents/toolbox-ext/yt…，訊息「下載完成，但助手無法讀取檔案」）

## 已定案的決定

| 項目 | 決定 | 來源 |
|---|---|---|
| 每批則數 | 後端 25 則；仍遇碼 1 改 10 則重讀 | 使用者（25）；10 則為我的判斷 |
| 讀哪個列表 | 只讀目前畫面上的分頁；切分頁（`fbpost:tab` 事件）才讀 | 使用者 |
| 背景讀取 | 每 1.5 秒一批，讀到 4 批（100 則）為止，之後照舊按「讀取更多」；分頁不在畫面上就暫停、切回接續；失敗就停 | 使用者「背景緩慢讀取」；上限 100 沿用舊行為（我的判斷） |
| 側邊欄 | 沿用既有「剩不到 20 則才先讀」，不加背景讀 | 我的判斷 |
| 預設下載資料夾 | `文件/toolbox-ext/ytdownload`（Windows 用系統「文件」位置，同外掛安裝檔）；有舊 `Downloads/YT下載` 紀錄者照舊 | 使用者 |
| 重新安裝外掛 | Mac／Windows 安裝檔清空舊檔時保留 `ytdownload`；資料夾只有 `ytdownload` 也能安裝 | 我的判斷：原本會把影片一起刪掉 |
| 讀檔失敗 | 檔案身分不再比對 ctime（只比 dev、inode、大小、mtime）；舊紀錄的第 5 欄忽略 | 推論（見下） |

## 讀檔失敗原因（推論，未取得使用者 host.log）
`company_file_unavailable` 只會在助手開檔驗證時丟出。驗證比對 `st_ctime_ns`，macOS 的「文件」若開 iCloud 同步，或 Spotlight／Finder 標籤寫入延伸屬性，ctime 就會變，下載完成後被判成「檔案已變更」。其他可能（助手重啟導致票券遺失、權限 errno）要看 `<助手資料夾>/logs/host.log` 的 `company file ... failed:` 那行確認。

## 改哪裡
- `server/fb/manage.js`（`LIST_LIMITS = [25, 10]`）、`server/fb/index.js`（碼 1 英文原文記錯誤紀錄 `fb_code_1`）
- `tools/fbpost/manage.js`（`bgNext`／`resume`、`loadShown`）、`tools/fbpost/app.js`（`fbpost:tab`）
- `tools/ytdl/host/config.py`、`company.py`、`jobs.py`、`version.py`（0.7.13）、`installers/*`
- `shell/installer.js`

## 驗證
- 後端 `fb-manage` 20 項、下載助手 pytest 678 通過（5 項 installer／covers 既有失敗，基準相同）、`test/installer.test.js` 10 項（含重裝保留 ytdownload）。
- 新增 ctime 測試在舊程式碼會失敗、新程式碼通過。
- fbpost 四檔 e2e：128 通過、8 失敗，8 項皆為改動前就失敗的項目（基準 9 項，其一這次通過）；更新 6 項測試為新行為（只讀目前分頁、每批 25、背景讀到 100），新增「切分頁暫停、切回接續」。npm test 1066／1069（3 項既有失敗）。
- 未驗：真 Mac iCloud 環境、正式臉書新聞粉專。

## 下一步
部署 Worker 與網站；使用者在側邊欄更新下載助手到 0.7.13 後重試公司影片下載。

## 追加（2026-12-08 晚，使用者回報錯誤紀錄原文）
- `fb_code_1`「Please reduce the amount of data … @ /fb/scheduled」：新版 Worker 已在跑，帶 attachments 連 10 則都失敗 → `readList` 最後改不帶 attachments 讀 25／10 則（類型退回看縮圖，影片可能標成相片），同一路徑 1 小時內直接不帶（執行個體記憶體）。
- `reel_offset_412`（擠看看，128MB，`exhausted`，requestOffset 104MB、acceptedOffset 96MB、rewinds 12、offsetSource error_message）：上傳一直有前進，是每支 12 次續傳上限用完 → 上限改為 max(12, 分段數＋4)；同位置最多 2 次的限制不變。臉書為何約一半分段退回前一段仍未查明。
- 測試：fb-manage、fb-video、fb-video-stream 62 項通過；npm test 1068／1071（3 項既有失敗）。狀態：開發分支，待使用者決定併入 main。

## 追加 2（2026-12-08 晚，使用者選「B＋續傳上限」）
- Reels 分段改依檔案大小：`reelChunk(size)`＝檔案 1/8，以 1MB 為單位，下限 8MB、上限 32MB（`MAX_CHUNK`；`/fb/video/chunk` 本來就收到 32MB）。128MB 檔由 16 段變 8 段（每段 17MB）。推論：退回發生在分段交界，交界少、退回機會少；原因仍未查明，若部署後仍有 412，下一步是每段送完先查 `bytes_transfered` 確認收下（方案 C）。
- 續傳上限改為 max(12, 分段數×2＋4)（每個交界最多退 2 次，最壞情況也夠用）。
- 已核對官方文件（Reels Publishing API、Resumable Upload）：沒有規定分段大小；續傳以 `status.uploading_phase.bytes_transfered` 為 offset（現行做法）。
- 測試：fb-video、fb-video-stream、fb-manage 63 項通過；fbvideo e2e 34 項通過；npm test 1069／1072（3 項既有失敗）。
- 列表類型判讀（碼 1）：見追加 3。

## 追加 3（2026-12-09，使用者選「方案 B：D1 共享快取，60 秒」）
- 背景：使用者回報 12/07 一次 50 則（帶 attachments）正常、12/08 起碼 1。Git 紀錄：已排程讀取欄位與 Graph v27.0 自 12/05 未變 → 推論是某則新排程貼文讓 attachments 太重（未證實）；使用者懷疑草稿分頁（`6943a9a` 曾讓進入時三支同時讀），新版只讀目前分頁可用來排除。
- `server/fb/listcache.js`（新）：
  - `cachedList`：`fb_list_cache(page, tab, cursor)` 存臉書原始回應（輕量欄位），60 秒內共用；過期用 `lock_until` 搶鎖（15 秒），搶不到先給舊的；臉書失敗時非刷新先給舊的、刷新照實報錯；留言狀態與 Reels 補判每次重算。
  - `dropLists`：`/fb/post` 成功、改時間／取消／刪除、影片 finish 成功後清該粉專快照。
  - `fillKinds`：`fb_post_kind` 有附件永久用（ok=1），沒附件或 status_type 結果暫時（ok=0，10 分鐘後重查）；`?ids=` 每 5 則，碼 1 拆單則，單則碼 1 → 讀 `status_type`（added_video→影片、added_photos→相片）＋記 `fb_code_1`（detail 含「@ 類型 <貼文 ID>」）；其他錯誤整批暫不判（看縮圖）。
- `server/fb/manage.js`：`readList` 只剩 25→10 重試，移除 noKind；列表都走 `readTab`。路由收 `fresh=1`。
- 前端 `tools/fbpost/manage.js`：只有按「刷新」帶 `fresh=1`；進入、背景、10 分鐘自動刷新用共享快照。
- 測試：fb-manage 23（新增類型補查、碼 1 拆單則＋status_type、共享快照 60 秒／刷新／鎖／失敗給舊的／刪除清快照）；npm test 1071／1074（3 項既有失敗）。
- 未驗：正式粉專 `?ids=` 能否查排程中貼文、排程貼文的 `status_type`；D1 寫入量（每次重讀 1 筆快照＋新貼文類型）。
