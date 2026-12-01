# UI 規範 B 批：拼圖／尺寸／浮水印重複檔併入 ui/
- 狀態：進行中　- 分支：claude/gracious-rubin-n43fvj　- 最後更新：2026-12-01
- 使用者原始需求：「接著做 UI 規範 B 批」→ 選方案 A（純搬家）並說「開始」。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 做法 | 方案 A：4 個相同檔搬到 `ui/imgtool/`，三工具改引用，畫面完全不變 | 風險低；換樣式／確認框統一留給 C 批 |
| 不做 | 不改用 `ui/confirm.js`、`ui/segslide.js`、不載 tokens.css | 做法不同，會改變畫面 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `ui/imgtool/{base.css,segmented.css,segmented.js,confirm.js}` | 從 collage 搬來（git mv），刪 resize／watermark 同名檔 | ✅ |
| `tools/{collage,resize,watermark}/index.html` | 改 `../../ui/imgtool/…` | ✅ |
| `tools/{collage,resize,watermark}/tool.js` | import 改 `../../ui/imgtool/confirm.js` | ✅ |
| `CLAUDE.md` | 待辦「之後整理」打勾、目前進度 | ⬜（推 main 時） |

## 下一步
- [x] 搬檔、改路徑（`6cc398b`）
- [x] 前後截圖 12 張逐位元相同；build --check、npm test 864／865（既有 sidepanel opens site）、collage／resize／watermark／round-close e2e 19、shell／tokens／admin e2e 68 通過
- [x] 獨立審查通過（0 問題）
- [ ] 使用者說「推」→ 併 main，同 commit 更新 CLAUDE.md 目前進度與待辦「之後整理」打勾

## 測試
`node build.js --check`、`npm test`、`npx playwright test test/e2e/{collage,resize,watermark}.e2e.js`（依 package.json e2e 設定）。

## 注意事項／不能做的事
- 圖片套版（pattern）有自己的確認框，不在範圍內。
- 不推 main，使用者說「推」才併。
