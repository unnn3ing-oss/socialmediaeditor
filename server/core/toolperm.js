// 工具顯示權限與全站開關（2026-12-17）
// 發文紀錄全站開關存 fb_settings k='postlog_on'（'0'＝關閉，其餘＝開，預設開）；
// 讀取走 cached() 60 秒，不碰 KV；壞掉或讀不到＝開（不因設定壞掉把大家擋在外面）
import { cached } from './once.js';

export const POSTLOG_ON_KEY = 'postlog_on';
const ON_MS = 60000;

export async function postlogOn(env) {
  if (!env.DB) return true;
  try {
    return await cached(env.DB, POSTLOG_ON_KEY, ON_MS, async () => {
      const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(POSTLOG_ON_KEY).first();
      return !(r && String(r.v) === '0');
    });
  } catch { return true; }
}
