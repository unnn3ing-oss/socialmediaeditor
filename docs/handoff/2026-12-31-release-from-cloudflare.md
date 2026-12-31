# 安裝與更新改從 Cloudflare 取檔（GitHub 改私人前置作業）

使用者 2026-12-31 選定方案 A：檔案由 `toolbox-site` 提供，全部搬完、同事都更新後，GitHub 才改私人。

## 第一階段（外掛 4.40；GitHub 維持公開）
- `build-dist.js` 產生 `dist/release/latest.json` 與 `release/blob/<git blob SHA>`（外掛、下載助手 `*.py`、安裝檔）。檔案公開，不需登入。
- 外掛更新、下載助手更新、網頁「安裝外掛」改讀 `/release/`。下載助手（Python）不用改：檔案內容本來就由外掛附上。
- 舊站（github.io）安裝頁跨網域讀新站的 `/release/`。
- 已裝 4.31 以下的人仍向 GitHub 更新，更新一次拿到 4.40 之後才改向新站。

## 尚未做
- 第二階段：確認所有同事都是 4.40 以上（漏掉的人改私人後要重裝）。
- 第三階段：Mac 一行指令（`tools/ytdl/web/constants.js`，仍指向 raw.githubusercontent.com）；舊站隱私權政策／資料刪除網址（先查 Meta 後台，`server/fb/threads.js` 仍指向 github.io）；外掛 `host_permissions` 移除 GitHub；下載助手 `selfupdate.py` 的 GitHub 備援位址。
- 第四階段：改私人後確認 Cloudflare 仍能自動部署、安裝與更新正常；GitHub Actions 私人 repo 額度未查證。
