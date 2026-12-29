# 值班流量：Threads 流量子分頁

- 狀態：已完成實作，在分支 `claude/gallant-pascal-wzzmz5`，未併入 `main`、未部署。
- 目標：「值班流量」分「臉書流量」（原內容）與「Threads流量」兩個子分頁。

## 需求與決定（使用者 2026-12-29）
- Threads：「工作階段來源/媒介」包含 `threads`（不分大小寫）；只記累計瀏覽與比上一筆。
- 時段：臉書的 11 筆加 16:30、23:30；這兩筆可在前一分鐘先查，不另加說明。
- 寫入同一份試算表的「Threads流量」工作表（預覽確認後選定）。

## 實作
- `server/fb/duty.js`：`threadsTick`、D1 `duty_threads`、工作表不存在時以 `batchUpdate addSheet` 建立；`GET /fb/duty` 多回 `threads`。
- `server/index.js`：每 4 分鐘跑 `threadsTick`，另在 16:29、23:29 跑一次。
- `server/migrations/0005_duty_threads.sql`：只新增一張表（程式也會自動建表）。回復：`DROP TABLE duty_threads;`。
- `tools/fbreports/`：子分頁、Threads 表格與手機卡片、複製紀錄。臉書的標題與複製文字由「值班流量」改為「臉書流量」。

## 驗證
- `npm test` 1530 通過；`test/e2e/fbreports.e2e.js` 24 通過；1440×660、390 實際渲染無橫向溢位、無 JS 錯誤。
- 沿用既有 `seg` 與 Token，無新增例外。

## 未驗證
- 真實 GA4 與 Sheets（`spreadsheets.get`、`batchUpdate addSheet`、追加到中文名稱工作表）；部署後看第一筆。
- Safari、實機。

## 下一步
- 使用者說「推」才併入 `main`，同一個 commit 更新 `PROJECT_STATUS.md`，再部署 `toolbox-site`。
- 部署前時段不回補，Threads 從部署後開始有紀錄。
