// 操作紀錄的 Threads／IG 紀錄（2026-12-27）：page 存帳號或粉專 ID、post 存排程工作 ID／container ID，
//   人看不懂也組不出網址 → 讀取時補上帳號顯示名稱（account）與貼文網址（url）；沒有網址時給狀態（linkState）
import { all, run } from './db.js';
import { jobStatus } from '../fb/jobs.js';

const TH_JOB = /^th-(\d{1,30})-[0-9a-f]{12}$/;
const TH_URL = /^https:\/\/(www\.)?threads\.(com|net)\/\S+$/;
const IG_URL = /^https:\/\/(www\.)?instagram\.com\//;
const SAVED = / url=(https:\/\/\S+)/;
const WAITING = { pending: '尚未發布', running: '發布中', failed: '發布失敗', canceled: '已取消' };

// 排程工作結束 14 天就清除：查到網址就接在該紀錄的 detail 後面（開頭的 at= 不動，排程清單還要讀）
export async function saveThreadsUrl(env, jobId, url) {
  const u = String(url || '');
  if (!TH_URL.test(u) || u.length > 150) return;
  try {
    await run(env, "UPDATE fb_audit SET detail = TRIM(detail || ' url=' || ?) WHERE post = ? AND action IN ('threads_publish', 'threads_schedule', 'threads_reschedule') AND instr(detail, 'url=') = 0", u, jobId);
  } catch { /* 記不了：下次查紀錄再補 */ }
}

async function threadsLinks(env, rows) {
  const ids = [...new Set(rows.filter((r) => r.action !== 'delete' && !SAVED.test(' ' + r.detail)).map((r) => r.post))];
  const found = new Map(await Promise.all(ids.map(async (id) => {
    const j = await jobStatus(env, id).catch(() => null);
    const url = String(j?.result?.permalink || '');
    if (TH_URL.test(url)) { await saveThreadsUrl(env, id, url); return [id, { url }]; }
    return [id, { linkState: (j && WAITING[j.status]) || '查無連結' }];
  })));
  return (r) => {
    if (r.action === 'delete') return {};
    const saved = SAVED.exec(' ' + r.detail);
    return saved && TH_URL.test(saved[1]) ? { url: saved[1] } : found.get(r.post) || {};
  };
}

export async function withSocial(env, rows) {
  const th = rows.filter((r) => TH_JOB.test(r.post)), ig = rows.filter((r) => /^ig_/.test(r.action));
  if (!th.length && !ig.length) return rows;
  let accounts = new Map(), igJobs = new Map();
  let thLink = () => ({});
  if (th.length) {
    try { accounts = new Map((await all(env, 'SELECT id, username, short FROM threads_accounts')).map((a) => [String(a.id), a])); } catch { /* 還沒有帳號表 */ }
    thLink = await threadsLinks(env, th);
  }
  if (ig.length) {
    const ids = [...new Set(ig.map((r) => r.post))];
    try {
      // D1 一次最多 100 個參數
      for (let i = 0; i < ids.length; i += 90) {
        const part = ids.slice(i, i + 90);
        for (const j of await all(env, 'SELECT container, username, permalink, state FROM fb_ig_jobs WHERE container IN (' + part.map(() => '?').join(', ') + ')', ...part)) igJobs.set(j.container, j);
      }
    } catch { /* 還沒有 IG 工作表 */ }
  }
  return rows.map((r) => {
    const m = TH_JOB.exec(r.post);
    if (m) {
      const a = accounts.get(m[1]);
      return { ...r, ...(a ? { account: a.short || a.username || m[1], accountTip: 'Threads @' + (a.username || m[1]) } : {}), ...thLink(r) };
    }
    if (!/^ig_/.test(r.action)) return r;
    const j = igJobs.get(r.post);
    if (!j) return { ...r, linkState: '查無連結' };
    return { ...r, ...(j.username ? { account: '@' + j.username, accountTip: 'Instagram @' + j.username } : {}),
      ...(IG_URL.test(j.permalink || '') ? { url: j.permalink } : { linkState: j.state === 'failed' ? '發布失敗' : j.state === 'published' ? '查無連結' : '尚未發布' }) };
  });
}
