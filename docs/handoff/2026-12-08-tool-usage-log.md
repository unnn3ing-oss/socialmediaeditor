# 工具使用紀錄（下載、載入 Super8、進入工具頁）
- 狀態：已併入 main（待部署 Worker 與網站後實測）　- 分支：claude/intelligent-volta-q53e2m　- 最後更新：2026-12-08
- 使用者原始需求：「有使用網站中的工具進行送出（排除排程與影片因為已經有了）或是下載東西，也請有使用紀錄，例如使用LINE推播成功下載圖片或載入到S8，進入使用數據報表、直播需求單。」

## 已定案的決定

| 項目 | 決定 | 來源 |
|---|---|---|
| 未登入 | 只記員工編號登入的人，未登入不記 | 使用者 |
| 複製到剪貼簿 | 不記；直播需求單、拼圖、設計、數據報表改記「進入工具頁」 | 使用者 |
| 進入頻率 | 同一人同一工具 30 分鐘內只記一次（後端判斷）；下載與 Super8 每次都記 | 使用者 |
| 存放 | 沿用操作紀錄 `fb_audit`（90 天），action＝`use_<工具>_<動作>`，管理頁類別多「使用」 | 我的判斷：免新表 |

## 紀錄範圍
圖片套版／浮水印／尺寸：下載（張數）｜LINE 推播：下載、成功載入 Super8（版型、張數）｜拼圖、設計：進入、下載｜YT 批量下載：開始下載（排隊支數）｜數據報表、直播需求單：進入

## 改哪裡
| 檔案 | 內容 |
|---|---|
| `server/core/usage.js`、`server/index.js` | `POST /usage`：白名單（`USAGE`）、n 1～999、mode news／ent／grid4，detail 後端組 |
| `server/core/staff.js` | `/admin/audit?src=use`；`admin` 類別排除 `use_` |
| `sdk/toolbox.js`、`sdk/README.md` | `tb.log.use(act, { n, mode })`：只在員工登入時送，外殼憑證確認中最多等 10 秒 |
| `tools/*` | 各工具在成功後呼叫 `tb.log.use` |
| `admin/*` | 「使用」類別、動作文字（例：LINE 推播・載入 Super8（新聞，2 張）） |

## 驗證
- `test/server/usage.test.js` 3 項通過；`npm test` 1068 項中 3 項失敗（noindex、管理頁粉專列表、sidepanel），未改動的基準同樣失敗。
- `node build.js` 已重產 `shell/catalog.json`；未動 `extension/`，不升外掛版號。
- e2e：admin（含新增「使用」列與篩選）、collage、design、linepush、linepush-super8、livereq、pattern、resize、watermark、ytdl、fbreports、company 全過。
- 瀏覽器實測（模擬後端）：已登入進入直播需求單／拼圖送出 open；未登入不送；尺寸單張與全部下載分別送 n=1、n=2。
- 未驗：正式後端實際寫入（需部署 Worker）；Super8 與 YT 下載的真實外掛流程只經程式審閱與既有 e2e。

## 下一步
部署 Worker 與網站，登入後實際下載／進入工具，到管理頁「使用」類別確認紀錄。
