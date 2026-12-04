# Instagram 影片＋Threads 發文
- 狀態：已完成（Threads、IG 皆併入 main，待實測）　- 分支：claude/charming-clarke-g3di25　- 最後更新：2026-12-04
- 使用者原始需求：「排程發文增加可以發布到 Instagram 跟 Threads…不更改目前介面只增加功能」；補充「Instagram 是要來傳影片用，Threads 才是發文」。選 1C 2B 3B。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 範圍 | IG＝影片發布（`tools/fbvideo`），Threads＝排程發布（`tools/fbpost`），兩個平行做（1C） | 使用者 |
| IG 影片 | 直式、橫式都可發（2B），臉書端一律成 Reels | 使用者 |
| Threads 連結 | 文章網址放第一則回覆（3B），同 FB 第一則留言 | 使用者 |
| 介面 | 不改現有介面，只加：fbpost 膠囊列多「〇〇 Threads」膠囊；fbvideo 發布粉專清單多「〇〇 IG」 | 使用者 |
| 排程 | IG／Threads 都沒有原生排程 → 共用新掛點 `server/fb/jobs.js`（借用 `FbCommentTimer` DO，實例名 `job:<id>`，不加 migration） | 我的判斷：免改 wrangler.toml |
| Threads 權杖 | 另一套 OAuth（Threads App ID／密鑰存 D1 加密，管理頁「連結 Threads」），長效 60 天，每日 cron 續期 | 官方文件 |
| Threads 超過 500 字 | 擋送出並提示，不截斷 | 我的判斷（已告知使用者） |
| Threads 圖片 | 公開網址：R2 暫存 `tmp/pub/<32hex>.<ext>`，公開 `GET /pub/<名>`，發完刪、每日 cron 清 >2 天 | 官方：image_url 必須公開 |
| IG 影片上傳 | resumable upload（rupload.facebook.com），不經 R2；排程＝先上傳完、到點 `media_publish`，container 24 小時過期 → IG 排程上限 23 小時 | 我的判斷（已告知使用者） |
| IG 留言 | 第一版不做（需 `instagram_manage_comments`） | 我的判斷 |
| IG 封面 | **第一版要做**，沿用影片發布現有封面（選一格／上傳圖片 → `/fb/video/cover`），IG 用 pubimg 公開網址帶 `cover_url`；失敗不影響發布 | 使用者（2026-12-04） |
| 列表 | 已排程／已發佈只列 FB；IG／Threads 結果顯示在送出結果與操作紀錄 | 我的判斷 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/jobs.js` | 共用排程工作：`registerJob(kind,handler)`、`armJob`、`cancelJob`、`jobStatus`；DO 內 `jobFetch`／`jobAlarm`（測試 `test/server/fb-jobs.test.js`） | ✅ |
| `server/fb/timer.js` | fetch 開頭 `job-*` 交給 jobs、alarm 開頭有 `job` 就交給 jobs | ✅ |
| `server/core/pubimg.js` | R2 暫存公開圖片＋`/pub/<名>`＋清理（掛在 `server/index.js`） | ✅ |
| `server/fb/threads*.js`、`tools/fbpost/*`、`admin/*`、隱私權政策 | Threads 全部（`threads.js`、管理頁兩張卡片 thconn／thacct、fbpost 膠囊 `th:<id>`、`send.js` `sendThreads`） | ✅ 子代理 T，待審查 |
| `server/fb/ig.js`、`tools/fbvideo/*` | IG 影片全部（`ig.js` 路由 /fb/ig/*、D1 `fb_ig_jobs`、job kind ig；前端 `tools/fbvideo/ig.js`；FB 送出成功後才分段傳 IG，caption＋cover_url 建立 container 時帶） | ✅ 子代理 I，待審查 |

## 下一步
- [x] 主對話：jobs 掛點＋pubimg＋路由空殼＋TOOL_ACTIONS 預留，commit
- [x] 子代理 T（Threads）、子代理 I（IG）平行
- [x] 獨立審查（修：IG 未選粉專、只發 IG、Threads uninstall／delete 回呼、Threads 改在臉書之後送）
- [x] Threads 先併入 main（使用者：「審查完先推 Threads」）；IG 留在開發分支（commit 5d497aa、3107fee），等使用者說推
- [x] IG 併入 main（使用者：「推」）
- [ ] 使用者部署＋Meta 設定後實測 Threads、IG

## 測試
`npm test`、`node build.js --check`、相關 e2e（fbpost／fbpost-compose／fbvideo／admin／sidepanel）。臉書／Threads 沙盒連不到，全部用替身 fetch 測。

## 注意事項／不能做的事
- 不改現有 FB 發文行為；不推 main；外掛不升版。
- 使用者部署後要做的設定清單見設計文件 `docs/superpowers/specs/2026-12-04-ig-threads-design.md`。
