# Threads 排入 RD（新聞脆）
- 狀態：已完成　- 分支：claude/charming-clarke-g3di25　- 最後更新：2026-12-04
- 使用者原始需求：「threads 可以填入RD嗎?」→ 選 1A（帳號設定 RD 區段下拉）、2 照 FB（圖文／文字）、3A（立即＝送出時間、排程＝排程時間）；RD 只有「新聞脆」區段。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 區段代號 | `threads` → 試算表「新聞脆」 | 使用者截圖 |
| 格式 | 同 FB：`文章ID/圖文/SLUG`、`文章ID/文字/SLUG` | 使用者 |
| Apps Script | 使用者在 `RD_SECTIONS` 加 `threads: ['新聞脆']` | 對照表不在 repo |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/rundown.js` | PAGES 加 `threads` | ✅ |
| `server/fb/threads.js` | 帳號設定 `rd`（''／threads），D1 補欄位，accounts 回 rd | ✅ |
| `admin/admin.js` | Threads 帳號卡片 RD 區段下拉 | ✅ |
| `tools/fbpost/targets.js`、`rd.js` | Threads 膠囊帶 rd、LABEL 加新聞脆 | ✅ |
| `docs/rundown-gs-threads.md` | Apps Script 補丁說明 | ✅ |

## 下一步
- [x] 上表逐項、測試（npm test 893／894、threads 單元 11、fbpost-threads e2e 7、admin e2e 50）、截圖
- [x] 使用者說推，併入 main（使用者已改 Apps Script RD_SECTIONS）

## 測試
npm test、build --check、fbpost-threads／admin e2e。
