# 交接：排程發布改時間自動搬 RD（2026-12-07）

## 做了什麼
- 已排程列表「改時間」成功後，貼文有文章 ID 且粉專有 RD 區段 → 前端呼叫 `POST /rundown/move`，提示列接一句搬移結果；失敗不影響臉書已改好的時間。
- 後端 `server/fb/rundown.js` `rundownMove`：權限 `edit`（同改時間），轉送 Apps Script `action: 'move'`，清新舊兩天 `rd:day:*` 快取；未貼補丁回 `rundown_nomove`。
- Apps Script 補丁 `docs/rundown-gs/rdmove.js`（貼法 `docs/rundown-gs-move.md`）：舊日期欄找「文章ID/」開頭的格子（多格取時間相符者）→ 清文字與註記（分鐘碼不動）→ `rdAddOne` 寫新時間；寫入失敗還原。

## 驗證
- `test/rdmove.test.js` 6/6、`test/server/fb-rundown.test.js` 全過、fbpost e2e 改時間相關 8/8。
- `npm test` 3 個失敗、fbpost e2e 8 個失敗：改動前即存在，與本次無關。
- 未驗證：真實試算表搬移（需貼補丁並部署）。

## 待辦／限制
- 部署：Apps Script 貼 `rdmove.js`＋`doPost` 一行並部署新版本；Worker 部署（正式＋測試）；網站發布。外掛不升版。
- 舊格子若原是 `/圖文/` 預留格，清掉後是空白；當初插入的新列不刪；發文紀錄試算表的「RD 位置」不跟著改。
