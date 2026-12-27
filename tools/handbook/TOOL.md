# handbook（工作手冊）

閱讀端：分類、搜尋、收藏、最近閱讀、速查／完整教學、已停用做法、複製模板。需要員工登入＋權限組勾「閱讀工作手冊」（`hb_read`）。

- 後端：`server/core/handbook.js`（`GET /handbook/index|search|article/<id>`、`POST /handbook/prefs`）。
- 這個資料夾只放畫面。手冊內容與圖片不可以放進 `tools/`（會公開發布）。
- 畫面上的內容只在記憶體。登出、換帳號、撤權、401／403 時清掉（`app.js` 的 `wipe`）。
- 還沒有發布版本時顯示 `server/core/handbook-seed.js` 的虛構示例。
- 測試：`test/server/handbook.test.js`、`test/e2e/handbook.e2e.js`。
