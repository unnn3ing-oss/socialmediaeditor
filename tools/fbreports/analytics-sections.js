import { sourceShare } from './analytics-live.js';
// Content, social referral and evidence-based summaries for the GA4 dashboard.
const number = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const state = new WeakMap();

const SOURCES = {
  all: '全站', social: '社群', search: '自然搜尋', line: 'LINE', direct: '直接／其他',
  fb: 'Facebook', threads: 'Threads', ig: 'Instagram', other_social: '其他社群',
  line_news: 'LINE 新聞', line_ent: 'LINE 娛樂'
};

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (s) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[s]);
const value = (n) => Number.isFinite(n) ? number.format(n) : '—';
const pct = (n) => Number.isFinite(n) ? `${n > 0 ? '+' : ''}${value(n * 100)}%` : '—';
const trendClass = (n) => n > 0 ? 'as-up' : n < 0 ? 'as-down' : '';
const date = (timestamp) => Number.isFinite(timestamp) ? time.format(timestamp) : '—';
const rangeLabel = (data) => data.range ? `${date(data.start)} 至 ${date(data.end)}` : '近 30 分鐘';
const sourceLabel = (source) => SOURCES[source] || source || '全站';
const heading = (title) => `<div class="c-head"><h3>${title}</h3></div>`;
const note = (text) => `<p class="hint as-note">${text}</p>`;

function articleURL(href) {
  try {
    const url = new URL(href);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return escape(url.href);
  } catch { /* unmatched realtime titles do not have verified URLs */ }
  return '';
}

function stableKey(item) {
  return JSON.stringify([item.id, item.href, item.title]);
}

function articles(data, source) {
  if (data.range) return data.top || [];
  const list = Array.isArray(data.items) ? data.items : (data.top || []);
  if (!source || source === 'all') return list;
  return list.flatMap((item) => {
    const share = item.shares?.[source];
    if (!Number.isFinite(share)) return [];
    const estimate = (n) => Number.isFinite(n) ? n * share : null;
    return [{ ...item, views: estimate(item.views), recent: estimate(item.recent), previous: estimate(item.previous) }];
  });
}

function articleMarkup(item, live) {
  const href = articleURL(item.href);
  const category = item.category ? `<span class="pill">${escape(item.category)}</span>` : '';
  const articleId = item.id != null && item.id !== '' ? `<span>文章 ID ${escape(item.id)}</span>` : '';
  const change = live && Number.isFinite(item.recent) && item.previous > 0
    ? (item.recent - item.previous) / item.previous : item.growth;
  const published = Number.isFinite(item.publishedAt) ? `<span>發布 ${date(item.publishedAt)}</span>` : '';
  const history = live
    ? `<dt>近 5 分鐘</dt><dd>${value(item.recent)} PV</dd><dt>前 5 分鐘</dt><dd>${value(item.previous)} PV</dd>`
    : `<dt>比較區間</dt><dd>${value(item.previous)} PV</dd>`;
  return `<details class="as-article">
    <summary>
      <span class="as-article-title">${escape(item.title || '（無標題）')}</span>
      <span class="as-number">${value(item.views)} <small>PV</small></span>
      <span class="as-change ${trendClass(change)}">${pct(change)}</span>
    </summary>
    <div class="as-article-body">
      <div class="as-meta">${category}${articleId}${published}</div>
      <dl><dt>所選期間</dt><dd>${value(item.views)} PV</dd>${history}<dt>${live ? '兩段 5 分鐘相比' : '區間變化'}</dt><dd>${pct(change)}</dd></dl>
      ${href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">開啟原文（新分頁）</a>` : note('這筆資料尚未核對到文章網址。')}
    </div>
  </details>`;
}

function rank(container, data, title, source, store) {
  const live = !data.range;
  const rows = articles(data, source);
  const coverage = data.coverage;
  const limit = Number.isFinite(coverage?.rankingLimit)
    ? `最多 ${value(coverage.rankingLimit)} 篇` : '依 GA4 回傳的文章清單';
  const warning = [
    `${escape(sourceLabel(source))}・${escape(rangeLabel(data))}・${limit}`,
    live && source !== 'all' ? '即時來源為依本文今日來源占比推估' : '',
    coverage?.rankingPartial ? '排行資料有截尾或限制' : ''
  ].filter(Boolean).join('。');
  container.innerHTML = `${heading(title)}${note(warning)}<div class="as-controls">
    <label>搜尋文章 <input type="search" placeholder="標題、分類或文章 ID"></label>
    <label>排序 <select><option value="views">PV 高到低</option>
       <option value="growth">${live ? '即時增幅' : '同期成長率'}高到低</option>
       ${live ? '<option value="recent">近 5 分鐘 PV 高到低</option>' : ''}
    </select></label>
  </div>
  <div class="as-rank-heading"><span>文章</span><span>瀏覽量</span><span>變化</span></div>
  <div class="as-rank" role="group" aria-label="${title}"></div>`;
  const search = container.querySelector('input');
  const sort = container.querySelector('select');
  const list = container.querySelector('.as-rank');
  search.value = store.query;
  sort.value = [...sort.options].some((option) => option.value === store.sort) ? store.sort : 'views';

  const stat = (item) => {
    if (sort.value === 'growth' && live) {
      return Number.isFinite(item.recent) && item.previous > 0 ? (item.recent - item.previous) / item.previous : -Infinity;
    }
    return item[sort.value] ?? -Infinity;
  };
  const update = () => {
    const q = search.value.trim().toLocaleLowerCase('zh-TW');
    const filtered = rows.filter((item) => [item.title, item.category, item.id].some(
      (part) => String(part ?? '').toLocaleLowerCase('zh-TW').includes(q)
    )).sort((a, b) => (stat(b) - stat(a) || stableKey(a).localeCompare(stableKey(b), 'zh-TW')));
    list.innerHTML = filtered.length ? filtered.map((item) => articleMarkup(item, live)).join('')
      : '<p class="as-empty hint">沒有符合條件的文章。</p>';
    list.querySelectorAll('details').forEach((detail, index) => {
      const id = stableKey(filtered[index]);
      detail.open = store.open.has(id);
      detail.addEventListener('toggle', () => {
        if (detail.open) store.open.add(id);
        else store.open.delete(id);
      });
    });
  };
  search.addEventListener('input', () => { store.query = search.value; update(); });
  sort.addEventListener('change', () => { store.sort = sort.value; update(); });
  update();
}

function referralPlatforms(data, source, onSource) {
  const social = data.groups?.find((g) => g.key === 'social');
  const line = data.groups?.find((g) => g.key === 'line');
  const platforms = (social?.subs || []).concat(line?.subs || []);
  if (!platforms.length) return null;
  const section = document.createElement('section');
  section.className = 'box as-module';
  section.innerHTML = `${heading('來源平台導流')}${note(`${data.range ? 'GA4 所選期間' : 'GA4 今日占比'}，分母為全站 PV。`)}
  <div class="as-platforms">${platforms.map((platform) => {
    const label = escape(sourceLabel(platform.key) || platform.name);
    const amount = Number.isFinite(platform.views) ? `${value(platform.views)} PV` : '';
    const percent = Number.isFinite(platform.share) ? `${value(platform.share * 100)}%` : '—';
    const content = `<span>${label}</span><span class="as-number">${amount} <small>${percent}</small></span>`;
    return onSource && Object.hasOwn(SOURCES, platform.key)
      ? `<button type="button" class="btn btn-secondary btn-sm" data-as-source="${escape(platform.key)}" aria-pressed="${source === platform.key}">${content}</button>`
      : `<div class="as-platform">${content}</div>`;
  }).join('')}</div>`;
  section.addEventListener('click', (event) => {
    const button = event.target.closest('[data-as-source]');
    if (button) onSource?.(button.dataset.asSource);
  });
  return section;
}

function insightOverview(container, data, source, onRealtime) {
  const live = !data.range;
  const scoped = source && source !== 'all';
  const eventsToCheck = live ? '過去 7 個同時段的小時均值' : data.comparison
    ? `比較區間 ${date(data.comparison.start)} 至 ${date(data.comparison.end)}`
    : '沒有可用的比較區間';
  const ready = live
    ? !scoped && data.base?.pvMin >= 20
    : !data.coverage?.comparisonPartial && !data.coverage?.trafficPartial;
  const share = live ? sourceShare(data.groups, source) : null;
  const pv = live ? (share == null || data.kpi?.pv == null ? null : Math.round(data.kpi.pv * share)) : data.kpi?.selected;
  const base = live ? (scoped ? null : data.base?.pvMin) : data.kpi?.previous;
  const sufficient = ready && Number.isFinite(pv) && base >= (live ? 20 : 100);
  const change = sufficient ? (pv - base) / base : null;

  let headline = '資料不足，暫無可比較的洞察';
  const unit = live ? 'PV／分' : 'PV';
  if (sufficient) {
    const status = change >= 0.25 ? '高於比較基準' : change <= -0.25 ? '低於比較基準' : '接近比較基準';
    headline = `${sourceLabel(source)} ${status} ${pct(change)}`;
  }
  const lead = document.createElement('section');
  lead.className = 'box as-module';
  const escHeadline = escape(headline);
  lead.innerHTML = `${heading('流量摘要')}
    <p class="as-insight-title ${trendClass(change)}">${escHeadline}</p>
    <dl class="as-summary">
      <div><dt>${live ? '上一完整分鐘' : '所選期間'}</dt><dd>${value(pv)} ${unit}</dd></div>
      <div><dt>比較基準</dt><dd>${value(base)} ${unit}</dd></div>
      <div><dt>相對變化</dt><dd>${pct(change)}</dd></div>
    </dl>${note(`${escape(rangeLabel(data))}・${escape(eventsToCheck)}。僅在同口徑基準可用且達 ${live ? '20 PV／分' : '100 PV'} 時判讀；偏離門檻為 25%。`)}
    ${onRealtime ? '<button type="button" class="btn btn-secondary btn-sm" data-as-realtime>查看流量趨勢</button>' : ''}`;
  lead.querySelector('[data-as-realtime]')?.addEventListener('click', onRealtime);
  container.append(lead);

  const evidence = !live && sufficient && !data.coverage?.rankingPartial && change >= 0.25
    ? articles(data, source).filter((item) => item.previous >= 20 && item.views > item.previous)
      .sort((a, b) => (b.views - b.previous) - (a.views - a.previous)).slice(0, 3)
    : [];
  const section = document.createElement('section');
  section.className = 'box as-module';
  section.innerHTML = `${heading('可能成長線索')}
    ${evidence.length ? `<ul class="as-evidence">${evidence.map((item) => {
      const href = articleURL(item.href);
      return `<li>${href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a>` : escape(item.title)}
      <strong class="as-up">+${value(item.views - item.previous)} PV</strong></li>`;
    }).join('')}</ul>${note('依回傳排行內本期與比較區間的 PV 差列出線索。')}`
      : note('目前沒有資料足以列出文章成長線索。')}`;
  container.append(section);
  const available = document.createElement('section');
  available.className = 'box as-module';
  available.innerHTML = `${heading('其他洞察')}
    <dl class="as-availability">
      <div><dt>流量下滑預警</dt><dd>目前可查看上方的同期偏離。持續下滑通知需要穩定的歷史基線。</dd></div>
      <div><dt>潛力內容推薦</dt><dd>需要文章發布時間和可比較的早期流量。</dd></div>
      <div><dt>最佳發布時段</dt><dd>需要足夠的貼文發布樣本及發布後固定期間的導流資料。</dd></div>
    </dl>`;
  container.append(available);
}

export function renderAnalyticsSection(view, container, data, { source = 'all', onSource, onReport, onRealtime } = {}) {
  if (!container) return;
  let stores = state.get(container);
  if (!stores) { stores = new Map(); state.set(container, stores); }
  let store = stores.get(view);
  if (!store) { store = { query: '', sort: 'views', open: new Set() }; stores.set(view, store); }
  if (!data) {
    container.innerHTML = '<p class="box hint as-empty">這個區間尚無可用的流量資料。</p>';
    return;
  }
  const currentFocus = document.activeElement;
  const focusIndex = [...container.querySelectorAll('.as-controls :is(input, select), summary')].indexOf(currentFocus);
  const selection = focusIndex === 0 ? [currentFocus.selectionStart, currentFocus.selectionEnd] : null;
  container.replaceChildren();
  if (view === 'insights') {
    insightOverview(container, data, source, onRealtime);
    return;
  }
  if (view === 'social') {
    const platforms = referralPlatforms(data, source, onSource);
    if (platforms) container.append(platforms);
  }
  const ranking = document.createElement('section');
  ranking.className = 'box as-module';
  container.append(ranking);
  rank(ranking, data, view === 'social' ? '平台導流文章排行' : '文章排行', source, store);
  if (view === 'social') {
    const section = document.createElement('section');
    section.className = 'box as-module';
    section.innerHTML = `${heading('貼文成效')}
      ${note('平台觸及、曝光、互動和點擊採各平台口徑。GA4 文章導流以站內 PV 計算。')}
      <button type="button" class="btn btn-secondary btn-sm">查看 Facebook 成效報表</button>`;
    section.querySelector('button').addEventListener('click', () => {
      if (onReport) onReport();
      else document.getElementById('m-report')?.click();
    });
    container.append(section);
  }
  if (focusIndex >= 0) {
    const nextFocus = container.querySelectorAll('.as-controls :is(input, select), summary')[focusIndex];
    nextFocus?.focus({ preventScroll: true });
    if (selection && nextFocus instanceof HTMLInputElement) nextFocus.setSelectionRange(...selection);
  }
}
