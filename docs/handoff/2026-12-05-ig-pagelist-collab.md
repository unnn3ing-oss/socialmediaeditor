# 臉書連線粉專列表＋IG 影片協作
- 狀態：進行中（**使用者已說「開始」，IG 協作已選 B**）　- 分支：claude/gifted-fermat-a0hzkm　- 最後更新：2026-12-05
- 使用者原始需求：「我想增加另外兩個 instagram 帳號進來」→ 補充：「一個是目前的新聞、另一個是娛樂粉專的 ig，進階設定中的臉書連線沒有列出粉專列表及粉專ID，幫我增加」「這兩個通常是要發影片，並且需要影片協作」

## 已知事實（已查程式／文件）
- IG 帳號不是另外新增，是 `server/fb/ig.js` `listAccounts` 對「使用中組別＋顯示中」粉專查 `instagram_business_account{id,username}`，`igAccount` 結果（含 null）快取 1 小時（記憶體 `mem`＋KV `ig:acct:<page>`）。一個粉專只對應一個 IG（`fb_ig_jobs` 主鍵 ref,page）。
- 新聞、娛樂粉專本來就在工具裡 → 看不到 IG 推論為：權杖缺 `instagram_basic`／`instagram_content_publish`（企業管理平台指派時另需 `ads_management`／`ads_read`），或舊快取 null。
- 管理頁「臉書連線」（`admin/admin.js` 約 340～380 行 `fbReload`，後端 `server/fb/pages.js` `tokenStatus`）目前只列粉專數量、App、權限，沒有粉專列表與 ID。`NEEDED_PERMS`（pages.js:14）不含 IG 權限。
- **Meta 官方文件（Graph v27.0 IG User Media，已讀原文）**：Reels container（含 `upload_type=resumable`）可帶 `collaborators`＝最多 3 個 IG username；Stories 不支援；只能建立 container 時帶。現行 `startIg` 的 `create()`（ig.js 約 164 行）帶 media_type/upload_type/caption/share_to_feed/cover_url。

## 已列給使用者的方案（待確認）
| 項目 | 內容 |
|---|---|
| ① 粉專列表 | 臉書連線卡片權限列表下方加表：粉專名稱｜粉專 ID（複製鈕）｜工具顯示／隱藏｜連結的 IG（@帳號＋IG ID／沒有連結／錯誤原因紅字）。按「讀取粉專與 IG」才查（略過 1 小時快取並覆寫）。權限列表把 instagram_basic、instagram_content_publish 也標粗。 |
| ② IG 協作 | 影片發布勾 IG 時多「IG 協作者」欄：@帳號最多 3 個（英數 _ .）、自家 IG 快捷鈕、不可填發文帳號自己；送出帶 `collaborators`；同一支影片所有 IG 共用名單。 |
| **待使用者選** | 協作 **A（建議）**＝各 IG 各發一則、協作者自己填；**B**＝多「合併成一則協作」開關，只由主帳號發、另一個當協作者（對方要在 IG App 手動接受，API 無自動接受＝推論）；或 A＋B 都做。 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/pages.js` | 列使用中組別粉專（id、name、shown）給管理頁 | ⬜ |
| `server/fb/ig.js` | 匯出略過快取查 IG（`igAccount` 加 fresh 參數）；`parseStart` 收 `collaborators`（陣列、≤3、`/^[A-Za-z0-9_.]{1,30}$/`、去重、不能等於自己）；`startIg` create 帶 `collaborators`（JSON 陣列字串，推論格式，文件只寫 list）；D1 `fb_ig_jobs` 自動補 `collab` 欄（重新上傳沿用） | ⬜ |
| `server/fb/index.js` | 新路由 `GET /admin/fb/pagelist?p=<組別>`（卡片 fbconn） | ⬜ |
| `server/core/adminperm.js` | ROUTES 登記 pagelist → fbconn | ⬜ |
| `admin/index.html`、`admin/admin.js`、`admin/admin.css` | 粉專列表表格＋讀取鈕＋複製 | ⬜ |
| `tools/fbvideo/ig.js`、`editor.js`、`app.js`、`fbvideo.css` | 協作者欄位、快捷鈕、送出帶 collaborators | ⬜ |
| 測試 | ig 單元（parseStart、create 帶參數）、admin e2e（列表）、fbvideo e2e（協作欄位） | ⬜ |

## 下一步
- [x] 收到「開始」，先做粉專列表
- [x] 使用者選 B：主帳號發布一則 Reel，其餘所選 IG 帳號以協作者身分受邀
- [ ] 照上表實作 → `npm test`、相關 e2e、`node build.js --check` → 截圖給使用者 → 獨立審查
- [ ] 使用者說「推」才併 main，同 commit 更新 CLAUDE.md「目前進度」

## 測試
`npm test`；`npx playwright test test/e2e/admin.e2e.js test/e2e/fbvideo*.e2e.js --trace off`（沙盒 chromium `/opt/pw-browsers/chromium`，不要 playwright install）。

## 注意事項
- 後端需重新部署（正式＋測試），不用手動 SQL；外掛不動、不升版號。
- 未實測：協作邀請何時送出、對方未接受前貼文是否只在發文帳號出現。
- 讀取 IG 會打臉書（每粉專 1 次），不要放在每次打開卡片自動跑。
