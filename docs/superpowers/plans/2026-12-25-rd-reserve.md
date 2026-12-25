# RD 預留佔位、影片業配 Implementation Plan

**Goal:** 見 spec。**Spec:** docs/superpowers/specs/2026-12-25-rd-reserve-design.md
**Architecture:** `docs/rundown-gs/rdreserve.js`（規劃＋寫入）→ `POST /rundown/reserve`（server/fb/rundown.js）→ `tools/fbpost/reserve.js`（按鈕與對話框）。
**Tech Stack:** Apps Script、Cloudflare Worker、原生 ES modules、node:test、Playwright。

## Global Constraints
- 不覆蓋、不下推、不插列；只填 `''`。
- 不升外掛版號（fbpost／fbvideo 不在 extension/）。
- `rundown.gs` 由 build.js 組成，不手改。

## Review Focus
1. 重按：第二次填 0 格。
2. 右欄是別天稿子：整區塊跳過並回報。
3. 今天欄裡別天的分鐘碼（左欄稿子的碼）：保留。
4. 舊版 Apps Script：顯示要重貼，不假裝成功。
5. 區段沒有對應時段／空格不足：回報筆數。

## Tasks
- [ ] 1. `rdReservePlan(V, x, page, from, to, N) -> { cells:[{row,col,code}], exists, full, blocked } | { error }`；`rdReserve(ss, body)`；doPost 接 `reserve`；`RD_VERSION='2026-12-25.1'`；重組 rundown.gs。Test：test/rdreserve.test.js。
- [ ] 2. `POST /rundown/reserve` body `{date, pages[1..5], from, to}` → `{results:[{page,ok,filled,exists,full,blocked,error}]}`；權限 `post`；舊版回 `rundown_noread`；清讀取快取。Test：test/server/rundown-reserve.test.js。
- [ ] 3. `reserveDefaults(ms) -> {from,to}`＋按鈕／對話框（tools/fbpost/reserve.js）。Test：test/fbpost-reserve.test.js。
- [ ] 4. 影片 RD 類型鈕與 `rdEntry` 組法（tools/fbvideo）。Test：test/fbvideo-rules.test.js。
- [ ] 5. 文件、全測試、`node build.js`、瀏覽器畫面驗證、commit、push。
