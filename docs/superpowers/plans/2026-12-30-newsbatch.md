# 新聞批次排程（`tools/newsbatch`）實作計畫

**Goal:** 獨立工具：抓國際分類新聞，系統挑稿，人按一下依間隔排程到國際粉專（藍框套版）。
**Spec:** `docs/superpowers/specs/2026-12-30-news-autopost-design.md`；畫面依 `docs/design/previews/2026-12-30-news-batch.html`（卡片版），但是**獨立工具**，不是排程發布分頁（2026-12-30 使用者指定）。
**Global Constraints:** 粉專取後台 `rd='intl'`，不寫死名稱；發布時段 08:00–16:00；小編文留空＝【看更多新聞內容】；公司框沒載到就擋送出；不寫 KV；13 吋 MacBook 為最小尺寸；不改外掛版號。
**Review Focus:** ①兩人同時送同一篇 ②送出結果不明時不可自動重送 ③排定時間在送出途中過期 ④後台 0 或多個國際粉專 ⑤RD 讀不到。

### Task 1：後端 `server/fb/newsbatch.js`、遷移 `0006_newsbatch.sql`
- [ ] `test/server/newsbatch.test.js`（先紅）：`parseSitemap(xml,'world')` 只取 `/world/`、新到舊；`GET /fb/news` 回 `{page, pageError, items[{aid,url,title,at,record}]}`、需 `post`；`POST /fb/news/claim {aid,page}` 只成功一次，回 `{claimed,sendId,status}`；`failed` 可再認領（同 sendId）、`deleted` 可再認領（新 sendId）、`scheduled/unknown` 不可；非 intl 粉專拒絕；`POST /fb/news/result`；排程發布刪除該貼文後紀錄變 `deleted`。
- [ ] 實作到綠；`fb/index.js` 註冊路由與刪除回寫。commit。

### Task 2：純規則 `tools/newsbatch/plan.js`
- [ ] `test/newsbatch-plan.test.js`（先紅）：`inWindow(ms)`、`schedule(n,{start,gap,busy:Set<ms>})→[{at,skipped,moved}]`、`autoPick(items,n)`、`composeMessage({lead,title,caption,tags})`、`titleProblems(title,ack)`。
- [ ] 實作到綠。commit。

### Task 3：工具畫面與送出
- [ ] `tool.json`（gate `/fb/open`、公司素材同排程發布）、`index.html`、`newsbatch.css`、`app.js`、`article.js`（抓文章、主圖、套版）、`send.js`（認領→`/fb/post`→回報→RD→發文紀錄）。
- [ ] 登記：`tools/registry.json`、`node build.js`；`selfreg.EXCLUDED`、`sitevis.DEFAULT_HIDE` 加 `newsbatch`。
- [ ] `test/e2e/newsbatch.e2e.js`（假後端）：挑稿、時段、送出內容（`sendId`、`at`、`link`、1 張圖）、RD 寫入、失敗重試、認領失敗跳過、沒公司框擋送出、1440×660 與 390 無橫向溢位。
- [ ] `npm test`、`node build.js --check`、`node build-dist.js`；文件（TOOL.md、設計索引驗收紀錄）。commit、push。
- [ ] 獨立審查後修正。
