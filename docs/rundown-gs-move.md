# Rundown 搬移補丁（排程發布「改時間」自動搬 RD）

排程發布「已排程」列表按「改時間」成功後，工具會把 RD 裡這篇的稿子從舊時間搬到新時間。搬移在 Apps Script 做，要貼一次補丁並重新部署。

**沒貼之前**：改時間照常成功，提示會多一句「RD 搬移失敗（RD 搬移尚未設定…），請手動調整」。

## 什麼時候會搬

| 情況 | 結果 |
|---|---|
| 貼文有文章 ID（留言裡的新聞網址）、粉專有設 RD 區段、時間有變 | 搬移，提示「RD 主粉 已搬到 09:30 → C20」 |
| RD 舊日期那欄找不到這篇（當初沒排入 RD） | 不動，提示「RD 主粉 這天沒有這篇，未搬移」 |
| 同一天有好幾格這篇，時間都對不上舊時間 | 不動，提示失敗原因，請手動搬 |
| 新時間寫不進去 | 舊格子還原，提示失敗原因 |
| 沒文章 ID、粉專沒設 RD 區段 | 不搬、不提 |

臉書的時間一定先改好；RD 搬移失敗不影響臉書。

## 怎麼搬

1. 舊日期欄、該粉專區段裡，找文字以「文章ID/」開頭的格子（例 `4050001/圖文/颱風`）；有好幾格時取時間＝舊時間的那格（時間算法同左欄讀取：註記 → 分鐘碼 → A 欄時段）。
2. 清掉那格的**文字與註記**；格子格式、右邊的分鐘碼（時間格線）都不動。
3. 用原文字照一般排入（`rdAddOne`）寫到新日期、新時間，會照常補時間碼。

> 舊格子原本若是 `/圖文/` 預留格，清掉後是空白，不會變回 `/圖文/`；當初插入的新列也不會刪掉。

## 步驟（在 rundown.gs 裡改 2 處）

要先貼好 [讀取補丁](rundown-gs-read.md)（用到它的 `rdrNoteTime`）。

### (a) 補丁整份貼在最後面
把 `docs/rundown-gs/rdmove.js` 整份貼到 `rundown.gs` 最底下（最後一行 `if (typeof module ...` 可留可刪）。

### (b) doPost 加一行
在 `doPost` 裡找到這行：

```js
  if (body.action !== 'add' || !Array.isArray(body.entries)) return rdJson({ ok: false, error: '不支援的動作' });
```

**在它上面**加：

```js
  if (body.action === 'move') return rdJson({ ok: true, result: rdMove(ss, body) });
```

### (c) 重新部署
部署 → 管理部署 → 編輯（鉛筆）→ 版本選「新版本」→ 部署。網址不變，不用改後端 Secrets。

## 確認
- 排程一篇有文章 ID、勾「排入 RD」的貼文 → 已排程列表按「改時間」換到另一個時段 → 提示出現「RD ○○ 已搬到 HH:MM → 格子」，試算表舊格子清空、新時間出現同樣文字。

## 介面與測試
- 後端：`POST /rundown/move { page, aid, from:{date,time}, to:{date,time} }`，權限同改時間（`edit`）；成功後清新舊兩天的左欄讀取快取。Apps Script 沒貼補丁回 `rundown_nomove`。
- 規則測試：`test/rdmove.test.js`（用 `test/fixtures/rundown-gs-full.js`）；後端 `test/server/fb-rundown.test.js`；畫面 `test/e2e/fbpost.e2e.js`。

## 2026-12-14 追加：熱文也能搬（保留黑色粗體與文章 ID）
- 熱文格子的文字是「熱文/SLUG」，沒有文章 ID 開頭；現在改靠格子備註「熱文ID:文章ID」認（需先貼好新版 `rdread.js`，備註才會寫進去；舊的熱文格沒有備註，仍搬不到）。
- 搬過去用 `style:'hot'`＋`aid` 重寫：黑色粗體 Arial、備註「熱文ID:…」一併帶到新格。一般稿與業配行為不變（業配沒有文章 ID，不能搬）。
