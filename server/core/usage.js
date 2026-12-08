// 工具使用紀錄（2026-12-08）：下載、載入 Super8、進入工具頁 → 寫進操作紀錄 fb_audit（action＝use_<工具>_<動作>）
//   POST /usage { tool, act, n?, mode? }：只記員工編號登入的人；未登入或憑證無效靜默略過（回 logged:false）
//   只收白名單裡的工具與動作，detail 由後端組（n＝張數／支數、mode＝LINE 推播版型），不收任何使用者內容
//   「進入」（open）同一人同一工具 30 分鐘內只記一次，避免重新整理灌紀錄
import { ok, fail, readBody } from './http.js';
import { bearer } from './auth.js';
import { audit, ensureStaff } from './staff.js';
import { all } from './db.js';

export const USAGE = {
  pattern: ['download'],
  linepush: ['download', 'super8'],
  collage: ['open', 'download'],
  watermark: ['download'],
  resize: ['download'],
  design: ['open', 'download'],
  ytdl: ['download'],
  fbreports: ['open'],
  livereq: ['open']
};
export const USE_PREFIX = 'use_';
export const OPEN_GAP_MS = 30 * 60 * 1000;
const MODES = ['news', 'ent', 'grid4'];   // LINE 推播版型：新聞／娛樂／四格

export function usageAction(tool, act) {
  return Object.prototype.hasOwnProperty.call(USAGE, tool) && USAGE[tool].includes(act) ? USE_PREFIX + tool + '_' + act : null;
}

export async function handleUsage(request, env, path) {
  if (path !== '/usage' || request.method !== 'POST') return null;
  const buf = await readBody(request, 1024);
  if (!buf) return fail(request, env, 'too_large');
  let b;
  try { b = JSON.parse(new TextDecoder().decode(buf)); } catch { return fail(request, env, 'bad_request'); }
  const action = b && typeof b === 'object' ? usageAction(b.tool, b.act) : null;
  if (!action) return fail(request, env, 'bad_request');
  const n = b.n === undefined ? null : Number(b.n);
  if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 999)) return fail(request, env, 'bad_request');
  if (b.mode !== undefined && !MODES.includes(b.mode)) return fail(request, env, 'bad_request');

  const t = await bearer(request, env, 'company');
  if (!t || !t.staff) return ok(request, env, { logged: false });
  const who = { uid: t.staff.id, name: t.staff.name };
  if (b.act === 'open') {
    await ensureStaff(env);
    const hit = await all(env, 'SELECT id FROM fb_audit WHERE uid = ? AND action = ? AND at >= ? LIMIT 1', who.uid, action, Date.now() - OPEN_GAP_MS);
    if (hit.length) return ok(request, env, { logged: false, dup: true });
  }
  const detail = [n !== null ? 'n=' + n : '', b.mode ? 'mode=' + b.mode : ''].filter(Boolean).join(' ');
  await audit(env, who, action, '', '', detail);
  return ok(request, env, { logged: true });
}
