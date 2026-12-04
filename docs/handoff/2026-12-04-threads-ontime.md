# Threads 排程準時發布
- 狀態：已完成　- 分支：claude/charming-clarke-g3di25　- 最後更新：2026-12-04
- 使用者原始需求：「Threads排程發文請依照設定時間發送，不要有之前我看到的晚三分鐘的設定」

## 已定案
| 項目 | 決定 |
|---|---|
| 排程 | 工作提早 3 分鐘開始（建 container、等 FINISHED），處理完等到排程時間才 threads_publish |
| 立即 | 不變 |

## 做法
`server/fb/threads.js`：armJob 的 at＝排程時間−180 秒（不早於現在），payload 帶 `pubAt`；step 在 publish 前若現在 < pubAt 就 wait 到 pubAt。

## 下一步
- [x] 實作（`PREP_SEC=180`、payload.pubAt、step 發布前等到 pubAt；jobs.js 最短等待 5→1 秒）＋單元測試（threads 12、fb-jobs 2）
- [x] 使用者說推，併入 main
