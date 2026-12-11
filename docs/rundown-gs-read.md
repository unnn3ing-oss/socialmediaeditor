# Rundown 讀取＋時間碼補丁（貼法）

排程發布左欄要讀「今天某粉專每 5 分鐘有沒有稿」，排入 RD 後也要在稿子旁補時間碼。這些都在 Apps Script 做，要貼一次補丁並重新部署。

**沒貼之前**：排程發布左欄會顯示「RD 讀取尚未設定」；排入 RD 照舊可用，只是不會補時間碼。

## 步驟（在 rundown.gs 裡改 3 處）

### (a) 補丁整份貼在最後面
把 `docs/rundown-gs/rdread.js` 整份貼到 `rundown.gs` 最底下（最後一行的 `if (typeof module ...` 貼了也沒影響，可留可刪）。

### (b) doPost 加一行
在 `doPost` 裡找到這行：

```js
  if (body.action !== 'add' || !Array.isArray(body.entries)) return rdJson({ ok: false, error: '不支援的動作' });
```

**在它上面**加：

```js
  if (body.action === 'day') return rdJson(rdDay(ss, body));
```

### (c) rdAddOne 寫完稿子後補時間碼
在 `rdAddOne` 裡找到：

```js
  rdCell.setHorizontalAlignment('center');   // 所有寫入 RD 的格子都置中（圖文、文字、影片）
```

**下一行**加：

```js
  var mark = rdTimeMark(sh, p.row, x, rdStr(en.time));
```

再把最後的 return 整行換成：

```js
  return { ok: true, page: en.page, status: p.status, cell: cell, time: p.time, addedRow: p.addRow != null, mark: mark };
```

（要放在寫稿子之後；插入列、往下推之後 `p.row` 就是稿子那列。）

### (d) 重新部署
部署 → 管理部署 → 編輯（鉛筆）→ 版本選「新版本」→ 部署。網址不變。

## 規則

| 情況 | 做法 |
|---|---|
| 稿子右邊一格（隔天欄）空白，或本來就是分鐘碼 | 寫分鐘碼，字色 `#3c78d8`、12 級、粗體、Arial、置中 |
| 右邊那格是別天的稿子 | 不動右邊，在稿子那格加註記（4 碼，如 `0811`） |
| 預留格（草稿／多文／放待排 2359，`slot`） | 不寫時間碼（走另一支補丁 `rdslot.js`） |

分鐘碼換算（只看分鐘）：

| 時間 | 碼 |
|---|---|
| 08:00 | `0` |
| 08:05 | `-5` |
| 08:10 | `1` |
| 08:11 | `11` |
| 08:15 | `15` |
| 08:50 | `5` |

讀取時每一列的時間優先看稿子格的註記（`1755`、`16:31` 都可，備註內夾其他文字也行，取第一個合法時間），沒有註記才用分鐘碼、再用 A 欄時段。
