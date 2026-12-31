// 送出一則：認領（去重）→ /fb/post 或 /fb/threads/post → 回寫結果 → RD → 發文紀錄。一次一則、不自動重送結果不明的
import { slugOf, rdText } from '../fbpost/slug.js';
import { writePostlog } from '../fbpost/postlog.js';
import { dateStr, timeStr } from '../fbpost/time.js';

const MIN_LEAD_MS = 10 * 60000 + 30000;   // 後端下限 10 分鐘，留 30 秒給上傳
const errText = (e) => String((e && e.message) || e || '失敗');

// job：{ aid, url, title（單行）, slugTitle（保留換行，RD SLUG 和排程發布同規則）, message, at（毫秒）, image（File）, kind（template｜textimg） }
// 回 { status:'scheduled'|'failed'|'unknown'|'taken', note }
// page：帳號 { id（臉書 id 或 th:id）, platform, short, rd }
export async function sendOne(tb, job, { page, writeRd }) {
  if (job.at - Date.now() < MIN_LEAD_MS) return { status: 'failed', note: '排定時間太近，請重新排' };
  let claim;
  try { claim = await tb.api.call('/fb/news/claim', { method: 'POST', body: { aid: job.aid, page: page.id } }); }
  catch (e) { return { status: 'failed', note: '無法登記，未送出：' + errText(e) }; }
  if (!claim.claimed) return { status: 'taken', record: claim.status, note: { claimed: '有人正在送出（或上次沒收到回應），10 分鐘後可重試', unknown: '上次送出結果不明，請到已排程確認' }[claim.status] || '這篇已經排過' };
  const at = Math.floor(job.at / 1000);
  const report = async (status, postId = '', when = at) => {
    for (let i = 0; i < 3; i++) {
      try { await tb.api.call('/fb/news/result', { method: 'POST', body: { aid: job.aid, page: page.id, status, postId, at: when } }); return true; }
      catch { await new Promise((r) => setTimeout(r, 1000)); }
    }
    return false;
  };
  const th = page.platform === 'th';
  const fd = new FormData();
  if (th) { fd.append('account', page.id.slice(3)); fd.append('text', job.message); }
  else {
    fd.append('message', job.message);
    // 留言欄位同排程發布：沒填的不帶，第 1 則由後端用預設句＋連結
    if (job.lead) fd.append('commentLead', job.lead);
    if (job.comments?.length) fd.append('comments', JSON.stringify(job.comments));
    if (job.warn) fd.append('warn', job.warn);
  }
  fd.append('sendId', claim.sendId);
  fd.append('link', job.url);
  fd.append('image', job.image, job.image.name);
  fd.append('kind', job.kind);
  if (th) fd.append('at', String(at));
  else fd.append('targets', JSON.stringify([{ page: page.id, at }]));
  const sentAt = Date.now();
  let r;
  try {
    const d = await tb.api.call(th ? '/fb/threads/post' : '/fb/post', { method: 'POST', body: fd, timeout: 300000 });
    // Threads 回單一結果（工作 ID；網址要到發布後才有）
    r = th ? (d && { ...d, page: page.id, threads: true, scheduled: true, at: d.at || at, postId: d.jobId }) : ((d.results || [])[0]);
  } catch (e) {
    const unsure = tb.api.isUnknownState(e);
    await report(unsure ? 'unknown' : 'failed');
    return unsure ? { status: 'unknown', note: '沒有收到結果，可能已排上，請到排程發布「已排程」確認' } : { status: 'failed', note: errText(e) };
  }
  if (!r || !r.ok) {
    const unsure = !r || r.unknown;
    await report(unsure ? 'unknown' : 'failed');
    return { status: unsure ? 'unknown' : 'failed', note: (r && r.error) || '沒有收到結果' };
  }
  const saved = await report('scheduled', r.postId, r.at || at);
  if (r.dup) return { status: 'scheduled', note: '先前已排上，未重送' };
  const lines = saved ? [] : ['本工具紀錄回寫失敗，重排前請先到已排程確認'];
  if (r.comment === 'failed') lines.push('第 1 則留言排定失敗：' + (r.commentError || ''));
  if (r.warn === 'failed') lines.push('警語留言失敗：' + (r.warnError || ''));
  const pageOf = () => ({ rd: page.rd, short: th ? `${page.short} Threads` : page.short });
  const cells = {};
  let writtenRow;
  if (writeRd && page.rd) {
    const slug = slugOf('', job.slugTitle);
    try {
      const d = await tb.api.call('/rundown', { method: 'POST', body: { entries: [{ page: page.rd, date: dateStr(job.at), time: timeStr(job.at), text: rdText(job.aid, slug, 'image') }] } });
      const x = (d.results || [])[0];
      if (x && x.ok) { writtenRow = { t: timeStr(job.at), text: rdText(job.aid, slug, 'image') }; if (x.cell) cells[page.rd] = String(x.cell); }
      else lines.push('RD 寫入失敗，請手動填：' + rdText(job.aid, slug, 'image'));
    } catch (e) { lines.push('RD 寫入失敗（' + errText(e) + '），請手動填：' + rdText(job.aid, slug, 'image')); }
  }
  lines.push(...(await writePostlog(tb, { results: [r], pageOf, link: job.url, title: job.title, msg: job.message, sentAt, cells })).filter((l) => /失敗/.test(l)));
  return { status: 'scheduled', writtenRow, note: lines.join('；') };
}
