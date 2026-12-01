# UI/UX Design Rules

本文件適用於 Claude、Claude Code 或其他協助設計、實作及審查 UI 的 AI。依全域原則判斷，再套用與變更範圍相關的 Rule ID。每次 UI 變更都依 `AI-01` 和 `REVIEW-01` 執行。

**內容基準** 原對話「條列內容寫規則」中可讀取的完整 WritingBlock `82641`。原文依原有章節保留，各 Rule ID 段落補充實作、例外、驗收方式及來源。

**影片來源狀態** 標為 `VID-*` 的原則沿用前次依代表影格、畫面字幕和視覺範例所做的整理。本次未檢視原影片或音訊，也未重新驗證前次對影片的歸因。來源代碼詳見第 9 節。

## 0. Global Design Principles｜全域設計原則

以下規範適用於所有 UI 設計、前端開發、元件建立、既有介面重構與 Design Review。

- MUST：必須遵守。
- SHOULD：原則上應遵守，允許有明確理由的例外。
- MUST NOT：禁止使用。

核心原則：

- 一致性優先於裝飾性。
- 光學平衡優先於單純數值對稱。
- 資訊層級優先於視覺裝飾。
- 降低使用者的認知負擔與操作成本。
- 所有設計決策應具有明確的目的。
- 優先使用既有 Design Tokens 與共用元件，不得重複建立相同功能的樣式。
- 不得為了讓介面看起來精緻而增加不必要的操作步驟。

### `GLOBAL-01`｜全域決策

- **MUST** 重用適用的 Design Tokens 與共用元件，維持一致的資訊層級與操作方式。
- **MUST NOT** 為裝飾增加多餘的操作步驟，或複製已有同功能的樣式。
- **例外** 既有元件缺少必要功能時，可擴充共用元件。記錄受影響的行為與使用範圍。
- **驗收** 比對同類畫面與元件，確認重用關係，並走一次主要任務以確認步驟、資訊層級與操作成本。
- **來源** `ENG-BASE`。

## 1. Spacing System｜間距系統

### 1.1 統一間距尺度

MUST 使用統一的 Spacing Scale：

- 4px：Micro
- 8px：Tight
- 16px：Default
- 24px：Comfortable
- 32px：Section
- 48px：Large Section

MUST NOT：

- 隨機設定 Margin、Padding 或 Gap。
- 在沒有合理原因的情況下使用 13px、15px、19px、22px 等任意數值。
- 在不同頁面對相同元件使用不同的間距標準。

#### `SPACE-01`｜統一間距尺度

- **理由** 共用尺度讓跨頁的相同元件維持一致，降低維護成本。
- **例外** 受控光學補償依 `SPACE-03` 處理。專案若已有不等值的間距尺度，依 `AI-01` 記錄衝突與影響。
- **本專案已記錄的例外**（2026-12-01，C2）：`--space-snug: 12px`，用於卡片與列表內距（8px 太擠、16px 太鬆）。2／3／5／18px 等光學補償暫時保留原值（`SPACE-03`）。
- **驗收** 抽查主要容器、元件與列表的 Margin、Padding、Gap，確認可追溯至 Token 或已記錄的例外。

```css
:root {
  --space-micro: 4px;
  --space-tight: 8px;
  --space-default: 16px;
  --space-comfortable: 24px;
  --space-section: 32px;
  --space-large-section: 48px;
}
```

- **來源** `VID-SPACE`（統一尺度）、`ENG-BASE`（Token 管理）、`ENG-NEW`（CSS 與驗收）。

### 1.2 語意化間距

優先使用以下三種間距：

- Tight：8px，具有高度關聯的元素。
- Default：16px，一般元件間距。
- Section：32px，不同功能區塊間距。

群組內間距 MUST 小於群組間距。

優先透過留白建立資訊分組，而不是依賴大量邊框、分隔線、背景色與巢狀卡片。

#### `SPACE-02`｜用語意間距分組

- **SHOULD** 優先選用 8／16／32px；其餘尺度仍可用於符合語意的情況。
- **MUST** 讓同一群組內的間距小於群組之間的間距。
- **例外** 若留白無法單獨辨識分組，可用清楚的標題或必要的分隔線輔助。
- **驗收** 比較群組內外的實際渲染間距，確認使用者能快速辨識哪些項目屬於一組。前次整理的對照範例採群組內 8px、群組間 32px。

```css
.settings-sections { display: grid; gap: var(--space-section); }
.settings-group { display: grid; gap: var(--space-tight); }
```

- **來源** `VID-SPACE`、`ENG-NEW`。

### 1.3 文字與 Padding

- Padding SHOULD 根據 Font Size、Line Height 與文字視覺高度調整。
- 允許為光學對齊使用非標準間距。
- 光學修正應封裝於共用元件，不應散落於各頁面。
- 不得單純依靠相同 Padding 判定視覺是否平衡。

#### `SPACE-03`｜依字體調整內距

- **理由** Line Height 的外框與文字實際可見高度有差異，同一組 Padding 可能產生不均衡的留白。
- **例外** 可封裝有明確目的的非尺度值。前次整理舉例為按鈕內距由 8px 調整為 10px。
- **驗收** 在實際字體、字級、行高及換行狀態下檢查光學平衡，並確認補償集中在共用元件。
- **來源** `VID-SPACE`、`ENG-BASE`（共用元件封裝）。

### 1.4 Grid Alignment

- 使用 8px Grid 作為主要版面對齊基準。
- 檢查主要容器、卡片、表單與按鈕邊緣。
- 避免累積間距造成版面偏移。
- 允許文字、細邊框與光學補償存在合理例外。

#### `SPACE-04`｜檢查 8px 網格

- **MUST** 檢查跨元件與整頁的主要邊緣，定位 Margin、Padding、Line Height 疊加造成的偏移。
- **例外** 文字基線、細邊框及光學補償可偏離 8px 倍數。
- **驗收** 使用網格或量測工具核對卡片、表單、按鈕與各區塊邊緣，辨識刻意的例外。
- **來源** `VID-SPACE`、`ENG-NEW`。

## 2. Border Radius｜圓角系統

### 2.1 Nested Corners

巢狀元件應優先維持同心圓角（Concentric Corners）。

基本公式：

innerRadius = outerRadius - padding - borderWidth

範例：

- Outer Radius = 12px
- Padding = 4px
- Border = 1px
- Inner Radius = 7px

MUST NOT：

- 直接對所有巢狀元件套用相同的 Border Radius。
- 忽略 Border Width 對圓角的影響。
- 讓內外圓弧產生明顯不協調的視覺效果。

#### `RADIUS-01`｜計算同心圓角

- **MUST** 在相鄰邊緣接近且偏移一致時，從外層圓角扣除外層 Padding 與 Border Width。適用於卡片內的按鈕、圖片、輸入框與圓角容器。
- **例外** 偏移不均、四角半徑不同或使用橢圓圓角時，按實際角落與軸向檢查。距離較大時改用 `RADIUS-02`。
- **驗收** 以外層 12px、Padding 4px 試算：無邊框為 8px，有 1px 邊框為 7px。目視確認內外圓弧協調。
- **來源** `VID-RADIUS`、`ENG-NEW`（偏移不均與驗收）。

### 2.2 圓角例外與過渡

當內外元件距離較近時，優先維持同心圓角。

當距離增加時：

1. 逐步縮小內層圓角。
2. 過渡階段以外層圓角的一半作為建議下限。
3. 距離足夠大時，逐步恢復內層元件自身的圓角規格。

不得將同心公式無條件套用於所有距離。

#### `RADIUS-02`｜過渡下限與恢復

- **SHOULD** 在距離增大時以外層半徑的一半作為過渡參考，並在更遠時回到內層元件自身的圓角 Token。
- **例外** 有意使用直角且符合元件語意時，按實際設計評估。遠距離切換點依元件尺寸、實際留白與自身圓角決定。
- **驗收** 外層 12px、邊緣距離達 6px 時，驗證過渡範例為 6px。另測更遠的版型，確認可逐步恢復元件自身的圓角。
- 下例示範接近與過渡階段。若版型需要多段恢復，依實際間距加入中間值；標示為遠距離的變體直接採自身 Token。

```css
.card {
  --outer-radius: 12px;
  --inset: var(--space-micro, 4px);
  --border-width: 1px;
  border: var(--border-width) solid var(--color-border, currentColor);
  padding: var(--inset);
  border-radius: var(--outer-radius);
}

.card__inner {
  --own-radius: 8px;
  --concentric-radius: calc(var(--outer-radius) - var(--inset) - var(--border-width));
  border-radius: max(calc(var(--outer-radius) / 2), var(--concentric-radius));
}

.card[data-inset="far"] > .card__inner {
  border-radius: var(--own-radius);
}
```

- **來源** `VID-RADIUS`（半徑與過渡原則）、`ENG-NEW`（CSS 與切換條件）。

## 3. Button Geometry｜按鈕幾何與光學對齊

### 3.1 Optical Alignment

- 按鈕必須考慮實際視覺重量，而非只考慮數學中心。
- 膠囊按鈕的圓弧會減少有效留白面積。
- 文字靠近圓弧的一側應進行光學留白補償。
- 圓形圖示應盡可能與按鈕端點圓弧保持同心。
- 圖示與文字應分別計算間距。

#### `BUTTON-01`｜按光學重量校正膠囊按鈕

- **MUST** 評估文字、圖示與弧形端點的實際留白。文字側可增加光學內距，圓形圖示則盡量對齊端點圓弧中心。
- **例外** 不規則或非圓形圖示可依圖形的實際視覺重心校正。
- **驗收** 在實際字體與尺寸下檢查兩端，同時比對圓形圖示中心、文字留白及可見重心。
- **來源** `VID-PILL`、`ENG-NEW`。

### 3.2 Button Variants

必須分別考慮以下元件：

- Text-only Button
- Leading Icon Button
- Trailing Icon Button
- Icon-only Button

不得使用完全相同的 Padding 規則處理所有按鈕類型。

#### `BUTTON-02`｜定義四種按鈕變體

- **MUST** 分別檢查純文字、前置圖示、後置圖示與純圖示。純圖示按鈕應有可辨識的無障礙名稱。
- **例外** 特定尺寸或字體下，部分變體可恰巧共用數值，仍須驗收每種變體。
- **驗收** 四種變體並排檢查，確認前置與後置圖示的留白修正落在對應方向。
- **來源** `VID-PILL`（四種變體）、`ENG-NEW`（無障礙名稱與驗收）。

### 3.3 Icon Alignment

- 圖示尺寸應與文字行高建立合理比例。
- 圖示與文字之間的 Gap 應保持一致。
- 使用 CSS Logical Properties 處理前後圖示間距。
- 優先使用 CSS Variables 與相對單位建立可縮放元件。
- 不得使用大量單次性的 margin-left、margin-right 或 translate 修補共用元件。

#### `BUTTON-03`｜圖示比例與邏輯方向

- **MUST** 以 logical properties 指定起點與終點，內部 Gap 維持一致。
- **SHOULD** 使用相對單位與 CSS 變數，集中管理圖示尺寸與光學補償。
- **例外** 單一圖示資產若存在異常視覺中心，可在共用圖示或按鈕變體內做明確校正。
- **驗收** 檢查至少兩種實際使用尺寸，並測試專案支援的文字方向。以下比率為起始範例，實作需依字體與圖示調整。

```css
.pill {
  --pill-height: 2.5em;
  --pill-icon: 1.25em;
  --pill-icon-inset: calc((var(--pill-height) - var(--pill-icon)) / 2);
  --pill-text-inset: 1em;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: var(--pill-height);
  border: 0;
  border-radius: 9999px;
  padding-block: 0.375em;
  padding-inline: var(--pill-text-inset);
  gap: 0.5em;
  line-height: 1.25;
  box-sizing: border-box;
}
.pill__icon { inline-size: var(--pill-icon); block-size: var(--pill-icon); flex: none; }
.pill--leading { padding-inline-start: var(--pill-icon-inset); }
.pill--trailing { padding-inline-end: var(--pill-icon-inset); }
.pill--icon-only { inline-size: var(--pill-height); padding: 0; }
```

- **來源** `VID-PILL`、`ENG-BASE`（邏輯方向與共用元件）、`ENG-NEW`（CSS、比例與驗收）。

## 4. Loading & Progress｜載入與進度回饋

### 4.1 Loading Feedback

根據預期等待時間選擇回饋方式：

- 1 秒內：維持介面穩定，避免不必要的載入閃爍。
- 超過 1 秒：提供 Spinner 或明確載入狀態。
- 超過 10 秒：提供進度條或具體任務狀態。
- 長時間且可取消的任務：提供 Cancel 操作。

#### `PROGRESS-01`｜依等待時間選擇回饋

- **MUST** 讓載入回饋隨實際等待時間提升，並保留可取消任務的取消行為。以超過 10 秒作為長任務的操作門檻；若任務無法安全取消，提供目前工作狀態。
- **例外** 立即停用重複提交等必要保護可以先行，視覺回饋依實際需要切換；預知長任務時，可提前顯示具體工作狀態。
- **驗收** 模擬 0.8、2、12 秒及無法估算時長的任務。檢查短任務避免閃爍、中長任務有適當回饋、可取消任務的操作會真正生效。
- **來源** `VID-PROGRESS`、`ENG-BASE`、`ENG-NEW`。

### 4.2 Progress Behavior

- 在不影響任務依賴與正確性的情況下，優先執行耗時較長的步驟。
- 避免進度條長時間完全靜止。
- 可使用反向條紋動畫改善等待感受。
- 避免長時間停留在 90% 至 99%。
- 進度達到 100% 必須代表任務確實完成。

#### `PROGRESS-02`｜呈現真實且持續的狀態

- **SHOULD** 在依賴與結果允許時將較耗時的步驟前置，並以真實的階段、計數或狀態減少停滯感。
- **MUST** 等全部必要步驟完成才顯示 100%。
- **例外** 遇到不能重排或無法量測的收尾工作，顯示如「正在完成最後處理」的真實狀態。反向條紋屬可選視覺回饋。
- **驗收** 模擬進度停在 90% 至 99% 與最後處理延遲，檢查狀態文案和完成時機。採用條紋時，確認移動方向與進度成長方向相反。
- **來源** `VID-PROGRESS`、`ENG-BASE`。

### 4.3 Truthful Feedback

MUST NOT：

- 捏造進度百分比。
- 使用與真實工作狀態無關的假進度。
- 在任務尚未完成時顯示成功。
- 提供無法真正執行的取消按鈕。

如果無法計算實際進度，使用 Indeterminate Progress。

優先顯示具體工作內容，例如：

- 正在上傳 30 / 50 張照片
- 正在處理第 2 / 4 個步驟
- 正在驗證資料
- 正在產生預覽
- 正在完成最後處理

動畫應支援 prefers-reduced-motion。

#### `PROGRESS-03`｜可驗證的進度與取消

- **MUST** 可量測時顯示實際工作量，例如「已完成 30 / 50 張」對應 60%。無法量測時使用不確定進度與目前的工作狀態。可優先採原生 `<progress>`，設定可辨識的名稱，有確定值時填 `value` 和 `max`，不確定時省略 `value`。
- **例外** 取消需等待回應時，可先顯示「正在取消」。取消失敗時說明目前結果。
- **驗收** 測量可量測與不可量測兩種模式、完成、失敗、取消，以及開啟減少動態效果時的可用性。

```css
/* 套用於自訂條紋覆層。填滿寬度由真實任務狀態提供。 */
.progress__stripe {
  --stripe-period: 12px;
  background: repeating-linear-gradient(
    90deg, transparent 0 6px, rgb(255 255 255 / 25%) 6px var(--stripe-period)
  );
  animation: progress-stripe 0.8s linear infinite;
}
@keyframes progress-stripe {
  to { background-position-x: calc(-1 * var(--stripe-period)); }
}
.progress:dir(rtl) .progress__stripe { animation-direction: reverse; }
@media (prefers-reduced-motion: reduce) {
  .progress__stripe { animation: none; }
}
```

- **來源** `VID-PROGRESS`（工作狀態與反向條紋）、`ENG-BASE`（真實性、取消、減少動態）、`ENG-NEW`（元素語意、CSS 與測試情境）。

## 5. Information Architecture｜資訊架構

### 5.1 Semantic Grouping

- 根據功能與語意建立資訊分組。
- 每個群組應具有清楚的標題。
- 不得將大量不相關的設定放入同一個容器。
- 使用者應能透過掃視快速定位所需功能。

#### `SETTINGS-01`｜依功能分區

- **MUST** 依任務分組並加上可掃視的標題，例如帳號、偏好設定與支援。
- **例外** 僅有一個短小且單一目的的群組時，可用頁面標題指明範圍。
- **驗收** 逐列核對群組歸屬，從設定首頁掃視即可定位各類功能。
- **來源** `VID-SETTINGS`、`ENG-NEW`。

### 5.2 Visible Current State

設定列表應直接顯示目前設定值。

例如：

- 語言：繁體中文
- 外觀：深色模式
- 時區：UTC+8
- 通知：已啟用

不得要求使用者進入下一層頁面才能確認目前設定值。

#### `SETTINGS-02`｜在列表呈現目前值

- **MUST** 在列表列上顯示當前值，可在列尾顯示，或在窄版排到標籤下方。Toggle 可直接顯示其二元狀態。
- **例外** 敏感值可遮罩並保留可辨識的狀態。尚未載入的值可用對應狀態呈現。
- **驗收** 在寬窄版皆能讀到語言、外觀、時區及通知等目前值，修改後回列表可確認新狀態。
- **來源** `VID-SETTINGS`、`ENG-NEW`。

### 5.3 Interaction Affordance

根據實際操作行為選擇適當的互動暗示：

- Chevron Right：進入下一層頁面。
- Toggle：開啟或關閉二元設定。
- Checkmark：目前選取的項目。
- Button：執行明確操作。
- Dropdown：從多個選項中選擇。

不得為了視覺一致性，對所有列表項目加入相同的互動圖示。

#### `SETTINGS-03`｜讓互動暗示對應行為

- **MUST** 依實際操作選用導航、二元切換、選中狀態、直接操作或多選項控制。
- **MUST NOT** 為視覺一致而給 Toggle、直接執行的按鈕或登出加上導航箭頭。
- **例外** 平台若有既定導航圖示，可用等效暗示，並維持清楚、可辨識的導航語意。
- **驗收** 逐列點擊並檢查鍵盤可操作性，核對導航箭頭、Toggle、Checkmark、Button、Dropdown 與實際結果。
- **來源** `VID-SETTINGS`、`ENG-BASE`（互動對照）、`ENG-NEW`（驗收）。

### 5.4 Destructive Actions

- 危險操作必須與一般操作分離。
- 刪除帳號等高風險操作應放在頁面底部或獨立 Danger Zone。
- 使用明確的危險操作語意與色彩。
- 不得只依賴紅色傳達危險性。
- 不可逆操作必須具有適當的確認機制。

#### `SETTINGS-04`｜隔離危險操作

- **MUST** 使用獨立區塊與明確文案。刪除帳號等高風險操作在設定頁底部或獨立 Danger Zone，並以危險色輔助。
- **MUST** 對不可逆操作確認具體行為及影響，提供退出確認的方式。
- **例外** 有確實可用的復原機制時，可依操作風險評估確認方式；不可逆操作仍須確認。
- **驗收** 不依靠色彩也能辨識「刪除帳號」與其後果。測試退出確認可返回，確認後才執行刪除。

```css
.settings-danger {
  margin-block-start: var(--space-section);
  padding-block-start: var(--space-default);
  border-block-start: 1px solid var(--color-border, currentColor);
}
.settings-danger__action { color: var(--color-danger, #a11b1b); }
```

- **來源** `VID-SETTINGS`（底部、分組、危險色）、`ENG-BASE`（文案與確認機制）、`ENG-NEW`（CSS 與驗收）。

## 6. Responsive Consistency｜跨裝置一致性

- Desktop、Tablet、Mobile 必須共用相同的設計語言。
- 使用相同的 Spacing、Radius、Typography 與 Color Tokens。
- 允許根據螢幕尺寸調整版面結構與間距密度。
- 不得只是將桌面介面等比例縮小至手機。
- 不得因響應式版面而破壞資訊層級、操作暗示與功能完整性。

### `RESP-01`｜共享設計語言與功能

- **MUST** 共用 Spacing、Radius、Typography 與 Color Tokens，維持功能、資訊層級與操作暗示。
- **例外** 可依專案斷點採用較緊密的 Token、換行、堆疊或重新配置欄位，並保留清楚的閱讀與操作順序。
- **驗收** 在手機、平板與桌面實際渲染，包含專案斷點的前後寬度。逐一確認主要操作、設定狀態與意外的水平捲動。下例的 48rem 是示範值，採用時依專案斷點調整。

```css
.settings-layout { display: grid; gap: var(--space-default); min-inline-size: 0; }
@media (min-width: 48rem) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: var(--space-section);
  }
}
```

- **來源** `ENG-BASE`、`ENG-NEW`。

## 7. Design Review｜設計驗收

每次建立或修改 UI 後，必須執行以下檢查：

- [ ] 所有主要間距符合 Spacing Scale。
- [ ] 不存在無理由的 Magic Numbers。
- [ ] 相關元素具有明確的視覺分組。
- [ ] 群組內間距小於群組間距。
- [ ] 巢狀圓角具有合理的幾何關係。
- [ ] 圓角計算已考慮 Border Width。
- [ ] 膠囊按鈕具有合理的光學對齊。
- [ ] 前置及後置圖示的間距正確。
- [ ] 主要版面符合 Grid Alignment。
- [ ] 載入狀態與實際任務一致。
- [ ] 長時間任務具有適當回饋。
- [ ] 目前設定值清楚可見。
- [ ] 導航與操作暗示符合實際行為。
- [ ] 危險操作與一般操作分離。
- [ ] 不存在不必要的操作步驟。
- [ ] 不同螢幕尺寸維持一致的設計語言。

### `REVIEW-01`｜驗收紀錄

- **MUST** 對適用的項目記錄 Rule ID、畫面或元件、測試條件、結果及證據。結果採「通過／未通過／不適用／未驗證」。
- **例外** 改動範圍沒有對應元件時可標為不適用。環境無法渲染時，記錄未驗證及具體原因。
- **驗收** 逐項核對下列對照。各節的細部驗收條件也隨適用 Rule ID 執行。
- **來源** `ENG-BASE`（原清單）、`ENG-NEW`（狀態與對照）。

| 原清單項目 | 適用 Rule ID |
|---|---|
| 主要間距、Magic Numbers | `SPACE-01`、`SPACE-03` |
| 視覺分組、群組內外間距 | `SPACE-02`、`SETTINGS-01` |
| 巢狀幾何、Border Width | `RADIUS-01`、`RADIUS-02` |
| 膠囊光學對齊、前後圖示 | `BUTTON-01`、`BUTTON-02`、`BUTTON-03` |
| 主要版面網格 | `SPACE-04` |
| 真實載入狀態、長任務回饋 | `PROGRESS-01`、`PROGRESS-02`、`PROGRESS-03` |
| 目前設定值、導航與操作暗示 | `SETTINGS-02`、`SETTINGS-03` |
| 危險操作隔離、操作步驟 | `SETTINGS-04`、`GLOBAL-01` |
| 跨尺寸設計語言 | `RESP-01` |

## 8. AI Implementation Workflow｜AI 執行流程

在設計或修改任何介面之前：

1. 檢查專案既有 Design System。
2. 確認現有 Design Tokens 與共用元件。
3. 分析資訊架構與操作流程。
4. 優先重用現有元件。
5. 依照本規範實作。
6. 檢查實際渲染後的視覺效果，而非只檢查程式碼。
7. 完成 Design Review Checklist。
8. 主動修正不符合規範的項目。

若需要違反既有規範，必須說明原因、影響範圍與替代方案。

不要只追求介面看起來美觀，而應確保介面具有一致性、可理解性、可維護性與低操作成本。

### `AI-01`｜把規則帶入實作與交付

1. **實作前** 閱讀本文件、專案指示與既有 Design System。盤點 Token、共用元件、版面、資訊架構與操作流程，列出適用的 Rule ID。若專案指示與本文存在實質衝突，先找共同可行的實作；影響強制條款時，回報衝突並依專案既有決策方式處理。
2. **實作中** 優先重用現有元件，先追溯 Token 與邏輯，再處理各變體、裝置與互動狀態。CSS 名稱與示範數值可依專案映射；規則本身的指定值與條件仍須核對。
3. **實作後** 使用正常入口開啟實際畫面，跑適用的驗收情境。修正不符合項目並重驗，再記錄 `REVIEW-01` 的結果。
4. **交付** 簡述變更、適用 Rule ID、實測的畫面與狀態、例外，以及未驗證項目。以實際觀察判定驗收狀態。
- **例外紀錄** `Rule ID | 畫面／元件 | 原因 | 影響範圍 | 替代方案 | 驗收證據 | 確認狀態`。
- **驗收** 交付紀錄能從畫面回查規則與實測結果。強制條款的例外具有處理紀錄。
- **來源** `ENG-BASE`、`ENG-NEW`。

## 9. Source Mapping｜來源對照

原始整理與 WritingBlock 均可回查 [條列內容寫規則](chatgpt-conversation://6b0e4fc0-9f10-83ee-b5e6-e2d3929edf18)。

| 來源代碼 | 來源與涵蓋範圍 | 查核狀態 |
|---|---|---|
| `VID-PILL` | Ariakit，Pill Buttons。光學對齊、端點圓弧、按鈕變體與相對比例 | 前次整理，本次未檢視原影片 |
| `VID-RADIUS` | Ariakit，Nested Corners。同心圓角公式、邊框扣除、近距離與過渡示例 | 前次整理，本次未檢視原影片 |
| `VID-PROGRESS` | Designparser，Progress Bar。等待時間、取消、步驟排序、動態、反向條紋、工作狀態與尾端停滯 | 前次整理，本次未檢視原影片 |
| `VID-SPACE` | UX Patterns · Design + Motion，Spacing。統一尺度、留白分組、三種語意間距、文字內距與網格 | 前次整理，本次未檢視原影片 |
| `VID-SETTINGS` | Uxy，Settings Screen。功能分組、目前值、導航箭頭與刪除帳號的位置、分組和色彩 | 前次整理，本次未檢視原影片 |
| `ENG-BASE` | WritingBlock 82641 的工程規範，包含共用元件、Design Tokens、真實進度、減少動態、危險操作確認、跨裝置規範、設計驗收與 AI 流程 | 來自原對話的 WritingBlock |
| `ENG-NEW` | 本次加入的 Rule ID、CSS、實作細節、例外、驗收與追蹤方式 | 工程補充與範例 |

## 10. Claude Code 專案引用

將本檔放在 `CLAUDE.md` 可引用的位置。若兩檔位於同一層，可加入下方內容。其他位置請使用對應的相對路徑。

```markdown
## UI/UX 設計規則

@UI_UX_DESIGN_RULES.md

設計、實作、修改或審查 UI 前，請讀完整規則並確認適用的 Rule ID。
遵守 MUST 與 MUST NOT，依 AI-01 記錄例外及其原因、影響與替代方案。
交付前檢查實際渲染結果，依 REVIEW-01 回報驗收狀態。
```
