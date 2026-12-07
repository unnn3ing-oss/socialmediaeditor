# 排程發布寫入發文紀錄試算表
- 狀態：程式完成，在開發分支（等使用者部署 Apps Script 與後端實測；說「推」才併入 main）　- 分支：claude/practical-gates-c7f079　- 最後更新：2026-12-07
- 使用者原始需求：「將目前排程發布可以自動填入試算表對應的內容作為發佈紀錄……序號以『工具箱-NNNN』來排序。」試算表為「發文紀錄」（ID 見使用者對話，不寫進 repo）。

## 已定案的決定

| 項目 | 決定 | 來源 |
|---|---|---|
| 做法 | 方案 A：後端轉給綁在發文紀錄試算表的 Apps Script，與 RD 寫入同一套模式 | 使用者選 A |
| 寫入時機 | 送出成功就寫，排程貼文也寫（發文時間＝排程時間） | 使用者 |
| 序號 | 跨月累加；9999 之後前面換英文字母，用 `工具箱-A0001`（字母＋4 位數，10000＝A0001） | 使用者；字母後保留 4 位數是推論 |
| 範圍 | 排程發布的臉書粉專與 Threads；影片發佈不寫 | 使用者「排程發布就好」、「Threads 要寫入紀錄」 |
| Threads | 立即發布等結果（含 RD）後寫並帶網址；排程或等超過 3 分鐘先寫、連結留空，Threads 工作完成時後端查 `permalink` 並以 `action:'link'` 補 H 欄（KV `postlog:th:<jobId>` 記格子與序號，40 天；先記再查工作狀態以防競態）。等待中關頁面的立即發布 Threads 不寫 | 推論 |
| 腳本放法 | 試算表共用，建議另一個帳號建獨立 Apps Script 專案，指令碼屬性 `SHEET_ID` 用 `openById` 開檔；不設則沿用綁定的試算表 | 使用者「會把 Apps Script 用在另一個帳號」 |
| RD位置 | 要。沿用 RD Apps Script 已回傳的 `cell`，沒開排入 RD 就空白 | 使用者 |
| 欄位 | 依試算表第一列：序號｜文章ID｜粉專｜發文時間｜標題｜小編文｜原文連結｜貼文連結｜RD位置｜發文者 | 讀取試算表 |
| 失敗 | 只在送出清單顯示「發文紀錄：寫入失敗（原因）」，不影響送出、不自動補寫。後端沒設定（`postlog_off`）或還沒部署（`not_found`）時不顯示 | 推論 |

## 做法（改哪裡）
| 檔案 | 內容 |
|---|---|
| `server/fb/postlog.js`、`server/fb/index.js`、`server/core/http.js` | `POST /fb/postlog`（權限 post），驗欄位、補員工編號與 `POSTLOG_TOKEN` 轉送；錯誤碼 `postlog_off`／`postlog_failed`；`postlogLinkJob` 補 Threads 連結 |
| `server/fb/threads.js` | 發布完成查 `permalink` 放進結果；`ended` 時補發文紀錄連結 |
| `tools/fbpost/postlog.js`、`send.js`、`rd.js` | 臉書結果組成列、寫完 RD 後呼叫；`rd.write` 多回 `cells` |
| `docs/postlog-gs/postlog.gs`、`README.md` | Apps Script 與設定步驟（鎖、序號、月份分頁、純文字格式） |
| `docs/deploy.md`、`server/wrangler.toml` | 新 Secrets `POSTLOG_URL`、`POSTLOG_TOKEN` |

## 測試
- 新增 `test/server/fb-postlog.test.js` 4 項、`test/fbpost-postlog.test.js` 3 項、`test/postlog-gs.test.js` 5 項（模擬試算表）、`test/server/threads.test.js` 1 項＋permalink 斷言、`test/e2e/fbpost-threads.e2e.js` 1 項，全數通過。模擬測試抓到並修正「指令碼屬性不存在時 `Number(null)`＝0，不會接續現有序號」的錯誤。
- `test/e2e/fbpost.e2e.js` 新增 2 項（寫入內容與 RD 位置、失敗與未設定）通過。fbpost／threads／wide 三檔共 95 通過、8 失敗；這 8 項在 main `2899c28` 同樣失敗（第 2、3 則留言、警語留言選單、側邊欄 360px、新增發文位置、幫直出多圖、照片框多張、多圖發多粉專、側邊欄不分步，皆卡在等待元素出現），與本次改動無關。
- `npm test` 1036 通過，3 項失敗與 main 相同。`node build.js --check` 通過。
- **未驗證**：真實 Apps Script 與試算表寫入、Threads `permalink` 欄位實際回傳。官方 Apps Script 文件主機在此環境連不上，用到的 API 未逐項核對。

## 下一步
- [ ] 試算表擁有者把執行帳號加成編輯者；執行帳號照 `docs/postlog-gs/README.md` 建獨立專案、設 `SHEET_ID`／`TOKEN`、執行 `postlogCheck`、部署，並設定 `POSTLOG_URL`／`POSTLOG_TOKEN`（正式＋測試）
- [ ] 部署後端與網站，送出一則確認列內容、序號、RD 位置；正確後說「推」併入 main（同 commit 更新 PROJECT_STATUS.md）
