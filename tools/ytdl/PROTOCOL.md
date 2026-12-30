# YT 下載：網頁 ↔ 外掛 ↔ 下載助手 協定

來源：`unnn3ing-oss/videodownload`（main）。這份是三組（A 外掛背景、B 下載助手、C 網頁）共用的約定，**改動要三方一起改**。

## 固定值
| 項目 | 值 |
|---|---|
| 下載助手代號（Native Messaging host name） | `com.tbx.ytdl` |
| 顯示名稱 | 小編工具箱下載助手 |
| 唯一允許的外掛 | `chrome-extension://odajlpffjjeiliinefhimmbpdeeggckg/`（由 `extension/core/manifest.base.json` 的 `key` 算出；`extension/core/id.js`） |
| 下載助手自動更新來源 | `unnn3ing-oss/socialmediaeditor`、分支 `main`、路徑 `tools/ytdl/host/`（只抓這層的 `*.py`） |
| 安裝檔（網站上的網址） | `https://unnn3ing-oss.github.io/socialmediaeditor/tools/ytdl/installers/ytdl-install-windows.cmd`、`.../ytdl-install-mac.zip` |
| Mac 一行指令 | `curl -fsSL https://raw.githubusercontent.com/unnn3ing-oss/socialmediaeditor/main/tools/ytdl/installers/ytdl-install-mac.sh \| bash` |

## 資料夾分工
| 路徑 | 誰 | 內容 |
|---|---|---|
| `tools/ytdl/ext/` | A | 外掛背景模組（`index.js` 入口，會被 `build.js` 複製到 `extension/tools/ytdl/`）；`ext/lib/` 放背景與網頁共用的純邏輯（queue、format、urls、version、covername、copytext、cover…） |
| `tools/ytdl/host/`、`build_installers.py`、`installer-templates/`、`installers/`、`tests/`、`pytest.ini`、`requirements-dev.txt`、`.github/workflows/ytdl-host.yml` | B | 下載助手（Python）、安裝檔產生器、pytest、CI |
| `tools/ytdl/index.html`、`app.js`、`ytdl.css`、`web/`、`icon.svg`、`thumb.svg`、`TOOL.md`；`shell/install.*` | C | 網頁工具、網頁專用畫面邏輯（queue-view、doctor-view、setup-flow、update-wait、connection、add-flow）；工具箱安裝教學的「也要 YT 下載」勾選 |
| `test/ytdl/*.test.mjs` | A：`ext-*.test.mjs`；C：`web-*.test.mjs` | Node 單元測試（`npm test` 會跑） |

網頁可以直接 `import` `../ext/lib/*.js`（GitHub Pages 會提供 `tools/ytdl/ext/`）。`ext/lib/` 不能用到 DOM；`web/` 不會進外掛。

## 外掛核心提供的掛點（第 0 段已完成）
- `tools/ytdl/ext/index.js` 匯出的**每個函式都是 op**，網頁用 `tb.ext.call('ytdl.<名稱>', payload, { timeout })` 呼叫；`init` 與 `_` 開頭的名稱不是 op。
- op 簽名：`async (payload, sender) => ({ ok: true, data }) | ({ ok: false, error, code? })`。SDK 收到 `ok:true` 時 resolve `data`，否則 reject（`err.message`、`err.code`）。
- `export function init(ctx)`：背景啟動時呼叫一次。`ctx.push(data)` 推給所有訂閱的網頁；`ctx.onSubscribe(fn)`：網頁新訂閱時呼叫 `fn(send)`，用 `send(data)` 先送目前狀態。
- 網頁 `tb.ext.on('ytdl', (data) => …)` 收推播（外掛重新載入後自動再訂閱）。
- 核心只收自己外掛 ID 的訊息；op 不需要再檢查來源（舊版的 panel／web 分流拿掉）。

## op 一覽（`ytdl.<名稱>`；回覆的 `data` 和舊版回覆物件相同，只是去掉 `ok`）
| op | payload | data | 網頁建議 timeout |
|---|---|---|---|
| `get_status` | – | `{ state, ready, detail }`（舊 `status` 快照，不含 `type`） | 5000 |
| `start` | – | `{}`（連線下載助手） | 5000 |
| `set_output_dir` | `{ path }` | `{ outputDir }` | 30000 |
| `doctor` | `{ fix }` | `{ checks, fixed }` | 130000 |
| `diagnostics` | – | `{ text }` | 70000 |
| `update_engine` | – | `{ ytdlpVersion }`（舊版是 host_event 廣播；改成等下載助手回 `engine_updated` 再回覆） | 300000 |
| `update_info` | – | `{ current, hostVersion, latestSha, date, message, hostCount, hostChecked, hasUpdate }`（只比對下載助手檔案；外掛本身的更新由工具箱核心處理） | 60000 |
| `update_apply` | `{ sha }` | `{ count, nothing? }`；完成後背景重新連線下載助手（不 reload 外掛） | 600000 |
| `queue_get` | – | `{ state }` | 5000 |
| `queue_add` | `{ url }` | 舊版 `controller.add` 的回覆 | 60000 |
| `queue_remove` / `queue_retry` | `{ uid }` | `{}` | 5000 |
| `queue_clear` / `queue_start` / `queue_stop` | – | 舊版回覆 | 10000 |
| `queue_copy_text` / `queue_download_cover` | `{ uid }` | 舊版回覆（`{ text }` 等） | 30000 |
| `settings_set` | `{ settings }` | `{}` | 5000 |
| `current_tab` | – | `{ tab }`：作用中分頁是 YouTube／IG 網址時 `{ url, kind, chip, title }`，否則 `null`（外掛 3.10 起，給側邊欄「目前分頁」卡） | 5000 |
| `company_list` | `{ url, limit }` | `{ items:[{ id, url, title, duration, uploaded, views }] }`，公司頻道或播放清單的近期影片；`limit` 最多 100（助手 0.11.x 以前最多 50，超過回 `bad_limit`），`uploaded` 為近似的 epoch 秒，取不到為 `null`；`views` 為讀取當下的觀看次數（助手 0.13.0 起，取自 YouTube 清單的縮寫數字），取不到為 `null` | 120000 |
| `company_download` | `{ url, title, retry? }` | `{ uid }`，背景排入單支 YouTube 影片；完成時佇列項目帶 `fileTicket` | 25000 |
| `company_file_info` | `{ ticket }` | `{ name, size }` | 30000 |
| `company_file_read` | `{ ticket, offset, length }` | `{ data }`，單段最多 512 KiB，base64 編碼 | 30000 |
| `nas_list` | `{ root, month, day, period }`（`period`＝`午間`／`晚間`） | `{ folder, items:[{ name, size, mtime, ticket, license, licenseFile, licenseNote }], truncated }`；資料夾由助手組成 `根目錄\{M}月\{MM}{DD}午間\網新自製純影\TO社群`（每層大小寫不拘），最多 50 支；`licenseNote`：`name_conflict`／`many_notes`／`unreadable`／`null` | 60000 |
| `nas_info` | `{ ticket }` | `{ duration?, thumb? }`：NAS 影片的片長（秒）與 JPEG 預覽圖（base64，長邊 320）；用 ffmpeg 讀影片頭，讀不到的欄位省略，不當成錯誤；只接受 `nas_list` 列出的票證 | 55000 |
| `ig_prepare` | `{ ticket }` | `{ ticket, changed, actions }`：檢查影片是否符合 Instagram Reels 規格（moov 在檔頭、無 edit list、H.264／HEVC、yuv420p、寬 ≤1920、23–60fps、≤25Mbps、AAC ≤48kHz 且 ≤2 聲道）；沒問題回原票證，有問題就整理（容器問題只重新封裝，編碼問題才重新編碼）成助手暫存檔並回新票證，新票證讀完最後一段即自動刪除，原檔不動。只接受本文件的票證；需要 ffmpeg | 1830000 |
| `company_cleanup` | `{ ticket }` | `{ removed }`：上傳完成後刪除該票證（助手自己下載的）那支影片，以及同一支影片在同資料夾登記的封面 `.jpg`；檔案被改動、票證不是助手下載的（例如 NAS）都拒絕 | 30000 |
| `nas_archive` | `{ ticket }` | `{ moved, to }`：把該票證的影片與同名 txt 移到同一個 `TO社群` 資料夾裡的 `已傳`（沒有就建立、不覆蓋，任一名稱被占用就都不移） | 60000 |

公司影片 op 僅接受正式網站的影片發布頁，檔案限由要求該筆下載的瀏覽器分頁讀取。下載助手重啟後舊票證失效，可重新排入以沿用本機封存。下載助手的 `ready.companyTransfer` 表示支援這些操作；`ready.igPrepare` 表示支援 `ig_prepare`（助手 0.11.0 起）；`ready.nasInfo` 表示支援 `nas_info`（助手 0.10.0 起；`company_list` 的每筆也多了近似的 `uploaded` 上傳時間，epoch 秒，可能沒有）；`ready.companyCleanup` 表示支援 `company_cleanup`（助手 0.9.0 起，外掛另有 `company_cover` 取 YouTube 原圖封面，不經過助手）；`ready.nasFolder` 表示支援 NAS 資料夾（`nas_list`、`nas_archive`，助手 0.8.0 起）。NAS 影片票證只授權給發出 `nas_list` 的分頁文件，讀檔沿用 `company_file_info`／`company_file_read`；`nas_archive` 只接受該文件列出的票證，搬完即失效。

拿掉：`ping`（用核心的 `ping`）、`deploy_installer`（網頁直接連到安裝檔）、`update_check/stage/commit/rollback`（只在背景內部用）、外掛資料夾相關（`extupdate`、`deploy`、`folder-store`、`installer`）。

## 推播（`ctx.push(data)` 的 `data`，與舊版 web port 訊息相同）
| `data.type` | 內容 | 何時 |
|---|---|---|
| `status` | `{ type, state, ready, detail }`；`state`：`stopped`／`running`／`not_installed`／`forbidden` | 連線狀態改變、訂閱時 |
| `queue_state` | `{ type, state }` | 清單改變（最多每 200ms 一次）、訂閱時 |
| `update_progress` | `{ type, ...進度 }` | `update_apply` 進行中 |
| `current_tab` | `{ type, tab }`（同上） | 切換分頁、視窗或分頁網址／標題改變（外掛 3.10 起） |

## 下載助手訊息（外掛 ↔ Python，stdio Native Messaging）
與 videodownload 相同（`host/host.py`），只有這些差異：
- 拿掉 `update_ext_*`（外掛檔案由工具箱更新）。
- `update_check`／`update_stage` 的 `files` 名稱是 `tools/ytdl/host/` 底下的檔名（不含路徑），下載位址 `https://raw.githubusercontent.com/unnn3ing-oss/socialmediaeditor/<commit>/tools/ytdl/host/<name>`。
- `doctor` 的 `extensionId` 用來檢查 `allowed_origins`。
- 公司影片的原生命令為 `company_list`、`company_file_info`、`company_file_read`，回覆類型各以 `_result` 結尾。`download`／`enqueue` 的影片可帶 `companyTransfer:true`，成功完成的 `item_done` 才會提供該檔案的讀取票證。

## 實作後的補充（2026-11-15，A／B／C 回報）
- `ext/lib/page.js` 保留（`queue.js` 用到 `classifyTabUrl`）。
- `queue_add`：合法網址即使下載助手未連線也先排進清單（回 `ok:true`），開始下載才檢查連線；壞網址回 `ok:false`。
- 下載助手更新比對用 `GET /repos/unnn3ing-oss/socialmediaeditor/contents/tools/ytdl/host?ref=<commit>`（只列這一層 `*.py`）。`update_info.current`＝下載助手版本，`latestSha`＝GitHub 最新 commit（給 `update_apply`）。
- `update_apply`：`update_stage`→`update_commit` 成功後斷開，約 800ms 後重新 `connectNative`；stage 之後失敗一律 `update_rollback`，rollback 也失敗時提示重新執行安裝檔。
- storage key：`ytdl-queue`、`ytdl-update-info`；鬧鐘 `ytdl-check-update`；不碰 `chrome.action`。
- 下載助手：`install_record.py` 改為 `engine_record.py`（只記引擎）；`update_status` 不再有 `extensionFolder`；`installer.py` 參數 `--keep`（拿掉 `--parent`、`--extension-zip`、`--no-open`、`--no-deploy`）。安裝位置 Windows `%LOCALAPPDATA%\TbxYtdl`、Mac `~/Library/Application Support/TbxYtdl`。
- 網頁：設定步驟是頁內卡片（沒連好才展開）；「安裝外掛教學」呼叫外殼 `tbxShell.openInstall()`，單獨開頁時顯示指路文字。`tb.ext.call` 逾時一律 `no_extension`，外掛是否消失由每 2 秒的 `ping` 判斷。
- 封面檔名規則：`ext/lib/covername.js` 與 `host/covers.py` 必須一致（範例在 `test/ytdl/ext-helpers.test.mjs`）。
