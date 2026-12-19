# 影片發布：從 NAS 資料夾載入影片與授權文字

分支 `claude/ecstatic-babbage-sk83m9`（尚未併入 main、尚未部署）。使用者要求：(1) 影片發布能抓指定電腦資料夾，依月份／日期／午晚間找資料夾、列出影片，同名 txt 當該支影片的授權；(2) 確定上傳完成後自動把影片與 txt 移到「已傳」；(3) 路徑大小寫都能讀；(4) RD 填入有問題一定要通知。使用者選方案 A（擴充下載助手），預覽 `docs/design/previews/2026-12-19-fbvideo-nas-folder.html` 經確認後實作。

## 做了什麼
| 位置 | 內容 |
|---|---|
| 下載助手 0.8.0 `tools/ytdl/host/nas.py`、`host.py`、`company.py` | `nas_list`（根目錄＋月＋日＋午間／晚間，助手自己組資料夾，每層大小寫不拘，最多 50 支，影片 mp4／mov 發票證，同名 txt 內容直接回傳）、`nas_archive`（只搬該票證的影片與配對 txt 到同一個 `TO社群` 資料夾裡的 `已傳`，沒有就建立、不覆蓋、任一名稱被占用就都不搬）。`ready.nasFolder`。安裝檔已重產 |
| 外掛 4.00 `tools/ytdl/ext/index.js` | `nas_list`、`nas_archive`；NAS 票證只授權給發出列表的分頁文件，`company_file_info／read` 共用；搬完票證失效 |
| 網站 `tools/fbvideo/` | `nas.js`（純邏輯）、`nas-ui.js`、`nas.css`；獨立分頁「NAS 資料夾」（頂部分頁在「YouTube 影片」與「發佈列表」之間，`#tab-nas`）、「NAS 路徑設定」、挑影片清單；加入後自動跳到發佈列表，讀取進度在左欄；`editor.js` 授權欄顯示來源 txt、手動改過標示並可還原；`app.js` `addNasVideo`、`maybeArchiveNas`、`maybeRd` 補常駐通知（`#rdErr`） |

## 規則（使用者定案）
- txt 編碼先 UTF-8（含 BOM）再 Big5；整行照原樣當授權（範例內容已含「影音授權：」）；多行去頭尾空白、換行轉空格。
- 影片與 txt 比對：去副檔名、NFC、txt 開頭「備註」去掉、非文字非數字全換成 `_`、不分大小寫。撞名或一支對到多個 txt 不自動配對並標示。
- 午間／晚間預設：16:00 前午間，可手動切換。
- 「確定上傳完成」＝已送出、臉書每個工作都是處理中／已排程／已發布／草稿（或已上傳且已送出）、沒有還在傳的，Instagram 也都結束且沒失敗；每支只搬一次，失敗只提示、不重試。

## 我的設定與偏離預覽（請確認）
- **沒有把 NAS 主機名寫進程式**（repo 是公開的）：根目錄只存在使用者瀏覽器（localStorage），首次要自己填；預覽的「恢復預設」改成「清除」。要共用預設值得加管理頁設定（後端＋管理頁，另案）。
- **「已傳」位置已依使用者的檔案總管截圖定案**：`…\{MMDD午間}\網新自製純影\TO社群\已傳`，與影片同一層（先前口述的「to小編」實為這個資料夾）；本來就有就沿用，沒有才建立。實際資料夾名是小寫 `to社群`，所以大小寫不拘是必要的。
- 讀進列表時是逐支從助手讀進瀏覽器暫存，進度顯示在左欄（預覽沒有這塊）。
- 自動搬移預設開啟，可在「NAS 路徑設定」取消。

## RD 通知
`maybeRd` 以前會靜默略過：沒有 RD 欄位、粉專沒發出、伺服器回報筆數不足（甚至誤報「已寫入」）。現在每種都 toast＋常駐 `#rdErr`（下次按送出才清）；只發 Instagram 的影片提示「不寫 RD」。

## 驗證
- 下載助手 pytest 754（含 `test_nas.py` 27 項）；`test/ytdl/ext-index.test.mjs`；`test/fbvideo-nas.test.js`；fbvideo e2e 44 項（含 NAS 5 項、RD 通知 3 項）。`npm test` 1351 項 3 項失敗，與未改動時相同（noindex、管理頁粉專列表、sidepanel opens site）。
- **未驗證**：真實 NAS、Windows／Mac 的助手（UNC、SMB 的 `st_ino`／`st_nlink` 與 `os.rename` 行為）、真實外掛＋助手端到端、手機實機。

## 順便查到的問題（IG 上傳失敗，與本次無關）
截圖三張：IG 在 16MB／96MB／112MB 處被拒，HTTP 400 ProcessingFailedError 或 412 OffsetInvalidError（`Maximum accepted offset: 0`），Instagram 都回報已收到 0 位元組。官方文件（Upload Video to Meta Servers）只寫單次 POST 整檔、`offset` 通常為 0（用於中斷後續傳）、或 `file_url`；沒有寫「同一容器多次 POST 分段」。推論：分段上傳不被支援，需改單次串流或 `file_url`（R2 直傳）。待 Worker 日誌的 `ig upload rejected`（`finalChunk`、`traceId`）確認。
