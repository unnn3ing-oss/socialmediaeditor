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

## 未驗證／下一步
1. 步驟 2：Web Locks 領頭分頁＋BroadcastChannel 共用（只放記憶體）、閒置停止、失敗退避與 429 冷卻。
2. 步驟 3：`sdk/api.js` GET 進行中請求合併、`readTrend` 世代編號。
3. 字型 CSS 改為不擋 script（要先量 CLS 取捨）；其他工具頁同樣的字型寫法。
4. 正式站實測（請求數、`/fb/trends/site` CPU、D1 讀取、壓縮後載入時間）未做；本機伺服器未壓縮，載入毫秒數偏高。
5. 排程發布的跑馬燈／即時佇列／列表自動更新的窗格隱藏行為只做單元與程式路徑檢查，未在外殼逐一量測。
6. sessionStorage 持久化（方案 B）暫不做；若做要綁員編＋粉專範圍、登出／401／權限變更清除、不存 stale、同步改 `tools/fbreports/TOOL.md`。
7. 管道膠囊＋粉專貼文展開的預覽尚未開始（待下一輪）。
