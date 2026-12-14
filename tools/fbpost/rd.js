// 排入 RD：開關（記在瀏覽器，預設關）＋SLUG；臉書成功且粉專有 RD 區段才寫
import { $ } from './util.js';
import { dateStr, timeStr } from './time.js';
import { slugOf, articleId, rdText, rdBatches, RD_KINDS, nextKind, rdNeedsId } from './slug.js';

const KEY = 'tbx.fbpost.rd';
const LABEL = { news: '主粉', ent: '娛樂粉', shaokang: '少康粉', intl: '國際＋粉', threads: '新聞脆' };

export function createRd({ tb }) {
  const sw = $('rdOn');
  try { sw.checked = localStorage.getItem(KEY) === '1'; } catch { sw.checked = false; }
  const kindBtn = $('rdKind');
  const setKind = (k) => {
    const [key, label] = RD_KINDS.find(([x]) => x === k) || RD_KINDS[0];
    kindBtn.dataset.kind = key; kindBtn.textContent = label;
    kindBtn.setAttribute('aria-label', `發文類型：${label}（按一下換下一個）`);
    $('rdSlug').placeholder = key === 'ad' ? '業配名稱（空白＝標題前 4 字）' : 'SLUG（空白＝標題前 4 字）';
    document.dispatchEvent(new CustomEvent('fbpost:rd-kind'));
  };
  kindBtn.addEventListener('click', () => setKind(nextKind(kindBtn.dataset.kind)));
  setKind('default');
  const sync = () => { $('rdSlug').disabled = !sw.checked; kindBtn.disabled = !sw.checked; };
  sw.addEventListener('change', () => { try { localStorage.setItem(KEY, sw.checked ? '1' : '0'); } catch { /* 無痕視窗等，忽略 */ } sync(); });
  sync();

  // results：/fb/post 的結果；pageOf(id) -> { rd, short }
  // 回傳 { lines：要顯示的文字（空＝沒開或沒有要寫的）, missing：組不出 RD 格式的原因, failed：{ text, where[] } 寫入失敗要手動貼的 }
  // on／slug：背景送出時用送出當下的值（沒給就讀畫面）
  async function write({ results, pageOf, link, title, sentAt, mode, on = sw.checked, slug: slugIn = $('rdSlug').value, kind = kindBtn.dataset.kind }) {   // mode：text＝純文字（寫「文字」）
    const cells = {};   // RD 區段代碼 → 寫入的格子（發文紀錄的 RD位置）
    const out = (lines, extra) => ({ lines, missing: null, failed: null, cells, ...extra });
    if (!on) return out([]);
    const id = articleId(link);
    if (!id && rdNeedsId(kind)) { const m = 'RD：沒有文章 ID（網址最後要是新聞編號），未寫入'; return out([m], { missing: m }); }
    const slug = slugOf(slugIn, title);
    if (!slug) { const m = 'RD：沒有 SLUG（請填 SLUG 或標題），未寫入'; return out([m], { missing: m }); }
    const entries = [];
    for (const r of results) {
      const p = pageOf(r.page);
      if (!r.ok || r.dup || !p || !p.rd) continue;   // dup＝先前已送出（RD 當時已寫過）
      const ms = r.scheduled && r.at ? r.at * 1000 : sentAt;
      entries.push({ page: p.rd, date: dateStr(ms), time: timeStr(ms), text: rdText(id, slug, mode, kind), ...(kind === 'hot' || kind === 'ad' ? { style: kind } : {}), ...(kind === 'hot' && id ? { aid: id } : {}) });
    }
    if (!entries.length) return out([results.some((r) => r.ok && r.dup) && !results.some((r) => r.ok && !r.dup) ? 'RD：先前已送出，這次未重寫' : 'RD：成功的粉專都沒有設定 RD 區段，未寫入']);
    const lines = [], where = [];
    const at = (e) => `${LABEL[e.page] || e.page} ${e.time || ''}`.trim();
    for (const batch of rdBatches(entries)) {   // 去重；一次最多 10 筆，超過分批
      try {
        const d = await tb.api.call('/rundown', { method: 'POST', body: { entries: batch } });
        const rs = d.results || [];
        lines.push(...rs.map(line));
        rs.forEach((x, i) => { if (x.ok && x.cell) cells[x.page || (batch[i] || {}).page] = String(x.cell); });
        rs.forEach((x, i) => { if (!x.ok) where.push(at({ page: x.page || (batch[i] || {}).page, time: x.time || (batch[i] || {}).time })); });
        if (rs.length < batch.length) for (const e of batch.slice(rs.length)) where.push(at(e));   // 沒回結果的當失敗
      } catch (e) {
        lines.push('RD：寫入失敗（' + ((e && e.message) || '失敗') + '）');
        for (const x of batch) where.push(at(x));
      }
    }
    if (where.length < entries.length) document.dispatchEvent(new CustomEvent('fbpost:rd-written'));   // 寬版左欄 RD 狀態重讀
    return out(lines, where.length ? { failed: { text: rdText(id, slug, mode, kind), where } } : {});
  }
  // Apps Script 回傳的一筆 → 顯示文字，例：RD 主粉 15:13 → AE255（插入）
  function line(x) {
    const label = LABEL[x.page] || x.page;
    if (!x.ok) return `RD ${label}：失敗（${x.error || '未知原因'}）`;
    const cell = String(x.cell || '').replace(/^.*!/, '');
    return `RD ${label} ${x.time || ''} → ${cell}${x.status === 'insert' ? '（插入）' : ''}${x.addedRow ? '（新增一列）' : ''}`;
  }
  return { write, reset() { $('rdSlug').value = ''; setKind('default'); },
    state: () => ({ on: sw.checked, slug: $('rdSlug').value, kind: kindBtn.dataset.kind }),
    load(s) { if (!s) return; sw.checked = !!s.on; $('rdSlug').value = s.slug || ''; setKind(s.kind || 'default'); sync(); } };
}
