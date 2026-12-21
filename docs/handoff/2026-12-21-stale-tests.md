# 既有測試紅燈清理（2026-12-21）

- 分支：`claude/beautiful-hopper-mv0riq`，尚未併入 `main`。只改 `test/`，產品程式不動。
- 成因多為介面或規則改了、測試沒跟上（改版色值與圓角、舊站停用彈窗、共用 toast、寬版純照片入口、全站 noindex），另有幾處沒等結果就檢查。
- 注意：等首頁工具卡要等 `#showcase button.card`；`div.card` 是載入中的佔位卡。
