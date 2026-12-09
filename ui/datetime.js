// 日期＋時間兩個獨立欄位（取代 <input type=datetime-local>）：
//   日期用瀏覽器日期選單；時間是文字欄，打 4 碼自動補冒號（2130 → 21:30），↑↓ 每次 10 分，離開欄位補成 HH:mm。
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
export const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function createDateTime({ label = '', className = '' } = {}) {
  const el = document.createElement('span');
  el.className = ('dt-pair ' + className).trim();
  const date = document.createElement('input'); date.type = 'date'; date.className = 'dt-date'; date.setAttribute('aria-label', label ? label + '日期' : '日期');
  const time = document.createElement('input'); time.type = 'text'; time.className = 'dt-time'; time.inputMode = 'numeric'; time.maxLength = 5; time.autocomplete = 'off';
  time.placeholder = '2130'; time.setAttribute('aria-label', label ? label + '時間（24 小時制，例：2130）' : '時間（24 小時制，例：2130）');
  el.append(date, time);

  const read = () => {
    const t = parseHM(time.value);
    return date.value && t ? `${date.value}T${pad(t.h)}:${pad(t.m)}` : '';
  };
  const write = (v) => {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || ''));
    date.value = m ? m[1] : ''; time.value = m ? m[2] + ':' + m[3] : '';
    time.removeAttribute('aria-invalid');
  };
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
