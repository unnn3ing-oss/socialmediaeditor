# 排程發布：拿掉標題框＋背景送出＋全站切換鈕滑塊
- 狀態：進行中（第 1～3 段程式寫好，正在修測試）　- 分支：claude/nice-dirac-i293mm　- 最後更新：2026-12-01
- 使用者原始需求：「按下送出時可以背景送出，讓編輯的內容暫存在電腦，然後讓畫面清空可以快速切換連發下一個。」「圖片套圖、純文字圖、純文字，下方的『標題』輸入框可以不用，但只保留字數計算那行提醒小字。」「按鈕切換也要有滑順動畫。」

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 標題框 | 照片套版／純文字圖／純文字（網頁＋側邊欄）都不顯示 `#title` 標題框，只留一行字數提醒；套版類在預覽上點標題改，純文字在預覽 `#bgText` 直接打字；純文字選「無」背景時預覽為白底卡片可編輯 | 使用者要求 |
| 背景送出 | 按送出 → 快照（網址、模式、框、底色、文字背景、原始照片＋位置縮放、貼圖馬賽克、標題、貼文內容、留言、警語、移除預覽、粉專與時間、RD、sendId）存 IndexedDB → 畫面清空 → 背景一次送一則 | 使用者要求 |
| 待確認（結果不明） | A：停在清單，按「確定重送」才重送 | 使用者選 1A |
| 照片暫存 | A：送完就刪，失敗的留 1 天 | 使用者選 2A |
| 網頁版狀態 | 頁首右側膠囊「背景送出中 N 則 ▾」，與 × 留 16px；點開清單（進度／完成 ×／失敗「帶回修改」「重送失敗的」） | 使用者要求與關閉鈕維持距離 |
| 外掛側邊欄狀態 | 不另加膠囊，併進既有「即時狀態」（送出中轉圈、失敗紅色），清單上方背景送出、下方原本留言失敗 | 使用者選 3 |
| 帶回修改 | 畫面有內容先問「帶回並取代」；帶回後黃色提示一行「**娛樂粉專發布失敗**（臉書限流），按送出只重送娛樂・新聞已成功」；已成功粉專灰掉標「已成功」、失敗的自動勾；排程時間已過紅框＋紅字；送出鈕「重送失敗的（N 個粉專）」；沿用同一 sendId 不重發成功的 | 使用者確認預覽 |
| 滑塊動畫 | B：全站切換鈕（`.seg` 等）選中白塊滑動 | 使用者選 4B |
| 送出完成視窗 | 背景送出完成不再跳 doneDlg（改清單顯示完成） | 預覽 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/fbpost/compose.js`、`index.html`、`fbpost.css` | 標題框隱藏（只有照片框保留）、字數提醒行（套版 `#sideRule`、純文字 `#bgRule`）、純文字預覽編輯（無背景＝`.bg-prev.plain` 白卡）；`state()`／`load()`／`hasContent()` | ✅ 寫好，測試中 |
| `tools/fbpost/queue.js`（新） | 佇列＋IndexedDB（`tbx-fbpost-queue`／`jobs`）、依序送出、完成刪除、失敗留 1 天、`init`／`hold`／`retry`／`remove` | ✅ 寫好，測試中 |
| `tools/fbpost/bgq.js`（新） | 清單畫面：網頁膠囊 `#bgqBtn`＋`#bgqPop`；側邊欄併進即時狀態（`live.setQueue`）；`data-done`／`data-active` 給測試 | ✅ 寫好，測試中 |
| `tools/fbpost/send.js` | 送出改丟佇列、清空；`runJob`；`retryJob`；`restoreJob`（黃色提示 `#restoreBar`、鎖住已成功粉專、沿用 sendId）；拿掉 doneDlg | ✅ 寫好，測試中 |
| `targets.js`／`comments.js`／`rd.js` | `state()`／`load()`；targets 鎖住已成功（`.chip.done`）、排程已過紅框（`.chip.late`）、`lateList()` | ✅ |
| `app.js` | 建立佇列、開頁讀回未送完的並問要不要繼續、`tb.busy` 關分頁提醒 | ✅ |
| 測試 | `test/helpers/tool-page.js` 加 `setTitle`、`sendAndWait`；fbpost／compose e2e 改用背景送出清單 | 進行中 |
| `tools/fbpost/live.js` | 側邊欄即時狀態併入佇列（`#liveText`、`.is-sending`、`onQueueClick`、`goList`） | ✅ |
| `ui/segslide.*`（子代理） | 全站切換鈕滑塊 | ⬜ |

## 下一步
- [ ] 標題框
- [ ] 背景送出佇列＋網頁膠囊＋側邊欄即時狀態
- [ ] 帶回修改
- [ ] 滑塊（子代理，worktree）
- [ ] 測試、審查、截圖給使用者

## 測試
`npm test`、`node --test test/e2e/fbpost*.e2e.js test/e2e/sidepanel.e2e.js`、`node build.js --check`。

## 注意事項／不能做的事
- 不改後端、不升外掛版號；未說「推」不併 main。
- 預覽截圖腳本在 scratchpad（web.js／side.js＋steps*.js），不進 repo。

## 已知取捨
- 帶回修改後該則從佇列移除（存在編輯畫面）；沒送出就重新整理頁面會遺失。
