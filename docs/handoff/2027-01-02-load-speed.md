# 網站載入加速（方案 A）

- 狀態：已推到分支，**未併入 main、未部署**　- 分支：claude/project-thread-4skqjm　- 日期：2027-01-02
- 評估全文：https://claude.ai/artifact/9QLCJLAA85gnuVY2yndeK6（使用者選方案 A）

## 改了什麼（只動網站，外掛與後端不動、不升版）
| 項目 | 位置 |
|---|---|
| 發布包的工具入口改寫成資料夾網址，少一次 307 轉址 | `build-dist.js` |
| 排程發布、影片發布：有憑證時 `/fb/pages`、`/fb/me` 與 `/auth/status` 同時送（同數據報表） | `tools/fbpost/app.js`、`tools/fbvideo/app.js` |
| 新聞批次排程：`/fb/news` 和公司素材同時抓 | `tools/newsbatch/app.js` |
| 設計：貼圖背景載入、先放骨架格，匯出前等到齊（公司字型仍會等） | `tools/design/` |
| 圖片套版：字型與貼圖背景載入，貼圖到齊才建貼圖列 | `ui/compose/assets.js`、`tools/pattern/tool.js` |

## 驗證
- `npm test` 通過；e2e cloudflare-site、design、pattern、newsbatch、fbvideo、fbpost 系列、sidepanel、shell、company-pending 通過，
  例外：`fbpost-compose`「畫出來的圖完全相同」一次失敗，單獨重跑 2 次通過，未改動版本同一測試也出現過失敗（不穩定測試）。
- 模擬慢速網路（150 ms／4 Mbps、API 0.15 秒、HTTP/1.1、假資料）：排程、影片發布開頁請求提早約 0.5 秒；新聞批次的新聞請求提早約 0.3 秒。
- 未驗：正式站部署後、外掛側邊欄實機、公司真實素材、手機。

## 注意
- `claude/project-thread-6arneo`（新聞批次排程圖示與文案）也改 `tools/newsbatch/app.js`，後併入的一方要先合併另一邊再跑 `newsbatch.e2e`。
