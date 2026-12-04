# 趨勢＋留言管理改排程巡檢 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一支每 4 分鐘的 cron 採樣各粉專貼文（趨勢「臉書即時飆升」）並巡留言（留言管理規則 1／2），另接 GA4（趨勢「總站流量」），讓小編看出哪則新聞正在衝、哪些粉專還沒發、一鍵同步發文。

**Architecture:** 純函式 `server/fb/trendcalc.js`（網址、速度、標籤、挑篇）＋引擎 `server/fb/sweep.js`（cron 主流程、快照存 D1、預算）＋`server/core/ga4.js`（OAuth 與報表）＋`server/fb/trends.js`（唯讀 API）＋`guard.js` 加巡留言；前端 `tools/fbreports/trends.js` 新分頁、管理頁新卡片。

**Tech Stack:** Cloudflare Workers（免費版）、D1、KV、Meta Graph v27.0、GA4 Data API v1beta、原生 JS、`node --test`、Playwright e2e。

**Spec:** `docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md`（先讀 §0、§3、§11）

## Global Constraints

- 介面不用表情符號；「同步發文」；巡哪些貼文＝「規則 1（新文）／規則 2（爆文）」；原判斷規則顯示改「條件 1（標註名稱）／條件 2（引導詞）」，資料欄位 `r1`／`r2` 不改。
- 每輪對外呼叫（Graph＋D1＋KV＋GA4）合計 ≤ **45**；快照每粉專每輪寫 **1** 列；排程不寫 KV。
- 貼文清單只用 `/published_posts`；不碰 `scheduled_posts`。
- 每打一個粉專前 `usageBusy(env, page)`；`usageBusy(env)` 非空整輪跳過。
- cron：`"*/4 * * * *"` 加在 `server/wrangler.toml` 正式與 `[env.dev]`，保留 `"17 19 * * *"`。
- 新表、新欄位自動建立（`ensureOnce`），不用手動 SQL；外掛不升版號。
- 產生檔不要手改；改 `tool.json` 後跑 `node build.js`。
- 繁體中文台灣用語；commit 結尾兩行 `Co-Authored-By`／`Claude-Session`（見 CLAUDE.md）。

**執行順序：** Task 1 → 2 → 6 → 3 → 檢查點（使用者部署量測）→ 4 → 5 → 7 → 8 → 9。

## Review Focus

1. **剛開巡檢（沒有上一份快照）**：所有貼文標「計算中」、不標飆升、不判爆文（互動門檻除外）→ Task 1 測試 `label 只有一次採樣回 calc`。
2. **粉專被移出使用中組別或改不顯示**：該粉專不採樣、快照 24 小時後修剪，API 不回該粉專 → Task 4 測試 `trends/fb 只回顯示中粉專`。
3. **預算用完**：本輪剩下的貼文不讀留言、`state.overflow` 記篇數，下輪優先 → Task 5 測試 `預算 45 用完不再呼叫 Graph`。
4. **GA4 refresh token 失效（invalid_grant）**：API 回 `ga4_relink`、管理頁紅字、不無限重試 → Task 3 測試 `invalid_grant 標記需要重新連結`。
5. **同一則新聞網址帶不同 utm／`l.facebook.com` 轉址**：視為同一文章 → Task 1 測試 `articleId 去 utm 與解轉址`。

---

### Task 1: 純函式 `server/fb/trendcalc.js`

**Files:**
- Create: `server/fb/trendcalc.js`
- Test: `test/server/trendcalc.test.js`

**Interfaces:**
- Produces:
  - `TREND_DEFAULTS = { on:false, surgeX:3, riseX:1.5, minView:50, minEng:3, minAgeMin:8 }`
  - `unwrapFb(url: string): string`（`l.facebook.com/l.php?u=` → u；其他原樣）
  - `articleId(url: string): string`（`news.tvbs.com.tw/<分類>/<數字>` → 數字；其他 https 網址 → 小寫 host＋path 去結尾斜線、去 utm；不是網址 → `''`）
  - `engOf(p: GraphPost): number`（reactions.summary.total_count＋comments.summary.total_count＋shares.count，缺＝0）
  - `mergeSnap(prev: Post[], list: GraphPost[], ins: Map<string,{views:number|null,clicks:number|null}>, now: number): Post[]`：Post 欄位照 spec §4.3（`id, created(ms), title(≤40), url, type, pic, hist, eng, views, clicks, ccount, at, vat, prevEng, prevViews, prevAt, espeed, vspeed, speed, prevSpeed, basis, linkTry, gc, gcCount, viral`）。`created` 超過 24 小時修剪；新貼文 `prevAt=null`；`vspeed` 只有前後兩次都有 views>0 才算；`speed = vspeed ?? espeed`；`basis = vspeed!=null?'view':'eng'`；`hist` 追加 speed 保留最後 6 個。保留 prev 的 `url, linkTry, gc, gcCount, viral`。
  - `baseOf(posts: Post[], now: number): { view:number, eng:number }`（發文 0～2 小時貼文的 vspeed／espeed 中位數，沒有＝0）
  - `label(p: Post, base, cfg, hotIds: Set<string>, now): 'surge'|'rise'|'hot'|'calc'|''`
  - `pickInsightIds(posts: Post[], now: number, max=10): string[]`（3 小時內依新到舊全取，再補 `vat` 最舊的 3～24 小時貼文）
  - `isViral(p: Post, g: GuardPoll, isMain: boolean, labelOf: string): boolean`（瀏覽 ≥ viewMain／viewOther，或 eng ≥ engMain／engOther，或 labelOf==='surge'）
  - `class Budget { constructor(limit=45); take(n=1): boolean; get used(): number }`

- [ ] **Step 1: 寫失敗測試** `test/server/trendcalc.test.js`：
  - `articleId('https://news.tvbs.com.tw/politics/4046330?utm_source=fb')==='4046330'`；`articleId('https://l.facebook.com/l.php?u=https%3A%2F%2Fnews.tvbs.com.tw%2Fworld%2F4053093%3Futm_medium%3Dx')==='4053093'`；`articleId('https://supertaste.tvbs.com.tw/food/123/')==='supertaste.tvbs.com.tw/food/123'`；`articleId('abc')===''`
  - `mergeSnap` 第一次：`speed===null`、`label(...)==='calc'`；第二次 4 分鐘後 eng 100→340：`espeed===60`、`basis==='eng'`；兩次 views 1000→3000：`vspeed===500`、`basis==='view'`；`hist` 最多 6
  - `label`：base.eng=10、speed=40、age 20 分 → `'surge'`；speed=16 且 >prevSpeed → `'rise'`；age 5 分 → 不是 surge
  - 25 小時前貼文被修剪；`pickInsightIds` 3 小時內 12 篇時只回 10 篇最新的
  - `Budget(2)`：take,take→true，第三次 false
- [ ] **Step 2:** `node --test test/server/trendcalc.test.js` → FAIL（模組不存在）
- [ ] **Step 3:** 實作上述介面
- [ ] **Step 4:** 同指令 → PASS
- [ ] **Step 5:** commit `趨勢：純函式（網址、速度、標籤、挑篇、預算）`

### Task 2: 巡檢引擎 `server/fb/sweep.js`＋cron（含關卡 F 量測）

**Files:**
- Create: `server/fb/sweep.js`
- Modify: `server/index.js`（`scheduled()` 依 `event.cron` 分流）、`server/wrangler.toml`（兩處 crons）
- Test: `test/server/fb-sweep.test.js`（用 `test/helpers/fake-env.js`、`fake-fb.js`）

**Interfaces:**
- Consumes: Task 1 全部；`listPages(env,{withToken:true})`、`usageBusy`、`noteUsage`、`graph`、`linkFromTimer`／`linkFromComments`（`source.js`，若未匯出就在此 task 匯出）
- Produces:
  - `SWEEP_CRON = '*/4 * * * *'`
  - `readTrendCfg(env): Promise<typeof TREND_DEFAULTS>`、`saveTrendCfg(env, cfg)`（`fb_settings` k=`trend`）
  - `readSnaps(env): Promise<Map<string, Post[]>>`（表 `fb_trend_snap(page TEXT PRIMARY KEY, at INTEGER, v TEXT)`）
  - `readSweepState(env): Promise<{at, ms, skipped, calls, pages, overflow, viewLag:number[], error}>`（`fb_settings` k=`sweep_state`；`viewLag`＝最近 30 篇「發文到瀏覽第一次 >0」的分鐘數）
  - `sweep(env, now, { force=false, guardHook=null }): Promise<state>`：`guardHook(ctx)` 由 Task 5 掛上（`ctx={ snaps, budget, now, pageTokens }`）
- 流程照 spec §4.2；`trend.on` 為 false 且 guard mode off → 只讀設定就回；距上一輪 <2 分鐘且非 force → 跳過。

- [ ] **Step 1: 寫失敗測試**：
  - 兩粉專、各 3 篇：一輪後 `fb_trend_snap` 2 列、Graph 呼叫 = 清單 2＋ids 2＋網址查詢 ≤4
  - `trend.on=false` 且 guard off → 0 次 Graph
  - `usageBusy` 回 'throttle' → `state.skipped='throttle'`、0 次 Graph
  - 第二輪（now+4 分）有 speed；貼文 views 從 0 變 >0 → `viewLag` 多一筆
  - `l.facebook.com` 連結解出文章 ID；查不到網址 `linkTry` 遞增到 3 後不再查
  - `scheduled({cron:'*/4 * * * *'})` 呼叫 sweep、`'17 19 * * *'` 仍跑清理
- [ ] **Step 2:** `node --test test/server/fb-sweep.test.js` → FAIL
- [ ] **Step 3:** 實作；wrangler.toml 兩處 `crons = ["17 19 * * *", "*/4 * * * *"]`
- [ ] **Step 4:** 測試 PASS＋`npm test`（只看新增失敗）
- [ ] **Step 5:** commit `趨勢：每 4 分鐘巡檢引擎與快照`

### Task 3: GA4 連線 `server/core/ga4.js`＋管理頁卡片（關卡 G）

**Files:**
- Create: `server/core/ga4.js`
- Modify: `server/index.js`（模組加 `handleGa4Callback`、`adminExtras` 加 `adminGa4`）、`server/core/levels.js`（CARDS 加 `{ key:'ga4conn', name:'GA4 連線', sensitive:true }`）、`server/core/adminperm.js`（`[/^\/admin\/ga4\/(conn|app|auth|disconnect)$/, 'ga4conn']`）、`server/core/http.js`（MESSAGES 加 `ga4_off: 'GA4 還沒連結。'`、`ga4_relink: 'GA4 授權已失效，請到管理頁重新連結。'`、`ga4_error: 'GA4 回應錯誤。'`）、`admin/index.html`＋`admin/admin.js`（進階設定新子分頁「GA4 連線」，加進 `SUBS`）
- Test: `test/server/ga4.test.js`、`test/e2e/admin.e2e.js`（新增 1 項）

**Interfaces:**
- Produces:
  - `GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly openid email'`
  - `readGa4(env): Promise<{ clientId, hasSecret, property, email, linkedAt, lastOk, error } | null>`（D1 `fb_settings` k=`ga4`；secret／refresh 用 `tokenstore.js` `encryptToken`／`decryptToken`）
  - `accessToken(env): Promise<string>`（記憶體快取到期前 5 分鐘換；`invalid_grant` → 存 `error:'relink'` 並丟 `Ga4Error('ga4_relink')`）
  - `ga4Run(env, kind: 'realtime'|'report', body: object): Promise<object>`（POST `https://analyticsdata.googleapis.com/v1beta/properties/{property}:runRealtimeReport|runReport`）
  - 路由：`GET /admin/ga4/conn`（狀態＋回呼網址）、`POST /admin/ga4/app`（clientId、secret、property 純數字）、`GET /admin/ga4/auth`（回授權網址，state HMAC 10 分鐘，同 `threads.js` `makeState`／`checkState` 做法、label `ga4-state`）、`POST /admin/ga4/disconnect`、公開 `GET /ga4/callback`（換 token、讀 id_token 的 email、成功後試打一次 realtime 回「連結成功＋現在活躍使用者 N」頁）
  - 授權網址參數：`access_type=offline`、`prompt=consent`、`include_granted_scopes=true`
- 管理頁卡片：OAuth 用戶端 ID／密鑰、GA4 資源 ID、回呼網址（可複製）、「連結 Google 帳號」、狀態（帳號信箱、上次成功、需要重新連結紅字）、中斷連結；卡片說明寫 spec §2 的 1→2→3 與「測試模式每 7 天要重新連結」。

- [ ] **Step 1: 寫失敗測試**：存 app 後 `readGa4` 不回 secret；`/admin/ga4/auth` 的 state 驗得過、竄改驗不過；callback 換 token（fake fetch）存加密 refresh；`accessToken` 第二次不再打 token 端點；token 端點回 `{error:'invalid_grant'}` → `readGa4().error==='relink'`、丟 `ga4_relink`；非系統管理者打 `/admin/ga4/conn` → 403
- [ ] **Step 2:** `node --test test/server/ga4.test.js` → FAIL
- [ ] **Step 3:** 實作後端與管理頁卡片
- [ ] **Step 4:** 單元 PASS；`npx playwright` 不用裝，跑 `node --test test/e2e/admin.e2e.js` → PASS（新增「進階設定 GA4 連線卡片顯示回呼網址」）
- [ ] **Step 5:** commit `GA4：OAuth 連線與管理頁卡片`

### 檢查點（Task 3 後）：使用者部署測關卡 F、G
- [ ] 更新交接檔＋推開發分支；請使用者：部署正式＋測試後端（本機 wrangler.toml 加 cron）→ 管理頁「趨勢設定」打開採樣 → 2 小時後看卡片上的「瀏覽入帳延遲」回報；GA4 依 spec §7 建 OAuth 用戶端並在「GA4 連線」連結。
- [ ] 依結果：viewLag ≤12 分 → `TREND_DEFAULTS` 加 `viewOnly:true` 路徑（speed 只用 vspeed）；GA4 失敗 → Task 4 的 site 路由與 Task 7 總站流量子分頁改成顯示「GA4 未連結」並繼續其他 task。

> **執行順序：Task 1 → 2 → 6 → 3 → 檢查點 → 4 → 5 → 7 → 8 → 9**（Task 6 的「趨勢設定」開關要在檢查點前完成，使用者才能打開採樣量測）。

### Task 4: 趨勢 API `server/fb/trends.js`

**Files:**
- Create: `server/fb/trends.js`
- Modify: `server/fb/index.js`（`registerTrends(route)`，權限 `'report'`）
- Test: `test/server/fb-trends.test.js`

**Interfaces:**
- Consumes: `readSnaps`、`readSweepState`、`readTrendCfg`（Task 2）、`label`、`baseOf`（Task 1）、`ga4Run`（Task 3）
- Produces:
  - `GET /fb/trends/fb` → `{ at, items:[{ id, page, pageName, title, pic, type, created, views, eng, clicks, speed, basis, hist, acc, label, url, posted:[pageId], todo:[pageId] }], counts:{all,surge,rise,hot}, state:{at, skipped} }`；`acc = prevSpeed>0 ? speed/prevSpeed（1 位小數）: null`；`todo`＝顯示中粉專 − posted；只含顯示中粉專的貼文；排序 surge→rise→hot→calc→其他、同級 speed 由大到小；最多 60 筆。
  - `GET /fb/trends/site?view=realtime` → `{ view, at, kpi:{ active, prevWeek, fbShare }, series:[{min, active}], top:[{ title, active, delta }] }`（KV `ga4:rt` 60 秒）
  - `GET /fb/trends/site?view=today` → `{ view, at, hours:[{h, views, base}], top:[{ title, path, id, views, fb, posted, todo }] }`（KV `ga4:today` 300 秒；`id`＝`articleId(path)`；`fb`＝`sessionSource` 含 `facebook` 的瀏覽）
  - GA4 沒連結 → `fail('ga4_off')`；relink → `fail('ga4_relink')`
- [ ] **Step 1: 寫失敗測試**：快照兩粉專同一文章 ID → posted 兩個、todo 其餘；不顯示的粉專貼文不回；沒有 report 權限 403；site realtime 第二次在 60 秒內不打 GA4（fake fetch 計數）；GA4 沒連結回 `ga4_off`
- [ ] **Step 2:** FAIL
- [ ] **Step 3:** 實作（GA4 請求 body：realtime 兩個 `runRealtimeReport`——`dimensions:[minutesAgo]` metrics `activeUsers`、`dimensions:[unifiedScreenName]` limit 20；today 兩個 `runReport`——`dateHour` 今天與 7 天前同日、`pagePath,pageTitle` 加 `sessionSource` 篩 facebook 另一個請求）
- [ ] **Step 4:** PASS
- [ ] **Step 5:** commit `趨勢：唯讀 API（臉書飆升、總站流量）`

### Task 5: 留言管理改巡檢（`guard.js`）

**Files:**
- Modify: `server/fb/guard.js`（新增 `GUARD_POLL` 預設與 `sweepComments`、`readGuard` 補欄位、`adminGuard` 存新欄位＋`POST /admin/fb/guard/run` 立即巡檢）、`server/fb/webhook.js`（拿掉 `guardEvent` 呼叫）、`server/fb/sweep.js`（掛 `guardHook`）、`server/core/adminperm.js`（guard regex 加 `|\/run`）、`admin/index.html`＋`admin/admin.js`（留言管理卡片：規則 1／2 參數欄位、主粉下拉、每輪隱藏上限、「上次巡檢」一行、「立即巡檢一次」；`gdR1`／`gdR2` 標籤與 `GD_RULE`、紀錄表欄名改「條件」）、`privacy/index.html`
- Test: `test/server/fb-guard.test.js`（改 Webhook 相關測試為巡檢）、`test/e2e/admin.e2e.js`

**Interfaces:**
- Consumes: Task 1 `isViral`、`Budget`；Task 2 `guardHook` ctx
- Produces:
  - `GUARD_POLL = { fresh:60, viewMain:30000, viewOther:10000, engMain:2000, engOther:500, mainPage:'', viralHours:8, hidePerRun:20 }`（存在 guard 設定 `poll` 欄位，範圍檢查：fresh 15～180、viralHours 1～24、hidePerRun 1～50）
  - `sweepComments(env, ctx): Promise<{ posts, read, matched, hidden, observed, overflow }>`：只巡 `cfg.pages`；規則 1（age ≤ fresh 分）優先、依「ccount − gcCount」大到小；規則 2 依同順序；`ccount===gcCount` 不讀；每篇 `GET /{post}/comments?filter=stream&order=reverse_chronological&limit=50&fields=id,created_time,message,message_tags,from,is_hidden,permalink_url`，讀到 `created_time ≤ gc` 停；整頁都比 gc 新且預算夠再翻 1 頁，否則 `overflow++`；每則 `judge`；隱藏沿用現有 `handleChange` 後半（抽成共用函式 `applyHit(env,cfg,page,cm,post,prev)`）；用守門組別的粉專權杖（`guardTokens`）；更新快照 `gc`、`gcCount`、`viral.since`（列入超過 viralHours 移出）
- [ ] **Step 1: 寫失敗測試**：新文命中條件 1 在 hide 模式被隱藏、log 有一列；`ccount` 沒變不呼叫；隱藏過／豁免的留言不再處理；每輪隱藏上限 20 後其餘記 observe；預算用完 `overflow>0`、Graph 呼叫不超過 45；Webhook 收到留言事件不再呼叫 Graph；`POST /admin/fb/guard/run` 觸發一輪
- [ ] **Step 2:** FAIL
- [ ] **Step 3:** 實作＋管理頁文字
- [ ] **Step 4:** `node --test test/server/fb-guard.test.js test/server/fb-webhook.test.js` PASS；admin e2e PASS
- [ ] **Step 5:** commit `留言管理：改排程巡檢（規則 1 新文、規則 2 爆文），判斷規則改名條件`

### Task 6: 趨勢設定卡片、儀表板、權限搬移

**Files:**
- Modify: `server/core/levels.js`（CARDS 加 `{ key:'trend', name:'趨勢設定' }`；DASH_ITEMS 加 `{ key:'sweep', name:'背景巡檢', tab:'post' }`）、`server/core/adminperm.js`（`[/^\/admin\/fb\/trend$/, 'trend']`）、`server/fb/index.js` 或 `sweep.js`（`GET/POST /admin/fb/trend`：設定＋`readSweepState` 摘要含 viewLag 中位數）、`server/core/dash.js`（`sweep`：沒開＝不顯示；最後執行 >15 分鐘＝黃、有 error＝紅）、`server/core/staff.js`（`perms_v4`：已有 `card:guard` 的權限組補 `card:trend`、`dash:sweep`，同 `migrateDash` 寫法）、`admin/index.html`＋`admin.js`（發文設定新子分頁「趨勢設定」：開關、飆升倍數、上升倍數、瀏覽最低速度、互動最低速度、上次巡檢與瀏覽入帳延遲中位數）
- Test: `test/server/dash.test.js`、`test/server/staff.test.js`、`test/server/adminperm.test.js`、`test/e2e/admin.e2e.js`

- [ ] **Step 1: 寫失敗測試**：`/admin/fb/trend` POST 範圍外數值 400；`perms_v4` 只跑一次、只補有 `card:guard` 的組；dash `sweep` 20 分鐘沒跑＝warn
- [ ] **Step 2:** FAIL
- [ ] **Step 3:** 實作
- [ ] **Step 4:** PASS（含 admin e2e）
- [ ] **Step 5:** commit `管理頁：趨勢設定、儀表板背景巡檢、權限搬移`

### Task 7: 數據報表「趨勢」分頁（前端）

**Files:**
- Create: `tools/fbreports/trends.js`
- Modify: `tools/fbreports/index.html`（分頁列最前面加「趨勢」tab＋panel；panel 內子分頁「總站流量｜臉書即時飆升」、總站流量內「即時｜今天」）、`tools/fbreports/app.js`（掛載、預設分頁維持總覽）、`tools/fbreports/fbreports.css`
- Test: `test/e2e/fbreports.e2e.js`（新增）

**Interfaces:**
- Consumes: Task 4 API 回傳格式；`/fb/me` 的 `perms`（含 `post` 才顯示同步發文）
- Produces: `window.tbxTrends`（給 e2e 用的 `refresh()`）；同步發文交接 `sessionStorage['tbx.fbpost.sync'] = JSON.stringify({ url, pages:[pageId], at })`
- 版面照 spec §5.2「版面」（電腦 B1＋56px 縮圖、手機 ≤820px A 卡片）與 §5.3；不用表情符號；更新：子分頁可見且 `document.visibilityState==='visible'` 才輪詢（飆升 120 秒、即時 75 秒、今天 300 秒），切走或隱藏停止。
- [ ] **Step 1: 寫失敗 e2e**（fake API 回固定資料）：B1 表格 5 列、狀態文字「飆升」；點「娛樂」膠囊後按鈕變「同步發文（2）」；勾「只看還有粉專沒發的」隱藏 todo 空的列；切「熱門」只剩熱門列；390px 寬顯示卡片不顯示表格；沒有 post 權限不顯示同步發文；切到別的分頁後 3 分鐘內不再打 `/fb/trends/fb`（用 clock 模擬）；GA4 回 `ga4_off` 顯示「GA4 還沒連結（到管理頁進階設定連結）」
- [ ] **Step 2:** `node --test test/e2e/fbreports.e2e.js` → FAIL
- [ ] **Step 3:** 實作
- [ ] **Step 4:** PASS
- [ ] **Step 5:** commit `數據報表：趨勢分頁（臉書即時飆升、總站流量）`

### Task 8: 同步發文帶入排程發布

**Files:**
- Modify: `tools/fbreports/trends.js`（按鈕：寫 sessionStorage 後 `parent.tbxShell` 有開工具的方法就用、否則 `location.href='../fbpost/'`；執行者先 grep `shell/main.js` 找現有開工具函式並沿用）、`tools/fbpost/app.js` 或 `dialog.js`（開啟時讀 `tbx.fbpost.sync`，10 分鐘內有效、讀完刪；開新增發文、填網址觸發既有自動帶入、粉專只勾 `pages` 裡的，不套值班預設）
- Test: `test/e2e/fbpost.e2e.js`（新增 1 項）

- [ ] **Step 1: 寫失敗 e2e**：預先放 sessionStorage → 開排程發布 → 新增發文視窗開著、網址欄＝該網址、只勾指定粉專、sessionStorage 已清
- [ ] **Step 2:** FAIL
- [ ] **Step 3:** 實作
- [ ] **Step 4:** PASS（`fbpost.e2e.js` 既有 4 項失敗不算）
- [ ] **Step 5:** commit `同步發文：從趨勢帶網址與粉專到排程發布`

### Task 9: 文件與收尾

**Files:**
- Modify: `privacy/index.html`（中英：GA4 只讀彙總；巡檢讀貼文與留言）、`docs/deploy.md`（cron、GA4 OAuth 步驟 spec §7、內部／外部選擇）、`docs/handoff/2026-12-04-trends-guard-poll.md`
- [ ] **Step 1:** 改文件
- [ ] **Step 2:** `npm test`、`node build.js --check`、`node --test test/e2e/*.e2e.js`（整合時跑一次全部）→ 只剩既有失敗（sidepanel opens site、fbpost 4 項）
- [ ] **Step 3:** 派獨立審查代理（CLAUDE.md 省 token 規則 9）
- [ ] **Step 4:** commit＋推開發分支；等使用者說「推」才併 main 並更新 CLAUDE.md「目前進度」
