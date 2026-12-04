# Instagram 影片＋Threads 發文 設計

## 目的
排程發布可同時發到 Threads（文字／圖片），影片發布可同時發到 Instagram（Reels）。**不改現有介面**，只多出平台選項；不改現有 FB 發文行為。

## 已定案（使用者）
- IG 只發影片（影片發布工具），直式橫式都可（臉書端皆成 Reels）。
- Threads 發文（排程發布工具），文章網址放第一則回覆。
- 兩個平行做。

## 事實（官方文件，研究見交接檔）
- IG：沿用粉專權杖；權限 `instagram_basic`、`instagram_content_publish`；IG 帳號由 `/{page}?fields=instagram_business_account` 取得（**未實測**）；影片可 resumable upload（`upload_type=resumable` → rupload.facebook.com）；**沒有原生排程**、container 24 小時過期；24 小時 100 則；`status_code` 輪詢 FINISHED 後 `media_publish`。
- Threads：**另一套 OAuth**（Threads App ID／密鑰、`threads.com/oauth/authorize`、`graph.threads.net`），scope `threads_basic`、`threads_content_publish`、`threads_manage_replies`；長效 60 天可續期；`/{user}/threads` 建 container → `threads_publish`；500 字、圖片需公開網址、輪播 2～20；**沒有原生排程**；只發到 Threads 測試者帳號不用送審。

## 做法
| 部分 | 做法 |
|---|---|
| 排程 | 共用 `server/fb/jobs.js`（借 `FbCommentTimer` DO，實例 `job:<id>`）。立即發布也走 job（at＝現在），Worker 請求不等待平台處理 |
| 公開圖片 | `server/core/pubimg.js`：R2 `tmp/pub/`，`GET /pub/<32hex>.jpg|png`，發完刪、cron 清 2 天 |
| Threads | `server/fb/threads*.js`：OAuth（管理頁「連結 Threads」，state 簽章、callback 換長效權杖、AES-GCM 存 D1）、帳號設定（簡稱、UTM、顯示、順序）、每日 cron 續期（剩 <15 天）；`/fb/threads/accounts`、`/fb/threads/post`（權限 post）；發文＝container→publish→回覆鏈（第 1 則連結＋UTM、警語、第 2、3 則）；>500 字擋 |
| Threads 前端 | `tools/fbpost`：膠囊列在 FB 粉專後多「〇〇 Threads」膠囊（同元件、同立即／排程選單）；純文字＝文字貼文，套版／純文字圖＝輸出圖，圖片框多張＝輪播；送出結果與背景送出清單照現有樣式多列 Threads |
| IG | `server/fb/ig.js`：讀粉專的 IG 帳號；影片上傳時同一段也轉給 IG rupload；傳完建立工作輪詢 FINISHED → 到點 `media_publish`；IG 排程上限 23 小時（container 24 小時過期）；不留言；封面沿用現有封面選擇（pubimg 公開網址 cover_url） |
| IG 前端 | `tools/fbvideo`：發布粉專清單多「〇〇 IG」（有連結 IG 的粉專才出現），立即／排程；草稿、多文、放待排 2359 對 IG 停用 |
| 列表 | 已排程／已發佈不列 IG／Threads；結果在送出結果、操作紀錄（`kind=threads`／`ig`） |

## 不做（第一版）
IG 留言、IG 圖片貼文、Threads 文字背景、IG／Threads 列表管理（改時間／刪除走「取消排程工作」API 預留）。

## 使用者部署後的設定
1. 後端重新部署（正式＋測試），不用手動 SQL、不改 wrangler.toml。
2. IG：IG 轉專業帳號、連結粉專、完成 PPA；主管權杖加 `instagram_basic`、`instagram_content_publish`（企業管理平台角色時再加 `ads_management`、`ads_read`）→ 管理頁「臉書連線」驗證並儲存。
3. Threads：App 後台加 Threads 用途 → 填回呼網址（管理頁會顯示）→ 管理頁「進階設定 → Threads 連線」填 Threads App ID／密鑰 → 「連結 Threads」→ 發文帳號設為 Threads 測試者並接受邀請。
