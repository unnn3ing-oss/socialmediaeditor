# 待接續事項（2026-12-09 換新對話前）
- 狀態：等待使用者確認／待部署實測　- 分支：claude/intelligent-volta-q53e2m（已與 main 同步，`89aedff`）　- 最後更新：2026-12-09
- 已併入 main 的前情：`2026-12-08-fbpost-list-and-ytdownload.md`（追加 1～3）、`2026-12-08-tool-usage-log.md`

## 1. 已併入、待部署實測（使用者端動作）
| 項目 | 要做 | 怎麼驗 |
|---|---|---|
| Worker＋網站 | 部署（新表 `fb_list_cache`、`fb_post_kind` 由程式自動建立；外掛不升版） | — |
| 排程發布列表 | 新聞粉專「已排程」能列出、影片／相片判斷正確 | 管理頁錯誤紀錄若出現 `fb_code_1` 且 detail 含「@ 類型 <貼文 ID>」，那則就是讓臉書拒絕的貼文，到 Business Suite 看是哪種 |
| 碼 1 是否與草稿有關 | 部署新版網站後停在「已排程」（不點草稿）重新整理 | 仍碼 1＝與草稿無關（使用者曾懷疑 `6943a9a` 進入時三支同時讀） |
| Reels 412 | 上傳 100MB 以上 Reels | 是否仍出現 `reel_offset_412`；仍有則做「每段送完先查 `bytes_transfered` 再送下一段」（方案 C） |
| 下載助手 0.7.13 | 側邊欄更新後重試公司影片下載 | 是否仍「下載完成，但助手無法讀取檔案」；有則要 `<助手資料夾>/logs/host.log` 的 `company file ... failed:` |
| 工具使用紀錄 | 登入後下載／進入工具 | 管理頁操作紀錄「使用」類別 |

未證實：`?ids=` 能否查排程中貼文、排程貼文能否讀 `status_type`（Post 參考頁 `status_type` 沒列值；Page Feed 參考頁列 added_photos、added_video、mobile_status_update 等，寫「Values include」）。

## 2. YT 下載助手與外掛安裝合併（使用者目標：不要再另外跑一次助手安裝）— 已實作，待真機驗證
- 決策（使用者）：採 A1：單一安裝檔預設一併安裝助手、不詢問；引擎（yt-dlp、Deno、ffmpeg、Windows 的 Python）**安裝時連網下載**。
  - 曾選 A2（預先嵌入引擎）後放棄：實測 ffmpeg win 206 MB、Deno 42.7 MB、yt-dlp 23.9 MB（另有 Python 內嵌版約 10 MB，沙盒擋 python.org 未量到），合計約 283 MB，瀏覽器內打包與 GitHub 單檔 100 MB 上限都撐不住。
- 做法：外掛安裝檔（`shell/installer.js`）多嵌一份 `tools/ytdl/installers/ytdl-install-{windows.cmd,mac.sh}`（網頁 `shell/install.js` 從同一個 commit 取得並用 blob SHA 驗證）。
  - Windows：視窗多一步「安裝 YT 下載助手」，用隱藏的 PowerShell 執行助手安裝檔，輸出寫暫存檔，讀「==>」行當進度；結束碼 0 才算成功。
  - Mac：在放好外掛後以 `bash` 執行助手安裝檔，輸出即時顯示。
  - 助手失敗**不拖垮外掛**：外掛照裝好，跳「外掛已裝好，但下載助手沒裝成功」，可「只重試下載助手」「先略過」「複製錯誤訊息」。
  - 助手 Windows 安裝檔模板補上結束碼（`exit $LASTEXITCODE`、catch 內 `exit 1`），已重新產生 `installers/`。
  - 安裝教學頁移除「也要 YT 批量下載」勾選與 Mac 一行指令；獨立的助手安裝檔仍保留（修復用，YT 工具頁照舊）。
  - 外掛 `extension/` 沒有改，不升版號（先前預覽寫的 3.80 只是示意）。
- 驗證：`node --test test/installer.test.js` 17 項（含助手成功／失敗略過／只重試／無對話框的 Mac 實跑）、`npm test` 1078／1081（失敗 3 項同基準）、`ytdl.e2e.js` 9／9、`node build.js --check`、pytest 722 通過（失敗 5 項同基準）。
- **未驗證（沙盒沒有 Windows／pwsh／真 Mac）**：Windows 安裝視窗與隱藏 PowerShell 子程序（引號、結束碼、讀進度）、Windows 上助手失敗頁；真機完整下載流程（約 280 MB，耗時）、防毒／公司代理情境。上線前需在 Windows、Mac 各跑一次完整安裝。
- 側邊欄更新卡「外掛／下載助手兩列版本、全部更新」已做並併入 main（外掛 3.80）：更新順序助手先、外掛後；助手失敗不擋外掛，最後彈窗說明；只有助手有更新時不重載外掛；助手未安裝顯示「未安裝」並連到「YT 下載」分頁。與預覽的差異：後端 `ytdl.update_info` 沒有回助手新版號，所以顯示「目前版本＋有更新（N 個檔案）」而不是「v0.7.13 → v0.7.14」；助手更新中無進度條。未驗證：載入真外掛＋真助手的實機全部更新流程（測試以假的 `chrome.runtime.sendMessage` 驗證）。

## 3. 排程發布 e2e 8 項舊失敗（已說明，使用者未決定要不要修）
12/06 新增發文改版（中欄共用外掛留言泡泡、警語併入活動留言下拉、圖片按鈕移位）後測試沒跟著改，不是這次改動造成，main 上同樣失敗：
- `fbpost-compose.e2e.js`：貼文內容預設 4 行（找不到可見的「圖片」按鈕）
- `fbpost.e2e.js`：第 2、3 則留言（標題現為「第二則」）、警語留言（`#warnBtn` 刻意隱藏）、側邊欄「＋ 新增發文」高 34≠38、幫直出（多圖）沿用原圖預設 false、「照片」框加多張（只有「套版」）、多圖發多個粉專（「圖片」不可點）、側邊欄與電腦版不分步（圖片按鈕高度差 48）
- 建議：逐項確認現行行為是設計而非 bug，再改測試。

## 4. 排程發布列表影片／相片全被標成相片 — 已加備援與診斷，待部署後看證據
- 症狀（使用者部署後回報）：碼 1 已不再出現，但「已排程」裡影片也被標成相片。
- 已確認的事實：`server/fb/listcache.js` 原本只在補查遇**碼 1** 時才改讀 `status_type`；碼 1 不再出現後，這個備援根本不會跑。附件若查得到但是空的，`kindOf` 就退回「有縮圖＝相片」。
- 官方文件（2026-12-09，Graph API v27.0 Page `scheduled_posts`、PagePost 參考頁）：`/scheduled_posts` 回 PagePost 清單；`attachments` 是 **edge**，頁面沒寫排程貼文與附件的關係；`status_type` 讀取時只寫「Description of the type of a status update」，**沒有列出 enum 值**；沒有任何欄位或 edge 明載可區分排程影片與相片。結論：文件判不出來，只能實測。
- 推論（**未證實**）：排程中的貼文讀不到 `attachments`。
- 已做（commit 在開發分支）：`fillEmptyByStatus`——`?ids=` 查得到但附件空的貼文，逐則再讀 `fields=status_type`（`added_video`→影片、`added_photos`→相片）；仍判不出來的把當時看到的值記進錯誤紀錄 `fb_kind_empty`（每批最多 3 則，格式「attachments 空、status_type=… @ 類型 <貼文 ID>」）。status_type 補判的結果只算暫時（10 分鐘後再查），因為它是否可靠還沒證實。
- 部署後怎麼判讀：
  - 影片變對了 → 推論成立。
  - 仍全是相片、且管理頁有 `fb_kind_empty` → 看 detail 的 status_type 值（`（讀不到）` 代表排程貼文讀不到該欄位；其他值要補進 `STATUS_MEDIA`）。
  - 仍全是相片、**沒有** `fb_kind_empty` → 附件有回來但 `media_type` 被判成相片（假說 2），要貼一則影片的 attachments 原始內容再查。
- Reels 412：使用者尚未測。

## 驗證基準（2026-12-09）
npm test 1071／1074（既有：noindex、管理頁粉專列表、sidepanel opens site）；fbpost 四檔 e2e 128／136（上列 8 項）；fbvideo e2e 34／34；下載助手 pytest 678（5 項 installer／covers 既有失敗）。
