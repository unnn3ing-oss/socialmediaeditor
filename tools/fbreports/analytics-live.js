// 編輯台文章卡使用同一批即時排行與 GA4 已處理的 UTM 來源占比。
import { TYPE_NAME } from './calc.js';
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

// 這篇文章某粉專的導流占比（占整篇今天 PV）；沒有資料回 null
export function pageShare(item, pageId) {
  const found = (item.pages || []).find((page) => page.page === pageId);
  return found && found.share != null ? found.share : null;
}

const at = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });

// 即時排行上方的管道膠囊：社群＝各粉專＋Threads／IG，LINE＝新聞／娛樂；每個回 { key, kind: 'page'|'src', name, pic, perMin, share }
//   粉專的 PV／分＝各文章「近 5 分平均 × 該粉專導流占比」加總（只含排行內可辨識的文章，估算）；來源子類＝上一分鐘全站 PV × 今天占比
export function chipList(category, live, rt) {
  const total = rt?.kpi?.pv ?? null;
  const subs = (rt?.groups || []).find((g) => g.key === category)?.subs || [];
  const out = [];
  if (category === 'social') {
    const sum = new Map();
    for (const item of live?.items || []) {
      if (item.recent == null) continue;
      for (const page of item.pages || []) {
        if (!page.page || !(page.share > 0)) continue;
        sum.set(page.page, (sum.get(page.page) || 0) + item.recent / 5 * page.share);
      }
    }
    for (const [id, perMin] of sum) {
      const info = (live.pages || []).find((p) => p.id === id);
      const name = info?.name || (live.items.flatMap((i) => i.pages || []).find((p) => p.page === id)?.name) || id;
      out.push({ key: id, kind: 'page', name, pic: url(info?.pic || ''), perMin, share: total > 0 ? perMin / total : null });
    }
    out.sort((a, b) => b.perMin - a.perMin);
    for (const key of ['threads', 'ig']) {
      const sub = subs.find((x) => x.key === key);
      if (sub?.share > 0) out.push({ key, kind: 'src', name: sub.name, pic: '', perMin: total == null ? null : sub.share * total, share: sub.share });
    }
  } else if (category === 'line') {
    for (const key of ['line_news', 'line_ent']) {
      const sub = subs.find((x) => x.key === key);
      if (sub?.share > 0) out.push({ key, kind: 'src', name: sub.name, pic: '', perMin: total == null ? null : sub.share * total, share: sub.share });
    }
  }
  return out;
}

const faceOf = (pic, name) => {
  const first = esc(Array.from(name || '')[0] || '');
  return pic ? `<img src="${esc(pic)}" alt="" referrerpolicy="no-referrer" data-initial="${first}">` : `<i aria-hidden="true">${first}</i>`;
};
const pctText = (v) => v == null ? '' : num(Math.round(v * (v < 0.01 ? 1000 : 100)) / (v < 0.01 ? 10 : 1)) + '%';

// 膠囊列：all＝「全部社群／全部 LINE」；active＝目前選到的膠囊 key（空＝全部）
export function chipsHtml(category, list, active) {
  if (!list.length) return '';
  const label = category === 'social' ? '全部社群' : '全部 LINE';
  return `<div class="al-chips" role="group" aria-label="${category === 'social' ? '社群管道' : 'LINE 管道'}">`
    + `<button type="button" class="al-chip is-all" data-chip="" aria-pressed="${!active}">${label}</button>`
    + list.map((c) => `<button type="button" class="al-chip" data-chip="${esc(c.key)}" aria-pressed="${active === c.key}" title="${esc(c.name)}">${c.kind === 'page' ? faceOf(c.pic, c.name) : ''}${esc(c.name)}`
      + `${c.share == null ? '' : ` <b>${pctText(c.share)}</b>`}${c.perMin == null ? '' : `<small>約 ${num(c.perMin)} PV／分</small>`}</button>`).join('')
    + '</div>';
}

// 選到某個管道後，來源卡下方的重點框（估算）
export function focusHtml(chip) {
  if (!chip) return '';
  return `<h3>${esc(chip.name)}</h3><span class="v">${chip.perMin == null ? '—' : '約 ' + num(chip.perMin)} <small>PV／分</small><span class="al-est">估</span></span>`
    + `<span class="hint">${chip.share == null ? '' : '占全站 ' + pctText(chip.share) + '・'}依今日來源占比估算${chip.kind === 'page' ? '，只計排行內可辨識的文章' : ''}</span>`;
}

// 文章卡展開的貼文清單：該粉專近 24 小時發過這篇文章的貼文（瀏覽數來自背景巡檢，GA4 無法拆到單篇貼文）＋今天 RD 排的時間
function postsPanel(item, page, pageName) {
  const posts = item.posts?.[page] || [];
  const plans = (item.planned || []).filter((x) => x.id === page);
  const rows = posts.map((post) => {
    const href = url(post.href);
    return `<div class="al-post"><div class="l"><div class="t"><span class="kind">${esc(TYPE_NAME[post.type] || '貼文')}</span><span>${post.created ? at(post.created) : ''}</span></div>`
      + `<p>${esc(post.text || post.title || '（沒有文字）')}</p></div><div class="m"><span class="al-pill">瀏覽 ${num(post.views)}</span>`
      + `${post.speed != null && post.speed > 0 ? `<span class="al-pill up">${num(post.speed)}／分</span>` : ''}`
      + `${post.comments != null ? `<span>留言 ${num(post.comments)}</span>` : ''}`
      + `${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">查看貼文${EXT}</a>` : ''}</div></div>`;
  }).join('') + plans.map((x) => {
    const late = /^\d{1,2}:\d{2}$/.test(String(x.t)) && String(x.t).padStart(5, '0') < at(Date.now());   // RD 時間已過（台北時間，同一天比較）
    return `<div class="al-post"><div class="l"><div class="t"><span class="kind">排程</span><span>${esc(x.t)}</span></div>`
      + `<p>${late ? 'RD 排的時間已過，但巡檢沒找到這個粉專發過這篇（可能沒發，也可能發了但連結沒比對到）' : 'RD 已排，還沒發出'}</p></div>`
      + `<div class="m"><span class="al-pill wait">${late ? '時間已過・未偵測到' : '排程待發'}</span></div></div>`;
  }).join('');
  return `<div class="al-posts" role="region" aria-label="${esc(pageName)} 貼文"><div class="al-posts-h"><strong>${esc(pageName)} 貼文</strong>`
    + `<span>共 ${posts.length} 則</span><span class="grow"></span><span class="note">只顯示各貼文瀏覽（GA4 無法拆到單篇貼文）</span>`
    + `<button type="button" class="btn btn-secondary btn-sm" data-posts-close="${esc(item.id)}|${esc(page)}">收合</button></div>${rows || '<p class="hint">近 24 小時沒有可比對的貼文。</p>'}</div>`;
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
    ${o.panels || ''}
  </li>`;
}

// 立即發文（帶入還沒發的粉專）：有發文權限、有原文、還有粉專沒發也沒排 RD 才給
export function postBtn(canPost, href, id, todo) {
  if (!canPost || !href || !todo?.length) return '';
  return `<button type="button" class="btn btn-primary btn-sm" data-brief-sync="${esc(href)}" data-brief-id="${esc(id ?? '')}" data-brief-pages="${esc(todo.join(','))}">立即發文（${todo.length}）</button>`;
}
export const linkBtn = (href, text = '原文', label = '開啟原文') => href
  ? `<a class="btn btn-secondary btn-sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}（新分頁）" title="${esc(label)}">${esc(text)}${EXT}</a>` : '';

function articleCard(item, index, peers, estimated, pages, canPost, ctx = {}) {
  const { title, id, category, recent, previous, views } = item;
  const level = heatLevel(recent, peers);
  const href = url(item.href);
  const direction = recent == null || previous == null ? 'unknown' : recent > previous ? 'up' : recent < previous ? 'down' : 'steady';
  const change = previous > 0 && recent != null ? Math.round((recent - previous) / previous * 100) : null;
  const trend = { up: '升溫', down: '降溫', steady: '持平', unknown: '缺少比較資料' }[direction];
  // 粉專導流膠囊：過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，皆為估算；頭貼讀不到退回首字
  //   有貼文（或 RD 已排）的粉專膠囊可按，展開該粉專的貼文；選了某粉專時它一定顯示並預設展開
  const perMin = item.rawRecent == null ? null : item.rawRecent / 5;
  const hasPosts = (pageId) => !!(item.posts?.[pageId]?.length || (item.planned || []).some((x) => x.id === pageId));
  const isOpen = (pageId) => ctx.open?.has(id + '|' + pageId) ? ctx.open.get(id + '|' + pageId) : ctx.page === pageId;
  const shown = (item.pages || []).filter((page) => page.share > 0);
  const chosen = shown.slice(0, 4);
  const extra = shown.slice(4).filter((page) => page.page === ctx.page);
  const list = [...chosen, ...extra];
  const names = new Map((item.pages || []).map((page) => [page.page, page.name]));
  for (const pageId of Object.keys(item.posts || {})) {   // 已發但 GA4 還沒有導流的粉專也列出來，才看得出哪些粉專發過
    if (item.posts[pageId]?.length && !list.some((page) => page.page === pageId)) {
      list.push({ page: pageId, name: names.get(pageId) || pages.find((p) => p.id === pageId)?.name || pageId, share: null });
    }
  }
  const visible = list.slice(0, 7);
  const pick = list.find((page) => page.page === ctx.page);
  if (ctx.page && pick && !visible.includes(pick)) visible[visible.length - 1] = pick;   // 選中的粉專一定排進膠囊，面板才有對應的膠囊
  const pageChips = visible.map((page) => {
    const pic = url(pages.find((p) => p.id === page.page)?.pic || '');
    const first = esc(Array.from(page.name)[0] || '');
    const face = pic ? `<img src="${esc(pic)}" alt="" referrerpolicy="no-referrer" data-initial="${first}">` : `<i aria-hidden="true">${first}</i>`;
    const text = `${face}${esc(page.name)} ${page.share == null ? '<b>已發</b>' : `<b>${num(page.share * 100)}%</b>`}${perMin == null || page.share == null ? '' : `<small>約 ${num(perMin * page.share)} PV／分</small>`}${item.posts?.[page.page]?.length ? `<small>・${item.posts[page.page].length} 則</small>` : ''}`;
    if (!hasPosts(page.page)) return `<span class="al-share-pill">${text}</span>`;
    const open = isOpen(page.page);
    return `<button type="button" class="al-share-pill is-btn" data-posts="${esc(id)}|${esc(page.page)}" aria-expanded="${open}">${text}<svg class="al-caret" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></button>`;
  }).join('');
  const panels = visible.filter((page) => hasPosts(page.page) && isOpen(page.page))
    .map((page) => `<div class="al-posts-wrap">${postsPanel(item, page.page, page.name)}</div>`).join('');
  return cardHtml({
    id, dir: direction, level, pic: url(item.pic), rank: index + 1, tag: category, meta: id ? '文章 ID ' + id : '', title,
    sub: `近 30 分鐘 ${estimated ? '約 ' : ''}${num(views)} PV`,
    share: `<div class="al-share"${pageChips ? ' title="過去一分鐘（近 5 分平均）× 今天這篇各粉專導流占比，估算"' : ''}>${pageChips}</div>`,   // 沒膠囊也留位置，卡片同高
    unit: (estimated ? '估算 ' : '') + 'PV／分', rows: [['前 5 分', previous], ['近 5 分', recent, true]],
    big: (estimated && recent != null ? '約 ' : '') + num(recent), bigUnit: 'PV／分・近 5 分平均',
    trend: change == null ? trend : trend + ' ' + (change > 0 ? '+' : '') + change + '%', trendUnit: '較前 5 分',
    heatName: level ? heatNames[level - 1] + ' ' + level + '／5' : '熱度樣本不足',
    todo: todoHtml(item.todo, item.planned, pages),
    act: postBtn(canPost, href, id, item.todo) + linkBtn(href),
    panels
  });
}

export function liveRanking(items, { source, page = '', open, sort, query, pages = [], canPost = false }) {
  const estimated = source !== 'all' || !!page;
  const data = items.map((item) => {
    const share = page ? (pageShare(item, page) ?? 0) : estimated ? item.shares && (item.shares[source] ?? 0) : 1;
    const estimate = (v, divisor = 1) => v == null || share == null ? null : v * share / divisor;
    return { ...item, totalViews: item.views, rawRecent: item.recent, views: estimate(item.views), recent: estimate(item.recent, 5), previous: estimate(item.previous, 5), share };
  }).filter((item) => !estimated || item.share > 0);
  const peers = data.map((item) => item.recent).filter((v) => v != null);
  const value = (item) => sort === 'speed' ? item.recent : item.views;
  const order = sort === 'asc' ? 1 : -1;
  return data.filter((item) => [item.title, item.category, item.id].some((v) => String(v ?? '').normalize('NFKC').toLowerCase().includes(query)))
    .sort((a, b) => (value(a) == null) - (value(b) == null) || order * ((value(a) || 0) - (value(b) || 0)) || b.views - a.views || a.title.localeCompare(b.title))
    .slice(0, 30).map((item, index) => articleCard(item, index, peers, estimated, pages, canPost, { page, open })).join('');
}
