# Rundown Apps Script 補丁：所有寫入一律置中（影片綠色粗體；熱文黑、業配洋紅粗體 Arial）

排程發布（`tools/fbpost`，`文章ID/圖文/SLUG`、純文字 `文章ID/文字/SLUG`）與影片發布（`tools/fbvideo`，`純影/SLUG`、`Reels/SLUG`，entry 帶 `style: 'video'`）寫進 RD 的格子，**全部要文字置中**；影片另外套綠色 #38761d、粗體。
Apps Script 本身在 `-schedulenewnet` 的 `gas/rundown.gs`，本 repo 不能改，所以要**你自己貼上並重新部署**。

## 沒貼之前會怎樣
- 一樣寫得進去，只是格子維持試算表原本的對齊方式（影片也不會變綠色粗體）。

## 怎麼貼
1. 打開 FB RUNDOWN 試算表 →「擴充功能」→「Apps Script」→ 打開 `rundown.gs`。
2. 搜尋把 entry 文字寫進格子的那一行（通常是 `.setValue(e.text)` 或 `.setValue(entry.text)`，變數名稱以實際程式為準）。
3. 在那一行**後面**加上（`cell` 換成那一行用的格子變數、`e` 換成那一筆 entry 的變數）。之前貼過舊版（只有 `if (e.style === 'video')` 那段）的，整段換成這個：

```js
// 所有寫入 RD 的格子都文字置中（排程發布、影片發布）
cell.setHorizontalAlignment('center');
// 影片發布（tools/fbvideo）：純影／Reels 另外用綠色 #38761d、粗體
if (e.style === 'video') {
  cell.setFontColor('#38761d').setFontWeight('bold');
}
// 排程發布的發文類型（2026-12-08）：熱文黑色、業配洋紅，都粗體 Arial；預設不帶 style，照原本
if (e.style === 'hot') {
  cell.setFontColor('#000000').setFontWeight('bold').setFontFamily('Arial');
}
if (e.style === 'ad') {
  cell.setFontColor('#ff00ff').setFontWeight('bold').setFontFamily('Arial');
}
```

4. 有貼過草稿／多文預留格補丁（`docs/rundown-gs/rdslot.js`，見 `docs/rundown-gs-draft-slot.md`）的，把 `rdslot.js` 也整份重貼一次（填預留格那行已加上置中）。
5. 存檔 →「部署」→「管理部署作業」→ 編輯目前的部署 → 版本選「新版本」→「部署」（網址不變，不用改後端 Secrets）。

## 2026-12-14 追加：熱文仍是紫色（你目前貼的 rundown.gs 只有 video 那行）
`rdAddOne` 先用 `RD_STYLE`（預設紫色 #9900ff）上色，之後只有 `if (en.style === 'video')` 會改色，**沒有 hot／ad 分支**，所以熱文、業配會停在紫色。把 `rdAddOne` 裡這一行：

```js
  if (en.style === 'video') rdCell.setFontColor('#38761d').setFontWeight('bold');
```

整行換成（變數名稱就是 `rdAddOne` 裡的 `rdCell`、`en`）：

```js
  if (en.style === 'video') rdCell.setFontColor('#38761d').setFontWeight('bold');
  else if (en.style === 'hot') rdCell.setFontColor('#000000').setFontWeight('bold').setFontFamily('Arial');
  else if (en.style === 'ad') rdCell.setFontColor('#ff00ff').setFontWeight('bold').setFontFamily('Arial');
```

存檔後「部署」→「管理部署作業」→ 編輯 → 新版本 → 部署。注意：「排程發布改時間自動搬 RD」（`rdMove`）重寫稿子時不帶 style，搬過的熱文會回到紫色（待另行處理）。

## 2026-12-14 追加：熱文文章 ID 寫進備註
排程發布選「熱文」且網址有文章 ID 時，entry 多帶 `aid`（6～9 碼）。Apps Script 要把它寫進該格備註「熱文ID:4042359」（和 HHMM 時間碼備註各佔一行、不覆蓋）。
1. 整份重貼 `docs/rundown-gs/rdread.js`（新增 `rdrNoteAid`、`rdAidNoteText`、`rdWriteAidNote`；`rdDay` 回傳的列在有備註 ID 時多一個 `aid`）。
2. `rdAddOne` 裡 `var mark = rdTimeMark(...)` 那行**下面**加一行（必須在 `rdTimeMark` 之後，否則會被時間碼備註蓋掉）：

```js
  if (en.style === 'hot' && en.aid) rdWriteAidNote(sh, p.row, x, en.aid);
```

3. 重新部署新版本。沒貼之前：熱文照常寫入，只是沒有備註。網址沒有文章 ID 就不寫備註。

## 確認
- 用排程發布送一則（圖文或純文字）並勾「排入 RD」，到試算表看那一格是否置中。
- 用影片發布送一支測試影片並勾「排入 RD」，看那一格是否綠色粗體置中。

## 2026-12-08 追加：發文類型（熱文、業配）
- 排程發布在「排入 RD」的 SLUG 後方有「預設／熱文／業配」切換鈕，按一下換下一個類型。
- **熱文**：寫入 `熱文/SLUG`，不分圖文、不需要文章 ID；entry 帶 `style: 'hot'` → 黑色 #000000、粗體、Arial。
- **業配**：寫入 `業配/業配名稱`（SLUG 框填業配名稱），不分圖文、不需要文章 ID；entry 帶 `style: 'ad'` → 洋紅 #ff00ff、粗體、Arial。
- **預設**：不帶 style，照原本。
- 沒有貼上面的補丁之前：熱文、業配一樣寫得進去，只是不會變色。
