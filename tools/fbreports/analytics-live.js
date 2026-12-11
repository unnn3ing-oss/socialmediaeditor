// 編輯台文章卡使用同一批即時排行與 GA4 已處理的 UTM 來源占比。
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = (v) => v == null ? '—' : v.toLocaleString('zh-TW', { maximumFractionDigits: 1 });
// 外連箭頭（不用 ↗ 字元：屬於圖示字元，各平台會畫成表情符號）
export const EXT = '<svg class="ext-ic" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h7v7M13 3 4 12"/></svg>';
export const heatNames = ['平穩', '剛跑起來', '跑起來', '熱門', '非常熱'];

export function url(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' ? u.href : '';
  } catch { return ''; }
}

export function sourceShare(groups, source) {
  if (source === 'all') return 1;
  for (const g of groups || []) {
    if (g.key === source) return g.share;
    const sub = g.subs?.find((item) => item.key === source);
    if (sub) return sub.share;
  }
  return null;
}

export function heatLevel(value, peers) {
  if (value == null || peers.length < 5) return null;
  return Math.min(5, 1 + Math.floor(5 * peers.filter((x) => x < value).length / peers.length));
}

// 箭頭：熱度 3→1 個、4→2 個、5→3 個 V 形，彼此留空不重疊（向下畫，升溫時整組旋轉）
function trendArrow(direction, level) {
  if (direction === 'unknown') return '';
  const count = Math.max(1, (level || 1) - 2), h = 5, step = 7;
  const top = 12 - (h + step * (count - 1)) / 2;
  const paths = direction === 'steady' ? '<path d="M6 12h12"/>' :
    Array.from({ length: count }, (_, i) => `<path d="M6 ${top + i * step} l6 ${h} 6-${h}"/>`).join('');
  return '<svg class="al-arrow" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
}

// 各粉專狀態：RD 已排（今天 RD 有這篇）→ 已發（近 24 小時貼文）→ 還沒發；todo 為 null＝無法比對，不顯示
export function todoHtml(todo, planned, pages) {
  if (!Array.isArray(todo)) return '';
  const name = (id) => esc(pages.find((p) => p.id === id)?.name || id);
  const rd = (planned || []).length ? `<p class="al-planned"><span>RD 已排</span>${planned.map((x) => `<b>${name(x.id)} ${esc(x.t)}</b>`).join('')}</p>` : '';
  if (!todo.length) return `<p class="al-todo is-done">顯示中的粉專都已發或已排</p>${rd}`;
  return `<p class="al-todo" title="比對今天 RD 與近 24 小時已發布的貼文"><span>還沒發</span>${todo.map((id) => `<b>${name(id)}</b>`).join('')}</p>${rd}`;
}

// 共用文章卡（即時數據監控、內容成效分析、臉書即時飆升）：呼叫端先算好各欄，這裡只排版
//   o：{ id, dir, level, pic, rank, tag, meta, title, sub, share, unit, rows:[[標籤, 值, 是否本期]], big, bigUnit, trend, trendUnit, heatName, todo, act }
//   字串欄位除了 share／todo／act（已組好的 HTML）都在這裡跳脫
export function cardHtml(o) {
  const max = Math.max(1, ...o.rows.map((r) => r[1] || 0));
  const rows = o.rows.map(([label, value, current]) =>
    `<div class="al-compare-row${current ? ' al-current-bar' : ''}"><span>${esc(label)}</span><span class="al-track" aria-hidden="true"><i style="width:${(value || 0) / max * 100}%"></i></span><b data-roll="${esc(o.id ?? o.rank)}:c:${esc(label)}">${num(value)}</b></div>`).join('');
  return `<li class="box al-card al-${o.dir}" data-id="${esc(o.id ?? '')}">
    <div class="al-story">
      ${o.pic ? `<img src="${esc(o.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div><div class="al-meta"><b>#${o.rank}</b>${o.tag ? `<span class="al-category">${esc(o.tag)}</span>` : ''}${o.meta ? `<span>${esc(o.meta)}</span>` : ''}</div>
      <h3 class="r-text">${esc(o.title)}</h3><span class="hint">${esc(o.sub)}</span>${o.share || ''}</div>
    </div>
    <div class="al-compare"><span class="hint">${esc(o.unit)}</span>${rows}</div>
    <div class="al-heat" data-level="${o.level || 0}">
      <strong><span data-roll="${esc(o.id ?? o.rank)}:big">${esc(o.big)}</span> <small>${esc(o.bigUnit)}</small></strong>${trendArrow(o.dir, o.level)}
      <b class="al-trend">${esc(o.trend)} <small>${esc(o.trendUnit)}</small></b>
      <b class="al-heat-name">${esc(o.heatName)}</b>
      ${o.level ? `<div class="al-scale" aria-hidden="true">${heatNames.map((_, i) => `<i${i < o.level ? ' class="on"' : ''}></i>`).join('')}</div>` : ''}
    </div>
    ${o.todo ? `<div class="al-footer"><div class="al-pages">${o.todo}</div></div>` : ''}
    ${o.act ? `<div class="al-act">${o.act}</div>` : ''}
  </li>`;
}

// 立即發文（帶入還沒發的粉專）：有發文權限、有原文、還有粉專沒發也沒排 RD 才給
export function postBtn(canPost, href, id, todo) {
  if (!canPost || !href || !todo?.length) return '';
  return `<button type="button" class="btn btn-primary btn-sm" data-brief-sync="${esc(href)}" data-brief-id="${esc(id ?? '')}" data-brief-pages="${esc(todo.join(','))}">立即發文（${todo.length}）</button>`;
}
export const linkBtn = (href, text = '原文', label = '開啟原文') => href
  ? `<a class="btn btn-secondary btn-sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}（新分頁）" title="${esc(label)}">${esc(text)}${EXT}</a>` : '';

function articleCard(item, index, peers, estimated, pages, canPost) {
  const { title, id, category, recent, previous, views } = item;
  const level = heatLevel(recent, peers);
  const href = url(item.href);
  const direction = recent == null || previous == null ? 'unknown' : recent > previous ? 'up' : recent < previous ? 'down' : 'steady';
  const change = previous > 0 && recent != null ? Math.round((recent - previous) / previous * 100) : null;
  const trend = { up: '升溫', down: '降溫', steady: '持平', unknown: '缺少比較資料' }[direction];
  // 粉專導流膠囊：過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，皆為估算；頭貼讀不到退回首字
  const perMin = item.rawRecent == null ? null : item.rawRecent / 5;
  const pageChips = (item.pages || []).filter((page) => page.share > 0).slice(0, 4).map((page) => {
    const pic = url(pages.find((p) => p.id === page.page)?.pic || '');
    const first = esc(Array.from(page.name)[0] || '');
    const face = pic ? `<img src="${esc(pic)}" alt="" referrerpolicy="no-referrer" data-initial="${first}">` : `<i aria-hidden="true">${first}</i>`;
    return `<span class="al-share-pill">${face}${esc(page.name)} <b>${num(page.share * 100)}%</b>${perMin == null ? '' : `<small>約 ${num(perMin * page.share)} PV／分</small>`}</span>`;
  }).join('');
  return cardHtml({
    id, dir: direction, level, pic: url(item.pic), rank: index + 1, tag: category, meta: id ? '文章 ID ' + id : '', title,
    sub: `近 30 分鐘 ${estimated ? '約 ' : ''}${num(views)} PV`,
    share: `<div class="al-share"${pageChips ? ' title="過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，估算"' : ''}>${pageChips}</div>`,   // 沒膠囊也留位置，卡片同高
    unit: (estimated ? '估算 ' : '') + 'PV／分', rows: [['前 5 分', previous], ['近 5 分', recent, true]],
    big: (estimated && recent != null ? '約 ' : '') + num(recent), bigUnit: 'PV／分・近 5 分平均',
    trend: change == null ? trend : trend + ' ' + (change > 0 ? '+' : '') + change + '%', trendUnit: '較前 5 分',
    heatName: level ? heatNames[level - 1] + ' ' + level + '／5' : '熱度樣本不足',
    todo: todoHtml(item.todo, item.planned, pages),
    act: postBtn(canPost, href, id, item.todo) + linkBtn(href)
  });
}

export function liveRanking(items, { source, sort, query, pages = [], canPost = false }) {
  const estimated = source !== 'all';
  const data = items.map((item) => {
    const share = estimated ? item.shares && (item.shares[source] ?? 0) : 1;
    const estimate = (v, divisor = 1) => v == null || share == null ? null : v * share / divisor;
    return { ...item, totalViews: item.views, rawRecent: item.recent, views: estimate(item.views), recent: estimate(item.recent, 5), previous: estimate(item.previous, 5), share };
  }).filter((item) => !estimated || item.share > 0);
  const peers = data.map((item) => item.recent).filter((v) => v != null);
  const value = (item) => sort === 'speed' ? item.recent : item.views;
  const order = sort === 'asc' ? 1 : -1;
  return data.filter((item) => [item.title, item.category, item.id].some((v) => String(v ?? '').normalize('NFKC').toLowerCase().includes(query)))
    .sort((a, b) => (value(a) == null) - (value(b) == null) || order * ((value(a) || 0) - (value(b) || 0)) || b.views - a.views || a.title.localeCompare(b.title))
    .slice(0, 30).map((item, index) => articleCard(item, index, peers, estimated, pages, canPost)).join('');
}
