# 發文紀錄：同事的其他工具帳號 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在發文紀錄的設定頁，讓有權限者替授權名單中的每位同事填入他在其他工具（如辛酸人）的帳號，查詢結果的發文者與「依發文者搜尋」都因此認得這些帳號。

**Architecture:** 設定 `postlog_cfg` 多一個 `links`（`{員工編號:[帳號…]}`），仍存 D1 `fb_settings`、不碰 KV、不改 Apps Script。後端把 `links` 併進顯示名（`shapeRows`）與發文者搜尋（`posterCodes`）；`links` 與授權名單只回給有設定權限者（`postlog_set`）或系統管理者。前端設定頁重寫為「每位同事一列＋輸入框、離開欄位自動儲存」，儲存一律串行。

**Tech Stack:** Cloudflare Worker（ES modules）、D1、原生 HTML／CSS／JS 工具頁、`node --test`、Playwright e2e。

**Spec:** 原設計 `docs/superpowers/specs/2026-12-17-postlog-search-design.md`（本次為其增補）；畫面驗收依據 `docs/design/previews/2026-12-18-postlog-staff-accounts.html`（使用者已確認）；前一版計畫 `docs/superpowers/plans/2026-12-17-postlog-search.md`。

## Global Constraints

- 用台灣繁體中文（註解、錯誤訊息）。不碰 KV；D1 只在管理者改設定時寫。不改 `extension/`、不升外掛版號、不改 `docs/postlog-gs/`。
- **設定頁權限（使用者指定）**：設定頁籤、設定面板與一切同事帳號資料，只有 `postlog_set` 權限持有者或系統管理者（`staff.level==='sys'`，不論有無明確勾選）看得到、開得了；其他人（含只有 `postlog` 的人）UI 不渲染面板、GET 不回 `staff`／`links`、POST 回 `fb_no_perm`。
- `postlog_cfg` 形狀：`{ posters:{<代碼>:<名稱>}, pages:{<名稱>:<名稱>}, links:{<員工編號>:[<帳號>…]} }`。`links` 缺省視為 `{}`。
- 驗證：員工編號 `^[A-Za-z0-9_-]{1,20}$`，`links` ≤ 500 人；每人帳號 ≤ 5 個，每個 `^[A-Za-z0-9_.-]{1,40}$`；同一帳號（大小寫不分）不能出現在兩位同事，也不能同時是 `posters` 的代碼 → 400 `bad_request`。POST 的員工編號必須存在於 `staff` 表，否則 400。空陣列＝移除該員工。
- 發文者顯示名順序（取代舊順序）：**links 擁有者姓名（依員工編號查 staff，改名會跟著）→ posters 別名 → 授權名單（員工編號→姓名）→ 原值**。比對帳號大小寫不分。
- 發文者搜尋：授權名單姓名含字串者的員工編號 ∪ 這些人的 links 帳號 ∪ posters 名稱含字串的代碼；Worker 仍同時送 `poster` 原文與 `codes`。
- 顯示優先順序、儲存狀態文案、手機版每列上下排，依預覽。UI 用 `ui/tokens.css` Token 與 `.btn`，間距用 `var(--space-*)`，依 `docs/design/README.md` 記錄 AI-01／REVIEW-01。
- 每個 commit 結尾附 `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` 與 `Claude-Session: https://claude.ai/code/session_01T1bNurLBo6WF7hQaoRP75d`。只推 `claude/wizardly-cray-zzlaqf`；使用者明確說「推」才併入 `main`，併入時同 commit 更新 `docs/handoff/PROJECT_STATUS.md`。

## Review Focus

1. 同一帳號分給兩個人（含大小寫不同、`AZ1` vs `az1`）：後端 400、前端即時擋並還原，不覆蓋既有。
2. 同事改名或被刪：顯示名跟著 staff 表；GET 不回孤兒 `links`；POST 帶不存在的員工編號 → 400。
3. 權限外洩：只有 `postlog` 的人 GET config 不得含 `staff`／`links`；POST → `fb_no_perm`；UI 沒有設定頁籤也沒有面板節點；系統管理者沒勾權限仍可見可存。
4. 連續快速編輯多列：儲存串行，後一次用前一次回傳為基底；某次失敗只還原該列，其他列已存的不被舊快照覆蓋。
5. 搜尋「小明」要找得到他填的帳號所發的貼文；搜尋含 `%`／`_` 仍只當字面字元；舊 client 不帶 `links` 的 POST 不得被當成清空而遺失（見 Task 1，缺省＝保留既有）。

---

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `server/fb/postlog-search.js`（改） | cfg 的 `links` 驗證／讀寫、顯示名、搜尋、權限過濾 |
| `test/server/fb-postlog-search.test.js`（改） | 後端行為與權限測試 |
| `tools/postlog/settings.js`（改） | 設定頁：同事帳號列、搜尋、串行儲存 |
| `tools/postlog/index.html`、`tools/postlog/postlog.css`（改） | 設定頁結構與樣式 |
| `tools/postlog/calc.js`（改） | 純函式 `parseAccounts`（前後端規則一致、可單測） |
| `test/postlog-calc.test.js`、`test/e2e/postlog.e2e.js`（改） | 純函式與瀏覽器流程／權限可見度 |
| `docs/handoff/2026-12-17-postlog-search.md`、`PROJECT_STATUS.md`、`privacy/index.html`（改） | 交接與隱私說明 |

---

### Task 1: 後端 — cfg `links`、顯示名、搜尋、權限

**Files:**
- Modify: `server/fb/postlog-search.js`
- Test: `test/server/fb-postlog-search.test.js`

**Interfaces:**
- Consumes: 既有 `cleanCfg`、`readPostlogCfg`、`savePostlogCfg`、`shapeRows`、`staffNames`、`posterCodes`、`cfgOut`、`postlogConfigGet/Set`、`canEdit`。
- Produces:
  - `cleanCfg(raw) → { posters, pages, links } | null`（`links` 缺省 `{}`；員工編號鍵轉大寫存；帳號保留原大小寫但去重比對不分大小寫；違反驗證回 `null`）。
  - `postlogConfigSet`：先 `cleanCfg`；若 body **沒有** `links` 欄位，沿用既有 `links`（讀失敗則 502）；有 `links` 時，檢查所有員工編號存在於 `staff`，否則 400；再存檔。
  - `cfgOut(env, me)`：永遠回 `{ posters, pages, canEdit }`；`canEdit` 為真才多回 `staff`（沿用）與 `links`（只含仍存在於 `staff` 的員工）。
  - `shapeRows` 的 `byName` 依 Global Constraints 的新順序；`posterCodes` 併入 links 帳號。

- [ ] **Step 1: 寫失敗測試**（加在既有測試檔，沿用其 `setup`／假 D1／假 Apps Script 輔助函式）
  - `cleanCfg：links 驗證`：合法 `{A1:['az1','b_2']}` 通過且鍵轉大寫；缺省 `links` → `{}`；以下皆回 `null`：帳號 6 個、帳號含空白或中文、41 字元、同帳號給兩人（`AZ1` 與 `az1`）、帳號與 `posters` 代碼重複（不分大小寫）、員工編號含空白、501 人、`links` 非物件、某人的值非陣列。
  - `config：POST links 後 GET 回 links（canEdit）`：`postlog_set` 者存 `{A1:['az1']}`→ 回應與之後 GET 都含 `links.A1`；POST 不存在的員工編號 → 400 且 D1 內容不變；POST 空陣列 → 該員工從 `links` 消失。
  - `config：POST 沒帶 links 沿用既有 links`（Review Focus 5）。
  - `config：孤兒 links 不回傳`：D1 內 `links` 含已不在 staff 的編號 → GET 不含它。
  - `權限：只有 postlog 的人 GET 無 staff／links；POST → fb_no_perm；postlog_set 者與 level=sys（無明確權限）者 GET 有 staff 與 links、sys 可 POST`。
  - `search：顯示名`：辛酸人列 `by:'AZ1'`，links 把 `az1` 給 `A1`（staff 名「小明」）→ `byName==='小明'`；staff 改名後再查得到新名；`by:'az1'` 與 `'AZ1'` 都命中；links 優先於 posters 同名別名；無 link 時維持舊順序。
  - `search：poster 搜尋`：搜「小明」→ 送 Apps Script 的 `codes` 含 `'A1'` 與 `'az1'`，`poster` 原文仍為「小明」；搜 `%` 仍只當字面字元。
  - 預期：全部 FAIL（`links` 未定義）。
- [ ] **Step 2: 跑測試確認失敗** — `node --test test/server/fb-postlog-search.test.js`
- [ ] **Step 3: 實作**
  - `cleanCfg`：加 `links` 驗證；`cleanCfg` 要保留現有 `posters`／`pages` 行為。`readPostlogCfg` 的預設值與 `defaultCfg()` 一併補 `links:{}`。
  - 在 `shapeRows` 建一份 `byAccount`（帳號小寫 → 員工編號）；需要姓名的員工編號併進既有 `staffNames(env, ids)` 的同一批查詢（一次 round-trip 的上限 80 筆分批不變）。
  - `posterCodes`：員工編號集合確定後，把 `cfg.links[id]` 的帳號併入輸出集合。
  - `postlogConfigSet`／`cfgOut` 依上面 Interfaces；`links` 過濾孤兒用 `staff` 表現有 id（`cfgOut` 已查過 staff 清單就重用，不多一次查詢）。
  - 記憶體快取：`savePostlogCfg` 已會 `memOf(env).clear()`，不需改。
- [ ] **Step 4: 跑測試確認通過** — `node --test test/server/fb-postlog-search.test.js test/server/auth.test.js`，預期全過。
- [ ] **Step 5: Commit** — `git add server/fb/postlog-search.js test/server/fb-postlog-search.test.js && git commit`（訊息：發文紀錄：同事其他工具帳號對照（後端）＋ 尾端兩行 trailer）

---

### Task 2: 前端 — 設定頁「同事的其他工具帳號」

**Files:**
- Modify: `tools/postlog/calc.js`、`tools/postlog/settings.js`、`tools/postlog/index.html`、`tools/postlog/postlog.css`
- Test: `test/postlog-calc.test.js`、`test/e2e/postlog.e2e.js`

**Interfaces:**
- Consumes: Task 1 的 `GET/POST /fb/postlog/config`（回 `{posters,pages,links,staff,canEdit}`；POST 送完整 `{posters,pages,links}`）；預覽 `docs/design/previews/2026-12-18-postlog-staff-accounts.html` 的結構、class 與文案。
- Produces: `calc.js` 新增 `parseAccounts(text: string) → { list: string[], error: string }`（以 `[,，、\s]+` 分隔、去重不分大小寫、每個符合 `^[A-Za-z0-9_.-]{1,40}$`、最多 5 個；不合法 `error` 為中文原因、`list` 為 `[]`）；`settings.js` 的 `initSettings` 簽章不變。

- [ ] **Step 1: 寫失敗測試**
  - `test/postlog-calc.test.js`：`parseAccounts('az1, b_2，c.3')` → `list ['az1','b_2','c.3']`；`'AZ1 az1'` 去重為一個；`''` → `[]` 無 error；6 個 → error；`'小明'`、41 字元 → error。
  - `test/e2e/postlog.e2e.js`（沿用既有攔截 API 的寫法）：
    1. `postlog_set` 者：設定頁籤出現；列出所有 staff；在某列輸入 `az1, b2` 後離開欄位 → 送出的 POST body 含 `links:{<id>:['az1','b2']}` 且 `posters`／`pages` 完整保留；狀態顯示「已儲存 ✓」。
    2. 同帳號填給第二人 → 不送 POST、顯示原因、輸入還原。
    3. POST 失敗（回 400）→ 輸入還原並顯示原因，其他列不受影響。
    4. 兩列連續快速編輯 → POST 依序發出，第二次 body 含第一次的結果（串行）。
    5. 搜尋框輸入姓名或編號 → 列被過濾、`共 N 位，顯示 M 位` 更新。
    6. **權限**：只有 `postlog` 的人（`canEdit:false`、回應無 staff／links）→ `#tabs` 保持 hidden、頁面上不存在設定面板節點（`#paneS` 不在 DOM 或不可見且無同事列）、無法以程式切到設定；`canEdit:true` 的 sys／`postlog_set` 者看得到。
    7. 手機寬度 390：無橫向溢位、每列上下排。
  - 預期：FAIL。
- [ ] **Step 2: 跑測試確認失敗** — `node --test test/postlog-calc.test.js`；e2e 用 `test/e2e/postlog.e2e.js` 既有跑法（Playwright 用預裝 chromium，勿跑 `playwright install`）。
- [ ] **Step 3: 實作**
  - `calc.js`：`parseAccounts` 如上。
  - `index.html`／`postlog.css`：依預覽改設定面板（「同事的其他工具帳號」面板含 `#stSearch`、`#stCount`、列容器；其下保留「其他帳號對照」與「粉專名稱對照」）。**面板與頁籤節點由 `settings.js` 在 `canEdit===true` 時才建立／顯示**（沒權限時 HTML 不含同事資料，且 `paneS` 保持 `hidden` 並不可被切換）。
  - `settings.js`：本地狀態含 `links`；失焦（`change`）時 `parseAccounts` → 檢查帳號不屬於他人、不與 `posters` 代碼衝突 → 組完整 `{posters,pages,links}` → 走單一儲存佇列（Promise 串接；每次以**上一次成功回傳**為基底重組）；成功採用後端回傳，失敗只還原該列輸入並 toast 原因；保留既有 posters／pages 新增移除功能（同樣走這條佇列）。
  - 文案與狀態（儲存中…、已儲存 ✓、失敗原因）與預覽一致。
- [ ] **Step 4: 跑測試確認通過** — 單元＋ `postlog.e2e.js` 全過；再跑 `node build.js --check`。
- [ ] **Step 5: 在 1280 與 390 寬度各截圖一次**（存 repo 外），對照預覽確認版面；無 console 錯誤。
- [ ] **Step 6: Commit** — 訊息：發文紀錄：設定頁可填同事的其他工具帳號 ＋ trailer。

---

### Task 3: 文件與整體驗證

**Files:**
- Modify: `docs/handoff/2026-12-17-postlog-search.md`、`docs/handoff/PROJECT_STATUS.md`、`docs/design/README.md`（AI-01／REVIEW-01 記錄）、`privacy/index.html`（發文紀錄那句補「同事在其他工具的帳號對照」）、`tools/postlog/TOOL.md`

**Interfaces:** Consumes Task 1、2；Produces 無。

- [ ] **Step 1: 更新文件**：資料模型（`links`）、權限規則（設定頁僅 `postlog_set`／系統管理者）、部署順序提醒（舊前端不帶 `links` 的 POST 會沿用既有 links，所以前後端部署順序不拘）、新增已知限制（網路中斷儲存可能 lost update 仍在）。若使用者決定把 Secret 指令改為新站版，一併修正（目前待使用者回覆，先不改）。
- [ ] **Step 2: 全面驗證**：`npm test`（已知 baseline 失敗 3 項：robots noindex、管理頁粉專列表 IG 快取、updater sidepanel，不得新增）；`node --test test/server/fb-postlog-search.test.js test/postlog-calc.test.js test/shell-visible.test.js test/server/auth.test.js`；`node build.js --check`；e2e `postlog`／`shell`／`admin` 相關檔，與 `origin/main` 的失敗清單比對。
- [ ] **Step 3: 獨立審查**：派審查者（最強模型）檢查整支分支差異，重點為 Review Focus 1–5。
- [ ] **Step 4: Commit 並推開發分支** — 不併 `main`，等使用者說「推」。

---

## Self-Review

- **規格涵蓋**：每位同事一列＋帳號欄（T2）、多帳號逗號分隔（`parseAccounts`）、自動儲存與失敗還原（T2 e2e 2/3）、搜尋框（T2 e2e 5）、顯示與搜尋整合（T1）、設定頁權限（Global Constraints＋T1 權限測試＋T2 e2e 6）、不改 Apps Script（Global Constraints）。
- **型別一致**：`links` 全程為 `{員工編號:[帳號…]}`；`parseAccounts` 回傳 `{list,error}` 在 T2 內定義並使用；`cfgOut` 欄位名與 T2 取用一致。
- **Review Focus**：五項皆已掛到 T1 或 T2 的測試。
- **比例**：僅列簽章、測試名稱與關鍵值，未抄程式本體。
