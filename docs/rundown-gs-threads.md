# Rundown Apps Script：Threads「新聞脆」區段（2026-12-04）

排程發布勾「〇〇 Threads」且開「排入 RD」時，後端送 `page: 'threads'`。Apps Script 的區段對照表要多一項：

```js
var RD_SECTIONS = { news: ['主粉'], ent: ['娛樂粉'], shaokang: ['少康粉'], intl: ['國際＋粉', '國際+粉'], threads: ['新聞脆'] };
```

改完「部署 → 管理部署作業 → 編輯 → 新版本 → 部署」（網址不變）。
管理頁「發文設定 → Threads 帳號」把該帳號的「RD 區段」選「新聞脆」才會寫入。
