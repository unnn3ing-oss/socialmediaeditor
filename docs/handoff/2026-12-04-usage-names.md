# 速率限制卡片：沒名稱的 ID 補類型與名稱
- 狀態：已完成　- 分支：claude/charming-clarke-g3di25　- 最後更新：2026-12-04
- 使用者原始需求：「怎麼會變數字沒有名稱」（速率限制卡片出現「粉專 106342862112465」）

## 已定案
| 項目 | 決定 |
|---|---|
| 類型 | 第二行依 `X-Business-Use-Case-Usage` 的 type 寫 粉專／Instagram／廣告／其他 |
| 名稱 | 粉專清單對不到 → 用 IG 帳號快取對（只讀快取，不打臉書）→ 都對不到寫「未知對象（不在目前任何權杖組別）」，游標看完整 ID |

## 做法
`server/fb/index.js` `usageState` 回 `kind`、IG 名稱；`server/fb/ig.js` 匯出只讀快取的 IG 名稱對照；`admin/admin.js` `usShow`。

## 下一步
- [x] 實作（`cachedIgNames`、`usageState` 回 ig、`usShow` 類型＋未知對象＋title ID）→ ig 單元 10、admin e2e 速率限制 → 
- [x] 使用者說推，併入 main
