const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => v == null ? '—' : v.toLocaleString('zh-TW');
const fmt = new Intl.DateTimeFormat('zh-TW', { timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
const date = (ms) => ms == null ? '—' : fmt.format(ms);
const pct = (v) => v == null ? '—' : (v * 100).toLocaleString('zh-TW', { maximumFractionDigits:1, signDisplay:'exceptZero' }) + '%';
const safeLink = (v) => typeof v === 'string' && /^https:\/\//i.test(v) ? v : '';

export function renderAnalyticsHistory(el, data, source, onSource) {
  const { kpi, start, end, comparison, series, groups, top, coverage, granularity } = data;
  const horizon = `${date(start)} – ${date(end)}（台北時間）`;
  const selected = source !== 'all';
  const max = Math.max(1, ...series.map((s) => Math.max(s.selected || 0, s.previous || 0)));
  const power = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.max(1, Math.ceil(max / (4 * power)) * power);
  const x = (i) => series.length < 2 ? 50 : i / (series.length - 1) * 100;
  const y = (n) => 100 - n / (4 * step) * 100;
  const path = (key) => series.map((b, i) => b[key] == null ? '' : `${series[i - 1]?.[key] == null ? 'M' : 'L'}${x(i)} ${y(b[key])}`).join(' ');
  const grid = [0, 25, 50, 75, 100].map((v) => `<path d="M0 ${v}H100" stroke="var(--line)" vector-effect="non-scaling-stroke"/>`).join('');
  const notices = [
    coverage.provisional ? '近期資料仍可能更新，比較需等兩期資料涵蓋可確認。' : '',
    coverage.trafficPartial ? '來源報表有部分資料，完整總量及占比可能無法比較。' : '',
    coverage.rankingPartial ? '排行僅涵蓋 GA4 回傳的部分資料。' : ''
  ].filter(Boolean).join(' ');
  el.innerHTML = `<div class="analytics-kpis">${[['總瀏覽量', kpi.views],['社群瀏覽量', kpi.social],['自然搜尋瀏覽量', kpi.search]].map(([name,v]) => `<div class="box">${name}<b>${num(v)} PV</b><span class="hint">${horizon}</span></div>`).join('')}</div>
    <section class="box"><div class="c-head"><h2>${selected ? '所選來源趨勢' : '全站流量趨勢'}</h2><span class="hint">${granularity === 'day' ? '每日' : '每小時'} PV · 台北時間</span></div>
    <p>本期 ${num(kpi.selected)} PV · 前期 ${num(kpi.previous)} PV · 變化 ${pct(kpi.growth)}</p>
    ${comparison ? `<p class="hint">${comparison.kind === 'yesterday' ? '昨日同期' : '前一等長區間'} ${date(comparison.start)} – ${date(comparison.end)}</p>` : ''}
    ${notices ? `<p class="hint">${notices}</p>` : ''}
    <div class="analytics-history-plot" aria-hidden="true">
      <div class="analytics-history-axis">${[4,3,2,1,0].map((i) => `<span>${num(i * step)}</span>`).join('')}</div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">${grid}<path fill="none" stroke="var(--line-strong)" vector-effect="non-scaling-stroke" stroke-width="2" stroke-dasharray="5 4" d="${path('previous')}"/><path fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="2" d="${path('selected')}"/>${series.map((b,i) => b.selected == null ? '' : `<path d="M${x(i)} ${y(b.selected)}h.001" stroke="currentColor" stroke-width="4" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`).join('')}</svg>
    </div><div class="analytics-history-x"><span>${date(series[0]?.at ?? start)}</span><span>${date(series.at(-1)?.end ?? end)}</span></div>
    <details><summary>查看各時段數值</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th class="l">開始時間</th><th>本期 PV</th><th>前期 PV</th></tr></thead><tbody>
      ${series.map((b) => `<tr><td class="l">${date(b.at)}</td><td>${num(b.selected)}</td><td>${num(b.previous)}</td></tr>`).join('')}</tbody></table></div></details></section>
    <section class="box"><div class="c-head"><h2>來源分布</h2><span class="hint">占比以全站為分母</span></div><div class="analytics-distribution">
    ${groups.map((g) => `<button class="btn btn-secondary btn-sm" type="button" data-history-source="${esc(g.key)}" aria-pressed="${g.key===source}">${esc(g.name)}<strong>${num(g.views)} PV · ${g.share == null ? '—' : num(Math.round(g.share * 100))+'%'}</strong></button>`).join('')}</div></section>
    <section class="box"><div class="c-head"><h2>熱門文章</h2><span class="hint">最多 ${num(coverage.rankingLimit)} 筆</span></div>
    ${top.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="l">文章</th><th>PV</th><th>變化</th></tr></thead><tbody>${top.slice(0,30).map((a) =>
      `<tr><td class="l">${safeLink(a.href) ? `<a href="${esc(a.href)}" rel="noopener noreferrer" target="_blank">${esc(a.title)}</a>` : esc(a.title)}</td><td>${num(a.views)}</td><td>${pct(a.growth)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">這段期間沒有可顯示的文章排行。</p>'}</section>`;
  el.onclick = (event) => {
    const key = event.target.closest('[data-history-source]')?.dataset.historySource;
    if (key) onSource(key === source ? 'all' : key);
  };
}
