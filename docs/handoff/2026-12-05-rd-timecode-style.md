# RD 時間碼字型（12 級 Arial）
- 狀態：已完成（已併入 main）　- 分支：claude/jolly-albattani-3qv84k　- 最後更新：2026-12-05
- 使用者原始需求：「填入RD時間碼要用 #3c78d8 12級字 粗體 預設Arial字體」「排程發布只要有填入都要寫時間碼在旁邊」

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 樣式 | #3c78d8、12 級、粗體、Arial、置中（保留） | 使用者指定 |
| 右邊格被別天稿子佔用 | 維持現況：稿子格加註記 HHMM（方案 C） | 使用者選 C |
| 適用範圍 | 排程發布＋影片發布照時間插入的都套（本來就共用 `rdTimeMark`） | 使用者答「都要」 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `docs/rundown-gs/rdread.js` `rdTimeMark` | 加 `.setFontSize(12).setFontFamily('Arial')`、檔頭註解 | ✅ |
| `docs/rundown-gs-read.md` 規則表 | 樣式說明同步 | ✅ |
| `test/rdread.test.js` | 假 Range 加 setFontSize／setFontFamily，斷言新樣式 | ✅ |

## 下一步
- [x] 先改測試（失敗）→ 改 rdread.js → `node --test test/rdread.test.js`、`npm test`
- [ ] 使用者重貼 `rdread.js` 進 Apps Script 並重新部署

## 注意事項
- 只改 Apps Script 補丁；後端、外掛不動。
- 「僅限台灣事後設定」「列表類型篩選」使用者尚未回答方案，不在本次範圍。

## 測試結果
- `test/rdread.test.js` 6／6（先改測試確認失敗再修）
- `npm test` 970／972：2 項既有失敗（`ig.test.js` 管理頁粉專列表 SQLite 參數、`updater.test.js` sidepanel opens site），未改前同樣失敗
