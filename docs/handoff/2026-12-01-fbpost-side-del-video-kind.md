# 排程發布：側邊欄刪除鈕換行＋影片被標成相片
- 狀態：進行中　- 分支：claude/keen-hawking-rniwb8　- 最後更新：2026-12-01
- 使用者原始需求：「先前規範修正後，會導致外掛插件的刪除按鈕跑到下一行，請修正」「22:30的第二則明明是影片卻被標成相片」

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 刪除鈕 | 側邊欄 `.list .acts` 間距／內距 4px、不換行 | C2 把 6→8 造成 320px 放不下 |
| 類型判斷 | 後端多讀 `attachments{media_type}` 回 `kind`；錯誤碼 100 退回原欄位；前端沒 kind 照舊看縮圖 | 影片也有縮圖 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/fbpost/fbpost.css` | 側邊欄列表按鈕間距 | ✅ `e39cc6b` |
| `server/fb/manage.js` | `listScheduled`／`listPublished` 回 `kind` | ⬜ |
| `tools/fbpost/manage.js` | `metaText` 依 kind 顯示影片／相片／文字 | ⬜ |
| 測試 | 單元（後端 kind、100 退回）＋e2e（影片顯示「影片」） | ⬜ |

## 下一步
- [ ] 後端 kind＋退回
- [ ] 前端 metaText
- [ ] 測試、更新本檔

## 測試
`npm test`、`node --test test/e2e/fbpost.e2e.js`（main 既有 4 項失敗）。

## 注意事項
- 後端需重新部署（正式＋測試）；排程中貼文能否讀到 attachments 未實測。
