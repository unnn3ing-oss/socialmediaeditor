// 日期／時間輸入（全站共用）：
//   日期固定 YYYY-MM-DD。原生 <input type=date> 會跟瀏覽器地區顯示成 12/09/2026，不能強制格式，所以改成文字欄：
//     可直接打 8 碼（20261210）、也可打 2026/1/5（離開欄位統一成 2026-01-05），旁邊 📅 鈕開日曆選取。
//   時間是文字欄：打 4 碼自動補冒號（2130 → 21:30）、↑↓ 每次 10 分、離開欄位補零（930 → 09:30）。
//   enhanceDate／enhanceTime 就地升級現有的 <input>：id、class、事件都不變，.value 只回合法值（'YYYY-MM-DD'／'HH:mm'），其他回 ''，
//   打錯會標紅（aria-invalid）並讓表單驗證擋下（setCustomValidity）。
//   createDateTime 是「日期＋時間」一組，.value 與 datetime-local 同格式 'YYYY-MM-DDTHH:mm'（本機時間）。
const pad = (n) => String(n).padStart(2, '0');
export const STEP_MIN = 10;

// 打字中：剛好 4 碼數字就補冒號，其他保持原樣讓人繼續打
export const typing = (v) => { const s = String(v ?? '').trim(); return /^\d{4}$/.test(s) ? s.slice(0, 2) + ':' + s.slice(2) : String(v ?? ''); };
// '2130'、'21:30'、'9:05'、'930' → { h, m }；不合法回 null
export function parseHM(v) {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  return h < 24 && mi < 60 ? { h, m: mi } : null;
}
// 日期：剛好 8 碼數字補成 YYYY-MM-DD；其他保持原樣讓人繼續打
export const typingDate = (v) => { const s = String(v ?? '').trim(); return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : String(v ?? ''); };
// '2026-12-10'、'2026/12/10'、'2026.1.5'、'20261210' → 'YYYY-MM-DD'；日曆上不存在的日子（2026-02-30）回 null
export function parseYMD(v) {
  const m = /^(\d{4})[-/.]?(\d{1,2})[-/.]?(\d{1,2})$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = new Date(y, mo - 1, d);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? `${m[1]}-${pad(mo)}-${pad(d)}` : null;
}
export const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// 日曆圖示（線條 SVG；全站規則不用表情符號）
const CAL_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById('dt-enhance-style')) return;
  const s = document.createElement('style'); s.id = 'dt-enhance-style';
  s.textContent = `
.dt-native { position: absolute; inline-size: 0; block-size: 0; opacity: 0; pointer-events: none; border: 0; padding: 0; }
.dt-cal { flex: none; align-self: stretch; min-inline-size: 36px; display: inline-flex; align-items: center; justify-content: center; min-block-size: 32px; padding: 0 8px; color: var(--text, #101828); border: 1px solid var(--line-strong, #d0d5dd); border-radius: var(--radius-control, 8px); background: var(--surface, #fff); cursor: pointer; font: 14px/1 var(--font, inherit); }
input[data-dt] { font-variant-numeric: tabular-nums; }
input[data-dt="date"] { text-align: center; inline-size: 8.5em; }
input[data-dt="time"] { text-align: center; inline-size: 5.5em; }
input[data-dt][aria-invalid] { border-color: var(--danger, #d92d20) !important; }`;
  document.head.append(s);
}
const valueDesc = typeof HTMLInputElement === 'undefined' ? null : Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');   // Node 單元測試沒有 DOM
function wrapValue(input, read, onSet) {
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() { return read(valueDesc.get.call(input)); },
    set(v) { valueDesc.set.call(input, v == null ? '' : String(v)); onSet(); }
  });
}

// 就地把 <input>（原本 type=date）升級成 YYYY-MM-DD 文字欄＋日曆鈕；要先放進頁面再呼叫（日曆鈕插在欄位後面）
export function enhanceDate(input) {
  if (!input || input.dataset.dt) return input;
  ensureStyle();
  input.type = 'text'; input.dataset.dt = 'date'; input.inputMode = 'numeric'; input.maxLength = 10; input.autocomplete = 'off';
  if (!input.placeholder) input.placeholder = 'YYYY-MM-DD';
  if (!input.getAttribute('aria-label') && !input.labels?.length) input.setAttribute('aria-label', '日期（YYYY-MM-DD）');
  const strict = (raw) => (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? parseYMD(raw) || '' : '');
  const raw = () => valueDesc.get.call(input);
  const validate = () => input.setCustomValidity(raw().trim() === '' || strict(raw()) ? '' : '日期格式要 YYYY-MM-DD');
  wrapValue(input, strict, () => { input.removeAttribute('aria-invalid'); validate(); });
  const maxOf = () => parseYMD(input.getAttribute('max')) || '';
  input.addEventListener('input', () => {
    const v = typingDate(raw());
    if (v !== raw()) valueDesc.set.call(input, v);
    input.removeAttribute('aria-invalid'); validate();
  });
  input.addEventListener('blur', () => {
    let d = parseYMD(raw());
    if (d && maxOf() && d > maxOf()) d = maxOf();   // 超過可選的最後一天就停在最後一天（同原生日期選單）
    if (d) valueDesc.set.call(input, d);
    input.toggleAttribute('aria-invalid', !d && raw().trim() !== '');
    validate();
  });
  // 日曆選取：藏起來的原生日期欄，只拿來開選單；選完寫回文字欄
  const pick = document.createElement('input'); pick.type = 'date'; pick.className = 'dt-native'; pick.tabIndex = -1; pick.setAttribute('aria-hidden', 'true');
  const cal = document.createElement('button'); cal.type = 'button'; cal.className = 'dt-cal'; cal.tabIndex = -1; cal.innerHTML = CAL_ICON;   // Tab 從日期直接到時間；日曆用滑鼠點
  cal.setAttribute('aria-label', (input.getAttribute('aria-label') || '日期').replace(/（.*?）/, '') + '：開日曆選取');
  cal.addEventListener('click', () => {
    pick.value = strict(raw()) || ''; pick.max = maxOf(); pick.min = parseYMD(input.getAttribute('min')) || '';
    try { pick.showPicker(); } catch { pick.focus(); pick.click(); }
  });
  pick.addEventListener('change', () => {
    if (!pick.value) return;
    valueDesc.set.call(input, pick.value); input.removeAttribute('aria-invalid'); validate();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  input.after(cal, pick);
  return input;
}

// 就地把 <input>（原本 type=time）升級成 24 小時制文字欄；arrows:false＝不處理 ↑↓（由外層自己處理，例如要跨日）
export function enhanceTime(input, { arrows = true } = {}) {
  if (!input || input.dataset.dt) return input;
  ensureStyle();
  input.type = 'text'; input.dataset.dt = 'time'; input.inputMode = 'numeric'; input.maxLength = 5; input.autocomplete = 'off';
  if (!input.placeholder) input.placeholder = '2130';
  if (!input.getAttribute('aria-label') && !input.labels?.length) input.setAttribute('aria-label', '時間（24 小時制，例：2130）');
  const strict = (raw) => (/^\d{2}:\d{2}$/.test(raw) && parseHM(raw) ? raw : '');
  const raw = () => valueDesc.get.call(input);
  const validate = () => input.setCustomValidity(raw().trim() === '' || strict(raw()) ? '' : '時間格式要 HH:mm（例：2130）');
  wrapValue(input, strict, () => { input.removeAttribute('aria-invalid'); validate(); });
  input.addEventListener('input', () => {
    const v = typing(raw());
    if (v !== raw()) valueDesc.set.call(input, v);
    input.removeAttribute('aria-invalid'); validate();
  });
  input.addEventListener('blur', () => {
    const t = parseHM(raw());
    if (t) valueDesc.set.call(input, `${pad(t.h)}:${pad(t.m)}`);
    input.toggleAttribute('aria-invalid', !t && raw().trim() !== '');
    validate();
  });
  if (arrows) input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const t = parseHM(raw()) || { h: new Date().getHours(), m: Math.ceil(new Date().getMinutes() / STEP_MIN) * STEP_MIN };
    const total = (((t.h * 60 + t.m + (e.key === 'ArrowUp' ? 1 : -1) * STEP_MIN) % 1440) + 1440) % 1440;
    valueDesc.set.call(input, `${pad(Math.floor(total / 60))}:${pad(total % 60)}`);
    input.removeAttribute('aria-invalid'); validate();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}

// 日期＋時間一組（取代 <input type=datetime-local>）。.value 是 'YYYY-MM-DDTHH:mm'，沒填或不合法回 ''。
//   日期或時間變動都會在 el 上冒出 'input' 事件（程式設定 value 不會觸發）；↑↓ 在時間欄每次 10 分，會跨日。
export function createDateTime({ label = '', className = '', id = '' } = {}) {
  const el = document.createElement('span');
  el.className = ('dt-pair ' + className).trim();
  if (id) el.id = id;
  const date = document.createElement('input'); date.className = 'dt-date'; date.setAttribute('aria-label', label ? label + '日期（YYYY-MM-DD）' : '日期（YYYY-MM-DD）');
  const time = document.createElement('input'); time.className = 'dt-time'; time.setAttribute('aria-label', label ? label + '時間（24 小時制，例：2130）' : '時間（24 小時制，例：2130）');
  el.append(date, time);
  enhanceDate(date); enhanceTime(time, { arrows: false });
  const read = () => (date.value && time.value ? `${date.value}T${time.value}` : '');
  const write = (v) => {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || ''));
    date.value = m ? m[1] : ''; time.value = m ? m[2] + ':' + m[3] : '';
  };
  time.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const cur = read();
    const base = cur ? Date.parse(cur) : Math.ceil(Date.now() / 600000) * 600000;
    write(toLocalInput(cur ? base + (e.key === 'ArrowUp' ? 1 : -1) * STEP_MIN * 60000 : base));
    time.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const api = {
    el, date, time,
    get value() { return read(); },
    set value(v) { write(v); },
    addEventListener: (...a) => el.addEventListener(...a),
    setCustomValidity: (m) => time.setCustomValidity(m)
  };
  // 讓用 id 取到 el 的舊程式碼也能直接 .value／.setCustomValidity（例：數據報表自訂區間）
  Object.defineProperty(el, 'value', { get: read, set: write, configurable: true });
  el.setCustomValidity = api.setCustomValidity;
  return api;
}

// 就地把 <input type=datetime-local> 換成「日期＋時間」一組，沿用 id；回傳那一組
export function replaceDateTime(input) {
  if (!input) return null;
  const pair = createDateTime({ id: input.id, label: input.getAttribute('aria-label') || '', className: input.className });
  if (input.required) { pair.date.required = true; pair.time.required = true; }
  input.replaceWith(pair.el);
  return pair;
}
