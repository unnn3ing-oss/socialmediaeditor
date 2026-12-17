# 載入速度與 API 用量優化（網站／後端免費方案）

- **目標**：載入快、預載入框架不跑版（CLS 不惡化）、低 KV 需求；同時 10 人以上、每人約 3 個分頁。帳號為 Workers 免費方案。
- **狀態**：進行中。分支 `claude/wizardly-goldberg-z5x1hy`，未併入 main。完成步驟 0（基準）與步驟 1（快速改善）。
- **官方依據（Cloudflare 文件，2026-12-17 查）**：Workers 免費方案每天 100,000 次請求、CPU 10 ms／請求、00:00 UTC 重置；靜態資源請求免費不限量；`run_worker_first` 命中的路徑一定進 Worker，超額回 429（不退回靜態）。sessionStorage／BroadcastChannel／Web Locks 都在瀏覽器，不用 KV、D1、Worker。

## 基準（Playwright 假時鐘＋模擬後端，數字為相對比較，非正式站實測）
| 情境 | 改前 | 改後 |
|---|---|---|
| 單一數據報表分頁停在即時頁，每分鐘 API 數 | 1.6（總站 0.8＋文章排行 0.8） | 不變 |
| 3 個分頁 | 4.8（線性 ×3，沒有共用） | 不變（步驟 2 處理） |
| 切到別的工具（窗格被藏起來）後數據報表仍輪詢 | 10 分鐘 16 次 | 0；切回立即補抓 1＋1 |
| Slow 4G 冷載入（發布包，未壓縮的本機伺服器） | 內容 2974 ms，第一個資料請求 2581 ms | 2496 ms／2435 ms（modulepreload） |
| 同上，另移除 Google Fonts CSS（對照用） | — | 1985 ms／1918 ms |
- 載入瀑布：`app.js` → 5 層 import 才開始打第一個 API（原始碼 26 支 JS 串行）。字型 CSS（fonts.googleapis.com）是擋 script 執行的資源，模擬網路下占約 0.5 秒（推論：真實網路通常小很多，待實測）。
- CLS 0.002～0.007（模擬資料）。
- 推估（未實測）：30 個分頁停在即時頁約 2.3 萬次／天；若隱藏工具也輪詢會倍增。

## 已改（步驟 1）
- `tools/fbreports/trends.js`：即時的「文章排行」與「總站流量」並行（原本串行多一趟往返）。總站失敗時文章排行仍會多打一次（可接受，30 秒最短間隔仍在）。
- `ui/paneactive.js`（新）＋ `shell/panes.js`：外殼切走工具只把外層 `.pane` 設 hidden，iframe 內 `document.hidden` 不變，工具原本會一直輪詢。改為輪詢前也看窗格，切換時外殼送 `tbx:pane` 事件。套用：數據報表趨勢、排程發布的跑馬燈、即時佇列、排程／已發布列表自動更新。
- `build-dist.js`：發布包 HTML 自動沿靜態 import 加 `<link rel="modulepreload">`（只改 dist，來源不動；不跟動態 import 與帶查詢的指定）。
- 測試：`test/build-dist-preload.test.js`（4 項）；`test/e2e/fbreports.e2e.js` 20 通過；`npm test` 1239 項，既有失敗 3（robots、ig 列表、updater），`fb-trends` 輪詢測試在全套偶發失敗、單獨重跑通過（依賴實際時間）。

## 審查後補量（同一模擬環境，10 分鐘）
| 情境 | 改前 | 改後 |
|---|---|---|
| 數據報表 → 回首頁（外殼 `panes.sync(null)` 會發 `tbx:pane`） | 17 次（總站 8＋文章排行 8＋驗證 1） | 1 次（驗證） |
| 排程發布 → 切到數據報表（排程發布被藏） | `/staff/me/notices` 4 次＋數據報表 16 次 | notices 0 次＋數據報表 16 次（數據報表在前景，應有） |
- 排程發布的跑馬燈、即時佇列、RD 看板在這個模擬後端下沒有被觸發（沒有權限／值班資料），所以只有 notices 看得出差異；這幾個的隱藏行為仍未量到。
- e2e：fbpost 102、company 21、gate 3、cloudflare-site 8、fbreports 20 全過；fbpost-compose 29/30，失敗項「標題（照片框）…4 行」在改前的 commit 也失敗（既有）。
- 未做獨立審查（AGENTS 要求跨模組變更審查）；僅做過一次顧問式檢視。

## 字型 CSS 對載入的影響（Slow 4G 模擬、發布包、CLS 為模擬資料）
| 作法 | 第一個資料請求 | CLS |
|---|---|---|
| A 目前：`<link>` 在 head（擋 script 執行，也擋首次繪製） | 2430 ms | 0.007 |
| B 同一個 `<link>` 移到 body 尾端 | 2434 ms（無效，pending 樣式表仍擋 script） | 0.007 |
| C 不載字型（系統字，參考） | 1918 ms | 0.005 |
| D 由 defer 的小腳本動態插入 `<link>`（不擋 script） | 1921 ms | 0.007 |
- 尚未實作。D 可在 `build-dist.js` 只改發布包，或先只改數據報表。要先確認：首次繪製會提早（骨架先出現），字體載入後會換字（CLS 模擬資料不變，真實資料頁未量）。

## KV（免費方案官方限制：寫入 1,000／天、讀取 100,000／天、刪除 1,000／天、list 1,000／天；00:00 UTC＝台北 08:00 重置）
- 本輪沒有新增任何 KV 讀寫（sessionStorage、BroadcastChannel、Web Locks 都在瀏覽器）。
- 程式裡會寫 KV 的地方（`server/`）：成效報表批次與查詢快取（`fb/reports.js`）、粉專清單與頭貼快取（`fb/pages.js`）、RD 看板（`fb/rundown.js`，12/16 起輪詢路徑只用記憶體）、IG 帳號快取（`fb/ig.js`）、發文連結記錄（`fb/postlog.js`）、影片封面（`fb/video.js`）、新聞抓取快取（`core/fetch.js`）。共 13 處 `CACHE.put`。
- PROJECT_STATUS 12/16 記錄當時 24 小時寫入 1.1k（超過免費 1,000）。目前數字需要使用者看 Cloudflare 儀表板；本環境讀不到。
- 官方文件沒寫 cron 是否計入每天 100,000 次請求（未確認）；程式有每分鐘與每 4 分鐘兩個 cron。

## 第二批（使用者選 #1、#2）：字型 CSS 不擋載入、開頁 API 去重與並行
- **#1 字型**：`build-dist.js` 的 `deferFonts` 只對 `FONT_DEFER_PAGES`（目前只有 `tools/fbreports/index.html`）把 `<head>` 的 Google Fonts `<link>` 換成 defer 腳本 `ui/fontload.js`（樣式表網址放 `data-href`，不需行內腳本、CSP 不變），動態插入的樣式表不擋 script。**只改發布包，來源檔與外掛不動。**其他工具不加：畫布類（設計、拼貼、浮水印）畫字前用 `document.fonts.load`，樣式表晚到會畫成備用字型，要逐一確認後才能加進名單。
- **#2 開頁**：`tools/fbreports/app.js` 本機有登入憑證時，`/fb/pages` 與 `/fb/me` 和 `/auth/status` 同時送出（原本三趟串行）；判斷順序不變（仍先看 status、再看 pages、最後看 me）；沒憑證不多送。開頁後第二次 `/fb/me` 改用已有結果，不再重送。`sdk/api.js`：同一路徑、同一憑證、同時進行中的 GET 只送一次（結果不留存，後面的呼叫拿 `structuredClone` 複本；POST、raw、binary 不合併）。
- **量測**（模擬 Slow 4G＋每個 API 120 ms，發布包，5 輪中位數）：第一個總站請求 2810 → 2054 ms（−756），內容出現 2997 → 2482 ms（−515）；開頁 API 從 7 個（`/fb/me` 兩次）降到 6 個，且 status／pages／me 同時送出。
- **測試**：`test/sdk-singleflight.test.js` 5 項、`test/build-dist-preload.test.js` 增 2 項；fbreports e2e 20 通過；`npm test` 1246 項，失敗 4：3 項既有（robots、ig 列表、updater）＋`analytics-history`「跨午夜」測試偶發（單獨重跑第一次失敗、第二次通過，疑與時間有關，本輪沒動後端）。
- **全部 e2e**（`node --test test/e2e/*.e2e.js`，248 項）：失敗 3＝admin「趨勢設定」（改前就失敗）、fbpost-compose「標題…4 行」（改前就失敗）、fbpost-wide「左欄 RD」（整批並跑時失敗，單獨跑改前改後都通過，判為並跑偶發）。
- **未驗證**：正式站實測；字型換字在真實資料頁的 CLS；其他工具共用 `sdk/api.js` 的合併行為只靠單元與 e2e 覆蓋。

## 第三批：步驟 2 多分頁共用、輪詢節制（已做）＋管道膠囊預覽（等確認）
- **多分頁**：`ui/tabshare.js`（Web Locks＋BroadcastChannel，只放記憶體）。同一個瀏覽器多個分頁，同一份唯讀請求只由搶到鎖的分頁去抓並廣播；maxAge 內別的分頁抓過就直接用；抓的分頁失敗時其他分頁收到同一個錯誤（不各自重打）；等不到廣播（對方分頁關了）逾時後自己抓。憑證只用不可逆短雜湊區分登入者；登出／換帳號（storage 事件）清共用快取。手動重新整理一定重抓（`load(true)`；`tbxTrends.refresh` 等同手動）。套用：數據報表即時、今天、臉書飆升、文章排行與下鑽；歷史報表、值班流量、排程發布的跑馬燈等**尚未**套用。
- **輪詢節制**：`ui/pollguard.js`。30 分鐘沒操作停止自動更新（顯示提示，一操作立刻補抓）；失敗 30 秒起加倍、上限 10 分鐘、±15% 抖動；429 至少冷卻 3 分鐘；連續失敗 5 次熔斷（按「重新整理」才再試）。閒置時間是預設值（IDLE_MS），若常把即時頁放在螢幕上不操作要調長。
- **量測**（假時鐘、10 分鐘）：3 個分頁每分鐘 API 4.8 → 1.8（單分頁 1.6）；閒置 30 分鐘後 0 次，按一下立即恢復；後端一直 500 共 10 次（5 次輪詢×SDK 重試 1）後停止；429 同樣熔斷。
- **測試**：`test/tabshare.test.js` 7 項、fbreports e2e 多分頁 1 項（三個分頁各打一次後端）；fbreports e2e 21 通過；`npm test` 1253 項，失敗 3（既有）。
- **預覽**：`docs/design/previews/2026-12-17-channel-chips.html`（自包含、模擬資料；桌面與手機）。內容：社群／LINE 卡下方的管道膠囊、選膠囊後上方數字與文章排行只看該管道（標「估」）、文章卡粉專膠囊可展開貼文（形式、時間、內文、觸及、近 30 分、留言、排程待發）、骨架高度與載入後一致。**等使用者確認後才實作**；脆（Threads）貼文資料來源未確認，預覽先不展開。

## 未驗證／下一步
1. 步驟 2：Web Locks 領頭分頁＋BroadcastChannel 共用（只放記憶體）、閒置停止、失敗退避與 429 冷卻。
2. 步驟 3：`sdk/api.js` GET 進行中請求合併、`readTrend` 世代編號。
3. 字型 CSS 改為方案 D（等使用者選擇範圍：只數據報表，或發布包全站）。
4. 正式站實測（請求數、`/fb/trends/site` CPU、D1 讀取、壓縮後載入時間）未做；本機伺服器未壓縮，載入毫秒數偏高。
5. 排程發布的跑馬燈／即時佇列／列表自動更新的窗格隱藏行為只做單元與程式路徑檢查，未在外殼逐一量測。
6. sessionStorage 持久化（方案 B）暫不做；若做要綁員編＋粉專範圍、登出／401／權限變更清除、不存 stale、同步改 `tools/fbreports/TOOL.md`。
7. 管道膠囊＋粉專貼文展開的預覽尚未開始（待下一輪）。
