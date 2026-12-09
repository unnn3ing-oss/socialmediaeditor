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

## 2. 方案 A：YT 下載助手與外掛綁定（使用者已選 A，**預覽待確認**，未開始實作）
- 使用者原話：「YT下載助手能跟整個外掛插件下載綁一起嗎？讓未來更新也都能全部一起更新」→ 選 A。
- 限制（事實）：Chrome 外掛不能自己安裝 native messaging 助手，第一次一定要跑安裝檔；之後可由外掛觸發助手自我更新（既有 `tools/ytdl/ext/index.js` `update_info`／`update_apply`、`tools/ytdl/ext/lib/update-pipeline.js`）。
- 預定內容：
  - 外掛安裝檔（`shell/installer.js` 產生的 Mac／Windows 腳本）安裝時詢問是否一併安裝下載助手。
  - 側邊欄更新卡（`extension/core/sidepanel.html` `#updateCard`、`sidepanel.js` `check`／`apply`）顯示「外掛」「下載助手」兩列版本，「全部更新」＝先更新助手、再更新外掛（外掛更新後 `chrome.runtime.reload`）。
  - 助手未安裝：顯示「未安裝」＋安裝檔連結；部分失敗：對話框說明哪一項失敗。
  - 外掛升 3.80，`extension/changelog.json` 寫繁中說明。
- 預覽（4 種狀態，已傳給使用者，未回覆確認）：`docs/handoff/assets/sidepanel-update-preview.png`（原始 `sidepanel-update-preview.html`）。
- 下一步：請使用者確認預覽（或提修改）→ 實作 → 側邊欄 e2e、安裝檔測試（`test/installer.test.js`）、pytest。

## 3. 排程發布 e2e 8 項舊失敗（已說明，使用者未決定要不要修）
12/06 新增發文改版（中欄共用外掛留言泡泡、警語併入活動留言下拉、圖片按鈕移位）後測試沒跟著改，不是這次改動造成，main 上同樣失敗：
- `fbpost-compose.e2e.js`：貼文內容預設 4 行（找不到可見的「圖片」按鈕）
- `fbpost.e2e.js`：第 2、3 則留言（標題現為「第二則」）、警語留言（`#warnBtn` 刻意隱藏）、側邊欄「＋ 新增發文」高 34≠38、幫直出（多圖）沿用原圖預設 false、「照片」框加多張（只有「套版」）、多圖發多個粉專（「圖片」不可點）、側邊欄與電腦版不分步（圖片按鈕高度差 48）
- 建議：逐項確認現行行為是設計而非 bug，再改測試。

## 驗證基準（2026-12-09）
npm test 1071／1074（既有：noindex、管理頁粉專列表、sidepanel opens site）；fbpost 四檔 e2e 128／136（上列 8 項）；fbvideo e2e 34／34；下載助手 pytest 678（5 項 installer／covers 既有失敗）。
