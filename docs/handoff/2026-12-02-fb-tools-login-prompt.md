# 臉書三工具沒登入不再顯示「功能停用」
- 狀態：已完成　- 分支：claude/sharp-goldberg-p3oq9w　- 最後更新：2026-12-02
- 使用者原始需求：「網站只是沒登入，但外掛插件卻寫功能停用，會讓人誤解是真的被停用」

## 已定案的決定
| 情況 | 顯示 |
|---|---|
| 沒登入（`/auth/status` 沒有 company） | 「〇〇 需要登入」「用員工編號登入後就能使用。」＋「登入」（`tb.company.login()`） |
| 連不上後端（`/auth/status` 例外） | 「連不上伺服器」「請稍後再試。」＋「重新檢查」（reload） |
| 管理者關閉／沒權限／其他 | 照舊「功能停用」 |
| 登入成功 | 工具自動重新整理（訂閱 `parent.tbxShell.onCompany`，變成 unlocked 就 reload） |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/fbpost/`、`tools/fbvideo/`、`tools/fbreports/` 的 `index.html`、`app.js` | `#needLogin`、`#netFail` 卡片＋啟動判斷 | ✅ |
| e2e | 三工具沒登入／連不上 | ✅ |

## 下一步
- [x] 實作、e2e、審查、截圖；使用者說「推」已併入 main

## 注意事項
純網站，外掛側邊欄嵌同一頁一起修好；不需部署後端、外掛不升版號。
