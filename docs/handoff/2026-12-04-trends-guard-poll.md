# 趨勢（數據報表）＋留言管理改排程巡檢
- 狀態：進行中　- 分支：claude/lucid-hopper-jhq90z　- 最後更新：2026-12-04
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
| 關卡 F 量測、關卡 G GA4 連線 | 先做 | ⬜ |
| `server/fb/sweep.js`、`server/fb/trends.js`、`server/core/ga4.js`、`tools/fbreports/`、`server/fb/guard.js`、`admin/` | 見計畫 | ⬜ |

## 下一步
- [x] 寫實作計畫
- [ ] 使用者確認計畫與執行方式後，照計畫順序 Task 1 → 2 → 6 → 3 → 檢查點
- [ ] 關卡 F：瀏覽數延遲量測
- [ ] 關卡 G：GA4 連線卡片＋OAuth，使用者實測連結
- [ ] 其餘依計畫

## 測試
`npm test`、`node build.js --check`、相關 e2e（fbreports、admin）；全部 e2e 只在整合時跑一次。

## 注意事項／不能做的事
- 不推 main，使用者說「推」才併入。
- Workers 免費版：每輪對外呼叫（含 D1／KV）≤ 45、CPU 10ms、D1 寫入每粉專每輪 1 列。
- 不碰排程中貼文（`scheduled_posts`），過去每分鐘對時造成限流。
- 使用者本機 `wrangler.toml` 部署時要自己加 `"*/4 * * * *"`。
