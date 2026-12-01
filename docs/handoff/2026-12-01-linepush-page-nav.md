# LINE 推播換頁按鈕移到下方＋左右方向鈕＋手機滑動
- 狀態：進行中　- 分支：claude/sharp-goldberg-p3oq9w　- 最後更新：2026-12-01
- 使用者原始需求：「LINE推播裡的 換頁按鈕 移到下方去好了 整體左右也給漂浮的方向按鈕可以上下頁切換」「在預覽外，手機版可以提供左右滑動」「藍色按鈕有點太過突兀，按鈕下的頁面文字也不需要」

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 頁籤 | 「第 1 頁｜第 2 頁」移到預覽下方 | 使用者要求 |
| 方向鈕（>900px） | 預覽外側、垂直置中，白底 #fff、1px #cfd6e0 框、深灰 #344054 V 形箭頭、48px 圓、輕陰影；hover／focus 轉主色；不放文字；第 1 頁只有 ›、第 2 頁只有 ‹；兩步驟都顯示 | 使用者嫌藍色突兀、不要文字 |
| 版面 | 預覽左右各留 76px（`.canvas-wrap` 內距、`NAV_SPACE`），方向鈕距預覽 16px 給方向鈕，快速填入面板跟著往左（`alignFloatStack`） | 避免方向鈕被面板蓋住 |
| 手機（≤900px） | 不放方向鈕；預覽左右滑換頁；下方頁數圓點 | 使用者要求 |
| 滑動 vs 拖照片 | 按在有照片的格子、貼圖、新聞標籤上＝拖曳，不換頁；其他（空白格、畫面檢查步驟）水平滑 ≥60px 且主要橫向才換頁 | 避免調照片時誤換頁 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/linepush/index.html` | 頁籤移到 canvas 下、`.cv-box` 包 canvas＋`#pgPrev`／`#pgNext`、`#pgDots` | ✅ |
| `tools/linepush/tool.css` | 方向鈕、圓點、桌面 canvas-wrap 留邊 | ✅ |
| `tools/linepush/tool.js` | `goPage(idx)` 共用、方向鈕顯示、`alignFloatStack` 加方向鈕空間、touch 滑動 | ✅ |
| `test/e2e/linepush.e2e.js` | 方向鈕換頁、不被面板蓋住、手機滑動換頁、拖照片不換頁 | ✅ |

## 下一步
- [x] 實作、linepush e2e 15 項（連跑 3 次）、npm test 871／872（既有 sidepanel opens site）、build --check、獨立審查（通過；修了 touchcancel、畫面檢查步驟直向拖曳仍提醒）
- [ ] 使用者確認截圖 → 說「推」才併入 main（同 commit 更新 CLAUDE.md 目前進度）

## 測試
`npx playwright test test/e2e/linepush.e2e.js --trace off`（沿用專案 e2e 指令）、`npm test`、`node build.js --check`。

## 注意事項
純網站，不需部署後端、外掛不升版號。示意腳本在 scratchpad，不進 repo。
