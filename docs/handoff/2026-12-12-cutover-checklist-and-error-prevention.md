# 切換清單與錯誤預防唯讀檢查（2026-12-12）

用途：把使用者從舊站（GitHub Pages＋`toolbox-api`）切到新站（`https://toolbox-site.19jpz-3.workers.dev`）前後要做的事，以及依第二份參考文件做的後端唯讀檢查結果。**本檔沒有改任何程式。** 密鑰、權杖、員工個資一律不寫進本檔。

## 一、切換前狀態（2026-12-11 實測）

| 項目 | 狀態 |
|---|---|
| 新站部署、`/api`、安全標頭、`/server/wrangler.toml` 404 | 通過 |
| `/_v/*` 長快取（`immutable`） | 真實 Cloudflare 通過 |
| 管理頁登入、FB 權杖（新）、GA4 授權與 PV 跑馬、公司素材 | 通過 |
| 授權名單（`staff_groups`、`staff`、`fb_audit`、`staff_msgs`、`staff_msg_to`） | 已複製，兩邊筆數一致 |
| `fb_settings` 的 `admin_levels`、`self_reg` | 未複製，需在新站管理頁手動設定 |
| 舊後端排程貼文 | 唯讀查詢：34 則待發布，最晚 12/12 08:50（台灣）；無 1 天以後的；`fb_notices` 無未處理失敗 |

## 二、切換清單（照順序）

| # | 步驟 | 誰 | 回復方式 |
|---|---|---|---|
| 1 | 通知小編：舊站先送完背景佇列（存在各人瀏覽器，換網域看不到），切換前不排跨日新排程 | 使用者 | — |
| 2 | 再查舊後端排程是否清空：`fb_sends` 中 `status='ok' AND scheduled=1 AND at > 現在` 為 0，且 `fb_notices` 無未處理 | Claude（唯讀）或使用者 | — |
| 3 | 備份舊站 D1：先 `wrangler d1 time-travel info toolbox` 記錄時間點；完整匯出（`d1 export`）在舊站無人使用時做，檔案放專案資料夾外 | 使用者 | 匯出檔還原 |
| 4 | 在新站管理頁手動設定「層級權限」「自行註冊」，並與舊站對照 | 使用者 | 改回 |
| 5 | 確認新站「權杖組別」「臉書連線」每一組都已填（舊站有幾組，新站就要有幾組） | 使用者 | — |
| 6 | 預覽網址 Cloudflare Access（只開 Preview URLs，不要連 `workers.dev` 正式網址） | 使用者 | 關閉 Access |
| 7 | 重做一次授權名單差異同步（匯出後舊站新增的員工與通知），做法同第一次 | 使用者 | — |
| 8 | **兩個後端同時只留一個寫 Rundown**：新站設 `RUNDOWN_URL`／`RUNDOWN_TOKEN` 的同時，舊站要拿掉或停用 | 使用者 | 改回舊站 |
| 9 | 改 Meta／Threads／Google 回呼網址（見下表） | 使用者 | 改回舊網址 |
| 10 | 通知使用者改用新網址；舊站保留一段時間唯讀觀察 | 使用者 | — |
| 11 | 穩定後才開新站的「留言巡檢」「背景巡檢」，且舊站同時關掉，避免兩邊處理同一批粉專留言 | 使用者 | 關閉 |
| 12 | 外掛 3.90（支援新網域，分支 `worktree-agent-aee4286e99fc5b169`，commit `1bbe4e6`）：併入後使用者更新時 Chrome 會要求重新授權 host 權限，等新站正式取代後再併 | 使用者決定 | 不併入即不影響 |
| 13 | 最後才刪測試後端（Worker `toolbox-api-dev`、D1 `toolbox-dev`、KV `toolbox-cache-dev`、R2 `toolbox-files-dev`，要分別刪，不可回復）；刪前確認「第二份權杖」不在測試 D1 | 使用者 | 無 |

### 回呼網址（步驟 9）

| 服務 | 新網址 |
|---|---|
| Meta Webhook | `https://toolbox-site.19jpz-3.workers.dev/api/fbhook` |
| Threads 回呼／解除安裝／刪除 | `…/api/threads/callback`、`…/api/threads/uninstall`、`…/api/threads/delete` |
| Meta 隱私權政策、資料刪除說明 | `…/privacy/`、`…/data-deletion/` |
| Google GA4 OAuth 回呼 | `…/api/ga4/callback`（已加到 OAuth 用戶端） |

各平台欄位名稱與格式以官方畫面為準，未逐項核對官方文件。Webhook 一旦改網址，臉書事件就轉到新站，等同切換。

### 切換時的已知影響

- 排程貼文本身存在臉書端，到點照發，不受切換影響。
- 「發布後補第一則留言」的計時器是舊後端的 Durable Object，只要舊後端與舊權杖有效就照補。切換後在新站對舊站排的貼文改時間／取消／刪除，新站沒有那些貼文的計時器，舊計時器不會被通知（推論，未實測）。
- 背景佇列、本地送出紀錄在瀏覽器 IndexedDB，依網域分開，新站看不到舊站的。
- 所有人要重新登入一次（`SESSION_SECRET` 不同）；密碼是 PBKDF2 加鹽雜湊，可沿用。

## 三、錯誤預防唯讀檢查（後端，依程式讀碼；未實測臉書）

| # | 項目 | 結論 | 證據 | 建議 |
|---|---|---|---|---|
| 10 | 發文後回讀驗證 | **部分有**：排程貼文由計時器回讀（`checkMissingPost` 用排程清單與 `GET /{id}?fields=is_published,scheduled_publish_time`）；留言有「確認是否已留」步驟。**立即發布沒有回讀**（刻意：計時器收到 `published:true` 就跳過，因為讀取權限可能被擋）。另 `publishOne` 的 `return String(d.id)` 沒檢查 `d.id` 存在，臉書若回 200 但沒有 id 會得到字串 `"undefined"` 當 postId（機率低，推論） | `server/fb/post.js`、`server/fb/timer.js` | 小修：`d.id` 不存在時丟 `uncertain` 的 GraphError。立即發布是否加回讀，取決於讀取權限，先不動 |
| 11 | 重試策略 | **後端 Graph 呼叫本身不自動重試**（`graph.js` 沒有重試）。重試只在：留言計時器（間隔 30／30／60／240 秒，最多 5 次，且先做「確認是否已留」避免重複）、前端 `fbvideo` 分段上傳與 `ig.js withRetry`。發文的結果不明走 `fb_sends`：`INSERT … ON CONFLICT … WHERE status='failed' OR (retry 且 unknown／過期 pending)`，同一則同粉專只會真正送一次 | `server/fb/graph.js`、`server/fb/sends.js`、`server/fb/timer.js` | 設計正確，不需改 |
| 12 | 統一錯誤分類 | 後端有一套：`GraphError(code, status, subcode, uncertain, raw)`、`isRateLimit`、`isTokenError`、`errzh.js` 中文化；`uncertain` 條件為 5xx、讀不到內容、碼 1／2。照片上傳步驟刻意設 `uncertain=false`（未發布的圖重送安全）。前端 #8 的 `kind` 與後端 `unknown` 旗標語意一致，`send.js` 以 `isUnknownState` 與伺服器的 `r.unknown` 併用 | 同上＋`sdk/api.js` | 不需改；之後若加遙測端點，再把 `kind` 與 GraphError code 對起來 |
| 13 | 背景佇列過期不補發 | **有缺口（推論）**：佇列在瀏覽器 IndexedDB；`init()` 只清「失敗超過 1 天」的，`wait` 的不會因時間過期而作廢，重開頁面由使用者選「繼續／先不送」。**排程**貼文時間已過的會被後端 `timeOk`（`at ≥ now + MIN_LEAD`）擋成 `fb_bad_time`，安全；**立即發布**的 `wait` 項目若放了好幾天再按「繼續」，會在當下立刻發出舊內容 | `tools/fbpost/queue.js`、`server/fb/post.js` | 建議：`wait` 項目存活超過一個門檻（例如 12 小時）時，重開頁面自動轉成失敗並提示重新編輯。需提案後再做，屬前端行為改動 |

## 四、未驗證項目

- 沒有對真實臉書驗證任何發文／補留言行為。
- #13 的「重開頁面使用者選繼續」流程只讀 `queue.js`，沒有跑 UI 實測。
- 無法查 Durable Object 內部的計時器數量；上面的 34 是排程貼文數，不是計時器數。

## 五、公司接上用：Threads／Instagram 連線設定對照（2026-12-12）

> 秘密（App 密鑰、權杖）只貼到新站管理頁欄位，不貼到對話、不進 repo。App ID、config_id 不是秘密，但本檔也不寫實際數字。

### 重要發現：IG 只剩「統一登入」
使用者的 Meta App 在 Instagram 頁只有「API setup with Unified login」與「含有 Facebook 登入的 API 設定」，並顯示「含有 Instagram 登入的 API 設定不適用於較新的應用程式」。原本 `server/fb/iglogin.js` 走的是 Instagram Login（`instagram.com/oauth/authorize`＋Instagram App ID／商家登入設定），這個 App 沒有那一組，所以**已補上統一登入模式**（Meta 文件 `instagram-platform/instagram-api-with-unified-login/get-started`，2026-12-12 核對）：登入網址 `facebook.com/dialog/oauth` 帶 `config_id`；code 以 Meta App ID／密鑰在 `graph.facebook.com/v27.0/oauth/access_token` 換 Business Integration System User 權杖；`/me/assigned_instagram_accounts` 取客戶分享的 IG 帳號（一支權杖共用，帳號標 `via=unified`）。**未對真實 Meta 驗證**。統一登入權杖不用 `ig_refresh_token` 續期，到期方式看 Meta 設定頁預覽，每日續期已略過這類帳號。
另修一個 `/api` 前綴漏洞：Instagram 回呼網址原本是 `…/ig-login/callback`，在新站（API 在 `/api` 底下）會落到靜態網站而 404，已改為 `…/api/ig-login/callback`（`callbackUrl` 改用 `selfBase`）。**Meta 後台「重新導向網址」要改註冊成帶 `/api` 的新網址。**

### Threads（Meta「存取 Threads API → 設定」）
| Meta 欄位 | 要填／確認 | 新站管理頁（進階設定 → Threads 連線） |
|---|---|---|
| 重新導向回呼網址 | 保留舊後端、測試後端，新增 `https://toolbox-site.19jpz-3.workers.dev/api/threads/callback` | 卡片顯示的「回呼網址」要與此逐字一致 |
| 解除安裝回呼網址 | `…/api/threads/uninstall`（單一欄位，換成新站後舊站收不到） | 卡片顯示 |
| 刪除回呼網址 | `…/api/threads/delete`（同上） | 卡片顯示 |
| Threads 應用程式編號／密鑰 | 抄 Meta 頁上的值 | 填 App ID 與密鑰 → 儲存 |
| 測試人員／用戶權杖產生器 | 每個要連結的 Threads 帳號都要是測試人員且已接受邀請 | 按「連結 Threads」，**每個帳號各登入一次**（登入視窗要換成該帳號），完成後按「重新讀取帳號」 |

### Instagram（Meta「API setup with Unified login」）
| Meta 步驟 | 要做 | 新站管理頁（進階設定 → Instagram 登入連線） |
|---|---|---|
| 1. 設定應用程式（configuration） | 選已有的設定（Instagram 登入相容）；「重新導向網址」註冊 `https://toolbox-site.19jpz-3.workers.dev/api/ig-login/callback` 並儲存；到設定預覽確認「存取權杖類型與到期」 | 「設定編號」填該設定的配置編號（config_id）；App ID／密鑰留空＝沿用「臉書連線」存的主 App，儲存 |
| 2. 產生存取權杖 | 要連結的 IG 都已在列表（已接受 Instagram 測試人員邀請）；**這裡產生的測試權杖不要貼進任何地方** | 按「連結 Instagram」→ 登入視窗選企業組合與要分享的 IG 帳號 → 完成後按「重新讀取帳號」，列表應出現「（統一登入）」 |
| 3. 設定 Webhooks | 目前留空即可；本專案影片發布第 1 階段不用 IG Webhook | — |
| Step 8 App Review | 開發模式、帳號為 App 的測試人員時不需要；要連結非測試人員才需要 Advanced Access | — |

### 值班試算表換手（成對、同一時間）
舊站管理頁把值班試算表設成「不寫試算表」（空字串）後，立刻在新站設定同一份試算表網址；否則每 4 分鐘兩邊各寫一列。換手前新站不要設定。
