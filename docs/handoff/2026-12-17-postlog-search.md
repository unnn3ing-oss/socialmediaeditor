# 發文紀錄查詢
- 目標：新工具「發文紀錄」，把「發文紀錄」試算表當資料庫現查現讀（不建表、不同步、不碰 KV），可依日期、時間、發文者、文章網址、文章ID、關鍵字搜尋，結果依文章歸組並附貼文連結按鈕。權限組沒勾就不顯示，另有全站開關。
- 狀態：**等待使用者確認預覽**　分支：claude/wizardly-cray-zzlaqf（尚未併入 main）
- 已核准設計：`docs/superpowers/specs/2026-12-17-postlog-search-design.md`（使用者核准；內含 6 項我的決定待使用者檢查）
- 預覽：`docs/design/previews/2026-12-17-postlog.html`（模擬資料，含情境切換、無權限模擬、設定頁籤；Playwright 看過 1280 與 390 寬，無 JS 錯誤、無橫向溢位）
- 已定：開啟時查「前一個整點」（台北時間），沒資料不自動放寬；Apps Script 新增 `search` 動作，使用者須在同一個部署發新版本。
- 未做：後端路由、Apps Script `search`、`/fb/me` 的 `hiddenTools` 與外殼過濾、權限 `postlog`／`postlog_set`、管理頁開關卡、隱私頁補列、測試。
- 未驗證：真實 Apps Script 讀取與回應時間。
## 下一步
1. 使用者確認預覽（或提出修改）
2. 寫實作計畫（superpowers:writing-plans）後實作；每批先跑受影響的 `node --test`
