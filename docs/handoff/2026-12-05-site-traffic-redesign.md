# 總站流量改版（即時／今天）＋巡檢 insights 錯誤 100 修正
- 狀態：已併入 main　- 分支：claude/lucid-hopper-jhq90z　- 最後更新：2026-12-05
- 使用者原始需求：「希望可以最後介面是類似這樣，更方便直覺閱讀」（附對方工具「總站流量｜即時」截圖）；「上次巡檢…錯誤：insights:159274760583986:100」。
- 樣張：使用者已看過（scratchpad `mock/site.html`，即時電腦／今天電腦／即時手機），回覆「1.是 2.可 3要 開始」。

## 已定案的決定
| 項目 | 決定 | 理由 |
|---|---|---|
| 即時來源卡片 | 全部／社群／搜尋／LINE／直接‧其他，來源數字前加「~」＝估算（今天各來源占比 × 即時總量） | GA4 即時報表沒有來源維度（推論，未實測） |
| 常態基準 | 7 日此時均值（過去 7 天同小時 PV ÷ 60 ÷ 7） | 使用者選前者 |
| 分組 | FB（facebook／facebook.com／m.／l.）、Threads（Threads、l.threads.com、ig_text_post_permalink）、IG；搜尋＝organic、google／bing／yahoo、news.google.com；LINE 新聞＝LineNewsPush/push、line/line_news；LINE 娛樂＝medium `enewsline`（使用者確認）；其他＝直接、(not set)、chatgpt 等 | 使用者提供 GA4 來源前 25 名 |
| 今天頁 | 也改成同風格；新增「臉書導流．哪個粉專帶來流量」（medium 對各粉專 UTM） | 使用者要 |
| 快取 | GA4 結果改執行個體記憶體快取，不寫 KV | KV 免費每天只能寫 1,000 次 |
| 巡檢 100 | 整批讀瀏覽遇 100 → 這輪逐篇讀；單篇也 100 的貼文標 `noIns` 之後不再讀 | 一篇不支援就整批失敗 |

## 做法（改哪裡）
| 檔案 | 內容 | 狀態 |
|---|---|---|
| `server/fb/sweep.js`、`server/fb/trendcalc.js` | insights 100 逐篇退路、`noIns` | ✅ 4aadf8d |
| `server/core/ga4src.js`（新） | 來源分組、粉專 medium 對照（純函式） | ✅ b241293 |
| `server/fb/trends.js` | 即時：每分鐘 PV＋人數、近 5 分鐘人數、7 日此時均值、來源估算；今天：每小時＋7 日同時段均值、來源實數、粉專導流；記憶體快取 | ✅ b241293 |
| `tools/fbreports/trends.js`、`index.html`、`fbreports.css` | 照樣張重做即時／今天 | ✅ b1836ee |
| 測試 | `test/server/ga4src.test.js`、`fb-trends.test.js`、`fb-sweep.test.js`、`test/e2e/fbreports.e2e.js` | ✅ |

## 下一步
- [x] 巡檢 insights 100 修正（先寫測試）
- [x] 後端 GA4 資料（先寫測試）
- [x] 前端版面＋e2e＋截圖（npm test 967／968 既有 sidepanel、fbreports e2e 11）
- [x] 獨立審查 → 給使用者看 → 說「推」才併 main

## 測試
`npm test`、`node --test test/e2e/fbreports.e2e.js`、`node build.js --check`。

## 實作備註
- 常態判斷：用顯示的整數 % 判斷，±15% 以內＝符合常態（即時與今天同一規則）。
- 即時大數字＝上一分鐘（完整），綠色長條＝這一分鐘（還在累計）。
- 來源讀不到（GA4 輔助查詢失敗）→ 卡片顯示「—／來源讀不到」，不擋整頁；7 日均值讀不到→「還沒有 7 日均值」。
- 粉專導流只算 FB 來源且 medium 有帶 UTM；medium 去掉尾巴（pic／comments／link／text…）對各粉專 `utm`／`utm_text` 的 utm_medium。
- GA4 呼叫：即時 3 次＋來源（5 分鐘共用）＋基準（1 小時）；今天 2 次＋共用兩份。

## 注意事項
- 不推 main，使用者說「推」才併入；併入時同一 commit 更新 CLAUDE.md 目前進度。
- 介面不用表情符號。
