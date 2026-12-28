# handbook（工作手冊）

閱讀端：分類、搜尋、收藏、最近閱讀、速查／完整教學、已停用做法、複製模板。需要員工登入＋權限組勾「閱讀工作手冊」（`hb_read`）。

- 後端：`server/core/handbook.js`（`GET /handbook/index|search|article/<id>`、`POST /handbook/prefs`）。
- 後台：管理頁「工作手冊」分頁（`admin/handbook.js`），API `/handbook/admin/*`（`server/core/handbook-admin.js`）。`hb_edit` 編輯與送審、`hb_publish` 發布／退回／回復；編輯過的人不能核准自己的稿，系統管理者例外。
- 播放器 `player.js`：`anim` 區塊的 `steps`，每步可換截圖（`image`），沒指定沿用上一步；框 `box` 是相對圖片的 0～1。圖片是 `demo:`（虛構示意圖）或 `img:<id>`（上傳的截圖，`server/core/handbook-images.js`，R2 `handbook/`，逐次驗權限）。樣式在 `player.css`，管理頁共用。
- 教學製作：管理頁 `admin/handbook-steps.js`。換圖後有框的步驟標 `stale`，複核完才能發布；重排會帶著原本的圖走。
- 工具連結區塊可開的工具在 `links.js`（管理頁選單共用）；這個人被隱藏的工具只顯示文字。
- 編輯中查閱：排程發布的「欄位說明」（`tools/fbpost/field-help.js`）以 `index.html?q=<搜尋詞>` 內嵌本工具；改首頁搜尋時要一起看。
- 直播檢查表 `drill.js`：`drill` 區塊，只在記憶體演練，不送後端。
- 這個資料夾只放畫面。手冊內容與圖片不可以放進 `tools/`（會公開發布）。
- 畫面上的內容只在記憶體。登出、換帳號、撤權、401／403 時清掉（`app.js` 的 `wipe`）。
- 還沒有發布版本時顯示 `server/core/handbook-seed.js` 的虛構示例。
- 測試：`test/server/handbook.test.js`、`test/e2e/handbook.e2e.js`、`test/server/handbook-admin.test.js`、`test/e2e/handbook-admin.e2e.js`、`test/server/handbook-play.test.js`、`test/e2e/handbook-play.e2e.js`、`test/server/handbook-images.test.js`、`test/e2e/handbook-make.e2e.js`、`test/server/handbook-export.test.js`、`test/handbook-doc.test.js`、`test/e2e/handbook-export.e2e.js`、`test/e2e/fbpost-help.e2e.js`、`test/handbook-links.test.js`。
- 匯出與備份：管理頁 `admin/handbook-export.js`、`handbook-doc.js`、`handbook-zip.js`，後端 `server/core/handbook-export.js`。新增區塊類型時，`handbook-doc.js` 的 `content()` 要一起補。
