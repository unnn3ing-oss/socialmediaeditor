// 發文紀錄試算表：臉書送出成功（立即或排程）就寫一列，序號「工具箱-NNNN」由 Apps Script 編（2026-12-07）
// 只記臉書粉專（Threads 不記）；先前已送出（dup）不重寫；後端沒設定就略過不顯示
import { articleId } from './slug.js';

const cleanLink = (u) => {
  try { const x = new URL(String(u || '').trim()); x.search = ''; x.hash = ''; return x.href; } catch { return ''; }
};
const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const postUrl = (id) => (/^[\w.-]{1,80}$/.test(String(id || '')) ? 'https://www.facebook.com/' + id : '');

// results：/fb/post 的結果；pageOf(id) -> { rd, short }；cells：{ RD 區段代碼: 'yyyy.MM!F123' }
// 回傳要顯示的文字（陣列）
export function postlogRows({ results, pageOf, link, title, msg, sentAt, cells = {} }) {
  const rows = [];
  for (const r of results) {
    if (!r.ok || r.dup || r.threads || String(r.page).startsWith('th:')) continue;
    const p = pageOf(r.page);
    rows.push({
      page: (p && p.short) || String(r.page),
      at: Math.floor((r.scheduled && r.at ? r.at * 1000 : sentAt) / 1000),
      articleId: articleId(link),
      title: oneLine(title).slice(0, 300),
      message: String(msg || '').slice(0, 5000),
      link: cleanLink(link),
      postUrl: postUrl(r.postId),
      rd: (p && p.rd && cells[p.rd]) || '',
    });
  }
  return rows;
}

export async function writePostlog(tb, args) {
  const rows = postlogRows(args);
  if (!rows.length) return [];
  try {
    const d = await tb.api.call('/fb/postlog', { method: 'POST', body: { rows } });
    const rs = (d && d.results) || [];
    const okList = rs.filter((x) => x && x.ok && x.serial).map((x) => x.serial);
    const bad = rows.length - okList.length;
    return [
      ...(okList.length ? ['發文紀錄：' + okList.join('、')] : []),
      ...(bad ? [`發文紀錄：${bad} 筆寫入失敗（${(rs.find((x) => x && !x.ok) || {}).error || '沒有回結果'}）`] : []),
    ];
  } catch (e) {
    if (e && (e.code === 'postlog_off' || e.code === 'not_found')) return [];   // 後端還沒設定或還沒部署：不打擾
    return ['發文紀錄：寫入失敗（' + ((e && e.message) || '失敗') + '）'];
  }
}
