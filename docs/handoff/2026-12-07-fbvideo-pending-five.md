# 影片發佈擱置五項
- 狀態：已完成、已併入 main　- 分支：claude/practical-gates-c7f079　- 最後更新：2026-12-07
- 使用者原始需求：恢復「2359 待排」並確認條件；Facebook 粉專與 Instagram 帳號各排一列；YouTube 片名依後台設定移除後綴（例「｜TVBS新聞 @TVBSNEWS01」）；橫式內文第一行放標題、接小編文、最後 hashtag；「送出紀錄」改成與「YouTube 影片」「發佈列表」並列的分頁。

## 已定案的決定

| 項目 | 決定 |
|---|---|
| 放待排 2359 | **2026-12-07 改為依影片長寬判斷**：讀到長寬時只看高＞寬（`Reels_` 檔名但橫向畫面不能選、沒前綴的直式畫面可選），讀不到長寬才退回類型。其餘程式仍在（`editor.js` MODES、`rules.js` `q2359At`、`server/fb/rundown.js` slot `q2359`、`docs/rundown-gs/rdslot.js`），本輪未改。條件照 11-24 交接：只限直式、23:49 之後停用並標示「已過 23:49」、臉書排今天 23:59、RD 用送出當下時間找最近時段 ±2 小時，`Shorts_` 檔名寫 `Shorts/`、其他 `Reels/`。橫式與 IG 不顯示。e2e 已驗證。 |
| 粉專分列 | 「發佈粉專」改兩列：Facebook 一列、Instagram 一列（沒有 IG 帳號時整列隱藏），寬度小於 560px 時標籤在上。 |
| YouTube 後綴 | 用管理頁「影片設定」的後綴（不分大小寫、空白差異不影響）去片名尾巴，YouTube 卡片與加入發佈列表的標題都套用。前綴不套用到 YouTube 片名。管理頁需自行把「｜TVBS新聞 @TVBSNEWS01」加進後綴。 |
| 橫式內文 | `【標題】`／小編文（預設空行）／hashtag／授權。Reels 維持小編文／`【標題】`／hashtag。切換類型（含讀到影片尺寸後自動改判）會把小編文搬到另一側。橫式沒寫小編文時送出不留空行。標題仍用 `【】` 包住以便定位（推論使用者要的是位置調整，若要去掉括號再改）。 |
| 送出紀錄 | 改為第三個分頁，移除「送出紀錄」按鈕與「返回發佈列表」。進分頁才讀取；底部送出列只在發佈列表顯示。 |

## 做法（改哪裡）
| 檔案 | 內容 |
|---|---|
| `tools/fbvideo/rules.js` | `stripAffixes`、`titleFromSource`；內文函式加 `layout` 參數；`relayout`、`stripEmptyLead` |
| `tools/fbvideo/editor.js` | 依類型決定排法並在切換時搬動；IG 帳號放進 `.pg-list-ig` |
| `tools/fbvideo/app.js`、`company-yt.js` | YouTube 片名去後綴；分頁改三個 |
| `tools/fbvideo/index.html`、`fbvideo.css`、`company-yt.css` | 分列與分頁版面 |
| `shell/catalog.json` | `node build.js` 重新產生 |

## 測試
- `node --test test/fbvideo-rules.test.js` 10 項通過（新增後綴、橫式排法、切換類型）。
- `test/e2e/fbvideo.e2e.js` 34 項通過（新增橫式內文／分列、公司影片後綴、送出紀錄分頁、2359 依長寬判斷）。390px 三個分頁不超出畫面。
- `npm test` 1021 通過，3 項失敗與 main 相同（noindex、管理頁 IG 快取、sidepanel opens site）。`node build.js --check` 通過。
- 未實測真實 Meta／YouTube。純網站前端，Worker 與外掛不需更新。

## 下一步
- [x] 併入 main（同 commit 更新 PROJECT_STATUS.md）
- [ ] 發布網站後實際用公司 YouTube 與本機影片確認
- [ ] 管理頁「影片設定」後綴加入「｜TVBS新聞 @TVBSNEWS01」
