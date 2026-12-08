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

## 2026-12-08 追加：口語標籤、單筆複製、前六排行

- **欄位口語標籤**：「累計瀏覽」放在 FB 工作階段瀏覽上方，「GA4整體」放在近 30 分活躍使用者上方，「臉書」放在 FB 招攬活躍使用者上方。表頭與手機卡片都有。
  - 樣式用 `.dt-k`，顏色 `#000`、粗體。這是**Token 例外**，因為使用者明確指定純黑；本站目前沒有深色模式。
- **複製數據**：記到的時段，每列最後都有「複製數據」按鈕，手機卡片也有。
  - 格式是 `GA4整體14K / 臉書5.3K / 累計瀏覽8.6萬`（`rowText()`）。
  - 進位方式：GA4整體取整數 K，臉書取一位小數 K，累計瀏覽取一位小數「萬」，都四捨五入。這是依使用者給的範本 `00K / 0.0K / 000.0萬` 推定的。
- **前六排行**：寫入同一份試算表的工作表「前六排行」（`server/fb/duty.js` 裡的 `sampleRank`、`flushRanks`）。
  - 每次 cron（4 分鐘）在班段內取樣。班段分兩段：早 08:00–15:59、晚 16:00–23:59。
  - 取樣用 GA4 即時報表，看近 30 分鐘、最初招攬來源完全符合 FB 清單的使用者，以 `unifiedScreenName` 依瀏覽排名。排名跳過 `(not set)`、首頁類標題，只記前六名。
  - 同一篇在班段內只保留最好的名次（`duty_rank.best` 取 MIN）。
  - 班段結束後 2 小時內寫一次，每列是：日期、班段、最高排名（第一…第六）、網頁標題與畫面名稱、原文章網址。寫入狀態記在 `duty_shift`，寫失敗下一輪會重試。
  - 原文章網址來自 GA4 標準報表：用 `pageTitle` 對到 hostName＋pagePath，只取 `/分類/數字` 這種文章路徑。標準報表有延遲，剛出來的新文章可能找不到，網址欄會留空。
- **新資料表**：`duty_rank`、`duty_shift`。程式會自動建表，`server/schema.sql` 也已同步。
- **待確認**：
  - GA4 即時報表接受 `firstUserSource` 的 inListFilter 嗎？
  - Sheets append 的工作表範圍 `'前六排行'!A1` 可行嗎？
  - 這兩項還沒對官方文件核對，因為這個環境連不到 developers.google.com。要等部署後的實際寫入結果確認。

## 2026-12-08 實測：FB 招攬與前六排行停用

- 10:00 那筆實測，GA4 回覆「Did you mean minutesAgo? Field firstUserSource is not a valid dimension」。所以公開的 Data API 即時報表**不支援** `firstUserSource`。
- GA4 介面上的即時卡片能用「比較項目」篩這個條件，但那是沒有存檔的臨時比較（網址參數 `_u..comparisons`，沒有 savedComparisonId），走的是 Google 內部 API。
- 改用目標對象（`audienceName`）需要 GA4 編輯者或行銷人員權限。使用者沒有這個權限，也決定不為這項附加功能去找管理者。
- 現況：
  - `fbFirstUserOn(env)` 預設為 false。
  - 臉書欄 `fb_active` 存 null，不記錯誤；試算表的臉書欄和占比留空。
  - 「複製數據」的臉書部分留空，輸出像 `臉書K`。
  - 前六排行不取樣、也不寫入。
  - 摘要卡改顯示「GA4 API 不支援，暫不記錄」。
- 重新啟用的方法：把 `bodies().fbActive`（前六排行的 `rankBody` 也共用它）改成可用的篩選，例如 `audienceName`，再把 Worker 變數 `DUTY_FB_FIRST_USER` 設成 `1`。
