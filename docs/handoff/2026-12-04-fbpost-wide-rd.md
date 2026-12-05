# 排程發布滿版三欄＋RD 時段檢查
- 狀態：已完成（2026-12-05 併入 main）　- 分支：claude/blissful-ride-fpo1ys　- 最後更新：2026-12-05
- 使用者原始需求：「排程發布希望可以變成用滿版網頁，做出三區塊，左邊是讀取當前 RD 狀態（每時間段是否有排程，避免有時間漏掉沒排），中間是新增發文的介面，右邊是目前的已排程／已發佈貼文列表。」另：「排入 RD 的文章旁用 #3c78d8 粗體增加時間碼（08:05＝-5、08:10＝1、08:11＝11）；旁邊沒寫的話用插入註解的方式寫上完整貼文時間 0800／0811。」

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 範圍 | 只改**網頁版**（非 `html.is-side`、寬 >820px）；外掛側邊欄、手機（≤820px）維持現狀 | 使用者指定 |
| 左欄樣式 | 由上而下時間軸（示意第三版），每 5 分鐘一列；空檔留空列（紅色虛線框「空檔・還沒排」＋「排這裡」）；已過的空檔灰框「沒有貼文」；每小時小標「空檔 N／滿」；現在時間藍線；已過時段**預設收合**一列、可手動展開 | 使用者否決格子點點版 |
| 算有排 | 格子有字就算（熱文／業配／reels／純影都算）；空白、`/文字/`、`/圖文/`（去空白後）、純分鐘碼＝空檔 | 使用者選 |
| 檢查時段 | 預設 08:00～23:59 每 5 分鐘一則，範圍可在管理頁調；範圍外照列不標空檔 | 使用者選（07:00 只有 10 分格、深夜都是純影） |
| 時間對格 | 列的時間＝**註記（4 碼）→ 分鐘碼 → A 欄時段**（`rdRowTimes`）；不在 5 分整點的歸前一格（:47→:45） | |
| 日期 | 預設今天，可 ‹ › 切換 | 使用者「只看今天但可切換」 |
| 附加 | 「排這裡」（點空檔，中間已勾選粉專全改排程到該時間；沒勾先提示）＋右欄已排程對帳標記（文章 ID 比對 RD 同粉專同日：RD ✓／RD 沒有；沒 ID 或 RD 讀不到不顯示） | 使用者選 |
| 窄螢幕 | 頁首「A 抽屜｜B 三欄縮小」切換，預設 B，記 localStorage `tbx.fbpost.wideMode` | 使用者選 B／A 切換 |
| 時間碼 | 照時間插入的稿子，右邊一格（隔天欄）寫分鐘碼（`rdMinCode`），#3c78d8＋粗體＋置中；右邊那格是空白或分鐘碼才寫；右邊已是別天稿子→不動，改在**稿子那格**加註記 `HHMM`（`setNote`）。預留格（slot：草稿／多文／2359）不寫 | 使用者指定 |
| Apps Script | 使用者自己貼補丁並重新部署（`rundown.gs` 在 -schedulenewnet）；讀取沿用現有 POST＋TOKEN，`action:'day'` | |
| 真實 RD 資料 | **不進 repo**（repo 公開）；測試用自造資料，格式照 2026.12 分頁實況 | |

## RD 版面（2026.12 分頁實測，給寫程式的人）
- 第 2 列日期 `1201`…；A 欄區段（主粉…新聞脆）與時段 `0800`、`0815`…；時段區塊＝前一列不是時段的時段列起到下個區塊。
- 分鐘碼在「隔天欄」或同區塊其他整欄都是碼的欄（`rdCodeCol`）：`0`＝:00、`-5`＝:05、`1`＝:10、`15`、`47`、`-3`＝:03。
- 同一個 5 分鐘常有 2 則；沒有碼的多出來的列沿用上一列時間。

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `docs/rundown-gs/rdread.js`＋`docs/rundown-gs-read.md` | 補丁：`rdDayPlan(V,N,x,page)`（純函式）、`rdDay(ss,body)`、`rdTimeMark(sh,p,x,time,cell)`；貼法：`doPost` 加 `action:'day'` 一行、`rdAddOne` 寫完稿子後加一行 | ✅ |
| `test/fixtures/rundown-gs-full.js`、`test/rdread.test.js` | 使用者給的 rundown.gs 純函式部分當 fixture；測讀取與時間碼 | ✅ |
| `server/fb/rundown.js`、`server/fb/index.js`、`server/fb/manage.js`（已排程回 `aid`）、`server/core/adminperm.js` | `POST /rundown/day {date,page,fresh?}`（post／vpost，KV 60 秒）回 `{rows:[{t,text}],range}`；`GET/POST /admin/fb/rd-grid`（卡片 rundown）存 `fb_settings` k=`rd_grid` `{from,to}` | ✅ |
| `admin/admin.js`（Rundown 連線卡片） | 檢查時段 from／to 兩欄＋儲存 | ✅ |
| `tools/fbpost/rdgrid.js`、`test/fbpost-rdgrid.test.js` | 純函式：rows → 5 分格、空檔、下一個空檔、收合資訊、文章 ID 集合 | ✅ |
| `tools/fbpost/wide.js`（新）、`index.html`、`fbpost.css`、`dialog.js`、`app.js`、`targets.js`（`scheduleChecked`）、`rd.js`（`fbpost:rd-written`） | `html.wide` 三欄；`#postDlg` 常駐中欄；列表右欄；`#rdBoard` 左欄容器；A／B 切換 | ✅ |
| `tools/fbpost/rdboard.js`、`rdboard.css` | 左欄畫面、排這裡、每 5 分鐘自動重讀、送出寫 RD 後重讀 | ✅ |
| `tools/fbpost/manage.js` | 已排程列表對帳標記 | ✅ |
| `test/e2e/fbpost-wide.e2e.js` | 三欄、A／B、排這裡、對帳、側邊欄不變 | ✅ |

## 下一步
- [x] 子代理 A（資料）／B（版面）／主對話整合／獨立審查（通過）／併入 main
- [ ] 使用者：部署後端（正式＋測試）、Apps Script 照 docs/rundown-gs-read.md 貼補丁並重新部署、實測左欄與時間碼
- Minor 未修：離現在不到 10 分鐘的空檔仍算進「之後空檔」但沒有「排這裡」；跨午夜不自動換日；`POST /admin/fb/rd-grid` 沒限制本文大小
- 已知限制：對帳只靠第 1 則留言連結的文章 ID，只對左欄目前讀的那天＋粉專；寬版沒有 view 權限時右欄空白；B 版寬度 <1100 自動用 A

## 測試
`npm test`、`node build.js --check`、`npm run e2e -- test/e2e/fbpost*.e2e.js test/e2e/sidepanel*.e2e.js`（既有 fbpost 4 項失敗與 main 相同）。

## 注意事項／不能做的事
- 不改外掛（`extension/`），外掛不升版號。
- 部署：後端（正式＋測試）；Apps Script 補丁使用者貼。
- 真實 RD 內容、試算表 ID 以外的公司資料不進 repo。

## 第二輪調整（2026-12-05，使用者回饋）
- 狀態：已完成（2026-12-05 併入 main）
- 兩側欄寬可拖曳：`#gripL`／`#gripR`（欄間隙、role=separator、←→ 16px、雙擊恢復），`wide.js` `fitCols`／`setCol`，存 localStorage `tbx.fbpost.colw` `{l,r}`；範圍 左 240～480（預設 320）、右 280～560（預設 380），中欄至少 680；視窗放不下時兩側按比例縮到最小（不改存的值）；A 簡潔抽屜寬沿用（`--dl`／`--dr`）。
- 中欄預覽｜輸入框一律左右排（拿掉 B 上下排）：`.compose` `minmax(292px,432px) minmax(332px,1fr)`（各含內距 32 → 預覽 260～400、輸入框 ≥300），先縮輸入框再縮預覽；套版切換、T寶列跟預覽同寬。
- 發文形式切換 34px／14px（同右欄已排程｜已發佈）。
- A／B 切換改圖示：展開（三欄圖示，B）｜簡潔（兩側收邊圖示，A），文字在 title／aria-label。
- 測試：fbpost-wide 8（新增拖曳／記住／雙擊恢復／同高／先縮輸入框），fbpost 相關 118／122（4 項既有），npm test 925／926（既有）。
