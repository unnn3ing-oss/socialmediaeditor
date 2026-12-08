// 排入 RD 的文字（純函式）：`文章ID/圖文/SLUG`；純文字（不附圖）`文章ID/文字/SLUG`
const LABELS = ['快訊', '最新', '新'];          // 第一行只有這類標籤時改從下一行取
const clean = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '');   // 只留文字和數字

// manual：手填的 SLUG（只留文字數字）；空白時依標題（規則 A）：
//   第一個有字的行；有「/」或「／」取第一個斜線後面（後面沒字就用整行）；
//   去掉標點後若只剩「快訊／最新／新」這類標籤，改用下一個有字的行；最後取前 4 字
export function slugOf(manual, title) {
  const m = clean(manual);
  if (m) return m;
  const lines = String(title || '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    let line = raw.trim();
    if (!clean(line)) continue;
    const at = line.search(/[/／]/);
    if (at >= 0 && clean(line.slice(at + 1))) line = line.slice(at + 1);
    const c = clean(line);
    if (LABELS.includes(c)) continue;
    return [...c].slice(0, 4).join('');
  }
  return '';
}

// 新聞網址最後一段數字（6～9 碼）
export function articleId(url) {
  let path = '';
  try { path = new URL(String(url || '').trim()).pathname; } catch { return ''; }
  const m = /\/(\d{6,9})\/?$/.exec(path);
  return m ? m[1] : '';
}

// 發文類型（排入 RD 後方的切換鈕）：default＝照原本；hot＝熱文（RD 黑色粗體 Arial）；ad＝業配（RD 洋紅 #ff00ff 粗體 Arial）
export const RD_KINDS = [['default', '預設'], ['hot', '熱文'], ['ad', '業配']];
export const nextKind = (k) => RD_KINDS[(RD_KINDS.findIndex(([x]) => x === k) + 1) % RD_KINDS.length][0];
// 熱文、業配都不分圖文、不需要文章 ID：`熱文/SLUG`、`業配/業配名稱`（SLUG 框填業配名稱）
export const rdNeedsId = (kind) => kind !== 'hot' && kind !== 'ad';
export const rdText = (id, slug, mode, kind = 'default') => kind === 'hot' ? `熱文/${slug}` : kind === 'ad' ? `業配/${slug}` : `${id}/${mode === 'text' ? '文字' : '圖文'}/${slug}`;

// 送給後端的 RD 筆數：同一筆（區段＋日期＋時間＋文字都一樣）只寫一次；後端一次最多 10 筆，超過就分批
export function rdBatches(entries, size = 10) {
  const seen = new Set(), out = [];
  for (const e of entries) {
    const k = [e.page, e.date, e.time, e.text].join('|');
    if (seen.has(k)) continue;
    seen.add(k); out.push(e);
  }
  const batches = [];
  for (let i = 0; i < out.length; i += size) batches.push(out.slice(i, i + size));
  return batches;
}
