// 編輯台文章卡使用同一批即時排行與 GA4 已處理的 UTM 來源占比。
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => v == null ? '—' : v.toLocaleString('zh-TW', { maximumFractionDigits: 1 });
const heatNames = ['平穩', '剛跑起來', '跑起來', '熱門', '非常熱'];

function url(value) {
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

function heatLevel(value, peers) {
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

function bars(recent, previous) {
  const max = Math.max(1, recent || 0, previous || 0);
  return [['前 5 分', previous, ''], ['近 5 分', recent, 'al-current-bar']].map(([label, value, css]) =>
    `<div class="al-compare-row ${css}"><span>${label}</span><span class="al-track" aria-hidden="true"><i style="width:${(value || 0) / max * 100}%"></i></span><b>${num(value)}</b></div>`).join('');
}

// 各粉專狀態：RD 已排（今天 RD 有這篇）→ 已發（近 24 小時貼文）→ 還沒發；todo 為 null＝無法比對，不顯示
function todoHtml(todo, planned, pages) {
  if (!Array.isArray(todo)) return '';
  const name = (id) => esc(pages.find((p) => p.id === id)?.name || id);
  const rd = (planned || []).length ? `<p class="al-planned"><span>RD 已排</span>${planned.map((x) => `<b>${name(x.id)} ${esc(x.t)}</b>`).join('')}</p>` : '';
  if (!todo.length) return `<p class="al-todo is-done">顯示中的粉專都已發或已排</p>${rd}`;
  return `<p class="al-todo" title="比對今天 RD 與近 24 小時已發布的貼文"><span>還沒發</span>${todo.map((id) => `<b>${name(id)}</b>`).join('')}</p>${rd}`;
}

function articleCard(item, index, peers, estimated, pages, canPost) {
  const { title, id, category, recent, previous, views } = item;
  const level = heatLevel(recent, peers);
  const href = url(item.href), pic = url(item.pic);
  const direction = recent == null || previous == null ? 'unknown' : recent > previous ? 'up' : recent < previous ? 'down' : 'steady';
  const change = previous > 0 && recent != null ? Math.round((recent - previous) / previous * 100) : null;
  const trend = { up: '升溫', down: '降溫', steady: '持平', unknown: '缺少比較資料' }[direction];
  const growth = change == null ? trend : trend + ' ' + (change > 0 ? '+' : '') + change + '%';
  // 粉專導流膠囊：過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，皆為估算；頭貼讀不到退回首字
  const perMin = item.rawRecent == null ? null : item.rawRecent / 5;
  const pageChips = (item.pages || []).filter((page) => page.share > 0).slice(0, 4).map((page) => {
    const pic = url(pages.find((p) => p.id === page.page)?.pic || '');
    const first = esc(Array.from(page.name)[0] || '');
    const face = pic ? `<img src="${esc(pic)}" alt="" referrerpolicy="no-referrer" data-initial="${first}">` : `<i aria-hidden="true">${first}</i>`;
    return `<span class="al-share-pill">${face}${esc(page.name)} <b>${num(page.share * 100)}%</b>${perMin == null ? '' : `<small>約 ${num(perMin * page.share)} PV／分</small>`}</span>`;
  }).join('');
  const share = pageChips ? `<div class="al-share" title="過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，估算">${pageChips}</div>` : '';
  const todo = todoHtml(item.todo, item.planned, pages);
  // 立即發文（帶入還沒發的粉專）：有發文權限、有原文、還有粉專沒發也沒排 RD 才給
  const post = canPost && href && item.todo?.length ? `<button type="button" class="btn btn-primary btn-sm" data-brief-sync="${esc(href)}" data-brief-id="${esc(id ?? '')}">立即發文（${item.todo.length}）</button>` : '';
  return `<li class="box al-card al-${direction}" data-id="${esc(id ?? '')}">
    <div class="al-story">
      ${pic ? `<img src="${esc(pic)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div><div class="al-meta"><b>#${index + 1}</b>${category ? `<span class="al-category">${esc(category)}</span>` : ''}${id ? `<span>文章 ID ${esc(id)}</span>` : ''}</div>
      <h3 class="r-text">${esc(title)}</h3><span class="hint">近 30 分鐘 ${estimated ? '約 ' : ''}${num(views)} PV</span>${share}</div>
    </div>
    <div class="al-compare"><span class="hint">${estimated ? '估算 ' : ''}PV／分</span>${bars(recent, previous)}</div>
    <div class="al-heat" data-level="${level || 0}">
      <strong>${estimated && recent != null ? '約 ' : ''}${num(recent)} <small>PV／分・近 5 分平均</small></strong>${trendArrow(direction, level)}
      <b class="al-trend">${growth} <small>較前 5 分</small></b>
      <b class="al-heat-name">${level ? heatNames[level - 1] + ' ' + level + '／5' : '熱度樣本不足'}</b>
      ${level ? `<div class="al-scale" aria-hidden="true">${heatNames.map((_, i) => `<i${i < level ? ' class="on"' : ''}></i>`).join('')}</div>` : ''}
    </div>
    ${todo ? `<div class="al-footer"><div class="al-pages${pic ? ' with-pic' : ''}">${todo}</div></div>` : ''}
    ${post || href ? `<div class="al-act">${post}${href ? `<a class="btn btn-secondary btn-sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="開啟原文（新分頁）" title="開啟原文">原文 ↗</a>` : ''}</div>` : ''}
  </li>`;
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
