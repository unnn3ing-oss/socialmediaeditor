// 「建議先看」：把即時總量、7 日均值、來源與文章升降溫整理成 5 秒能讀完的建議。
// 純計算（briefData）與畫面（cuesHtml）分開，計算可單獨測試。（「現在狀態」快報 2026-12-07 移除）
import { EXT } from './analytics-live.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v == null ? '—' : Math.round(v).toLocaleString('zh-TW'));
const sign = (d) => (d >= 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + '%';
const pct = (r) => (r > 0 && r < 0.005 ? '<1%' : Math.round(r * 100) + '%');

// 判讀門檻（即時頁、快報、智慧洞察共用）：與 7 日均值差 15% 以上才算偏離
export const BASE_GAP = 0.15;
// 文章升降溫：前 5 分鐘至少 25 PV（約 5 PV／分）才比較，避免小數字放大
export const MIN_PREV = 25;
export const RISE = 0.5;
export const FALL = -0.3;

// 和 7 日均值比；用顯示的整數 % 判斷，避免「−15% 卻符合常態」
export function baseline(val, base) {
  if (val == null || !base) return null;
  const d = val / base - 1, p = Math.round(d * 100), gap = Math.round(BASE_GAP * 100);
  const tone = p >= gap ? 'up' : p <= -gap ? 'down' : 'ok';
  return { d, tone, text: { up: '▲ 高於常態', down: '▼ 低於常態', ok: '符合常態' }[tone] };
}

const safeUrl = (v) => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

export function briefData(rt, items) {
  if (!rt) return null;
  const k = rt.kpi || {};
  const state = baseline(k.pv, rt.base?.pvMin);
  const groups = (rt.groups || []).filter((g) => g.share > 0).sort((a, b) => b.share - a.share);
  const lead = groups[0] ? { name: groups[0].name, share: groups[0].share, sub: (groups[0].subs || []).slice().sort((a, b) => b.share - a.share)[0] || null } : null;
  const ranked = (items || []).slice().sort((a, b) => (b.views || 0) - (a.views || 0)).map((x, i) => ({ ...x, rank: i + 1 }));
  // 只比對真正的文章：GA4 的 home、article 這類沒有文章網址的頁面（首頁、列表頁等）不列進升降溫建議
  const comparable = ranked.filter((x) => safeUrl(x.href) && x.recent != null && x.previous >= MIN_PREV);
  const withChange = comparable.map((x) => ({ ...x, change: (x.recent - x.previous) / x.previous }));
  const rising = withChange.filter((x) => x.change >= RISE).sort((a, b) => (b.recent - b.previous) - (a.recent - a.previous));
  const falling = withChange.filter((x) => x.change <= FALL && x.rank <= 5).sort((a, b) => a.rank - b.rank);
  const cues = [];
  for (const x of rising.slice(0, 3)) cues.push({ tone: 'hot', kind: 'article', id: String(x.id ?? ''), href: safeUrl(x.href), title: x.title, todo: x.todo ?? null,
    badge: sign(x.change), meta: `${num(x.recent / 5)} PV／分・第 ${x.rank} 名`,
    detail: `升溫 ${sign(x.change)}・近 5 分 ${num(x.recent / 5)} PV／分・近 30 分第 ${x.rank} 名`, tip: '正在衝，可優先排進社群發文或推播' });
  if (state?.tone === 'down') cues.push({ tone: 'warn', kind: 'site', title: `全站低於 7 日此時均值 ${sign(state.d)}`, badge: sign(state.d), short: '全站低於常態',
    meta: lead ? `主力 ${lead.name} ${pct(lead.share)}` : '來源讀不到',
    detail: lead ? `主力來源是${lead.name}（${pct(lead.share)}）` : '來源占比讀不到', tip: '可到「臉書即時飆升」找還沒發的熱門貼文補發', action: 'fb' });
  else if (state?.tone === 'up') cues.push({ tone: 'good', kind: 'site', title: `全站高於 7 日此時均值 ${sign(state.d)}`, badge: sign(state.d), short: '全站高於常態',
    meta: lead ? `主力 ${lead.name} ${pct(lead.share)}` : '來源讀不到',
    detail: lead ? `主力來源是${lead.name}（${pct(lead.share)}）` : '來源占比讀不到', tip: '趁勢把帶量文章同步到其他粉專' });
  for (const x of falling.slice(0, 2)) cues.push({ tone: 'cool', kind: 'article', id: String(x.id ?? ''), href: safeUrl(x.href), title: x.title, todo: x.todo ?? null,
    badge: sign(x.change), meta: `${num(x.recent / 5)} PV／分・第 ${x.rank} 名`,
    detail: `降溫 ${sign(x.change)}・仍是近 30 分第 ${x.rank} 名`, tip: '可考慮更新內容、補發或換標題延長流量' });
  return { at: rt.at, pv: k.pv, views30: k.views30, base: rt.base?.pvMin ?? null, state, lead,
    rise: withChange.filter((x) => x.change > 0).length, fall: withChange.filter((x) => x.change < 0).length, compared: withChange.length, cues };
}

const hhmm = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
// 左側「建議先看」：精簡卡片，關鍵數字（變化 %）放最大；建議做法放在提示（title）
//   三個分頁共用：c.label 蓋過預設分類字、c.act 蓋過預設按鈕（已組好的 HTML）；opts 可換標題提示、規則、沒建議時的文字
export function cuesHtml(b, { canPost = false, hint, rule, empty } = {}) {
  if (!b) return '';
  const KIND = { hot: '升溫', cool: '降溫', warn: '低於常態', good: '高於常態' };
  const cue = (c) => {
    // 立即發文：帶入還沒發的粉專（todo）；todo 是空陣列＝顯示中的粉專都已發或 RD 已排，不給按鈕
    const n = Array.isArray(c.todo) ? c.todo.length : null;
    const post = canPost && c.kind === 'article' && c.href && n !== 0 ? `<button type="button" class="btn btn-primary btn-sm" data-brief-sync="${esc(c.href)}" data-brief-id="${esc(c.id)}"${n ? ` data-brief-pages="${esc(c.todo.join(','))}"` : ''}>立即發文${n ? `（${n}）` : ''}</button>` : '';
    const goto = c.kind === 'article' && c.id ? `<button type="button" class="btn btn-secondary btn-sm" data-brief-goto="${esc(c.id)}">排行</button>` : '';
    const link = c.href ? `<a class="btn btn-secondary btn-sm sb-link" href="${esc(c.href)}" target="_blank" rel="noopener noreferrer" aria-label="開啟原文（新分頁）" title="開啟原文">${EXT}</a>` : '';
    const fb = c.action === 'fb' ? '<button type="button" class="btn btn-secondary btn-sm" data-brief-tab="fb">臉書即時飆升</button>' : '';
    return `<li class="sb-cue t-${c.tone}"${c.tip ? ` title="${esc(c.tip)}"` : ''}>
      <span class="sb-badge"><small>${esc(c.label || KIND[c.tone])}</small>${esc(c.badge)}</span>
      <div class="sb-txt"><b class="sb-title">${esc(c.short || c.title)}</b><span class="sb-meta">${esc(c.meta)}</span></div>
      <div class="sb-act">${c.act ?? post + goto + link + fb}</div></li>`;
  };
  return `<div class="c-head"><h2>建議先看</h2><span class="hint">${esc(hint ?? (b.at ? hhmm(b.at) + ' 更新' : ''))}</span></div>
  ${b.cues.length ? `<ol class="sb-cues">${b.cues.map(cue).join('')}</ol>` : `<p class="hint sb-none">${esc(empty ?? '目前沒有明顯升溫、降溫的文章，全站也在常態範圍內。')}</p>`}
  <p class="hint sb-rule">${esc(rule ?? `升溫 ≥ +${Math.round(RISE * 100)}%、降溫 ≤ −${Math.round(-FALL * 100)}%（前 5 名）；近 5 分比前 5 分，前 5 分未滿 ${MIN_PREV} PV 不比較。`)}</p>`;
}
