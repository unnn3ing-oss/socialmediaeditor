# 發文紀錄查詢 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增「發文紀錄」工具：後端現查「發文紀錄」試算表（經 Apps Script `search`），依日期、時間、發文者、文章網址、文章ID、關鍵字搜尋，結果依文章歸組並附貼文連結；權限組沒勾的人看不到，另有全站開關。

**Architecture:** 不建資料表、不同步、不碰 KV。Worker 新路由 `POST /fb/postlog/search` 把條件轉給 Apps Script（沿用 `POSTLOG_URL`／`POSTLOG_TOKEN`），結果只放記憶體快取 60 秒（比照 `server/fb/rundown.js` 的 `rdMemOf`）。發文者別名／粉專名稱對照與全站開關存 D1 `fb_settings`（只有管理者改設定時才寫）。顯示權限由 `/auth/status` 與登入回應新增的 `hide` 清單驅動外殼過濾首頁卡與上方選單；後端路由另外檢查權限。

**Tech Stack:** Cloudflare Worker（ES modules）、D1、Google Apps Script（`.gs`，用假 SpreadsheetApp 在 Node 測）、原生 HTML／CSS／JS 工具頁、`node --test`、Playwright e2e。

**Spec:** `docs/superpowers/specs/2026-12-17-postlog-search-design.md`；畫面驗收依據：`docs/design/previews/2026-12-17-postlog.html`（使用者已確認）。

## Global Constraints

- 用台灣繁體中文（程式註解、錯誤訊息、changelog）。
- 不碰 KV：新路由不呼叫 `env.CACHE`；D1 只在管理者改設定時寫入，讀取走 `cached()`（`server/core/once.js`）。
- 開啟時只查「台北時間的前一個整點」；沒資料不自動放寬。
- 日期區間最多 92 天、單次最多回 200 列（超過回 `truncated:true`）。
- 新權限 `postlog`（使用）、`postlog_set`（改設定）；預設只有「管理」權限組。全站開關存 `fb_settings` k=`postlog_on`，預設開；關閉時一般使用者後端回 403，系統管理者（`staff.level==='sys'`）仍可用。
- 設定存 `fb_settings` k=`postlog_cfg`：`{ posters:{<代碼>:<名稱>}, pages:{<名稱>:<名稱>} }`；沒存過時 `pages` 預設 `{ "主粉": "新聞" }`。
- 發文者顯示名順序：別名表 → 授權名單（員工編號對姓名）→ 原值。來源依序號前綴：`工具箱-`→「工具箱」、`辛酸人-`→「辛酸人」、其他→「其他」。
- 試算表欄位順序固定 A–J：序號、文章ID、粉專、發文時間、標題、小編文、原文連結、貼文連結、RD位置、發文者。分頁名 `yyyy.MM`（台北時間）。搜尋**不得建立**不存在的分頁。
- 兩種時間格式都要吃：`2026/12/11 13:30`（24 小時、無秒）、`yyyy/M/d 上午|下午 h:mm:ss`；或 Date 物件。
- 試算表 ID、金鑰、真實員工編號不進 repo（測試與預覽用虛構值）。
- 工具內分頁（查詢／設定）用 `hidden` 切換，保留內容。UI 用 `ui/tokens.css` 的 Token 與 `.btn`，間距只用 `var(--space-*)`；依 `docs/design/README.md` 記錄 AI-01／REVIEW-01。
- 不動 `extension/`、不升外掛版號。每個 commit 結尾附 `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` 與 `Claude-Session: https://claude.ai/code/session_01T1bNurLBo6WF7hQaoRP75d`。
- 只推 `claude/wizardly-cray-zzlaqf`；不併入 `main`（除非使用者明確說「推」）。

## Review Focus

1. **前一小時在 00:xx**：要變成「昨天 23:00–23:59」，月初要變成上個月最後一天；不能出現 `-1` 小時或錯月（Task 6）。
2. **姓名含 `%`、`_`** 的 LIKE 搜尋：要當字面字元，不能變成萬用字元把整個名單撈出來（Task 2）。
3. **發文者欄只輸入空白／找不到任何對應**：不能退化成「不篩選」把所有人的列回傳；找不到對應時仍以原值子字串查（Task 2、Task 1）。
4. **文章ID 與原文連結都空的列**（Threads 補連結前、手填列）：歸組不能全部併成同一篇，要各自成卡（Task 6）。
5. **全站開關關閉但使用者仍持有 `postlog`**：直接打 API 要 403，系統管理者例外；`hide` 清單也要含 `postlog`（Task 2、Task 3）。

---

## File Structure

| 檔案 | 責任 |
|---|---|
| `docs/postlog-gs/postlog.gs`（改） | 新增 `search` 動作：讀月分頁、解析兩種時間、篩選、截斷 |
| `server/core/toolperm.js`（新） | 工具顯示權限：`postlogOn`、`hiddenToolsFor`、管理頁開關端點 |
| `server/fb/postlog-search.js`（新） | 搜尋路由、查詢驗證、發文者代碼解析、設定讀寫、顯示名組合、記憶體快取 |
| `server/fb/postlog.js`（改） | 匯出 `forward` 供搜尋沿用 |
| `server/fb/index.js`、`server/index.js`（改） | 註冊路由與管理端點 |
| `server/core/staff.js`、`levels.js`、`adminperm.js`、`auth.js`、`http.js`（改） | 權限、管理卡片、`hide` 清單、錯誤碼 |
| `shell/visible.js`（新）、`shell/main.js`、`shell/company.js`（改） | 依 `hide` 過濾首頁卡與選單 |
| `tools/postlog/`（新） | `calc.js`（純函式）、`index.html`、`postlog.css`、`app.js`、`settings.js`、`tool.json`、`TOOL.md`、圖示 |
| `admin/index.html`、`admin/admin.js`（改） | 「發文紀錄 開放／關閉」卡 |
| `privacy/index.html`、`data-deletion/index.html`、`docs/…`（改） | 隱私、部署、交接、進度 |

---

### Task 1: Apps Script `search` 動作

**Files:**
- Modify: `docs/postlog-gs/postlog.gs`, `docs/postlog-gs/README.md`
- Test: `test/postlog-gs.test.js`

**Interfaces:**
- Produces（Worker 呼叫的契約）：`doPost` 收 `{ token, action:'search', dayFrom:'YYYY-MM-DD', dayTo:'YYYY-MM-DD', timeFrom?:'HH:MM', timeTo?:'HH:MM', codes?:string[], poster?:string, articleId?:string, url?:string, kw?:string, limit:number }`，回 `{ ok:true, rows:[{ sn,id,page,t,title,msg,link,post,rd,by }], truncated:boolean }`；`t` 為 epoch 秒；列依 `t` 由新到舊；`url` 已由 Worker 正規化（去 `?`/`#` 與結尾斜線）。
- 內部函式：`postlogSearch_(body)`、`postlogTime_(v): number|null`、`postlogMonths_(dayFrom, dayTo): string[]`。

- [ ] **Step 1: 寫失敗測試**（沿用 `test/postlog-gs.test.js` 的 `fakeBook`／`load`，經 `doPost` 呼叫）。測試名稱與斷言：
  - `search：兩種時間格式都換成 epoch 秒` — 分頁 `2026.12` 放一列字串 `'2026/12/11 13:30'`、一列字串 `'2026/12/17 下午 1:40:00'`、一列 `Date` 物件；斷言 `t` 分別為台北 13:30、13:40、對應時刻的 epoch 秒。
  - `search：依日期與時間窗篩選` — `dayFrom/dayTo` 同日、`timeFrom:'13:00'`、`timeTo:'13:59'`，只回窗內的列。
  - `search：跨月只讀區間涵蓋的分頁且不建立缺的分頁` — 區間跨 `2026.11`／`2026.12`，只有 `2026.12` 存在；回該月資料，`book.order.length` 不變。
  - `search：發文者 codes 精確比對、poster 子字串比對、兩者皆空不篩` — 大小寫不分；`poster:'  '` 視同未提供但**不得**把 `codes:[]` 且 `poster:'zz'` 的查詢變成全部（無符合回空陣列）。
  - `search：文章ID、網址（含尾數比對文章ID）、關鍵字（標題或小編文）`。
  - `search：超過 limit 回 truncated:true 且只回 limit 列，保留最新的`。
  - `search：金鑰不符回 ok:false；壞掉的時間列略過不丟錯`。
- [ ] **Step 2:** 執行 `node --test test/postlog-gs.test.js`，預期新測試 FAIL（`不支援的動作`）。
- [ ] **Step 3: 實作** `postlogSearch_(body)` 並在 `postlogHandle_` 加 `if (body.action === 'search') return postlogSearch_(body);`（放在 token 檢查之後）。月份分頁以 `postlogMonths_` 由 `dayFrom..dayTo` 展開；用 `getSheetByName` 取，不存在就略過；每分頁一次 `getRange(2,1,last-1,10).getValues()`。`postlogTime_`：`Date` 用 `Utilities.formatDate(v,'Asia/Taipei',…)` 取分量、字串用兩個正規式（24 小時式、`上午|下午` 式）；以 UTC+8 換 epoch，解析失敗回 `null`。台北日期與 `HH:MM` 用分量比對。
- [ ] **Step 4:** 同一指令預期全部 PASS（含原有測試）。
- [ ] **Step 5:** `README.md` 加「搜尋」段與「**升級步驟：管理部署作業 → 編輯同一個部署 → 新版本**」。
- [ ] **Step 6: Commit** — `git add docs/postlog-gs test/postlog-gs.test.js && git commit -m "發文紀錄：Apps Script 新增 search 動作"`

---

### Task 2: Worker 搜尋路由與設定

**Files:**
- Create: `server/core/toolperm.js`（本任務只放 `postlogOn`）、`server/fb/postlog-search.js`
- Modify: `server/fb/postlog.js`（`export` `forward`）、`server/fb/index.js`、`server/core/http.js`
- Test: `test/server/fb-postlog-search.test.js`

**Interfaces:**
- Produces:
  - `postlogOn(env): Promise<boolean>`（`toolperm.js`；讀 `postlog_on`，預設 `true`，`cached()` 60 秒，壞掉＝開）。
  - `searchQuery(body): Query | null`；`Query = { dayFrom, dayTo, timeFrom, timeTo, poster, articleId, url, kw, fresh }`，驗證：日期格式與區間 ≤92 天、`timeFrom<=timeTo`、`poster≤40`、`articleId` 全數字、`url` 為 https 且 ≤500、`kw≤50`，不合法回 `null`。
  - `normalizeUrl(u: string): string`、`escapeLike(s: string): string`（跳脫 `\ % _`）。
  - `posterCodes(env, text: string): Promise<string[]>`：授權名單 `name LIKE ? ESCAPE '\'` 的員工編號 ∪ 設定 `posters` 中名稱含該字串的代碼；空字串回 `[]`。
  - `readPostlogCfg(env)`、`savePostlogCfg(env, cfg)`、`cleanCfg(raw): Cfg | null`（代碼 `^[A-Za-z0-9_.-]{1,40}$`、名稱 ≤20 字、`posters≤200`、`pages≤50`）。
  - `postlogSearch(request, env, body, me)`、`postlogConfigGet(request, env, me)`、`postlogConfigSet(request, env, body)`。
  - 路由：`POST /fb/postlog/search`（need `'postlog'`）、`GET /fb/postlog/config`（`'postlog'`）、`POST /fb/postlog/config`（`'postlog_set'`）。
  - 回傳列：`{ sn,source,id,page,pageName,t,title,msg,link,post,rd,by,byName }`；回應 `{ rows, truncated }`；config 回 `{ posters, pages, canEdit, staff? }`（`staff` 為 `{id:name}`，只在 `canEdit` 時附）。
  - 錯誤碼：`postlog_closed`（403，「發文紀錄目前已關閉。」）。

- [ ] **Step 1: 寫失敗測試**（模板：`test/server/fb-postlog.test.js` 的 `setup`；staff 與權限用 `test/server/staff.test.js` 的做法建立）。測試名稱：
  - `search：沒有 postlog 權限 → fb_no_perm；沒登入 → 401`
  - `search：查詢驗證` — 迴圈壞輸入（日期反了、93 天、`articleId:'ab'`、`url:'http://x'`、`kw` 51 字）各回 400，且 `f.calls.length===0`。
  - `search：轉給 Apps Script 的本文` — 設定 `posters:{ab12345:'陳大文'}`、授權名單有「王小明(10823)」；輸入 `poster:'陳'` → 斷言 `f.calls[0].body` 含 `action:'search'`、`codes` 含 `'ab12345'`、`limit:201`。
  - `search：poster 含 % 或 _ 只當字面字元`（授權名單有兩人，輸入 `'%'` → `codes` 為 `[]`）。
  - `search：顯示名順序與來源` — 別名優先於授權名單、都沒有回原值；`工具箱-`／`辛酸人-`／其他前綴對應 `source`；`pages` 對照把「主粉」顯示成「新聞」並保留 `page` 原值。
  - `search：同條件 60 秒內第二次不再呼叫 Apps Script；fresh:true 略過`；`search：不碰 KV`（`env.CACHE` 以會丟錯的 stub 取代 `put/get`，整個測試不得觸發）。
  - `search：Apps Script 失敗回 postlog_failed；未設定回 postlog_off`
  - `search：全站開關關閉 → 一般使用者 403 postlog_closed、系統管理者仍可`（直接寫 `fb_settings`）。
  - `config：postlog_set 才能 POST；cleanCfg 拒絕壞資料；存檔後 GET 立即生效`。
- [ ] **Step 2:** `node --test test/server/fb-postlog-search.test.js`，預期 FAIL（路由不存在）。
- [ ] **Step 3: 實作** 上列介面。轉發沿用 `postlog.js` 的 `forward(env, body)`（改為 `export`）。記憶體快取鍵＝正規化查詢的 JSON，容器仿 `rdMemOf(env)`（`WeakMap` 鍵 `env.CACHE || env.DB || env`），TTL 60 秒、上限 100 筆。授權名單查詢用 `server/core/db.js` 的 `all`；顯示名一次 `SELECT id,name FROM staff WHERE id IN (…)`。`http.js` 的錯誤訊息與狀態碼表各加 `postlog_closed`。路由註冊在 `server/fb/index.js` 既有 `/fb/postlog` 旁，body 上限 4096。
- [ ] **Step 4:** 同一指令預期全 PASS；再跑 `node --test test/server/fb-postlog.test.js test/server/staff.test.js` 確認沒壞。
- [ ] **Step 5: Commit** — `git add server test/server/fb-postlog-search.test.js && git commit -m "發文紀錄：後端搜尋路由與設定"`

---

### Task 3: 權限與 `hide` 清單

**Files:**
- Modify: `server/core/staff.js`、`server/core/toolperm.js`、`server/core/auth.js`
- Test: `test/server/staff.test.js`（更新既有斷言）、`test/server/fb-postlog-search.test.js`（補測）、`test/server/auth.test.js`（補測）

**Interfaces:**
- Consumes: `postlogOn(env)`（Task 2）。
- Produces: `hiddenToolsFor(env, staff: { perms: string[], level: string }): Promise<string[]>` — 回 `['postlog']`，除非 `level==='sys'` 或（`perms` 含 `postlog` 且 `postlogOn`）。`/auth/status` 與員工登入回應（`auth.js` 約 80 行）的 data 多 `hide: string[]`。`BASE_PERMS` 加 `'postlog','postlog_set'`；`PERM_LABELS`：`postlog:'檢視發文紀錄'`、`postlog_set:'改發文紀錄設定（發文者與粉專名稱對照）'`；`PERM_SECTIONS` 新增 `{ name:'發文紀錄', keys:['postlog','postlog_set'] }`。

- [ ] **Step 1: 失敗測試**：`hiddenToolsFor` 四種情況（sys／有權限且開／有權限但關／無權限）；`/auth/status` 對有／無權限員工回正確 `hide`；員工登入回應含 `hide`；`PERM_LABELS` 含新兩項；`DEFAULT_GROUPS` 的「管理」含新權限、「發文」「檢視」不含。同時更新 `test/server/staff.test.js:121` 的 `/fb/me` 斷言**若**實作改動了它（本任務不改 `/fb/me`，應維持原樣）。
- [ ] **Step 2:** 跑 `node --test test/server/staff.test.js test/server/auth.test.js test/server/fb-postlog-search.test.js`，預期新增項 FAIL。
- [ ] **Step 3: 實作**（`auth.js` 的 `hide` 以 `await hiddenToolsFor(env, staff)` 取得；續期分支沿用同一份 data）。
- [ ] **Step 4:** 同指令全 PASS；`node --test test/server/*.test.js` 全過（其他既有失敗以 `git stash` 對照 main 確認非本次造成）。
- [ ] **Step 5: Commit** — `git add server test/server && git commit -m "發文紀錄：權限與顯示清單 hide"`

---

### Task 4: 外殼依 `hide` 過濾首頁卡與上方選單

**Files:**
- Create: `shell/visible.js`
- Modify: `shell/main.js`、`shell/company.js`
- Test: `test/shell-visible.test.js`

**Interfaces:**
- Produces: `toolShown(t: { id, tier }, ctx: { unlocked: boolean, hide: string[], guestHide: Set<string>, authPending: boolean }): boolean` — `tier==='public'` 或已解鎖才可能顯示；`hide` 含該 id 一律不顯示；訪客隱藏規則同現有 `guestHidden`。`companyState` 多 `hide: string[]`（預設 `[]`）。

- [ ] **Step 1: 失敗測試**：`hide` 含 `postlog` → 不顯示；未登入 → 不顯示 company 工具；已登入且不在 `hide` → 顯示；`guestHide` 規則不變（沿用現有四種情境）；`hide` 缺省視為 `[]`。
- [ ] **Step 2:** `node --test test/shell-visible.test.js` 預期 FAIL。
- [ ] **Step 3: 實作** `shell/visible.js`；`shell/main.js` 的 `shownTools` 改呼叫它，`companyState`/`setCompany` 保留 `hide`；`shell/company.js` 的 `unlocked(exp, staff, mg, admin, hide = [])` 三處呼叫（登入、設定密碼、`/auth/status`）都傳 `data.hide || []`，`locked()` 清空。
- [ ] **Step 4:** 跑 `node --test test/shell-visible.test.js test/layout.test.js`，再 `node --test test/e2e/shell.e2e.js test/e2e/company.e2e.js` 預期不退步。
- [ ] **Step 5: Commit** — `git add shell test/shell-visible.test.js && git commit -m "發文紀錄：外殼依權限隱藏工具"`

---

### Task 5: 管理頁「發文紀錄 開放／關閉」卡

**Files:**
- Modify: `server/core/levels.js`、`server/core/adminperm.js`、`server/core/toolperm.js`、`server/index.js`、`admin/index.html`、`admin/admin.js`
- Test: `test/server/adminperm.test.js`、`test/server/fb-postlog-search.test.js`、`test/admin-layout.test.js`（依實際失敗更新）

**Interfaces:**
- Produces: `adminPostlogSwitch(request, env, path)`（`toolperm.js`）— `GET /admin/postlog/switch` → `{ on:boolean }`；`POST` body `{ on:boolean }` → 寫 `postlog_on`、`forget`、回 `{ on }`；非布林回 400。`CARDS` 新增 `{ key:'postlog', name:'發文紀錄 開放／關閉', sensitive:true }`；`ROUTES` 新增 `[/^\/admin\/postlog\/switch$/, 'postlog']`。

- [ ] **Step 1: 失敗測試**：未解鎖系統管理者 403、解鎖後可讀寫、壞輸入 400、`cardFor('/admin/postlog/switch')==='postlog'`、關閉後 `/fb/postlog/search` 對一般使用者 403 且 `hide` 含 `postlog`（同一執行個體立即生效）。
- [ ] **Step 2:** 跑上述測試，預期 FAIL。
- [ ] **Step 3: 實作**；`server/index.js` 的 `adminExtras.push` 加 `adminPostlogSwitch`；前端卡片比照 `#tvCard`（`admin/index.html:400`）與 `admin.js` 的 `tvLoad`／存檔流程，放在 `adv` 分類並加搜尋關鍵字（`發文紀錄 開關 關閉`）。
- [ ] **Step 4:** 跑 `node --test test/server/*.test.js test/admin-*.test.js`，預期除既有失敗外全過；`node --test test/e2e/admin.e2e.js` 不退步。
- [ ] **Step 5: Commit** — `git add server admin test && git commit -m "發文紀錄：管理頁全站開關"`

---

### Task 6: 前端純函式 `calc.js`

**Files:**
- Create: `tools/postlog/calc.js`
- Test: `test/postlog-calc.test.js`

**Interfaces:**
- Produces:
  - `prevHourRange(nowMs: number): { dayFrom: string, dayTo: string, timeFrom: string, timeTo: string }` — 台北時間前一個整點；`00:xx` → 昨天 `23:00`–`23:59`（`dayFrom===dayTo`）；月初跨月正確。
  - `groupRows(rows: Row[]): Group[]`，`Group = { key, id, title, link, rows }`；鍵＝`id`，空則 `link` 去參數，再空則 `sn`；組內依 `t` 舊→新，組間依最新 `t` 新→舊。
  - `fmtTime(sec: number): string`（`yyyy/M/d HH:mm`，台北）、`rangeLabel(q): string`、`safePostUrl(u: string): string`（只放行 `https://www.facebook.com/…`、`https://(www.)threads.(com|net)/…`，其餘回 `''`）。

- [ ] **Step 1: 失敗測試**：`prevHourRange`（14:30→13:00–13:59；00:20→昨天 23:00–23:59；2026-12-01 00:05→2026-11-30；整點 14:00:00→13:00–13:59）；`groupRows`（同 ID 歸一組；ID 空但連結相同歸一組；ID 與連結都空各自成組；排序）；`safePostUrl`（`javascript:`、`http://`、他站網址皆回 `''`）。
- [ ] **Step 2:** `node --test test/postlog-calc.test.js` 預期 FAIL。
- [ ] **Step 3: 實作**（純函式、無 DOM、無相依）。
- [ ] **Step 4:** 預期 PASS。
- [ ] **Step 5: Commit** — `git add tools/postlog/calc.js test/postlog-calc.test.js && git commit -m "發文紀錄：前端純函式"`

---

### Task 7: 查詢頁面

**Files:**
- Create: `tools/postlog/{tool.json,index.html,postlog.css,app.js,TOOL.md,icon.svg,thumb.svg}`
- Modify: `tools/registry.json`（加 `"postlog"`）；跑 `node build.js` 更新 `shell/catalog.json` 等組裝產物
- Test: `test/e2e/postlog.e2e.js`（模板：`test/e2e/fbreports.e2e.js`，`page.route` 模擬後端）

**Interfaces:**
- Consumes: `calc.js`（Task 6）；`POST /fb/postlog/search`（Task 2）。`tb.api.call(path, { method:'POST', body })`（同 `tools/fbpost/postlog.js`）。
- `tool.json`：`id:"postlog"`、`name:"發文紀錄"`、`group:"發文與素材"`、`tier:"company"`、`requires:[]`、`ext:null`、`api:null`、`sdk:1`。

- [ ] **Step 1: 失敗 e2e**（`node:test`＋Playwright，假憑證登入）：
  - `開啟時送出的條件＝前一個整點`（攔截請求，凍結時間於 14:30 → `timeFrom:'13:00', timeTo:'13:59'`）。
  - `結果依文章歸組：卡片標題、粉專列、來源徽章、發文者顯示名、RD位置`；`貼文連結按鈕為 <a target=_blank rel=noopener> 且 href 通過 safePostUrl；沒有連結顯示「連結待補」`。
  - `搜尋條件送出：發文者、文章ID、網址、關鍵字、日期、時間`；`清除`、`回到前一小時`。
  - `空狀態不自動放寬；讀取失敗顯示重試；載入中顯示骨架`；`truncated 顯示「還有更多」`。
  - `fb_no_perm／postlog_closed → 顯示無權限提示、不顯示搜尋表單`。
  - `390 寬沒有橫向溢位，時間與 RD位置都顯示`。
- [ ] **Step 2:** `node --test test/e2e/postlog.e2e.js` 預期 FAIL。
- [ ] **Step 3: 實作**：版面、元件、狀態文案**照預覽檔**（`docs/design/previews/2026-12-17-postlog.html`），把內嵌 Token 換成 `../../ui/tokens.css`；`tb.init('postlog')`＋`tb.log.use('open')`；所有文字以 `textContent`／跳脫輸出；請求序號丟棄舊回應；`app.js` 暴露 `#tabQ`／`#tabS` 切換用 `hidden`（設定頁在 Task 8 接上，本任務先只有查詢頁籤）。
- [ ] **Step 4:** `node build.js && node build.js --check` 通過；`node --test test/e2e/postlog.e2e.js` 全 PASS；用 Playwright 在 1280／390 截圖與預覽比對（暫存於 repo 外，不提交）。
- [ ] **Step 5: Commit** — `git add tools/postlog tools/registry.json shell/catalog.json extension test/e2e/postlog.e2e.js && git commit -m "發文紀錄：查詢頁面"`（`git status` 確認只含組裝產物與本工具檔）

---

### Task 8: 設定頁籤

**Files:**
- Create: `tools/postlog/settings.js`
- Modify: `tools/postlog/index.html`、`tools/postlog/postlog.css`、`tools/postlog/app.js`
- Test: `test/e2e/postlog.e2e.js`（追加）

**Interfaces:**
- Consumes: `GET/POST /fb/postlog/config`（Task 2）。`canEdit:false` 時不顯示「設定」頁籤。

- [ ] **Step 1: 失敗 e2e**：`canEdit:true` 才有設定頁籤；新增／移除發文者對照與粉專對照 → POST 本文為完整 `{ posters, pages }`；存檔後查詢結果的顯示名即時更新；欄位空白不送出並提示；授權名單唯讀列顯示；切回查詢頁籤**保留**搜尋條件與結果（`hidden` 切換，不重建）。
- [ ] **Step 2:** 預期 FAIL。
- [ ] **Step 3: 實作** `settings.js`（匯出 `initSettings({ api, onChange })`）；儲存失敗顯示後端訊息，不吞錯。
- [ ] **Step 4:** `node --test test/e2e/postlog.e2e.js` 全 PASS；1280／390 截圖比對預覽設定頁。
- [ ] **Step 5: Commit** — `git add tools/postlog test/e2e/postlog.e2e.js && git commit -m "發文紀錄：設定頁籤"`

---

### Task 9: 文件、合規與整體驗證

**Files:**
- Modify: `privacy/index.html`（資料表加一列「發文紀錄設定（發文者代碼與顯示名稱對照）— Cloudflare D1 — 直到管理員移除」）、`data-deletion/index.html`（一句：別名對照可請管理員移除）、`docs/deploy.md`（部署後步驟）、`docs/handoff/2026-12-17-postlog-search.md`、`docs/handoff/PROJECT_STATUS.md`、`docs/design/README.md`（記錄 AI-01／REVIEW-01：預覽已確認、實測渲染與例外）
- Test: 全部

- [ ] **Step 1:** 文件內容必含：Apps Script 要在同一部署發新版本；**既有「管理」權限組在 D1 裡存的是舊權限清單，部署後要到管理頁權限組手動勾 `postlog`、`postlog_set`**（系統管理者不受影響）；全站開關預設開；未驗證項目（真實 Apps Script 讀取與回應時間、配額）。
- [ ] **Step 2: 驗證**（逐項貼實際結果）：`node --test test/postlog-gs.test.js test/postlog-calc.test.js test/shell-visible.test.js test/server/fb-postlog-search.test.js`；`npm test`（既有失敗項與 main 比對，須在報告列出）；`node build.js --check`；`node --test test/e2e/postlog.e2e.js test/e2e/shell.e2e.js test/e2e/company.e2e.js test/e2e/admin.e2e.js`。
- [ ] **Step 3:** `grep -rn "script.google.com\|POSTLOG_TOKEN" tools/postlog admin shell` 確認沒有金鑰或試算表網址進前端；`git status` 確認無遺漏或多餘檔案。
- [ ] **Step 4: Commit 並推送開發分支** — `git add -A -- <本計畫涉及路徑> && git commit -m "發文紀錄：文件與合規" && git push -u origin claude/wizardly-cray-zzlaqf`
