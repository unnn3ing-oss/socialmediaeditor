# 設計規範交接入口（方案 A）
- 狀態：已完成（已併入 main）　- 分支：claude/zealous-gates-owwjqj　- 最後更新：2026-12-05
- 使用者原始需求：「目前專案的設計規範可以一樣交接給其他ai繼續開發的嗎」→ 選方案 A。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| CLAUDE.md | 加「設計規範」小節，只放指向與優先順序，不用 `@` 匯入整份規範 | `@` 匯入會讓每個對話都多讀 558 行，違反省 token 規則 |
| 優先順序 | `ui/tokens.css` → `UI_UX_DESIGN_RULES.md`（含已記錄例外）→ 11-18 UI 改版規格 → S5／S6 設計稿 | 程式中的 Token 是實際值；12-01 規則較新 |
| 索引 | 新增 `docs/design/README.md`：檔案索引、C 批進度表 | 進度原本散在 CLAUDE.md 歷史紀錄 |
| 其他 AI | 新增 `AGENTS.md` 指向 `CLAUDE.md` | Codex／Cursor 等預設讀 AGENTS.md |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `CLAUDE.md` | 「設計規範」小節 | ✅ |
| `docs/design/README.md` | 索引＋優先順序＋C 批進度 | ✅ |
| `AGENTS.md` | 指向 CLAUDE.md | ✅ |

## 下一步
- [x] 寫上述三檔 → `node build.js --check` → commit、推開發分支 → 等使用者說「推」

## 測試
純文件，只跑 `node build.js --check`。
