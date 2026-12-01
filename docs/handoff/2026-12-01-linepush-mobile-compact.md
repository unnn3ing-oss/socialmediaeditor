# LINE 推播手機版不擁擠
- 狀態：進行中　- 分支：claude/sharp-goldberg-p3oq9w　- 最後更新：2026-12-01
- 使用者原始需求：「目前使用手機版的 line 推播會過於擁擠」（iPhone 截圖：點格子後預覽被擠出畫面）

## 已定案的決定（只改 ≤900px，電腦版不動）
| 項目 | 決定 |
|---|---|
| 工具標題列 | 一列：版型切換、快速填入、圓形「？」（使用說明，aria-label 保留）；拿掉「LINE 推播圖」標題與步驟列 |
| 預覽 | 移到最上面（`#centerCol` order -1），跟著頁面捲（方案 A，不黏頂） |
| 頁籤列 | 頁籤右邊放「檢查照片邊緣」開關（手機時 JS 搬進 `.pg-row`，電腦版搬回 dock） |
| 頁數圓點 | 拿掉（`#pgDots` 整個移除） |
| 編輯欄位 | 預覽下方 |
| 底部工具列 | 一列：「貼圖 ▴」（四格模式「貼圖・顏色 ▴」）｜清除這張｜下一步；按「貼圖」才在 dock 上方彈出 `#dockStickers`（四格含 `#g4Colors`），點外面／Esc／再按收起 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/linepush/index.html` | `.pg-row`、`#stkBtn`、`#helpDetailBtn` 內文包 span、移除 `#pgDots` | ✅ |
| `tools/linepush/tool.css` | ≤900px 版面 | ✅ |
| `tools/linepush/tool.js` | 搬 edgeSwitch、彈出開關、syncChrome 同步 | ✅ |
| `test/e2e/linepush.e2e.js` | 手機版測試、改掉圓點斷言 | ✅ |

## 下一步
- [x] 實作、linepush＋round-close e2e 21、admin-stickers／company-pending／resize 11、npm test 871／872（既有 sidepanel opens site）、build --check、電腦版截圖不變、獨立審查通過
- [ ] 使用者手機實測 → 說「推」才併入 main（同 commit 更新 CLAUDE.md 目前進度）

## 已知
- 新聞模式兩個面板都收起時（快速填入＋頂部標籤兩鈕都出現），標題列會換成兩列（少見，未處理）

## 注意事項
純網站，不需部署後端、外掛不升版號。
