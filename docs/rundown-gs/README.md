# Rundown Apps Script（rundown.gs）原始碼與交付流程

Apps Script 本身在使用者的 Google 帳號，repo 改不到，所以**這裡存原始碼，改完組成整份 `rundown.gs` 交給使用者貼上並部署**。

| 檔案 | 內容 |
|---|---|
| `rdcore.js` | 核心：試算表版面規則、`rdPlan`（決定寫哪一格）、`doPost`、`rdAddOne`（實際寫入） |
| `rdslot.js` | 影片草稿／多文／放待排 2359 填預留格、2359 清單（`docs/rundown-gs-draft-slot.md`） |
| `rdread.js` | 讀某天稿子（排程發布左欄）、備註時間、寫稿後補右側時間碼（`docs/rundown-gs-read.md`） |
| `rdmove.js` | 改時間後搬舊格子（`docs/rundown-gs-move.md`） |
| `rdreserve.js` | 值班粉專預留佔位（`/文字/`＋藍色分鐘碼）。前一天的分鐘碼直接蓋掉（時間記到左邊稿子備註）；已排稿子依時間往下移 |
| `build.js` | 把上面五份依序組成 `rundown.gs` |
| `rundown.gs` | **組好的整份**（自動產生，勿手改；`test/rundown-gs-build.test.js` 會擋沒更新的版本） |

## 之後要改邏輯時（給 AI／維護者）
1. 改上面五個來源檔之一（核心邏輯多半在 `rdcore.js`）。
2. 先寫／改測試：`test/rdplan-codecol.test.js`（寫入規劃）、`test/rdslot.test.js`、`test/rdread.test.js`、`test/rdmove.test.js`。測試直接載入來源檔，Node 內建模組即可。
3. `node docs/rundown-gs/build.js` 重新組出 `rundown.gs`，再 `node --test test/rundown-gs-build.test.js test/rdplan-codecol.test.js test/rdslot.test.js test/rdread.test.js test/rdmove.test.js`。
4. 把 `docs/rundown-gs/rundown.gs` 整份交給使用者。

## 使用者貼上步驟
1. Apps Script 專案 →「專案設定」→「指令碼屬性」確認有 `TOKEN`（原本就有）與 **`SHEET_ID`**（試算表網址 `/d/` 後面那串；repo 版不含試算表 ID，沒設會回「尚未設定 SHEET_ID」）。
2. 打開 `rundown.gs` → 全選刪掉 → 貼上整份 `rundown.gs` → 存檔。
3. 部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選「新版本」→ 部署（網址不變，後端與外掛不動）。
4. **確認部署的是新版**：瀏覽器直接開網頁應用程式網址（`/exec` 結尾），應看到 `{"ok":true,"app":"newsnet-rundown","version":"…"}`，版本要等於 `rdcore.js` 的 `RD_VERSION`；沒有 `version` ＝還是舊版（只存檔沒部署新版本，是最常見的原因）。

## 填入邏輯（2026-12-15 版）
**時間依據（讀取、搬移、寫入共用 `rdRowTimes`）**：① 該格備註 `HHMM` → ② 右邊一欄（隔天欄）分鐘碼 → ③ A 欄時段（0800）＋日期欄 → ④ 沿用上一列。**不再借用別天欄位的分鐘碼**（那些碼對不上這一欄的列，會把稿子推到區塊後面）。

**寫哪一格**：先定位時段區塊，再找「時間 ≤ 目標時間」最後一筆稿子的下一格；右邊是分鐘碼欄時，目標格的碼必須等於目標時間的碼；已有稿就插入並把底下往下推；區塊沒空格就在區塊最後一列下面插整列。有內容的格子一律往下推、不覆蓋，只有空白、分鐘碼、沒 ID 的 `/文字/` `/圖文/` 預留格會被填掉。

**寫完**：右邊是空白或碼 → 寫這則的分鐘碼；右邊是別天稿子 → 在稿子那格加備註 `HHMM`。

**新增（2026-12-15）**
- 分鐘碼欄只認右側；整欄只有分鐘碼（至少 1 個）就算。
- 規劃也看備註時間（右側被占用時，用備註排序，不再全部當同一時間）。
- **蓋掉別天分鐘碼前，把它的時間記成左邊那格稿子的備註**（例：P 欄稿子的碼 `1` 被蓋 → P 稿子備註 `0810`），讀取與搬移還找得到時間。
- 時間格式嚴格檢查（`25:00`、`08:75`、`8:10` 回「資料不完整」）；沒設 `SHEET_ID` 回明確錯誤。

**未在真實試算表驗證**：`insertCells`／`moveTo` 對備註的搬移、插入列的格式沿用；貼上後請用一個 0800 區塊實排兩筆確認。
