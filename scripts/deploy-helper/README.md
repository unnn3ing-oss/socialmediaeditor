# 部署小幫手

在自己的電腦上用按鈕完成「更新程式碼到 main」與「部署到 Cloudflare（toolbox-site）」。只聽 `127.0.0.1`，網址帶一次性隨機碼；不經手任何密鑰，部署用的是這台電腦已登入的 `wrangler`。

## 使用
- Windows：雙擊 `scripts\deploy-helper\deploy-helper.bat`
- Mac：雙擊 `scripts/deploy-helper/deploy-helper.command`（第一次被系統擋下，右鍵 → 打開）
- 需要 Node 18 以上與 git。瀏覽器會自動開啟；沒開就貼終端機顯示的網址。
- 流程：先按「① 更新」→ 狀態變綠後按「② 部署…」→ 確認框核對提交 → 部署。用完按「結束小幫手」。

## 它做什麼
- **更新**：還原建置產物（`shell/catalog.json` 等，部署時會重建）→ `git stash` 暫存本機設定檔（例如 `wrangler.cloudflare.toml`）→ `git fetch` → 切到 `main` → `git merge --ff-only origin/main` → `git stash pop`。本機 main 有自己的提交、或衝突在非建置產物時，**不會猜**，會停下並說明；失敗時一律先把你的設定檔還原。
- **部署**：伺服器端再檢查一次（在 main、沒有落後、沒有衝突、確認碼＝畫面上的提交），再依序跑 `node build.js`、`node build-dist.js`、`npx wrangler deploy -c wrangler.cloudflare.toml`。

## 限制
- 不處理 D1 遷移、`wrangler secret`；後端需要這些時另行處理。
- 沒登入 Cloudflare 時部署會失敗並提示 `npx wrangler login`。
- 小幫手本身也在專案裡：更新後如果它自己有改動，要關掉再重開才會用新版。
- 測試：`node --test test/deploy-helper.test.js`（用真的 git 在暫存資料夾重現情境，部署指令換成假的）。

## 為什麼放在 scripts/
`build-dist.js` 會把 `tools/` 底下的 `.js`／`.html` 發布到公開網站，部署工具不能公開，所以不放在 `tools/`。
