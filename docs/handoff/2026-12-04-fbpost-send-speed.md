# 排程發布送出加速（第一批）
- 狀態：已完成（已併入 main）　- 分支：claude/admiring-goldberg-xopda5　- 最後更新：2026-12-04
- 使用者原始需求：「找出可以讓目前發文速度更快的方式」→ 選「照建議第一批做」（①量時間＋②粉專並行＋③立即發布留言交給計時器＋④Threads 不卡佇列＋⑦UTM 一次讀）

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| ② 並行數 | 同時 3 個粉專（`FB_PAR=3`），結果順序照原本 | 粉專權杖限流各粉專分開算（推論，未實測） |
| ③ 立即發布留言 | 第 1 則、警語、第 2/3 則全交計時器（published:true、immediateExtras:true，offset 0 到點＝現在）；計時器 arm 失敗才退回當場留 | 計時器本來就會做第 1 則／移除預覽／再編輯／重試；第 1 則晚幾秒出現（使用者已同意） |
| ③ 送出結果 | 新狀態 `queued`：「幾秒內自動留言」；移除預覽結果改看列表 | 回應時還沒留 |
| ④ Threads | 立即發布：POST 完先寫 RD、結束這則的臉書部分，輪詢移到佇列外（queue `tail`），那則顯示送出中直到 Threads 結果回來 | 下一則不用等最多 3 分鐘 |
| ① 量時間 | 後端每粉專 `ms:{pub,total}`；前端 job `timing:{fb,th,rd,total}`，清單列顯示「耗時 N 秒」 | 找真正瓶頸 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/post.js` | 迴圈拆成 `onePage`、並行池、UTM 一次讀、③ 改 arm、`ms` | ✅ |
| `server/fb/pages.js` | 匯出 `pageSettings`（一次讀全部） | ✅ |
| `tools/fbpost/queue.js` | `out.tail` 背景收尾 | ✅ |
| `tools/fbpost/send.js` | Threads 拆 start／poll、timing | ✅ |
| `tools/fbpost/util.js`、`bgq.js` | `queued` 文字、耗時 | ✅ |
| 測試 | 後端單元（並行順序、arm 失敗退回、queued）、queue 單元 tail、fbpost e2e | ✅ |

## 下一步
- [x] 後端 ②③⑦① ＋單元測試
- [x] 前端 ④① ＋測試
- [x] npm test 900／901（既有 sidepanel opens site）、全部 e2e 375／384（9 項既有：fbpost 4、shell 3、legal 2）、獨立審查（修 2 項）
- [ ] 使用者部署後端（正式＋測試）→ 勾 3 個以上粉專立即發布看「耗時」與第 1 則留言、勾 Threads 連發兩則 → 回報後決定第二批（套版圖改 JPEG、3 秒緩衝）

## 審查後修正
- 等 Threads 結果時關頁：job `rdPending` 存 IndexedDB，重送時那些 Threads 的 dup 結果照新寫 RD。
- `callTimer` 錯誤帶 `refused`（確定沒排上）：只有 refused 才退回當場留；沒收到回應＝留言 failed「計時器沒有回應…請到已發佈確認」，不當場留（避免重複）。
- 未改：第 2、3 則改從發布當下算（比舊做法早 60 秒）。

## 測試
`npm test`；`npx playwright test test/e2e/fbpost*.e2e.js test/e2e/sidepanel*.e2e.js`（既有 4 項 fbpost 失敗）。

## 注意事項
- 後端需重新部署（正式＋測試），外掛不升版號。
- 不改計時器邏輯（`timer.js`）。
