# 趨勢（數據報表）＋留言管理改排程巡檢
- 狀態：已併入 main（2026-12-05），待使用者部署量測　- 分支：claude/lucid-hopper-jhq90z　- 最後更新：2026-12-05
- 使用者原始需求：「做一份與他 newscard-hstool.pages.dev/trends 類似的『趨勢』功能，做在我目前的數據分析裡，讓我可以發文時判斷哪些可以即時優先發送」「需要總站流量和臉書即時飆升，這樣才能知道哪個粉專發了有流量的東西，可以在其他粉專也跟進發佈」；留言管理改照對方 scam-guard 的排程巡檢（方案 A），避免 Webhook 吃光 Workers 免費額度。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 架構 | 方案一：一支 cron 每 4 分鐘共用（趨勢採樣＋留言巡檢） | 使用者選；飆升資料一直累積、臉書呼叫最少 |
| GA4 授權 | B：使用者自己的公司 Google 帳號 OAuth（優先「內部」應用程式） | 使用者在 GA4 只有檢視權限，不能加服務帳戶 |
| 飆升依據 | 瀏覽還沒入帳用互動速度，入帳後用瀏覽速度 | 正式新聞粉實測：剛發貼文瀏覽 0、稍早貼文有值 |
| 命名 | 不用表情符號；「同步發文」；巡哪些貼文＝規則 1（新文）／規則 2（爆文）；原判斷規則改「條件 1（標註名稱）／條件 2（引導詞）」 | 使用者指定（選 A） |
| 權限 | 正式權杖已有 read_insights、pages_read_user_content、pages_manage_engagement 等 | 使用者截圖確認 |

完整設計：`docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md`（以它為準）。

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| 設計文件 | 已寫、兩輪獨立審查併入 | ✅ |
| 實作計畫 `docs/superpowers/plans/2026-12-04-trends-guard-poll.md` | 9 個 task＋檢查點 | ✅ |
| 版面 | 電腦 B1 表格＋縮圖、手機 A 卡片（spec §5.2） | ✅ 定案 |
| Task 1 純函式 `server/fb/trendcalc.js` | | ✅ |
| Task 2 巡檢引擎 `server/fb/sweep.js`、cron | | ✅ |
| Task 6 趨勢設定卡片、儀表板 sweep、perms_v4 | | ✅ |
| Task 3 GA4 連線 `server/core/ga4.js`＋進階設定卡片 | | ✅ |
| 檢查點審查（10 項全修） | | ✅ |
| 檢查點：使用者部署量測（關卡 F、G） | | 🚧 等使用者 |
| Task 4 趨勢唯讀 API `server/fb/trends.js` | | ✅ |
| Task 5 留言管理改巡檢 `server/fb/guard.js`（webhook 不再處理留言、條件改名、立即巡檢） | | ✅ |
| Task 7 數據報表「趨勢｜成效報表」切換、`tools/fbreports/trends.js` | | ✅ |
| Task 8 同步發文交接（`sessionStorage tbx.fbpost.sync`，fbpost 讀） | | ✅ |
| Task 9 部署文件 6-4、隱私權政策；整體審查 | | ✅ |

## 下一步
- [x] 寫實作計畫
- [x] Task 1 → 2 → 6 → 3（ledger：`.superpowers/sdd/2026-12-04-trends-guard-poll/progress.md`，git 忽略；以 git log 為準）
- [ ] **檢查點（等使用者）**：
  1. 本機 `server/wrangler.toml` 正式與 `[env.dev]` 的 `crons` 都改成 `["17 19 * * *", "*/4 * * * *"]`（免費版每帳號最多 5 個 cron，正式＋測試共 4 個）
  2. 先部署測試：`npx wrangler deploy --env dev` → 管理頁（切到測試後端）「發文設定 → 趨勢設定」打開採樣 → 等 10 分鐘看「上次巡檢」有數字、Cloudflare 紀錄沒有 exceeded CPU
  3. 部署正式：`npx wrangler deploy`（趨勢設定預設關，部署本身不會打臉書）→ 打開採樣 → 2 小時後看「瀏覽數入帳延遲」回報
  4. GA4：Google Cloud 建專案 → 開 Google Analytics Data API → OAuth 同意畫面（優先「內部」）→ 建「網頁應用程式」OAuth 用戶端，重新導向 URI 填管理頁「進階設定 → GA4 連線」顯示的回呼網址 → 填用戶端 ID／密鑰／資源 ID →「連結 Google 帳號」→ 回報結果頁文字
- [ ] 依量測結果：延遲 ≤12 分＝飆升全改瀏覽速度；GA4 失敗＝總站流量顯示未連結
- [x] Task 4 → 5 → 7 → 8
- [ ] Task 9：全部測試＋整體審查修正（進行中）→ 等使用者說「推」併入 main、更新 CLAUDE.md 目前進度

## 測試
`npm test`、`node build.js --check`、相關 e2e（fbreports、admin）；全部 e2e 只在整合時跑一次。

## 注意事項／不能做的事
- 不推 main，使用者說「推」才併入。
- Workers 免費版：每輪對外呼叫（含 D1／KV）≤ 45、CPU 10ms、D1 寫入每粉專每輪 1 列。
- 不碰排程中貼文（`scheduled_posts`），過去每分鐘對時造成限流。
- 使用者本機 `wrangler.toml` 部署時要自己加 `"*/4 * * * *"`。
