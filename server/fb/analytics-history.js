// GA4 網站流量報表，使用資源設定的 Asia/Taipei 及半開區間 [start, end)。
import { Ga4Error, ga4Run, readGa4 } from '../core/ga4.js';
import { classifyReport, groupSources } from '../core/ga4src.js';
import { fail, ok } from '../core/http.js';
import { articleId } from './trendcalc.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TAIPEI = 8 * HOUR;
const ZONE = 'Asia/Taipei';
const MAX_RANGE = 7 * DAY;
const ROW_LIMIT = 10_000;
const RANK_LIMIT = 50;
const CACHE_MS = 5 * MINUTE;
const PERIODS = { '8h': 8 * HOUR, '24h': DAY, '7d': MAX_RANGE };
const SOURCES = new Set(['all', 'social', 'search', 'line', 'direct', 'fb', 'threads', 'ig', 'other_social', 'line_news', 'line_ent']);
const CHANNELS = ['sessionSource', 'sessionMedium', 'sessionDefaultChannelGroup'];
const CATEGORY = {
  politics: '政治', local: '社會', entertainment: '娛樂', world: '國際', life: '生活',
  health: '健康', sports: '運動', money: '財經', tech: '科技', cars: '汽車', travel: '旅遊'
};
const pad = (n) => String(n).padStart(2, '0');
const day = (time) => new Date(time + TAIPEI).toISOString().slice(0, 10);
const midnight = (time) => Math.floor((time + TAIPEI) / DAY) * DAY - TAIPEI;

function isoMinute(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00(?:\.000)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  // Date.parse normalizes dates such as February 30. Reject those before applying the offset.
  const local = new Date(value.substring(0, 16) + 'Z');
  if (Number.isNaN(local.getTime()) || local.toISOString().slice(0, 16) !== value.substring(0, 16)) return NaN;
  return Date.parse(value);
}

export function historyWindow(params, now) {
  const range = params.get('range') || 'today';
  const source = params.get('source') || 'all';
  if (!SOURCES.has(source)) return null;
  const latest = Math.floor(now / MINUTE) * MINUTE;
  let end = latest;
  let start;
  if (range === 'custom') {
    start = isoMinute(params.get('start'));
    end = isoMinute(params.get('end'));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end > latest || end <= start || end - start > MAX_RANGE) return null;
  } else if (range === 'today') {
    start = midnight(now);
  } else if (Object.hasOwn(PERIODS, range)) {
    start = latest - PERIODS[range];
  } else return null;
  const duration = end - start;
  return {
    range, source, start, end, granularity: duration > 2 * DAY ? 'day' : 'hour',
    comparison: {
      kind: range === 'today' ? 'yesterday' : 'previous',
      start: start - (range === 'today' ? DAY : duration),
      end: end - (range === 'today' ? DAY : duration)
    }
  };
}

// query 的 dateRanges 擴到整日，再用 dateHourMinute 限定首尾；同一個 filter
// 也套到以文章彙整的查詢，避免文章排行吃到區間外的 PV。
function decimalRange(low, high) {
  const groups = [];
  for (let tens = Math.floor(low / 10); tens <= Math.floor(high / 10); tens++) {
    const start = Math.max(low - tens * 10, 0);
    const end = Math.min(high - tens * 10, 9);
    groups.push(tens + (start === end ? String(start) : `[${start}-${end}]`));
  }
  return groups.length === 1 ? groups[0] : '(?:' + groups.join('|') + ')';
}

function minuteFilter(start, end) {
  if (start === midnight(start) && end === midnight(end)) return undefined;
  const patterns = [];
  for (let cursor = midnight(start); cursor < end; cursor += DAY) {
    const prefix = day(cursor).replaceAll('-', '');
    let from = Math.max(0, (start - cursor) / MINUTE);
    const until = Math.min(1440, (end - cursor) / MINUTE);
    if (from % 60) {
      patterns.push(prefix + pad(Math.floor(from / 60)) + decimalRange(from % 60, Math.min(59, until - Math.floor(from / 60) * 60 - 1)));
      from = Math.ceil(from / 60) * 60;
    }
    if (from + 60 <= until) {
      patterns.push(prefix + decimalRange(from / 60, Math.floor(until / 60) - 1) + '[0-5][0-9]');
      from = Math.floor(until / 60) * 60;
    }
    if (from < until) patterns.push(prefix + pad(Math.floor(from / 60)) + decimalRange(0, until - from - 1));
  }
  const expressions = patterns.map((value) => ({ filter: { fieldName: 'dateHourMinute', stringFilter: { matchType: 'FULL_REGEXP', value } } }));
  return expressions.length === 1 ? expressions[0] : { orGroup: { expressions } };
}

function reportBody(start, end, dimensions) {
  const dimensionFilter = minuteFilter(start, end);
  return {
    dateRanges: [{ startDate: day(start), endDate: day(end - 1) }],
    dimensions: dimensions.map((name) => ({ name })),
    metrics: [{ name: 'screenPageViews' }],
    limit: ROW_LIMIT,
    ...(dimensionFilter ? { dimensionFilter } : {}),
    orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }]
  };
}

const dimension = (row, i) => row.dimensionValues?.[i]?.value || '';
const pageviews = (row) => {
  const value = row.metricValues?.[0]?.value;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
};

function attribution(row, index) {
  return classifyReport(dimension(row, index), dimension(row, index + 1), dimension(row, index + 2) || '(not set)');
}

const selected = (c, source) => source === 'all' || c.group === source || c.sub === source;

function reportQuality(report) {
  const metadata = report?.metadata;
  if (metadata?.timeZone && metadata.timeZone !== ZONE) {
    throw new Ga4Error('ga4_error', '網站流量報表需要 GA4 資源時區為 Asia/Taipei。');
  }
  return !report || Number(report.rowCount) > (report.rows?.length || 0) || !!metadata?.dataLossFromOtherRow ||
    !!metadata?.subjectToThresholding || !!metadata?.samplingMetadatas?.some((m) => Number(m.samplesReadCount) < Number(m.samplingSpaceSize));
}

function bucketStart(hour, granularity) {
  const time = Date.parse(`${hour.slice(0, 4)}-${hour.slice(4, 6)}-${hour.slice(6, 8)}T${hour.slice(8, 10)}:00:00+08:00`);
  return granularity === 'day' ? midnight(time) : time;
}

function aggregateTraffic(report, window) {
  const partial = reportQuality(report);
  const { start, end, source, granularity } = window;
  const size = granularity === 'day' ? DAY : HOUR;
  const first = granularity === 'day' ? midnight(start) : Math.floor(start / HOUR) * HOUR;
  const buckets = new Map();
  const totals = { views: 0, social: 0, search: 0, selected: 0 };
  const sources = new Map();
  for (const row of report?.rows || []) {
    const hour = dimension(row, 0);
    const at = /^\d{10}$/.test(hour) ? bucketStart(hour, granularity) : NaN;
    const views = pageviews(row);
    if (!Number.isFinite(at) || at < first || at >= end || views === null) continue;
    const c = attribution(row, 1);
    const bucket = buckets.get(at) || { views: 0, social: 0, search: 0, selected: 0 };
    for (const obj of [bucket, totals]) {
      obj.views += views;
      if (c.group === 'social') obj.social += views;
      if (c.group === 'search') obj.search += views;
      if (selected(c, source)) obj.selected += views;
    }
    buckets.set(at, bucket);
    const key = c.group + '|' + c.sub;
    const entry = sources.get(key) || { c, views: 0 };
    entry.views += views;
    sources.set(key, entry);
  }
  const empty = { views: null, social: null, search: null, selected: null };
  const series = [];
  for (let time = first; time < end; time += size) {
    series.push({ at: Math.max(time, start), end: Math.min(time + size, end), ...(buckets.get(time) || empty) });
  }
  return { partial, totals: buckets.size ? totals : empty, series, groups: buckets.size ? groupSources([...sources.values()]).groups : [] };
}

function aggregateArticles(report, source) {
  const partial = reportQuality(report);
  const articles = new Map();
  for (const row of report?.rows || []) {
    const host = dimension(row, 0).toLowerCase();
    const path = dimension(row, 1);
    const name = dimension(row, 2);
    const views = pageviews(row);
    // 保持與即時報表的文章 ID 一致，首頁／專題索引等沒有文章 ID 的網址不排入。
    const match = /^\/([a-z]+)\/\d{3,12}\/?$/i.exec(path);
    if (!match || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || views === null || !selected(attribution(row, 3), source)) continue;
    const href = `https://${host}${path.replace(/\/$/, '')}`;
    const id = articleId(href);
    const category = Object.hasOwn(CATEGORY, match[1]) ? CATEGORY[match[1]] : '';
    const item = articles.get(id) || { id, href, title: '', category, views: 0, titles: new Map() };
    item.views += views;
    if (name && name !== '(not set)' && name !== '(other)') item.titles.set(name, (item.titles.get(name) || 0) + views);
    articles.set(id, item);
  }
  const items = [...articles.values()].map(({ titles, ...item }) => ({
    ...item,
    title: [...titles].sort(([a, av], [b, bv]) => bv - av || a.localeCompare(b))[0]?.[0] || item.href
  }));
  items.sort((a, b) => b.views - a.views || a.id.localeCompare(b.id));
  return { items, partial };
}

const cache = new WeakMap();

async function readReports(env, window, config, now) {
  const { start, end, comparison } = window;
  const key = [config.property, config.linkedAt, start, end, comparison.start, comparison.end].join(':');
  const bucket = cache.get(env.DB) || new Map();
  cache.set(env.DB, bucket);
  for (const [k, entry] of bucket) if (entry.expires <= now) bucket.delete(k);
  const entry = bucket.get(key);
  if (entry) return entry.promise;
  const query = (from, to, dims) => ga4Run(env, 'report', reportBody(from, to, dims), now);
  const traffic = ['dateHour', ...CHANNELS];
  const articles = ['hostName', 'pagePath', 'pageTitle', ...CHANNELS];
  const canCompare = end <= midnight(now);
  // 次要查詢失敗保持各模組可讀，前期缺值不能當成 0。
  const optional = (req) => req.catch(() => null);
  const promise = Promise.all([
    query(start, end, traffic),
    optional(query(start, end, articles)),
    canCompare ? optional(query(comparison.start, comparison.end, traffic)) : null,
    canCompare ? optional(query(comparison.start, comparison.end, articles)) : null
  ]);
  if (bucket.size >= 24) bucket.delete(bucket.keys().next().value);
  bucket.set(key, { expires: now + CACHE_MS, promise });
  promise.then(
    ([, top, baseline, baselineTop]) => {
      if ((!top || (canCompare && (!baseline || !baselineTop))) && bucket.get(key)?.promise === promise) bucket.delete(key);
    },
    () => { if (bucket.get(key)?.promise === promise) bucket.delete(key); }
  );
  return promise;
}

const change = (current, previous) => current !== null && previous > 0 ? (current - previous) / previous : null;
const sameShape = (a, b) => a.series.length === b.series.length && a.series.every((bucket, i) =>
  bucket.end - bucket.at === b.series[i].end - b.series[i].at);

export async function analyticsHistory(env, window, now = Date.now()) {
  const { start, end, comparison, source } = window;
  const provisional = end > midnight(now);
  const config = await readGa4(env);
  if (!config?.linked || !config.property) throw new Ga4Error('ga4_off');
  const reports = end === start ? [null, null, null, null] : await readReports(env, window, config, now);
  const [main, articles, baseline, baselineArticles] = reports;
  const traffic = aggregateTraffic(main, window);
  const compare = aggregateTraffic(baseline, { ...window, ...comparison });
  // GA4 Today 沒有可驗證的已完成截止時間；暫計窗口不計同期成長。
  const comparable = !provisional && !traffic.partial && !compare.partial && traffic.totals.views !== null && compare.totals.views !== null;
  const matched = comparable && sameShape(traffic, compare);
  const complete = comparable && traffic.series.every((bucket) => bucket.views !== null) && compare.series.every((bucket) => bucket.views !== null);
  const previous = complete ? compare.totals.selected : null;
  const ranking = aggregateArticles(articles, source);
  const rankedBefore = aggregateArticles(baselineArticles, source);
  const priorById = new Map(rankedBefore.items.map(({ id, views }) => [id, views]));
  const top = ranking.items.slice(0, RANK_LIMIT).map((item) => {
    const previous = complete && !ranking.partial && !rankedBefore.partial ? priorById.get(item.id) ?? null : null;
    return { ...item, previous, growth: change(item.views, previous) };
  });
  const series = traffic.series.map((bucket, i) => ({
    ...bucket, previous: matched && bucket.views !== null ? compare.series[i].selected : null
  }));
  return {
    ...window, comparison: end === start ? null : comparison, at: now, timezone: ZONE,
    kpi: { ...traffic.totals, previous, growth: change(traffic.totals.selected, previous) },
    groups: traffic.groups, series, top,
    coverage: {
      provisional,
      latestBucketEnd: series.findLast((bucket) => bucket.views !== null)?.end ?? null,
      trafficPartial: traffic.partial || traffic.series.some((bucket) => bucket.views === null),
      comparisonPartial: !complete,
      comparisonSeriesUnavailable: !matched,
      rankingPartial: ranking.partial || ranking.items.length > RANK_LIMIT,
      rankingUnavailable: !articles,
      rankingLimit: RANK_LIMIT
    }
  };
}

export function registerAnalyticsHistory(route) {
  route('GET', /^\/fb\/trends\/history$/, async (request, env) => {
    const now = Date.now();
    const window = historyWindow(new URL(request.url).searchParams, now);
    if (!window) return fail(request, env, 'bad_request', '請選擇可用的時間範圍及來源。自訂區間最長 7 天，並以分鐘為單位。');
    try {
      return ok(request, env, await analyticsHistory(env, window, now));
    } catch (error) {
      if (error instanceof Ga4Error) return fail(request, env, error.code, error.code === 'ga4_error' ? 'GA4 回應錯誤：' + error.message : undefined);
      throw error;
    }
  }, 'report');
}
