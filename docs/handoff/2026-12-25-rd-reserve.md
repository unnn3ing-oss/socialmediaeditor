# RD 預留佔位、影片發布業配類型
- 目標：見 [設計](../superpowers/specs/2026-12-25-rd-reserve-design.md)、[計畫](../superpowers/plans/2026-12-25-rd-reserve.md)
- 狀態：已完成、待使用者確認與「推」；分支 `claude/cool-gates-2kff81`。外掛不升版。
- 驗證：`npm test` 1410、`fbpost`＋`fbvideo` e2e 157 通過；`node build.js --check`、`rundown-gs/build.js --check` 通過。
- 未驗證：真實 Apps Script／試算表（合併儲存格、備註、執行時間）；後端未部署。
- 下一步：使用者貼 `docs/rundown-gs/rundown.gs`（版本 2026-12-25.1）並部署 Apps Script → 併入 main → 部署 `toolbox-site`。
