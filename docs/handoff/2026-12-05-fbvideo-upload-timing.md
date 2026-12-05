# 影片發布：上傳計時顯示（方案 A）
- 狀態：已完成（已併入 main）　- 分支：claude/zealous-pascal-4a6tna　- 最後更新：2026-12-05
- 使用者原始需求：「幫我優化影片上傳速度」→ 先做 A（計時顯示，找出瓶頸再決定 B／C／D）

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 先量再改 | 只加計時，不改上傳行為 | 不知道慢在瀏覽器→伺服器還是伺服器→臉書 |
| 顯示位置 | 上傳狀態框 `.up-msg` 下一行 `.up-time`（灰小字）；IG 列尾加耗時與速度 | 使用者確認的畫面 |
| 後端回傳 | `/fb/video/chunk`、`/fb/ig/chunk` 回應多 `ms:{read,fwd}`；串流 `ms:{fwd,stream:true}` | 舊後端沒有 ms＝只顯示總時間與速度 |
| 傳到伺服器 | 前端每段總時間 − 後端 fwd（估算） | 含網路來回與讀資料 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/index.js` | video chunk 量 read／fwd，回 `ms` | ✅ |
| `server/fb/ig.js` | ig chunk 同上 | ✅ |
| `tools/fbvideo/timing.js`（新） | 純函式 newTiming／addChunk／timingText | ✅ |
| `tools/fbvideo/app.js` | sendChunk 計時累計到 `v.timing`，重新上傳歸零 | ✅ |
| `tools/fbvideo/ig.js` | 每個 IG 工作 `j.t` 計時 | ✅ |
| `tools/fbvideo/editor.js`、`fbvideo.css` | `.up-time` 一行、IG 列耗時 | ✅ |
| 測試 | `test/fbvideo-timing.test.js`、server 回 ms、fbvideo e2e | ✅ |

## 下一步
- 方案比較（使用者先選 A）：B＝按送出就開始傳 IG、與臉書剩餘部分同時、多 IG 帳號同時；C＝實驗功能串流轉送實測後改預設；D＝瀏覽器直傳 R2、臉書／IG 用 file_url 自己抓（架構大改）；E＝Reels 分段 8→16MB（不建議）。
- [x] 上表全部
- [x] npm test 974／976（既有：sidepanel opens site、ig「管理頁粉專列表」main 就失敗）、fbvideo e2e 24、build --check、獨立審查通過
- [x] 使用者說「推」，併入 main（同 commit 更新 CLAUDE.md 目前進度）
- [ ] 使用者部署後端（正式＋測試）實測，回報兩段秒數 → 決定 B／C／D

## 測試
`npm test`、`node --test test/e2e/fbvideo.e2e.js`

## 注意事項
- 不改上傳流程與分段大小；外掛不升版號；後端需重新部署。

## 審查 Minor（未改）
- 串流時「轉給臉書」≈總耗時（文案已標同時）。
- IG 上傳中「已花」要等重畫（每段一次）才更新。
- 速度 <0.1 MB/秒改顯示 KB/秒。
