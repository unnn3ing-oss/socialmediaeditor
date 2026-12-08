# 值班流量（數據報表分頁＋自動寫入試算表）

## 需求（使用者 2026-12-08）
- 數據報表上方分頁新增「值班流量」。
- 每天台北時間 08:00、10:00、12:00、14:00、15:00、16:00、18:00、20:00、22:00、23:00、23:59 各記一筆：
  1. FB 工作階段瀏覽：GA4 標準報表，「工作階段來源/媒介」搜尋 facebook 的總計（使用者截圖的查法；推論為「包含」、不分大小寫），當天 00:00 起累計。
  2. 近 30 分活躍使用者：GA4 即時報表、所有使用者。
  3. FB 招攬活躍使用者：GA4 即時報表，最初招攬使用者的來源完全符合 m.facebook.com、lm.facebook.com、l.facebook.com、facebook、facebook.com、FB、zh-tw.facebook.com、Facebook_PicSee。
- 時間到自動填入使用者指定的 Google 試算表（網址不進 repo，由系統管理者在分頁內設定）。

## 實作
| 檔案 | 內容 |
|---|---|
| `server/fb/duty.js` | 時段、GA4 三個查詢、D1 `duty_traffic`（`ensureOnce` 自動建表）、試算表追加（`values:append`，空白表先寫標題列）、`GET /fb/duty`、`POST /fb/duty/sheet`（系統管理者） |
| `server/index.js` | 每 4 分鐘 cron 同時跑巡檢與 `dutyTick`（與趨勢採樣開關無關） |
| `server/core/ga4.js` | OAuth 範圍加 `spreadsheets`；舊連結要重新連結才有 |
| `tools/fbreports/duty.js`、`index.html`、`analytics-live.css`、`trends.js`、`app.js` | 分頁、五張摘要卡、紀錄表（手機卡片）、前後一天、複製紀錄、設定試算表 |

- 記錄規則：時段到點後 30 分鐘內第一次 cron 記錄，存實際時間；23:59 在跨午夜後的 00:00 記（瀏覽量仍用當天日期查）。三個數字各自查，失敗的留空並記原因，全失敗 3 分鐘後可重試。GA4 未連結不留紀錄。
- 試算表：記錄後立即追加；失敗標在該列（畫面顯示「試算表未寫入」），之後每次 cron 補寫今天、昨天未寫入的列。

## 部署後要做（使用者）
1. 重新部署後端（測試→正式）；資料表自動建立，不需手動遷移。
2. Google Cloud OAuth 同意畫面的範圍加 `https://www.googleapis.com/auth/spreadsheets`，到管理頁**重新連結 GA4**。
3. 該 Google 帳號要能編輯目標試算表。
4. 系統管理者到「值班流量 → 設定試算表」貼上網址。

## 未驗證
- GA4 Data API 即時報表能否用 `firstUserSource` 篩選：官方文件本次連不上（developers.google.com 被網路政策擋）；GA4 介面確定有此比較。部署後看第一筆，若 FB 招攬記錄失敗會顯示 GA4 回應原因。
- Sheets API `values.append` 依既有經驗實作，未查文件；以單元測試替身驗證請求格式。
- 標準報表當天資料延遲：與稍後在 GA4 介面查的數字會有落差。

## 驗證
- `test/server/duty.test.js` 3 項、ga4 測試、`fbreports.e2e` 17 項（含值班流量）通過；`npm test` 1058／1061（3 項既有失敗）；`build --check` 通過；電腦 1440／手機 390 截圖對照預覽。
