# 套版外部帶入（熱門新聞庫「直接產圖」）
- 目標：熱門新聞庫按「直接產圖」→ 小編工具箱自動開套版、帶入文章網址與目前那版改標；且只有熱門新聞庫能送，別的網站或連結不能偽裝。
- 狀態：已實作、分支 `claude/awesome-meitner-fqajxx`（尚未併入 main，未部署）。對應熱門新聞庫存放庫同名分支，**工具箱要先部署，熱門新聞庫才能併入**。
- 做法：origin 驗證的 postMessage 握手（細節見 `tools/pattern/TOOL.md`「外部帶入」）。不用 `?url=&title=`——連結任何人都能做，無法驗寄件者。
- 檔案：`shell/handoff.js`（驗證純函式）、`shell/main.js`（握手與轉送）、`tools/pattern/quickfill.js`（只收父層外殼的 `qf-handoff`）；測試 `test/handoff.test.js`、`test/e2e/shell.e2e.js`、`test/e2e/pattern.e2e.js`。
- 驗證：單元與 e2e 新增測試全過（含別的 origin、錯 nonce、重送、網址參數都不動作）。`test/e2e/shell.e2e.js` 的 3 項、`npm test` 的 3 項在未修改版本就失敗（環境擋後端網域），與本次無關。**未驗證**：真的熱門新聞庫＋已部署工具箱的實機端到端。
- 已知限制：`HANDOFF_ORIGIN = https://unnn3ing-oss.github.io` 是整個帳號 Pages 共用 origin；若要「只有熱門新聞庫」，需獨立 origin 或後端簽章（未做，待使用者決定）。
- 下一步：使用者確認 → 說「推」才併入 main 並部署；熱門新聞庫再併入；實機驗證握手與兩行標題。
