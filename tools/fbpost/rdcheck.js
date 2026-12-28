// 新增發文標題列「今日 RD」：貼上文章網址後，比對今天 RD 新聞粉／少康／娛樂三個區段，列出這篇已經排在哪些時間
//   時間已過＝視為已發（只看 RD 填的時間，不去臉書確認）；還沒到＝預排。只提示，不擋送出。
//   資料：POST /rundown/day（同左欄 RD 狀態）；文章 ID 規則同 rdgrid.js articleId（RD 格「4051394/圖文/SLUG」開頭）
//   RD 沒設定／沒權限／全部讀不到：整條隱藏，不跳錯誤。
import { $, hscroll } from './util.js';
import { dateStr } from './time.js';
import { rdLabel } from '../../sdk/rdnames.js';
import { articleId as urlId } from './slug.js';
import { articleId as cellId, isFilled } from './rdgrid.js';

export const SECTIONS = ['news', 'shaokang', 'ent'];
const DEBOUNCE_MS = 500, CACHE_MS = 60000;
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : NaN; };

// 純函式：這篇文章（id）在某區段的 RD 列裡出現的時間（由早到晚）；nowMin＝現在的分鐘數，已過的 past 為 true
export function matchRows(rows, id, nowMin) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !isFilled(r.text) || cellId(r.text) !== id) continue;
    const m = toMin(r.t);
    if (!Number.isFinite(m)) continue;
    out.push({ t: String(r.t).padStart(5, '0'), past: m <= nowMin });
  }
  return out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0)).filter((x, i, a) => !i || x.t !== a[i - 1].t);
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

export function createRdCheck({ tb, canRead = () => true }) {
  const root = $('rdCheck'), link = $('link');
  if (!root || !link) return { refresh() {} };
  let timer = 0, seq = 0;
  const cache = new Map();   // `${date}|${page}` → { at, rows }

  const hide = () => { root.hidden = true; root.replaceChildren(); };
  const track = el('div', 'rdc-track sf sf-x');   // 時段過多時左右滑；有框的是外層，漸層放裡面
  hscroll(track);
  const shell = (cls) => { root.hidden = false; root.className = 'rdc ' + cls; track.replaceChildren(); root.replaceChildren(el('b', 'rdc-k', '今日 RD'), track); };
  const say = (cls, text) => { shell(cls); track.append(el('span', 'rdc-t', text)); };

  async function read(date, page, fresh) {
    const key = date + '|' + page, hit = cache.get(key);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
    const d = await tb.api.call('/rundown/day', { method: 'POST', body: { date, page } });
    const rows = Array.isArray(d && d.rows) ? d.rows : [];
    cache.set(key, { at: Date.now(), rows });
    return rows;
  }

  async function run(fresh = false) {
    const text = link.value.trim();
    const n = ++seq;
    if (!canRead()) return hide();
    if (!text) return say('is-idle', '貼上文章網址後，顯示這篇今天排在哪些時間');
    const id = urlId(text);
    if (!id) {
      let ok = false; try { ok = /^https?:$/.test(new URL(text).protocol); } catch { /* 還在打字 */ }
      return ok ? say('is-none', '網址最後不是新聞編號，無法比對') : hide();
    }
    say('is-loading', '比對中…');
    const now = new Date(), date = dateStr(now.getTime()), nowMin = now.getHours() * 60 + now.getMinutes();
    const res = await Promise.allSettled(SECTIONS.map((page) => read(date, page, fresh)));
    if (n !== seq) return;   // 網址又改了
    if (res.every((x) => x.status === 'rejected')) return hide();   // RD 沒設定／沒權限／讀不到
    shell('');
    let any = false;
    SECTIONS.forEach((page, i) => {
      const g = el('span', 'rdc-g'); g.append(el('em', '', rdLabel(page)));
      if (res[i].status === 'rejected') g.append(el('i', 'bad', '讀不到'));
      else {
        const hits = matchRows(res[i].value, id, nowMin);
        if (!hits.length) { g.classList.add('none'); g.append(el('i', '', '—')); }
        for (const h of hits) { any = true; g.append(el('i', h.past ? 'done' : 'plan', h.past ? '✓ ' + h.t : h.t + ' 預排')); }
      }
      track.append(g);
    });
    root.className = 'rdc ' + (any ? 'is-posted' : 'is-none');
    root.title = '依 RD 填的時間判斷：時間已過視為已發，不會去臉書確認';
    if (!any && res.every((x) => x.status === 'fulfilled')) { track.replaceChildren(el('span', 'rdc-t', '新聞粉、少康、娛樂都還沒有這篇')); root.title = ''; }
  }

  const later = () => { clearTimeout(timer); timer = setTimeout(() => run(), DEBOUNCE_MS); };
  link.addEventListener('input', later);
  link.addEventListener('change', later);
  document.addEventListener('fbpost:cleared', () => { clearTimeout(timer); run(); });
  run();
  document.addEventListener('fbpost:rd-written', () => { if (link.value.trim()) { clearTimeout(timer); run(true); } });
  return { refresh: () => run(true) };
}
