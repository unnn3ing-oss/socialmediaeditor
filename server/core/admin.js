import { ok, fail, selfBase } from './http.js';
import { loginWith } from './auth.js';
import { clearAdminLocks } from './loginguard.js';
import { audit } from './staff.js';
import { adminList, adminPut, adminDelete } from './assets.js';
import { adminWho, gate, meInfo } from './adminperm.js';
import { adminDash } from './dash.js';
import { watchAdmin } from './adminlog.js';

export const ADMIN_TTL = 12 * 3600;
// 管理頁只留網站版；後端 /admin 轉過去
export const ADMIN_URL = 'https://unnn3ing-oss.github.io/socialmediaeditor/admin/';

// 其他模組可在這裡掛上自己的管理路由：(request, env, path, who) => Response | null，已通過 adminWho 與卡片權限（adminperm.js）
export const adminExtras = [];

export async function handleAdmin(request, env, path) {
  if (path !== '/admin' && !path.startsWith('/admin/')) return null;

  if (path === '/admin' && request.method === 'GET') {
    // 單一 Worker 版：管理頁就在同一個網站的 /admin/；舊部署轉去 GitHub Pages
    const here = selfBase(request) !== new URL(request.url).origin ? new URL(request.url).origin + '/admin/' : ADMIN_URL;
    return new Response(null, { status: 302, headers: { location: here, 'cache-control': 'no-store' } });
  }
  if (path === '/admin/login' && request.method === 'POST') {
    return loginWith(request, env, 'admin', 'ADMIN_PASSWORD', ADMIN_TTL);
  }

  const who = await adminWho(request, env);
  if (!who) return fail(request, env, 'unauthorized');

  if (path === '/admin/me' && request.method === 'GET') {
    if (who.role !== 'sys' && !who.cards.size && !who.dash.size) return fail(request, env, 'forbidden');
    return ok(request, env, meInfo(who));
  }
  // 首頁儀表板：自己依 who.dash 與全站開關篩選（不走單一卡片）；/admin/dash/config 走 gate（卡片 dashcfg）
  if (path === '/admin/dash' && request.method === 'GET') return adminDash(request, env, who);

  const denied = gate(request, env, who, path);
  if (denied) return denied;

  if (path === '/admin/login/unlock' && request.method === 'POST') {
    await clearAdminLocks(env);
    await audit(env, who.uid ? { uid: who.uid, name: who.name } : { uid: 'ADMIN', name: '管理員' }, 'admin_unlock');
    return ok(request, env, {});
  }
  const done = await watchAdmin(request, env, who, path);
  return done(await route(request, env, path, who));
}

async function route(request, env, path, who) {
  if (path === '/admin/dash/config') { const r = await adminDash(request, env, who, true); if (r) return r; }
  if (path === '/admin/assets' && request.method === 'GET') return adminList(request, env);
  const m = /^\/admin\/assets\/([^/]+)$/.exec(path);
  if (m) {
    if (request.method === 'PUT') return adminPut(request, env, m[1]);
    if (request.method === 'DELETE') return adminDelete(request, env, m[1]);
  }
  for (const extra of adminExtras) {
    const res = await extra(request, env, path, who);
    if (res) return res;
  }
  return fail(request, env, 'not_found');
}
