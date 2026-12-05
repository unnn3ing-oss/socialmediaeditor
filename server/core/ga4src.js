// GA4 流量來源分組（純函式，不打 API）
//   規則依使用者 2026-12-05 提供的 GA4「工作階段來源／媒介」前 25 名；設計 docs/handoff/2026-12-05-site-traffic-redesign.md
//   group：social（sub fb／threads／ig／other）｜search（google／yahoo／bing／other）｜line（news／ent）｜direct（其他全部）

export const GROUPS = [
  { key: 'social', name: '社群' },
  { key: 'search', name: '搜尋' },
  { key: 'line', name: 'LINE' },
  { key: 'direct', name: '直接／其他' }
];
export const SUB_NAME = {
  fb: 'FB', threads: 'Threads', ig: 'IG', other_social: '其他社群',
  google: 'Google', yahoo: 'Yahoo', bing: 'Bing', other_search: '其他搜尋',
  line_news: '新聞', line_ent: '娛樂'
};

export function classify(source, medium) {
  const s = String(source || '').trim().toLowerCase();
  const m = String(medium || '').trim().toLowerCase();
  if (s === 'line' || s.startsWith('linenews') || /(^|\.)line\.me$/.test(s)) return { group: 'line', sub: m === 'enewsline' ? 'line_ent' : 'line_news' };
  if (s.includes('threads') || m === 'threads') return { group: 'social', sub: 'threads' };
  if (/^(facebook|fb)$/.test(s) || /(^|\.)facebook\.com$/.test(s)) return { group: 'social', sub: 'fb' };
  if (s.includes('instagram')) return { group: 'social', sub: 'ig' };
  if (/(^|\.)(twitter\.com|t\.co|x\.com|youtube\.com|dcard\.tw|ptt\.cc|linkedin\.com|tiktok\.com)$/.test(s) || /^(twitter|youtube|dcard|ptt|tiktok)$/.test(s)) return { group: 'social', sub: 'other_social' };
  if (s.includes('google')) return { group: 'search', sub: 'google' };
  if (s.includes('yahoo')) return { group: 'search', sub: 'yahoo' };
  if (s.includes('bing')) return { group: 'search', sub: 'bing' };
  if (m === 'organic') return { group: 'search', sub: 'other_search' };
  return { group: 'direct', sub: '' };
}

// rows：[{ source, medium, views }] 或已分好的 [{ c:{group,sub}, views }] → { total, groups:[{key,name,views,share,subs:[{key,name,views,share}]}] }（share＝占全部的比例）
export function groupSources(rows) {
  const total = (rows || []).reduce((a, r) => a + (Number(r.views) || 0), 0);
  const g = new Map(GROUPS.map((x) => [x.key, { ...x, views: 0, subs: new Map() }]));
  for (const r of rows || []) {
    const v = Number(r.views) || 0;
    const c = r.c || classify(r.source, r.medium);
    const x = g.get(c.group);
    x.views += v;
    if (c.sub) x.subs.set(c.sub, (x.subs.get(c.sub) || 0) + v);
  }
  const sh = (v) => (total ? v / total : 0);
  return {
    total,
    groups: [...g.values()].map((x) => ({
      key: x.key, name: x.name, views: x.views, share: sh(x.views),
      subs: [...x.subs].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, name: SUB_NAME[k] || k, views: v, share: sh(v) }))
    }))
  };
}

// 粉專 UTM 的 utm_medium → 去掉尾巴（pic／comments／link／text…）當「家族」
const mediumOf = (utm) => { try { return new URLSearchParams(String(utm || '').replace(/^[?&]+/, '')).get('utm_medium') || ''; } catch { return ''; } };
export const mediumBase = (m) => String(m || '').trim().toLowerCase().replace(/(pic|photo|comments?|link|text|post|video|reels?)$/, '');

// 臉書導流依粉專：rows 只算 FB 來源；pages：[{ id, short, utm, utmText }]
//   回 [{ name, views, page }]（對不到粉專的 medium 用原名、page 空白），由多到少
export function fbByPage(rows, pages) {
  const fam = new Map();
  for (const p of pages || []) for (const u of [p.utm, p.utmText]) {
    const b = mediumBase(mediumOf(u));
    if (b && !fam.has(b)) fam.set(b, p);
  }
  const out = new Map();
  for (const r of rows || []) {
    const c = r.c || classify(r.source, r.medium);
    if (c.sub !== 'fb') continue;
    const m = String(r.medium || '').trim();
    if (!m || m === '(none)' || m === 'referral' || m === '(not set)') continue;   // 沒帶 UTM（臉書自己轉址）不知道是哪個粉專
    const p = fam.get(mediumBase(m));
    const key = p ? 'p:' + p.id : 'm:' + m.toLowerCase();
    const cur = out.get(key) || { name: p ? p.short : m, page: p ? p.id : '', views: 0 };
    cur.views += Number(r.views) || 0;
    out.set(key, cur);
  }
  return [...out.values()].sort((a, b) => b.views - a.views);
}
