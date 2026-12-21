// 管理密碼登入的嘗試上限（2026-12-21）。比對密碼「前」先原子占一次，同時送出的請求也不會超過上限
//   每個 IP：1 小時內 5 次沒成功 → 鎖 15 分鐘；全站：1 小時內 30 次沒成功 → 管理密碼登入暫停 15 分鐘
//   成功登入：清掉該 IP 的次數，全站次數退回這一次。員工編號登入不走這裡
import { ensureOnce } from './once.js';

const TABLE_SQL = 'CREATE TABLE IF NOT EXISTS login_fails (k TEXT PRIMARY KEY, n INTEGER NOT NULL, start INTEGER NOT NULL, until INTEGER NOT NULL DEFAULT 0)';
export const IP_MAX = 5, ALL_MAX = 30, WINDOW_MS = 3600 * 1000, LOCK_MS = 15 * 60 * 1000;

const lock = (env, k, until) => env.DB.prepare('UPDATE login_fails SET n = 0, until = ? WHERE k = ?').bind(until, k).run();

// 占一次嘗試：{ n } 可以比對密碼；{ until } 鎖定中
async function take(env, k, max, now) {
  const old = now - WINDOW_MS;
  const r = await env.DB.prepare('INSERT INTO login_fails (k, n, start, until) VALUES (?, 1, ?, 0) ON CONFLICT(k) DO UPDATE SET n = CASE WHEN start <= ? THEN 1 ELSE n + 1 END, start = CASE WHEN start <= ? THEN ? ELSE start END WHERE until <= ? RETURNING n')
    .bind(k, now, old, old, now, now).first();
  if (!r) {
    const row = await env.DB.prepare('SELECT until FROM login_fails WHERE k = ?').bind(k).first();
    return { until: Number(row && row.until) || now + LOCK_MS };
  }
  if (Number(r.n) > max) { await lock(env, k, now + LOCK_MS); return { until: now + LOCK_MS }; }
  return { n: Number(r.n) };
}
const release = (env, k) => env.DB.prepare('UPDATE login_fails SET n = MAX(n - 1, 0) WHERE k = ?').bind(k).run();

// 回 { until }（擋下）或 { ok(), fail() }；fail() 回這次是否剛好觸發鎖定（觸發回到期毫秒，否則 0）
export async function guardAdminLogin(env, request, now = Date.now()) {
  await ensureOnce(env.DB, TABLE_SQL);
  const ipKey = 'ip:' + (request.headers.get('cf-connecting-ip') || 'unknown'), allKey = 'all';
  const ip = await take(env, ipKey, IP_MAX, now);
  if (ip.until) return ip;
  const all = await take(env, allKey, ALL_MAX, now);
  if (all.until) { await release(env, ipKey); return all; }
  return {
    async ok() {
      await env.DB.prepare('DELETE FROM login_fails WHERE k = ?').bind(ipKey).run();
      await release(env, allKey);
      await env.DB.prepare('DELETE FROM login_fails WHERE k != ? AND start <= ? AND until <= ?').bind(allKey, now - WINDOW_MS, now).run();
    },
    async fail() {
      let until = 0;
      if (ip.n >= IP_MAX) { until = now + LOCK_MS; await lock(env, ipKey, until); }
      if (all.n >= ALL_MAX) { until = now + LOCK_MS; await lock(env, allKey, until); }
      return until;
    }
  };
}

// 系統管理者解除冷卻：所有 IP 與全站的次數一起清掉
export async function clearAdminLocks(env) {
  await ensureOnce(env.DB, TABLE_SQL);
  await env.DB.prepare('DELETE FROM login_fails').run();
}
