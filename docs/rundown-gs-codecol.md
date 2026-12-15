# Rundown 補丁：分鐘碼只認右側，沒有就用 A 欄時段＋日期欄（2026-12-15）

**問題**：寫入 RD 時，若右側（隔天欄）沒有分鐘碼，`rdCodeCol` 會改借「同區塊最近、整欄只有分鐘碼」的**別天欄位**。那些碼的列和這一欄對不上，稿子會被推到區塊後面（例：少康粉 0800 區塊的 08:10、08:20 被寫到 Q925／Q926，而不是 Q917／Q918）。

**新規則**：
1. 先看右側（隔天欄）有沒有分鐘碼，有就以它為準。
2. 沒有就只看 A 欄時段（0800）＋日期欄，由區塊第一個可填格往下排，並照常在右邊補分鐘碼。
3. 不再借用其他欄位的碼。

## 怎麼貼（只改 `rundown.gs` 一個函式）
把 `rundown.gs` 裡整個 `function rdCodeCol(V, blk, x) { … }` 換成：

```js
// 分鐘碼欄：只認右側（隔天那欄）；右側不是分鐘碼欄就回 -1，改用 A 欄時段＋日期欄定位（不借用別天欄位的碼）
function rdCodeCol(V, blk, x) {
  return x + 1 < V[blk.start].length && rdIsCodeCol(V, blk, x + 1) ? x + 1 : -1;
}
```

存檔 → 部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署（網址不變，後端與外掛不動）。

`rdDayPlan`（左欄讀取）、`rdMovePlan`（改時間搬移）也用 `rdRowTimes`，會一起套用新規則。

## 測試
`test/rdplan-codecol.test.js`；`test/fixtures/rundown-gs-full.js` 已同步。
