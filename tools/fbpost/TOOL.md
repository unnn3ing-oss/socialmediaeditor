# fbpost（排程發布，測試版）

只給管理員：進頁先呼叫 `/auth/status`，`data.admin === true` 才顯示測試畫面並讀 `/fb/*`；其他情況只顯示「功能停用」區塊，不呼叫 `/fb/*`。

- `app.js`：新增發文（`POST /fb/post` FormData）、已排程（`/fb/scheduled`、改時間、取消）、已發佈（`/fb/published`、刪除）。
- Threads 排程（2026-12-25）：「已排程」粉專選單含「〇〇 Threads」（`/fb/threads/scheduled`、`/fb/threads/reschedule`、`/fb/threads/cancel`），可改時間（RD 跟著搬）、刪除；清單來源是操作紀錄＋各排程工作。發布前 10 秒起不能改。改文字／圖片＝刪掉重排；發文紀錄試算表不會跟著改。
- 工具內切換用 `hidden`，不重建畫面；查詢只在按「刷新」時進行。
- 排程時間範圍：10 分鐘～30 天（本機時間），前端先檢查，後端再擋一次。
- 錯誤直接顯示後端回的 `error` 文字。
- **外部帶入（熱門新聞庫「立即發布」）**：只收熱門新聞庫網站（`https://unnn3ing-oss.github.io`）用 `postMessage` 送來的文章網址與改標，**不讀網址參數**（連結可被任何人偽造）。流程：熱門新聞庫 `window.open` 開本站（不加 `noopener`）→ 外殼（`shell/main.js`）向 `window.opener` 發 `handoff-ready` ＋一次性 nonce，`targetOrigin` 限定熱門新聞庫 origin（別的網站收不到）→ 熱門新聞庫回傳 `handoff` → `shell/handoff.js` 的 `acceptHandoff` 檢查 `event.source`＝opener、`event.origin`＝白名單、nonce 相符、網址為 https（標題上限 500 字），nonce 用過即作廢（60 秒未用也作廢）→ 外殼開排程發布，等 iframe 回報 `tool-ready` 後轉成同源 `tool-handoff` → `app.js` 的 `handoffArticle`（只收父層外殼送來的）：有內容先確認覆蓋，清空→開新增發文→`composer.importUrl`（照貼上網址流程帶入文章），完成後標題欄與貼文裡的【標題】換成帶來的改標。沒有發文權限（`canPost` 為否）不動作。限制：來源驗證到 origin 為止，`unnn3ing-oss.github.io` 是整個帳號 GitHub Pages 共用 origin，同帳號其他 Pages 專案在瀏覽器眼中與熱門新聞庫相同。只有網站版，外掛不用。
- **拼圖**（照片套版，`T寶／馬賽克` 旁的「拼圖」鈕，有照片才可按）：畫布分成左右兩半（各 540×1080，兩半直接相接、沒有中間線，畫法在共用 `ui/compose/render.js` 的 `type: 'split'`），按下時兩邊都先帶入目前照片。每半邊各自拖曳／縮放；連點兩下某一半（避開標題）選檔只換那一半，拖曳照片進來依落點換那一半，Ctrl+V 換最後點過的那一半，一次放 2 張依序放左右。再按一次回到單張。狀態存在 `state()`（背景送出／重新編輯）；「再發一次」(`snapshot`) 只帶回主圖，不帶拼圖。手機版圖片設定面板目前沒有這顆鈕。
- 勾選項目的 Threads 帳號（發布膠囊、值班視窗）只顯示管理頁「Threads 帳號」的簡稱，前面放 Threads icon（`util.js` 的 `accountName`）；訊息、「已排程」選單、發文紀錄仍寫「〇〇 Threads」。
