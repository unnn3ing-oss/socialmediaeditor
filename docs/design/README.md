# 設計規範索引（給接手的 AI）

改畫面（HTML／CSS／互動）前讀這份，再依變更範圍讀下列檔案的相關章節，不必全讀。

## 優先順序（衝突時上面的為準）
| 順序 | 檔案 | 用途 |
|---|---|---|
| 1 | `ui/tokens.css` | 實際的 Token 值（色彩、圓角、`--space-*`、`--fs-*`、`.btn` 變體、骨架 `.sk`） |
| 2 | `UI_UX_DESIGN_RULES.md` | 規則（Rule ID、MUST／SHOULD、例外、驗收方式）。本專案已記錄的例外寫在各 Rule ID 段落內（例：SPACE-01 的 `--space-snug: 12px`） |
| 3 | `2026-11-18-ui-refresh-spec.md`、`2026-11-18-ui-refresh-mobile-spec.md` | 全站版面方向：單列 64px 頁首、分類下拉、首頁卡片、工作頁左設定右預覽、手機規範 |
| 4 | `S5-*.dc.html`、`S6-Buttons.dc.html` | 視覺參考稿，數值以 1～3 為準 |
| — | `review-2026-12-01.md` | 實測驗收紀錄（REVIEW-01），列出未通過項目與 C 批優先順序 |

## 必用的共用元件（不要另寫一份）
| 元件 | 檔案 |
|---|---|
| 確認框（危險操作紅鈕） | `ui/confirm.js`（`askConfirm`） |
| 提醒 toast、「先做可復原」 | `ui/toast.js`＋`ui/toast.css`（Token `--toast-*`、`--z-toast`；有底部操作列的工具自己覆寫 `--toast-bottom`）。本地、能完整還原的清除用 `toastUndo`（先清、6 秒內可復原，objectURL 等定案才釋放）；已送到伺服器的操作仍用 `askConfirm`。toast 內可按的動作鈕（復原／重試／查看）一律白底按鈕，不用藍色文字。新提醒不要再自刻 |
| 按鈕回饋（轉圈、打勾、抖動、收合） | `ui/fx.js`、`ui/fx.css` |
| 切換鈕滑塊 | `ui/segslide.*` |
| 捲動提示（取代原生捲軸：還有內容＝邊緣淡出；滑到盡頭才在該側出現 12px 內陰影、3 秒後淡出；放得下＝不顯示） | `ui/scrollfade.css`＋`ui/scrollfade.js`（加 class `sf`，再加 `sf-x`／`sf-y`）。有邊框的卡片把捲動層放在卡片裡面，別把 `sf` 加在有邊框的元素上（mask 會把邊框一起淡出）；沒有框的欄位不要加（陰影會浮在半空）。直向陰影在框底、橫向在左／右對應側 |
| 做圖工具底部工具列 | `ui/dock.css` |
| 連線膠囊 | `ui/connpill.*` |
| 拼圖／尺寸／浮水印共用 | `ui/imgtool/` |
| 畫圖核心（canvas 成品） | `ui/compose/` |

## 必守重點（細節查規則原文）
- 間距只用 4／8／16／24／32／48（`var(--space-*)`），例外 12＝`--space-snug`；2／3／5 光學補償要有理由（SPACE-01／03）。
- 巢狀圓角：內層 ≤ 外層 − 距離（RADIUS-01／02）。
- 控制項高度 32／36／40／44／48；手機可按範圍 ≥ 44。
- 危險操作用 `ui/confirm.js`，預設焦點在「先不要」（IA 5.4）。
- 工具內切換用「隱藏」，不重建畫面（[共用規範的專案專屬規則](../../AGENTS.md#專案專屬規則)）。
- UI 改動不得改變 canvas 成品（框、字型、尺寸、色彩）。
- 交付前用 Playwright 看實際渲染，依 AI-01／REVIEW-01 回報；要給使用者確認才截圖。

## C 批進度（間距換 Token、字級換 `--fs-*`）
2026-12-05 依 `var(--space-` 用量盤點：

| 範圍 | 狀態 |
|---|---|
| `admin/admin.css`、`tools/fbpost/fbpost.css` | ✅ 間距已換（C2），字級未換 |
| `tools/fbpost/rdboard.css`、`tools/fbreports/fbreports.css` | 🚧 部分使用 Token |
| `tools/design`、`tools/pattern`、`tools/linepush`、`tools/fbvideo`、`tools/ytdl`、`tools/livereq`、`tools/collage`、`tools/resize`、`tools/watermark`、`ui/imgtool/base.css`、`shell/*.css` | ⬜ 未換（C3） |

做完一批就更新這張表。

## 工具驗收紀錄（AI-01／REVIEW-01）
- **新聞批次排程社群頭像與文案（2027-01-02）**：社群卡、頁尾、編輯欄、分轉與總覽加上粉專／Threads 頭貼＋平台 icon（`tools/newsbatch/identity.js`）；「可能重複」改「可能已發佈」、時間列「發布」改「上稿」；小編文預設空白。`newsbatch.e2e` 15 項與 `npm test` 通過，看 1440×900、390（假後端、假頭貼）。**例外**：平台 icon 用品牌色寫死（臉書 `#0866ff`、Threads `#000`）。未驗：真實頭貼（需部署後端）、Safari、實機。
- **骨架亮帶改慢改柔（2027-01-02）**：使用者附參考截圖要求慢速柔和。亮帶改寬、105deg 斜、對比降低，2 秒掃一次（原本約 0.75 秒）；`ui/tokens.css`、`ui/fx.css`、linepush、pattern、fbvideo、ytdl、admin 一起改，`prefers-reduced-motion` 照舊停用。看過數據報表骨架的前後對照動畫。未驗：Safari、實機。
- **五個工具載入骨架（2027-01-01）**：排程發布（寬版三欄／A 版面／窄版）、設計、工作手冊、影片發布、數據報表的骨架比照實際版面。`npm test` 1574 通過；fbpost／fbvideo／fbreports／handbook／design／newsbatch e2e 325 通過、1 失敗（`fbreports` 日期區間日曆，未改動的版本同樣失敗）。例外：手冊示例提示條、非管理員的報表標題列、資料筆數相關高度不保證一致。未驗：Safari、實機、外掛側邊欄、正式後端。
- **新聞批次排程載入骨架與換行（2027-01-01）**：`#boot` 骨架比照三欄版面（390 不顯示 RD 欄），卡片縮圖載入前為骨架；卡片標題與膠囊用 `text-wrap: balance`；重複提示縮成「可能重複」（完整說明在 title）。`newsbatch.e2e` 15 項通過，看 1440×660、390。未驗：Safari、實機。
- **值班流量時間軸卡片（2027-01-01）**：使用者看過可操作預覽後要求左右淡出、不要捲軸。沿用 tokens、`ui/scrollfade`、`.sk`。看 1280 與 390 實際渲染（假後端）。**例外**：`.dt-k` 純黑（沿用）、累計瀏覽 40px／800（使用者要求放大）、卡片正方形 288px（手機 280／256）、目前時段置中、時間列色帶（使用者選 D 款）。未驗：實機、Safari、螢幕閱讀器。
- **新聞批次排程右欄比照排程發布網頁版（2027-01-01）**：依使用者要求拿掉縮放拉條；圖上點標題直接改（`fbpost/titleedit.js`）、貼文內容單一框、留言泡泡含警語與第 2、3 則（`fbpost/comments.js`、`ui/warnings`）。`newsbatch.e2e` 14 項通過，看 1440×660、1440×1300、390。**例外**：`tools/newsbatch/compose.css` 抄用 `fbpost.css` 的留言泡泡值（整份引入會蓋掉版面），那邊改版要一起改。**與排程發布差異**：保留超過 15 字的勾選確認；沒有「移除預覽」實驗選項。未驗：真實臉書留言、Safari、實機。
- **新聞批次排程視覺對齊排程發布（2027-01-01）**：第二版預覽（未進 repo）經使用者確認後實作，2359／網新清單依使用者要求不放。RD 欄共用 `tools/fbpost/rdboard.css`，沒有 RD 區段的帳號整欄隱藏；右欄順序比照排程發布手機版、元件為桌機尺寸。`test/e2e/newsbatch.e2e.js` 13 項、`fbpost-wide.e2e.js` 通過，看 1440×660 與 390 實際渲染，無整頁橫向溢位。狀態與時間膠囊改全圓角（取代先前的 6px 例外）。**例外**：分段鈕底 `#e7ecf3`、框 `#cfd6e0`、字 `#475467` 與圓角 14／10px 沿用排程發布 `.seg` 的寫死值。**已知限制**：右欄在 1440×660 需下捲才看得到貼文內容。未驗：真實 RD、Safari、實機、螢幕閱讀器。
- **新聞批次排程多社群工作台（2027-01-01）**：依已確認的 A＋C 互動原型。沿用 tokens、confirm、scrollfade、compose 和 RD 格線計算。桌機左右欄獨立收合，窄版 RD 預設收合，編輯器為抽屜。時間膠囊用全圓角。瀏覽器以假資料檢查 1760、1440、1280 和 390 寬，未驗實機。
- **小 Claude 跨年裝扮：台北 101 與煙火（2026-12-31）**：實際渲染截圖經使用者確認。以 `test/e2e/buddy.e2e.js` 驗收，看 1440×660、1280×800 與發文視窗窄跑道。**例外**：101、煙火與深色漸層為吉祥物裝飾寫死色（同 `--buddy`）。未驗：實機、外掛側邊欄。
- **新聞批次排程 `tools/newsbatch/`（2026-12-30）**：可操作原型 `docs/design/previews/2026-12-30-news-batch.html` 經使用者確認卡片版後實作。以 Playwright（`test/e2e/newsbatch.e2e.js`，假後端、假公司素材）驗收挑稿、避讓、送出、重試、編輯與擋送出，1440×660、1280×700、390 無整頁橫向溢位；沿用 `ui/tokens.css`、`ui/confirm`、`ui/compose`。**例外**：chip 圓角 6px（沿用工作手冊的光學值）。**與原型差異**：獨立工具（使用者指定，不是排程發布分頁）；多了「寫入 RD」「看原稿」「載入更多」；主圖抓不到改出文字圖、卡片加膠囊標註（2026-12-30 使用者要求）；帳號×分類設定（原型 `previews/2026-12-30-news-settings.html` 經使用者確認；管理頁卡片與「發到」下拉，`admin.e2e` 驗 1440×660 無橫向溢位）；確認框改用共用元件。未驗：真實臉書／RD、真公司藍框、Safari、實機、螢幕閱讀器。
- **工作手冊新版編輯器第一版（2026-12-30）**：依使用者提供的 Handbook-Editor 規格（`admin/handbook-editor.js`、`tools/handbook/doc.js`／`doc.css`），與舊編輯器並存。以 `test/e2e/handbook-editor.e2e.js` 驗收打字、中文選字模擬、膠囊、拖曳、復原、存檔失敗、貼上、發布與閱讀、390px、捲動後工具列，看 1440×660、1280×700、390 實際渲染。**例外**：內容色彩與字級用規格值（內文 17px、`#202124`、`#155bd7`），不用介面 Token；區塊把手 20×26px（桌面編輯用）；`#hbCard` 取消裁切讓工具列能黏住。未驗：Mac 注音實機、Safari、螢幕閱讀器、觸控實機。
- **工作手冊新版編輯器：圖片（2026-12-30）**：使用者確認第一版手感後加做。貼上／拖入／選檔、上傳中與失敗重試、換圖、拖曳或方向鍵改寬度、圖說、替代文字、放大；超過 5 MB 自動縮到寬 2400。同一支 e2e 驗收。**例外**：上傳只顯示「上傳中」，沒有百分比（`fetch` 拿不到上傳進度）。未驗：Mac 實機截圖貼上、Safari、觸控拖曳改寬度。
- **工作手冊新版編輯器：收合區、複製文字（2026-12-30）**：收合區一層、不套疊；Tab／Shift+Tab 或把手選單移進移出；閱讀端預設收合，匯出展開。複製成功或失敗顯示在按鈕上。同一支 e2e 驗收。未驗：Safari 剪貼簿、觸控。
- **工作手冊新版編輯器：按鈕、左側分類樹（2026-12-30）**：按鈕只收 http／https／mailto。分類樹 248px（底色 `#f5f7fa`，依規格），搜尋含草稿、可收起、≤768px 收成抽屜；拖曳或 Alt＋↑↓ 排序，先確認再發新版本。同一支 e2e 驗收，看 1280×700、1440×660、390。**與規格差異**：只能排同一分類裡的選單位置與分類先後，不能跨分類拖；分類不能在此新增改名。未驗：觸控拖曳、螢幕閱讀器。
- **工作手冊文件匯出（2026-12-28）**：依原型畫面 08（`admin/handbook-export.js`）。以 `test/e2e/handbook-export.e2e.js` 驗收下載、列印、備份還原，看 1280×700 與產出的 PDF／DOCX（LibreOffice 轉出）。**例外**：紙張預覽固定白底黑字（模擬列印，不用介面 Token）；圖上標註色 `#d9480f`。**與原型差異**：按鈕不再寫「模擬」，JSON 分頁只有系統管理者看得到並多了還原。未驗：Word 實開、Safari、窄版。
- **工作手冊教學製作（2026-12-28）**：依原型畫面 07 實作步驟清單、截圖框選、設定欄與試播（`admin/handbook-steps.js`）。以 Playwright（`test/e2e/handbook-make.e2e.js`）驗收上傳、拖曳框選、換圖待複核、重排、試播、發布後讀者播放，看 1280×700 實際渲染，無整頁橫向溢位。**例外**：框選色 `#f79009`、步驟列小按鈕 28px（桌面編輯用）。**與原型差異**：換圖改為每步各自上傳；沒有「對齊目標元件」（上傳的截圖沒有元件資訊），改用拖曳或百分比輸入。未驗：實機、Safari、螢幕閱讀器、窄版的步驟編輯畫面。
- **工作手冊播放器與直播檢查表（2026-12-28）**：依原型畫面 03、04 實作，播放器改為每步可換截圖。以 Playwright（`test/e2e/handbook-play.e2e.js`）驗收跳步、倒退、重播、跟著做、減少動態、壞圖備援、漏填提示與 1440×600、1280×700、390 版面，看 1440、390 實際渲染。沿用既有分段鈕、按鈕與 Token。**例外**：高亮框 `#f79009`、游標 `#111`、標註圓點 11px 為示意圖上的固定色與尺寸。**與原型差異**：直播檢查表是直播文章裡的區塊，不是獨立頁面；示意圖改為兩張虛構 SVG。未驗：實機、Safari、螢幕閱讀器。
- **管理頁「工作手冊」分頁（2026-12-28）**：依已確認的原型畫面 06 實作內容管理與版本紀錄（`admin/handbook.js`、`handbook.css`）。以 Playwright（`test/e2e/handbook-admin.e2e.js`，打真正的後端程式＋假資料庫）驗收編輯→送審→發布、退回、停用、回復、衝突、登出清畫面，看 1440、1280、390 實際渲染，無整頁橫向溢位。沿用管理頁既有卡片、分頁列、表格與 `ui/confirm`。**例外**：有欄位的對話框（停用、送審、退回、差異）是本分頁自己的 `dialog.hb-dlg`（共用確認框不支援輸入）。**與原型差異**：多了送審／退回（分權決定）；沒有文章拖曳排序、刪除文章（改用停用或放棄草稿）、「看前台」、教學素材與匯出分頁。未驗：實機、Safari、螢幕閱讀器。
- **工作手冊 `tools/handbook/` 閱讀端（2026-12-28）**：原型 `docs/design/previews/2026-12-28-handbook-prototype.html` 經使用者確認畫面流程後實作首頁、搜尋、文章（速查／完整、頁內目錄、停用收合區）、收藏與最近閱讀。以 Playwright（`test/e2e/handbook.e2e.js`，打真正的後端程式＋假資料庫）驗收操作、撤權清畫面與 1440×600、1280×700、390 無橫向溢位，並看 1440、390 實際渲染。沿用 `ui/tokens.css`、`ui/toast`。**例外**：chip 圓角 6px、分段鈕圓角 9px 與內距 3px（沿用原型的光學值）。**與原型差異**：警語與模板是一般文章裡的複製區塊（原型是情境挑選頁）；收藏與最近閱讀存後端；直播演練、動畫播放器（目前列出步驟文字）、後台、匯出屬後續階段。未驗：實機、Safari、螢幕閱讀器。
- **今日 RD 移到操作區上方、矮螢幕間距（2026-12-27）**：預覽截圖經使用者多輪確認（v5）後實作。「今日 RD」在模式列分隔線下方整列、橫跨圖片預覽與文章網址；固定一行，過多時左右滑（`sf sf-x`，有框外層、漸層在內層 `.rdc-track`）。`max-height: 760px` 的電腦版收緊模式列（上下各 8px、按鈕 30px）、RD 狀態四周、版型鈕與底部按鈕（36px）；預覽最小值 180→150px。以 Playwright 看 1440×598 實際渲染，左欄版型鈕不被擋。**例外**：分段鈕內距 2px（沿用緊湊分段鈕的光學補償）。
- **重新整理按鈕與控制項尺寸（2026-12-26）**：預覽 `docs/design/previews/2026-12-26-reload-buttons.html`（v2：淺藍、保留文字）經使用者確認後實作。重新整理類按鈕一律加 `.btn-reload`（`ui/fx.css`，Token `--reload-*`）：淺藍 → 讀取中淡黃深黃圈 → 成功綠底打勾／失敗紅色抖動；公司頻道、網新影、已排程／已發佈、送出紀錄、今日 RD 已套用，管理頁與數據報表未改。桌面版公司頻道列與網新影控制項改 30px，午間／晚間貼合內容；貼文按鈕改「貼文 ↗」「重發」。以 Playwright 看 1280×700 與 390 實際渲染，`npm test` 與 fbpost／fbvideo 相關 e2e 驗收（`fbpost.e2e.js` 兩項照片框案例改動前即失敗）。**例外**：寬版右欄貼文按鈕左右內距用 6px（8px 會差 1px 換行，SPACE-03 光學補償）。
- **不改版面的小修（2026-12-21）**：(1) 直播需求單「清空」改為可復原（共用 `toastUndo`，原稿與卡片上手改內容、勾選一起放回；清空後已有新內容就不蓋掉）。(2) 選中的分段鈕（`ui/imgtool/base.css`、`tools/design/design.css`）不再蓋掉鍵盤焦點框。(3) 圖片套版上傳框支援 Enter／空白鍵。(4) 尺寸、拼圖、浮水印放進非圖片檔會顯示略過原因（`tb.files.bind` 新增 `passRejected`）。(5) `.card` 的手形游標與浮起只給 `a`／`button` 卡片。(6) 首頁卡片進工具後焦點移到工具。以 `test/e2e/smallfix.e2e.js` 驗收，並看直播需求單 1280／390 實際渲染，無橫向溢位。沿用既有元件與 Token，無新增例外。審核報告列的 LINE 推播分段鈕經查是無人使用的舊樣式，實際分頁鈕未蓋掉焦點框，未改。
- **管理頁解除鎖定（2026-12-21）**：預覽（真實管理頁加假資料，未進 repo）經使用者確認後實作：授權名單「鎖定中」下方窄版「解鎖」、解鎖區「解除管理密碼冷卻」。以 Playwright（`test/e2e/admin.e2e.js`）驗收點擊、權限與隱藏狀態，並看 1180／390 實際渲染，無整頁橫向溢位。沿用既有按鈕樣式與間距 Token，無新增例外。與預覽差異：無。
- **視覺換新 V2 方案 A「藍白精緻」（2026-12-21）**：預覽 `docs/design/previews/2026-12-21-ui-refresh-v2.html`（A／B／C 三版）經使用者選定 A 後實作。`ui/tokens.css`：`--stage #f4f6fa`、`--fill #edf1f7`、`--line #dfe5ee`、`--text #121b2b`、`--muted #4f5d73`、`--accent-strong #0b49c9`、`--accent-soft #e8f0ff`；圓角 控制項 12→10、卡片 18→16、選單 14→12（對話框維持 20）；新增 `--shadow-lift`，`.card:hover` 加浮起陰影。`shell/shell.css`、`shell/showcase.js`：首頁卡片的工具圖示加淡藍底塊（`.tile`）、標題字距微調。以 Playwright 看首頁實際渲染（1280、390，11 張卡片，無橫向溢位、無 JS 錯誤）。**與預覽差異（未做）**：首頁搜尋框與「最近用過」屬新功能，不在視覺換新範圍，待另行確認；預覽的 `--line-strong` 較淺（`#8493a8`），實作維持 `#7d8da3` 以保控制項框線對比。**外掛側欄色值已同步（外掛 4.31，2026-12-21）**：`extension/core/sidepanel.css` 自有一份數值，只換顏色（底 `#f4f6fa`、框線 `#7d8da3`、文字 `#121b2b`、主色 `#155eef`／`#0b49c9`、危險 `#d92d20`、新增 `--fill`），膠囊按鈕與圓角形狀不動；以 Playwright 看「狀態與更新」頁渲染（380 寬，無橫向溢位）；發文與 YT 下載分頁是嵌入網站 iframe，跟網站 Token，未另外截圖。**未做**：各工具內寫死的舊色碼（`#182230` 等，見 `ui/toast.css`、`ui/dock.css`、`tools/pattern`、`tools/fbpost`）待 C 批逐步換 Token。`npm test` 1369 過 3 敗、`shell.e2e.js` 2 項失敗，皆與還原改動後的基線相同（環境無法連 `workers.dev`），非本次造成。
- **共用 toast 與「復原」第一批（2026-12-19）**：可操作預覽 `docs/design/previews/2026-12-19-toast-undo.html` 經使用者確認（5 項皆採建議值：復原 6 秒、錯誤不自動消失、底部置中、Ctrl／⌘＋Z、先改圖工具「全部清除」）後實作。新增 `ui/toast.js`、`ui/toast.css`、`ui/tokens.css` 的 `--toast-*`／`--z-toast`；拼圖、尺寸、浮水印、圖片套版的「全部清除」由確認框改為先清、可復原（`toastUndo`），圖片套版原有的自刻 toast 一併換成共用版。以 Playwright（`test/e2e/{collage,resize,watermark,pattern}.e2e.js`，含新增的復原與「清除後又編輯不蓋掉」案例）看實際渲染與操作；1280 與 390 無橫向溢位，toast 在底部工具列上方留 14～17px，手機動作鈕 44px。沿用 Token，無新增例外。**未做**：postlog（`#101828`）、數據報表與影片發布（`#1f2328`）、LINE 推播、外殼 `acct-toast`、fbpost RD 看板仍是各自的 toast，逐工具遷移；fbpost／fbvideo 的清除類確認尚待評估；外掛側欄窄寬下的 toast 位置待遷移外掛內工具時驗證。這 4 個工具不在外掛內，外掛不升版。
- **頂欄小 Claude（2026-12-19；後續加外掛側邊欄新增發文標題列、游標反應、打字陪伴）**：預覽 `docs/design/previews/2026-12-19-header-claude-buddy.html` 經使用者確認後實作；以 Playwright（`test/e2e/buddy.e2e.js`）看實際渲染與操作，寬度 1280 與 390，390 隱藏、無橫向溢位，下拉選單不被蓋住。與預覽一致；顏色 `#d97757` 為吉祥物專用寫死色（非 Token，裝飾用，例外）。
- **小 Claude 節慶／季節裝扮（2026-12-21）**：預覽 `docs/design/previews/2026-12-21-buddy-seasonal.html` 經使用者確認後實作；資料與日期判斷在 `ui/buddy-theme.js`（農曆節日查 2026–2030 日期表，2026、2027 已對人事總處辦公日曆表，2028–2030 待公告後核對；表外年份退回 Intl 農曆），畫法在 `ui/buddy.js`／`ui/buddy.css`。以 Playwright 固定日期看頂欄實際渲染（聖誕、春節、中秋）與外掛側邊欄（帽子跳起來不超出頁面、不顯示飄落物）。與預覽一致，另修兩處：戴帽子時對話泡泡上移、側邊欄戴帽子時跳得矮一點。配件顏色與 `--buddy` 同屬吉祥物裝飾用寫死色（例外）。
- **小 Claude 場景小物（2026-12-21）**：預覽 `docs/design/previews/2026-12-21-buddy-scenes.html` 經使用者確認後實作；12 款裝扮各配一個固定站在跑道左邊、在小 Claude 後面的小物（資料 `ui/buddy-theme.js` 的 `SCENES`，畫法 `ui/buddy.js`、`ui/buddy.css` 的 `.bd-scene`），網頁頂欄與外掛側邊欄都顯示。白色小物（雪人、玉兔、幽靈）描淡藍灰邊、海灘傘條紋改黃色，白底才看得清楚。以 Playwright 固定日期看頂欄（冬、聖誕、春節、中秋）與側邊欄實際渲染，與預覽一致。
- **影片發布「NAS 資料夾」（2026-12-19）**：預覽 `docs/design/previews/2026-12-19-fbvideo-nas-folder.html` 經使用者確認後實作；以 Playwright（`test/e2e/fbvideo.e2e.js`）看實際渲染與操作，寬度 1280 與 390，390 無橫向溢位。沿用 `ui/tokens.css` Token 與既有 `.dlg`、`.seg`、`.btn`、`yt-pending` 樣式，無新增例外。與預覽差異：依使用者後續要求，由對話框改為頂部獨立分頁（YouTube 影片與發佈列表之間，加入後跳到發佈列表）；根目錄不寫死（改存瀏覽器、「恢復預設」改「清除」）、讀取進度放左欄。未做：鍵盤方向鍵切午間／晚間。
- **發文紀錄 `tools/postlog/`（2026-12-17）**：可操作預覽 `docs/design/previews/2026-12-17-postlog.html` 於 2026-12-17 經使用者確認後實作；實作後以 Playwright（`test/e2e/postlog.e2e.js`）看實際渲染與操作，寬度 1280 與 390，390 無橫向溢位。沿用 `ui/tokens.css` 的間距與字級 Token。**例外**：`tools/postlog/postlog.css` 的 `.toast` 底色 `#101828` 為寫死色碼（未用 Token）；站內其他工具的 toast 也各自寫死（`tools/fbreports/fbreports.css`、`tools/fbvideo/fbvideo.css` 用 `#1f2328`），沒有共用 toast Token，屬既有慣例，待日後統一 toast 時一併換。未做：頁籤方向鍵操作（a11y）。
- **排程發布手機版列表工具列＋新增發文 ①（2026-12-20）**：預覽 `docs/design/previews/2026-12-20-fbpost-mobile-filters.html`、`2026-12-20-fbpost-mobile-compose.html` 經使用者確認後實作（`tools/fbpost/listbar.js`、`mnew.js`、`fbpost.css` 手機段）；以 `test/e2e/fbpost-mobile.e2e.js` 驗收 390px 實際渲染與操作，`fbpost.e2e.js` 的 390／320 無橫向溢位仍通過。沿用 `ui/tokens.css` Token 與網頁版 `.seg`／`.soft-btn`／`.xbtn` 樣式，觸控區皆 ≥44px；抽屜有 `role=dialog`／`aria-modal`、焦點圈住與 Esc 關閉。例外：抽屜與網址卡片的 z-index（70／71、60）為固定值，未進 Token；toast 色（`--toast-bg`）借用給網址卡片。未做實機驗證。
- **發文紀錄設定頁「同事的其他工具帳號」（2026-12-18）**：預覽 `docs/design/previews/2026-12-18-postlog-staff-accounts.html` 經使用者確認後實作；以 Playwright（`test/e2e/postlog.e2e.js`）驗收實際渲染與操作，寬度 1280 與 390，390 無橫向溢位、每列上下排。沿用 `ui/tokens.css` 的間距、色與圓角 Token，無新增例外。設定頁籤與面板由 `settings.js` 在 `canEdit===true` 時才建立，沒權限者 DOM 無同事資料。
