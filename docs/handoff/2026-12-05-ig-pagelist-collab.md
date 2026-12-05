# 臉書連線粉專列表＋IG 影片協作
- 狀態：已完成（**已併入 main，待部署與真實帳號驗證**）　- 分支：claude/gifted-fermat-a0hzkm　- 最後更新：2026-12-05
- 使用者原始需求：「我想增加另外兩個 instagram 帳號進來」→ 補充：「一個是目前的新聞、另一個是娛樂粉專的 ig，進階設定中的臉書連線沒有列出粉專列表及粉專ID，幫我增加」「這兩個通常是要發影片，並且需要影片協作」

## 已知事實（已查程式／文件）
- IG 帳號不是另外新增，是 `server/fb/ig.js` `listAccounts` 對「使用中組別＋顯示中」粉專查 `instagram_business_account{id,username}`，`igAccount` 結果（含 null）快取 1 小時（記憶體 `mem`＋KV `ig:acct:<page>`）。一個粉專只對應一個 IG（`fb_ig_jobs` 主鍵 ref,page）。
- 新聞、娛樂粉專本來就在工具裡 → 看不到 IG 推論為：權杖缺 `instagram_basic`／`instagram_content_publish`（企業管理平台指派時另需 `ads_management`／`ads_read`），或舊快取 null。
- 管理頁「臉書連線」（`admin/admin.js` 約 340～380 行 `fbReload`，後端 `server/fb/pages.js` `tokenStatus`）目前只列粉專數量、App、權限，沒有粉專列表與 ID。`NEEDED_PERMS`（pages.js:14）不含 IG 權限。
- **Meta 官方文件（Graph v27.0 IG User Media，已讀原文）**：Reels container（含 `upload_type=resumable`）可帶 `collaborators`＝最多 3 個 IG username；Stories 不支援；只能建立 container 時帶。現行 `startIg` 的 `create()`（ig.js 約 164 行）帶 media_type/upload_type/caption/share_to_feed/cover_url。

## 已定案的決定
| 項目 | 內容 |
|---|---|
| ① 粉專列表 | 臉書連線卡片權限列表下方加表：粉專名稱｜粉專 ID（複製鈕）｜工具顯示／隱藏｜連結的 IG（@帳號＋IG ID／沒有連結／錯誤原因紅字）。按「讀取粉專與 IG」才查（略過 1 小時快取並覆寫）。權限列表把 instagram_basic、instagram_content_publish 也標粗。 |
| ② IG 協作 B | 影片發布勾選 IG 後可開啟「合併成一則 IG 協作」。由主帳號依它的立即／排程設定發布一則 Reel，其餘勾選的 IG 自動列入邀請。可手動輸入或用快捷鈕補充協作者，合計最多 3 位，主帳號不能邀請自己。受邀者在 IG App 接受。 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/ig.js`、`tokenstore.js` | 用既有 `listPages` 取得指定組別含隱藏的粉專，手動略過 IG 快取並更新該組別快取。驗證協作者並在建立容器時送出，D1 自動補 `collab` 欄供重試沿用。 | ✅ |
| `server/fb/index.js`、`server/core/adminperm.js` | `GET /admin/fb/pagelist?p=<組別>` 歸屬 `fbconn` 敏感卡片。 | ✅ |
| `admin/index.html`、`admin/admin.js`、`admin/admin.css` | 按鈕才查詢，表格呈現完整 ID、工具顯示狀態、IG 與個別錯誤。 | ✅ |
| `tools/fbvideo/` | 開關、主帳號選單、協作者欄位與快捷鈕。全套用時一併套用協作設定，送出時僅替主帳號建立 IG 工作。 | ✅ |
| 測試 | 後端與瀏覽器測試覆蓋粉專列表、協作者驗證、單一發布與重建容器。 | ✅ |

## 下一步
- [x] 收到「開始」，先做粉專列表
- [x] 使用者選 B：主帳號發布一則 Reel，其餘所選 IG 帳號以協作者身分受邀
- [x] 實作、加入回歸測試、產生畫面截圖。
- [x] 收到「推」，已併入 main，同次提交更新 CLAUDE.md「目前進度」。
- [ ] 部署測試與正式後端，驗證新聞與娛樂 IG 的實際連結及邀請。

## 測試
`npm test` 964／966，兩項外掛側邊欄測試在 Cloud Chromium 開啟本機 HTML 時被環境政策阻擋，原始提交 `a05a1fb` 亦可重現。管理頁與影片發布 e2e 75／75，使用 Playwright 與環境內建 Chromium，Meta API 回應由測試模擬。`node build.js --check` 通過。

## 注意事項
- 正式與測試環境皆需先部署新版後端，再發布網站。D1 欄位會自動補齊，外掛免升版。
- 未實測：協作邀請何時送出、對方未接受前貼文是否只在發文帳號出現。
- 讀取 IG 會打臉書（每粉專 1 次），不要放在每次打開卡片自動跑。
