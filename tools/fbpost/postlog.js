// 發文紀錄試算表：臉書送出成功（立即或排程）就寫一列，序號「工具箱-NNNN」由 Apps Script 編（2026-12-07）
// 臉書粉專與 Threads 都記；先前已送出（dup）不重寫；後端沒設定就略過不顯示
// Threads：送出當下還沒有貼文網址，帶 jobId 給後端，發布完成時由後端補「貼文連結」
import { articleId } from './slug.js';

const cleanLink = (u) => {
  try { const x = new URL(String(u || '').trim()); x.search = ''; x.hash = ''; return x.href; } catch { return ''; }
};
const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const postUrl = (id) => (/^[\w.-]{1,80}$/.test(String(id || '')) ? 'https://www.facebook.com/' + id : '');
const isThreads = (r) => !!r.threads || String(r.page).startsWith('th:');
const THREADS_URL = /^https:\/\/(?:www\.)?threads\.(?:com|net)\/@[\w.]{1,40}\/post\/[\w-]{1,40}\/?$/;

// results：/fb/post 的結果；pageOf(id) -> { rd, short }；cells：{ RD 區段代碼: 'yyyy.MM!F123' }
// 回傳要顯示的文字（陣列）
export function postlogRows({ results, pageOf, link, title, msg, sentAt, cells = {} }) {
  const rows = [];
  for (const r of results) {
    if (!r.ok || r.dup) continue;
    const th = isThreads(r);
    if (th && !r.jobId) continue;
    const p = pageOf(r.page);
    rows.push({
      page: (p && p.short) || String(r.page),
      at: Math.floor((r.scheduled && r.at ? r.at * 1000 : sentAt) / 1000),
      articleId: articleId(link),
      title: oneLine(title).slice(0, 300),
      message: String(msg || '').slice(0, 5000),
      link: cleanLink(link),
      postUrl: th ? (THREADS_URL.test(String(r.permalink || '')) ? r.permalink : '') : postUrl(r.postId),
      rd: (p && p.rd && cells[p.rd]) || '',
      ...(th ? { jobId: String(r.jobId) } : {}),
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
