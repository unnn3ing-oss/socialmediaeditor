// 日期＋時間兩個獨立欄位（取代 <input type=datetime-local>）：
//   日期是文字欄，固定 YYYY-MM-DD（原生日期欄會跟著瀏覽器地區顯示成 12/09/2026，不能強制），可直接打 8 碼（20261210）或按旁邊的日曆鈕選；時間是文字欄，打 4 碼自動補冒號（2130 → 21:30），↑↓ 每次 10 分，離開欄位補成 HH:mm。
//   value 和 datetime-local 同格式 'YYYY-MM-DDTHH:mm'（本機時間）；日期或時間沒填、時間不合法時回 ''，所以呼叫端的 Date.parse(value) 照舊可用。
//   日期或時間變動都會在 el 上冒出 'input' 事件（程式設定 value 不會觸發）。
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

export function createDateTime({ label = '', className = '' } = {}) {
  const el = document.createElement('span');
  el.className = ('dt-pair ' + className).trim();
  const date = document.createElement('input'); date.type = 'text'; date.className = 'dt-date'; date.inputMode = 'numeric'; date.maxLength = 10; date.autocomplete = 'off';
  date.placeholder = 'YYYY-MM-DD'; date.setAttribute('aria-label', label ? label + '日期（YYYY-MM-DD）' : '日期（YYYY-MM-DD）');
  // 日曆選取：藏起來的原生日期欄，只拿來開選單；選完把值寫回文字欄
  const pick = document.createElement('input'); pick.type = 'date'; pick.className = 'dt-native'; pick.tabIndex = -1; pick.setAttribute('aria-hidden', 'true');
  const cal = document.createElement('button'); cal.type = 'button'; cal.className = 'dt-cal'; cal.textContent = '📅'; cal.setAttribute('aria-label', label ? label + '選日期' : '選日期');
  const time = document.createElement('input'); time.type = 'text'; time.className = 'dt-time'; time.inputMode = 'numeric'; time.maxLength = 5; time.autocomplete = 'off';
  time.placeholder = '2130'; time.setAttribute('aria-label', label ? label + '時間（24 小時制，例：2130）' : '時間（24 小時制，例：2130）');
  el.append(date, cal, pick, time);

  const read = () => {
    const t = parseHM(time.value), d = parseYMD(date.value);
    return d && t ? `${d}T${pad(t.h)}:${pad(t.m)}` : '';
  };
  const write = (v) => {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || ''));
    date.value = m ? m[1] : ''; time.value = m ? m[2] + ':' + m[3] : '';
    time.removeAttribute('aria-invalid'); date.removeAttribute('aria-invalid');
  };
  date.addEventListener('input', () => {
    const v = typingDate(date.value);
    if (v !== date.value) date.value = v;
    date.removeAttribute('aria-invalid');
  });
  date.addEventListener('blur', () => {
    const d = parseYMD(date.value);
    if (d) date.value = d;
    date.toggleAttribute('aria-invalid', !d && date.value.trim() !== '');
  });
  cal.addEventListener('click', () => {
    pick.value = parseYMD(date.value) || '';
    try { pick.showPicker(); } catch { pick.focus(); pick.click(); }
  });
  pick.addEventListener('change', () => {
    if (!pick.value) return;
    date.value = pick.value; date.removeAttribute('aria-invalid');
    date.dispatchEvent(new Event('input', { bubbles: true }));
  });
  time.addEventListener('input', () => {
    const v = typing(time.value);
    if (v !== time.value) time.value = v;
    time.removeAttribute('aria-invalid');
  });
  time.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const cur = read();
    const base = cur ? Date.parse(cur) : Math.ceil(Date.now() / 600000) * 600000;
    write(toLocalInput(cur ? base + (e.key === 'ArrowUp' ? 1 : -1) * STEP_MIN * 60000 : base));
    time.dispatchEvent(new Event('input', { bubbles: true }));
  });
  time.addEventListener('blur', () => {
    const t = parseHM(time.value);
    if (t) time.value = `${pad(t.h)}:${pad(t.m)}`;
    time.toggleAttribute('aria-invalid', !t && time.value.trim() !== '');
  });
  return {
    el, date, time,
    get value() { return read(); },
    set value(v) { write(v); },
    addEventListener: (...a) => el.addEventListener(...a)
  };
}
