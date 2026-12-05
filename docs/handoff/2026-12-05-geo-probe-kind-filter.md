# 影片限台灣探測＋列表類型篩選
- 狀態：已完成（已併入 main）　- 分支：claude/jolly-albattani-3qv84k　- 最後更新：2026-12-05
- 使用者原始需求：「確認鎖台灣能夠加到已發佈的影片或已排程的影片嗎? 可以的話，已排程/已發布幫我加上這功能，並讓列表可以選擇列出的貼文類型(文字/圖片/影片等)」→ 選 A（先探測）、Reels 分開

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 事後限台灣 | Meta 文件沒寫（Video 參考頁無更新段、Reels 指南無地區參數；只有 LiveVideo 可 POST targeting）→ 先做系統管理者專用探測 | 使用者選 A |
| 類型 | 全部／文字／相片／影片／Reels，本機篩選不重查 | 使用者選分開 |
| Reels 判斷（推論） | attachments.type 含 reel → permalink 含 /reel/ → D1 fb_video_jobs(video_id, kind=reel) → 其餘影片 | 文件未寫 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/manage.js` | KIND_FIELD 加 target{id}；kindOf 回 reel；項目帶 videoId | ✅ |
| `server/fb/geoprobe.js`（新） | `POST /fb/video/geo-probe {page,postId}`：讀 targeting→POST targeting TW→再讀；只限系統管理者；操作紀錄 geo_probe | ✅ |
| `tools/fbpost/index.html`／`manage.js`／`fbpost.css` | 類型下拉（各分頁 localStorage）、Reels 標籤、探測按鈕（系統管理者、影片／Reels 列、確認框、結果框） | ✅ |
| 測試 | 單元 kindOf／探測路由；e2e 類型篩選、探測按鈕可見性 | ✅ |

## 下一步
- [x] 後端 kindOf＋videoId（`refineReels` 一次查 D1）
- [x] 探測路由（`server/fb/geoprobe.js`，`registerGeoProbe(route, readJsonBody)`）
- [x] 前端篩選＋探測按鈕（`manage.setAdmin`；側邊欄不顯示探測、控制列分兩行）
- [x] 測試
- [x] 獨立審查（通過；Minor 側邊欄篩選後載入更多已修：`e.vis`）
- [ ] 使用者部署後端實測（探測結果截圖、VPN 確認、Reels 標記是否正確）

## 注意事項
- 探測若生效，目前不知如何解除 → 確認框提醒只用測試粉專。
- 後端需重新部署（正式＋測試），外掛不升版號。

## 測試結果
- `test/server/fb-manage.test.js` 18／18（新增 Reels 判斷、探測成功／臉書拒絕／非系統管理者 403）
- fbpost e2e（側邊欄｜列表｜探測）25：3 項既有失敗（側邊欄網址位置、新增發文按鈕位置、不分步），main 同樣失敗
- `npm test` 977／979：2 項既有（ig.test 管理頁粉專列表、sidepanel opens site）
