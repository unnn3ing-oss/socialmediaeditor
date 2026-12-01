# UI/UX 規範：A（Token／共用元件）＋ D（渲染量測）
- 狀態：已完成（已併入 main）　- 分支：claude/practical-cerf-bc5ram　- 最後更新：2026-12-01
- 使用者原始需求：「以這份規格（`docs/design/UI_UX_DESIGN_RULES.md`）檢查目前整體網頁有哪些不符合」→ 列出後選「開始，先做 A＋D」。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 批次 | 先做 A＋D；B（三個做圖工具重複檔併入 ui/）、C（逐工具換 Token）之後另開 | C 要建立在 A 的 Token 上 |
| 範圍 | A 不改任何既有版面數值（只新增 Token／變體、補語意、統一確認框） | 低風險，C 再逐步換 |
| 規格檔 | 使用者上傳的規格放 `docs/design/UI_UX_DESIGN_RULES.md` | 交接與後續批次可讀 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `ui/tokens.css` | 加 `--space-*`（4/8/16/24/32/48）、`--fs-*` 字級；`.btn` 改 `padding-inline`；按鈕變體 `.btn-lead`／`.btn-trail`／`.btn-icon`；修開頭註解 | ✅ |
| `ui/confirm.js`＋`ui/confirm.css` | 共用確認框（`<dialog>`，`askConfirm({title,message,okText,cancelText,danger})`→Promise） | ✅ |
| `admin/admin.js`、`admin/index.html` | 7 個 `window.confirm` 與 2 個卡片內確認區（素材刪除、移除員工）改用共用確認框 | ✅ |
| `tools/design/design-ui.js` | 匯入覆蓋的 `window.confirm` 改共用確認框 | ✅ |
| `tools/fbvideo/app.js`、`index.html` | 列表進度條與底部總進度補 `role="progressbar"`＋`aria-valuenow/min/max`＋名稱 | ✅ |
| `test/e2e/admin.e2e.js` | 原生 dialog 測試改點共用確認框 | ✅ |
| D：`docs/design/review-2026-12-01.md` | Playwright 實際渲染量測（巢狀圓角、群組內外間距、8px 網格、按鈕高度），REVIEW-01 表 | ✅ |

## 下一步
- [x] 依上表逐項做
- [x] npm test 864／865（既有 sidepanel opens site）、admin＋design＋fbvideo＋tokens e2e 78 通過、fbpost＋collage 70／74（4 項與 main 相同的既有失敗）、build --check
- [x] 獨立審查通過（修 confirm.js 點對話框內距誤關）
- [x] 使用者說「推」，已併 main 並更新 CLAUDE.md 目前進度
- [ ] 之後：C 批依 `docs/design/review-2026-12-01.md` 最後一節的優先順序

## 測試
`npm test`；`npx playwright test` 不用，e2e 走 `npm run e2e -- <檔案>`；`node build.js --check`。

## 注意事項／不能做的事
- A 不動既有間距／尺寸數值（避免版面位移），換值留給 C。
- 量測腳本與截圖放 scratchpad，不進 repo；只把結果表進 repo。
