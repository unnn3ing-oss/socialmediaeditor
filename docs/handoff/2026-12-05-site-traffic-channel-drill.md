# 總站流量：點渠道看該渠道的新聞（社群／搜尋／LINE）
- 狀態：**規劃完成、尚未動工**（使用者交給 Codex 接手）　- 分支：claude/busy-turing-dv5p9a　- 最後更新：2026-12-05
- 使用者原始需求：「我想要數據報表可以有這樣，個別可以點入『社群/搜索/LINE』，去看僅有該渠道的流量，以社群來說可以進去看到個別粉專表現。」並提供參考畫面（點進社群後顯示「社群即時流量來源新聞（推估）」文章卡片列表）。

## 參考畫面（使用者提供，文字描述）
上方＝現有五張來源卡片（全部／社群／搜尋／LINE／直接‧其他）。點「社群」後下方出現：

```
社群即時流量來源新聞（推估）  依各文即時歸因比例推估・點擊粉專查看貼文觸及   [每分鐘|近 5 分|近 30 分]
┌───────────────────────────────────────────────────────────────┐
│[縮圖] #1  政治  社群佔此文 99.7%                    ~37 PV/分  佔 2.4% │
│       雲林首起驗票結果出爐！差2票沒翻盤 「這人」維持當選                │
│ ▬▬▬──────────────────────────────────（進度條＝佔 2.4% 的長度）      │
│ 今日 FB 導流：[新聞 10.3萬 PV (85%)・4則 ▾][娛樂 1.1萬 PV (9%)・1則 ▾] │
│              [少康戰情室 7,965 PV (7%)・2則 ▾][+2 粉專 ▾（虛線框）]     │
│ 看新聞 ↗                                                              │
└───────────────────────────────────────────────────────────────┘
#2 …  #3 …
```
- 參考畫面還有「⚡ 帶入工作台」按鈕 → **使用者決定不做**。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 即時數字算法 | **推估**：這篇即時 PV × 今天這篇流量中該渠道占比 | **已知事實**：GA4 Realtime API 沒有來源維度（現有即時卡片的「~」也是推估）；一般報表有來源 |
| 即時與今天報表怎麼對 | 用**文章標題**對（Realtime `unifiedScreenName` ↔ 報表 `pageTitle`） | **已知事實**：Realtime API 沒有網址路徑維度。**推論**：同一篇兩邊標題相同 |
| 「佔 2.4%」 | 這篇的渠道估算即時 PV ÷ 該渠道卡片的即時估算值 | 照參考畫面 |
| 「社群佔此文 99.7%」 | 今天這篇的 PV 中，該渠道占比（實數） | |
| 今日 FB 導流 | 這篇今天 FB 來源 PV，依 `utm_medium` 對到粉專（沿用 `ga4src.js` `fbByPage` 的家族規則）；顯示 PV、占這篇 FB 導流的 %、「N 則」 | 實數；沒帶 UTM 的 FB 流量歸「未標示粉專」 |
| 「N 則 ▾」 | 背景巡檢快照（`readSnaps`，24 小時內）中該粉專連到這篇（`p.url === 文章 ID`）的貼文數；點開列各貼文標題、瀏覽（`views`）、連結 | **不打臉書 API** |
| 粉專膠囊收合 | 前 3 個粉專顯示，其餘收進虛線「+N 粉專 ▾」 | 照參考畫面 |
| 時段切換 | 每分鐘／近 5 分／近 30 分（localStorage 記住） | 照參考畫面 |
| 帶入工作台 | **不做** | 使用者 2026-12-05 決定 |
| 點卡片行為 | 點渠道卡片＝切到該渠道（卡片加選中框），再點一次或點「全部」回總覽；記住上次選的渠道 | |
| 各渠道的導流列 | 社群＝FB 粉專膠囊；搜尋＝Google／Yahoo／Bing 占比；LINE＝新聞／娛樂；直接／其他＝不顯示導流列 | |
| 「今天」模式點渠道 | 同樣卡片版面，數字改成今天實數 PV（不用推估、沒有時段切換） | |
| GA4 呼叫 | 沒點渠道不多查；點了即時每 60 秒最多 1 次、今天來源每 5 分鐘最多 1 次（執行個體記憶體快取，沿用 `trends.js` `cached`） | 省用量 |

### 待使用者確認（先照「建議」做，交付時列出請使用者確認）
| # | 問題 | 建議（預設照做） | 替代 |
|---|---|---|---|
| 1 | 縮圖 | **A**：用粉專貼文快照的 `pic`（有任一粉專發過這篇才有），沒有就不放縮圖、標題往左靠 | B：後端抓新聞頁 og:image，每篇快取 1 天（會多連新聞網站） |
| 2 | 分類標籤 | 依網址路徑第一段對照（如 `/politics/`→政治、`/local/`→社會…），對照不到不顯示 | 對照表要請使用者給正式清單 |
| 3 | 列幾篇 | 先 20 篇，「載入更多」最多 50 | |
| 4 | 標題對不起來（改過標題等） | 仍列出，數字處顯示「無法推估」 | 直接不列 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/core/ga4src.js` | 新純函式：`articleShares(rows, pages)` → 依標題（及 host+path）彙總每篇的渠道占比、FB 依粉專 PV、搜尋／LINE 細項；共用現有 `classify`、`mediumBase` | ⬜ |
| `server/fb/trends.js` | `GET /fb/trends/site?view=realtime&ch=<social\|search\|line\|direct>&r=<1\|5\|30>` 與 `?view=today&ch=…`（`registerTrends` 的 route 同一條，加參數驗證）：① Realtime 依 `unifiedScreenName` 查 PV（`minuteRanges` 一次帶 0–0 與 4–0 兩個時段；30 分沿用現有 `top` 查詢但 limit 提高到 100）② 今天報表 dims `hostName,pagePath,pageTitle,sessionSource,sessionMedium`、metric `screenPageViews`、limit 10000、依 PV 排序（快取 5 分鐘，key 帶台北日期）③ 用 `readSnaps` 算每篇各粉專「N 則」與貼文清單、`pic` | ⬜ |
| `tools/fbreports/trends.js` | 來源卡片可點（`button` 或 `role=button`＋Enter/Space、`aria-pressed`）；渠道明細區：文章卡片列表、時段切換（隱藏切換、不重建）、粉專膠囊與「+N 粉專」下拉、「N 則 ▾」貼文清單、載入更多；在即時與今天兩個模式都能用 | ⬜ |
| `tools/fbreports/index.html`、`fbreports.css` | 明細區容器、卡片樣式（沿用 `ui/tokens.css` Token、`.sk` 骨架）；≤820px 卡片改上下排、膠囊可左右滑 | ⬜ |
| `test/server/…`（找現有 trends／ga4src 測試檔） | `articleShares` 單元測試；trends 替身 GA4 測試（標題對不到、FB 無 UTM、快照 N 則） | ⬜ |
| `test/e2e/fbreports*.e2e.js` | 點社群卡片出現列表、切時段、展開「+N 粉專」與「N 則」、再點回全部、搜尋／LINE 導流列、手機寬度不超出 | ⬜ |

## 下一步
- [ ] 使用者說「開始」後才動手（CLAUDE.md 流程第 1 條）；第 1～4 項待確認先照建議
- [ ] `ga4src.js` 純函式＋單元測試
- [ ] `trends.js` 新參數＋替身測試（GA4 回應格式看現有 `realtime()`／`today()`）
- [ ] 前端卡片可點＋明細列表＋樣式
- [ ] e2e、`npm test`、`node build.js --check`
- [ ] 截圖（電腦＋手機，存 scratchpad）給使用者確認 → 獨立審查
- [ ] 使用者說「推」才併入 main，同 commit 更新 CLAUDE.md「目前進度」

## 測試
- `npm test`（現況 977／979，2 項既有失敗）
- `npx playwright test test/e2e/fbreports*.e2e.js --trace off`（沙盒 chromium：`/opt/pw-browsers/chromium`，不要 `playwright install`）
- `node build.js --check`

## 注意事項／不能做的事
- **只讀需要的檔**：`server/fb/trends.js`、`server/core/ga4src.js`、`server/core/ga4.js`（`ga4Run`）、`server/fb/sweep.js`（`readSnaps` 快照欄位：`id,title,pic,url,views,…`）、`tools/fbreports/trends.js`（`srcCards`、`renderRt`、`renderToday`、`initTrends`）。
- 不打臉書 API；不寫 KV（GA4 快取只放執行個體記憶體，KV 免費每天寫入上限 1,000）。
- 推估數字一律前面加「~」並標「推估」；實數不加。
- 回應不回傳權杖、不回傳 GA4 原始列。
- 權限沿用 `report`。
- 後端改完需**重新部署（測試→正式）**；只改網站與後端、沒動 `extension/`，**外掛不升版號**。
- 現有「臉書導流．哪個粉專帶來流量」卡片（今天模式）保留，不要拿掉。
- 已知限制要寫進交付說明：標題改過的文章對不到；沒帶 UTM 的 FB 流量無法歸粉專；GA4 今天報表超過 10000 列時長尾被截掉。
