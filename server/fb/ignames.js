// Instagram 帳號的簡稱（管理頁「Instagram 帳號」設定）：粉專連結的 IG 和 Instagram 登入連結的帳號共用，以 IG 專業帳號 ID 為鍵。
// D1：fb_settings k='ig_names'＝{ <igId>: 簡稱 }；沒填的不存，顯示維持原本名稱。
import { ensureSettings } from '../core/once.js';

const KEY = 'ig_names';
export async function readIgNames(env) {
  if (!env.DB) return {};
  await ensureSettings(env);
  const r = await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(KEY).first();
  try { return (r && JSON.parse(r.v)) || {}; } catch { return {}; }
}
// 送來的才改（讀不到的帳號保留原設定）；空白＝清掉。格式不對回 null
export function validIgNames(body) {
  const list = body && body.accounts;
  if (!Array.isArray(list) || list.length > 100) return null;
  const out = [];
  for (const a of list) {
    if (!a || !/^\d{1,30}$/.test(String(a.id)) || typeof a.short !== 'string') return null;
    const short = a.short.replace(/\s+/g, ' ').trim();
    if ([...short].length > 20) return null;
    out.push({ id: String(a.id), short });
  }
  return out;
}
export async function saveIgNames(env, list) {
  const names = await readIgNames(env);
  for (const a of list) { if (a.short) names[a.id] = a.short; else delete names[a.id]; }
  await env.DB.prepare('INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated').bind(KEY, JSON.stringify(names), Date.now()).run();
}
