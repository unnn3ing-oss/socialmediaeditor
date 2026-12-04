# IG 上傳「需要登入」修正＋每段 16MB＋失敗可接著傳
- 狀態：已完成（已併入 main，待部署實測）　- 分支：claude/charming-clarke-g3di25　- 最後更新：2026-12-04
- 使用者原始需求：IG 影片上傳顯示「失敗：需要登入。（封面已套用）」；正式後端、一直登入中、約 40MB 兩支。選「都要，但 B 的部分改成 16MB，開始」。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| A | 登入檢查讀員工名單時資料庫出錯 → 不再當成沒登入，回 `busy`（503「伺服器暫時忙碌」），錯誤原文寫錯誤紀錄；前端 IG 分段遇到 busy 自動重試 | 推論：D1 暫時錯誤被 `findStaff` 的 catch 吞成 null → 401 |
| B | IG 每段 32MB → 16MB | 使用者指定 16MB |
| C | IG 失敗時「重新上傳 IG」從斷點接著傳，不重發臉書 | 使用者 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/core/staff.js` | `findStaff` 資料庫錯誤丟 `StaffDbError`（查無／停用仍回 null） | ✅ |
| `server/index.js`、`server/core/http.js` | 頂層攔 `StaffDbError` → `busy` 503＋錯誤紀錄 | ✅ |
| `server/fb/ig.js` | `IG_CHUNK` 16MB；start 遇到同 ref＋粉專 failed 且還在上傳階段 → 恢復 uploading、回 next | ✅ |
| `tools/fbvideo/ig.js`、`app.js`／`editor.js` | busy／網路錯誤重試；IG 失敗顯示「重新上傳 IG」 | ✅ |

## 下一步
- [x] A、B、C 實作＋單元／e2e 測試（ig 單元 13、fbvideo＋admin e2e 71、npm test 898／899 既有 sidepanel opens site）
- [x] 獨立審查通過；修 Minor：續傳排程不超過容器 24 小時、pollIg 不佔 IG 佇列
- [x] 使用者「推」，併入 main
- [ ] 使用者部署後端（正式＋測試）實測

## 已知未處理
- 素材清單 `/assets/manifest` 在 D1 出錯時原本退回只列公開素材，現在回 503（行為改變，審查 Minor）
- 上一段若是結果不明被標失敗，續傳同 offset 可能被 IG 拒絕（推論，再按會重試同位置；可改用「重新上傳」整支重來）

## 測試
`npm test`、`node --test test/e2e/fbvideo.e2e.js`、`node build.js --check`。
