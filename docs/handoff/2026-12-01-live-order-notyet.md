# 即時狀態排序＋貼文還沒發布不報留言失敗＋系統通知分開
- 狀態：待使用者確認（未併入 main）　- 分支：claude/adoring-hopper-hisg0c　- 最後更新：2026-12-01
- 使用者原始需求：「外掛插件中的即時狀態如果有錯誤則需要優先跳在最上方，下面才是接著曾發布成功的貼文，並且超過五則的自動消除，失敗則顯示。」「修正目前如果貼文未發布又跳貼文未留言的錯誤訊息問題」；系統通知（讀不到貼文狀態）不該出現在「發送通知」、要撤回才消；多半發生在改排程時間。

## 已定案的決定
| 項目 | 決定 |
|---|---|
| 即時狀態清單順序 | 失敗 → 送出中／等待 → 成功；同類新的在上；「留言有問題」區移到最上方 |
| 成功筆數 | 只留最新 5 則，其餘自動移除；失敗一律保留（1 天） |
| 留言回 100-33（還沒發布的排程貼文） | 先讀 `/{page}/scheduled_posts`（每頁 50、最多 2 頁）找這則 |
| 找到、時間不同 | 計時器重設到新時間、次數歸零、不提醒（retimes 上限 20） |
| 找到、時間相同（延遲發布） | 每 10 秒再試，約 2 分鐘不算失敗；之後提醒「貼文尚未發布，發布後會補留言」（不寫留言失敗），每 60 秒查、最多約 20 分鐘；再沒發布標「貼文遲遲未發布」（列表校正可救回） |
| 清單裡沒有 | 再直接讀貼文：已發布→留言、已刪除→取消；讀不到→一般重試 |
| 清單也讀不到 | 照「時間相同」流程等待；等到 20 分鐘還沒好才發系統通知（讀取被拒時） |
| 系統通知 | 不出現在管理頁「發送通知」列表；收件人卡片標「系統」；同粉專之後留言成功自動撤掉未讀的系統通知 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `tools/fbpost/queue.js` | 成功超過 5 則自動移除最舊的（`OK_KEEP`） | ✅ |
| `tools/fbpost/bgq.js`、`index.html`、`fbpost.css` | 排序、留言有問題區移到上方 | ✅ |
| `server/fb/timer.js` | `notYet`→`findScheduled`／`followTime`／`waitPost`（NY_FAST 12×10 秒、NY_MAX 30）、`missing`、留言成功 `recallSystem` | ✅ |
| `server/core/msgs.js` | `skey` 欄、列表排除 SYSTEM、`recallSystem(key)` | ✅ |
| 前端提醒文字 | `util.js` `postWait`／`alertLine`、`shell/notices.js` | ✅ |
| 測試 | fb-timer、msgs、`test/fbpost-queue.test.js`、fbpost e2e「失敗排最上面」 | ✅ |

## 測試
`npm test`；相關 e2e（fbpost、sidepanel、admin、company）。

## 注意
不能直接推 main；後端需重新部署（正式＋測試）、外掛不升版號。

## 第二段（使用者 2026-12-01 追加，已確認「開始」，網頁版也套用）
- 送出後外掛側邊欄捲到最上方、聚焦文章網址
- 送出鈕 3 秒緩衝：主色由左往右填滿，左側「停止」可取消（示意圖 scratchpad send-mock）
- 即時狀態送出成功：綠底白字「✓ 送出成功」約 3 秒；有失敗時紅色優先（示意圖 live-mock）
- 失敗分清楚：按鈕「貼文失敗 N／留言失敗 N」；清單每列紅底「貼文」／黃底「留言」標籤；粉專行「貼文失敗（原因）」；貼文尚未發布黃底、不算失敗；網頁膠囊同樣分開
- 手機自動聚焦輸入框時不要縮放畫面（iOS 字小於 16px 會放大 → 觸控裝置輸入框字級 16px）

| 項目 | 狀態 |
|---|---|
| 3 秒緩衝＋停止 | ✅ |
| 送出後捲到頂、聚焦網址 | ✅ |
| 即時狀態送出成功綠色 | ✅ |
| 失敗分貼文／留言 | ✅ |
| 手機不縮放 | ✅ |

## 測試結果（第一段）
npm test 869／870（既有 sidepanel opens site）；fbpost e2e 4 項既有失敗與 base 相同；admin 49 全過。

## 第二段做法（已完成）
- `tools/fbpost/send.js`：`countdown()`（`window.__tbxSendDelay` 測試可設 0；Esc 也能停）、`toTop()`；`index.html` `#sendStop`；`fbpost.css` `.send.arming`／`.send-stop`／`.live.is-okflash`／`.fail-tag`（`?v=send-arm`）
- `tools/fbpost/live.js`：`okFlash()`、貼文失敗／留言失敗／等待發布分開；`bgq.js`：data-done 改累計、新完成觸發 okFlash、標籤、`貼文失敗（原因）`
- `ui/nozoom.js`：只在 iOS 給 viewport 加 maximum-scale=1（15 個頁面引用）
- 測試輔助 `presetDuty` 預設 `__tbxSendDelay=0`（sessionStorage `test.sendDelay` 時不覆蓋）
- 測試：npm test 869／870；fbpost＋compose＋sidepanel＋company e2e 只剩 4 項既有失敗
