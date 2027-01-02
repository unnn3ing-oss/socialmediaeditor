// 後台變更寫進操作紀錄（2026-12-22）：core/admin.js 在路由成功後呼叫。帳號與權限組的明細由 staff.js 自己寫。
//   只記下面列出的欄位；密碼、權杖、密鑰、本文一律不寫。新增後台寫入路由時在 RULES 補一列。
import { audit } from './staff.js';

const show = (v) => (v === true ? '開' : v === false ? '關' : Array.isArray(v) ? v.join(',') : String(v));
const pick = (body, keys) => keys.filter((k) => body && body[k] !== undefined && body[k] !== '').map((k) => k + '=' + show(body[k])).join(' ');
const APP = { fb: 'Facebook', threads: 'Threads', iglogin: 'Instagram', ga4: 'GA4' };

// [方法, 路徑, 動作代碼, 對象（正規式比對結果 → 字串）, 可記錄的本文欄位]
const RULES = [
  ['POST', /^\/admin\/fb\/access$/, 'sw_access', null, ['mode']],
  ['POST', /^\/admin\/postlog\/switch$/, 'sw_postlog', null, ['on', 'mode']],
  ['POST', /^\/admin\/selfreg$/, 'sw_selfreg', null, ['on', 'tools']],
  ['POST', /^\/admin\/site\/vis$/, 'sw_vis', null, ['on', 'hide']],
  ['POST', /^\/admin\/dash\/config$/, 'sw_dash', null, ['items']],
  ['POST', /^\/admin\/fb\/(comment|video|preview)-opts$/, 'sw_labs', (m) => m[1], ['on', 'edit', 'stream', 'who', 'method']],
  ['POST', /^\/admin\/fb\/profiles$/, 'tok_group_add', null, ['name']],
  ['POST', /^\/admin\/fb\/profiles\/(p[0-9a-f]+)$/, 'tok_group_edit', (m) => m[1], ['name']],
  ['POST', /^\/admin\/fb\/profiles\/(p[0-9a-f]+)\/activate$/, 'tok_group_use', (m) => m[1]],
  ['DELETE', /^\/admin\/fb\/profiles\/(p[0-9a-f]+)$/, 'tok_group_del', (m) => m[1]],
  ['POST', /^\/admin\/fb\/token$/, 'tok_save', null],
  ['DELETE', /^\/admin\/fb\/token$/, 'tok_clear', null],
  ['POST', /^\/admin\/(fb|threads|iglogin|ga4)\/app$/, 'app_save', (m) => APP[m[1]], ['appId', 'property']],
  ['DELETE', /^\/admin\/(fb|threads|iglogin)\/app$/, 'app_clear', (m) => APP[m[1]]],
  ['GET', /^\/admin\/(threads|iglogin|ga4)\/auth$/, 'link_start', (m) => APP[m[1]]],
  ['DELETE', /^\/admin\/(threads|iglogin)\/accounts\/(\d+)$/, 'link_remove', (m) => APP[m[1]] + ' ' + m[2]],
  ['POST', /^\/admin\/ga4\/disconnect$/, 'link_remove', () => 'GA4'],
  ['POST', /^\/admin\/fb\/pages$/, 'set_pages'],
  ['POST', /^\/admin\/fb\/newsbatch$/, 'set_newsbatch'],
  ['POST', /^\/admin\/fb\/presets$/, 'set_presets'],
  ['POST', /^\/admin\/fb\/warnings$/, 'set_warnings'],
  ['POST', /^\/admin\/fb\/video-settings$/, 'set_video'],
  ['POST', /^\/admin\/fb\/trend$/, 'set_trend', null, ['on']],
  ['POST', /^\/admin\/linepush\/settings$/, 'set_linepush'],
  ['POST', /^\/admin\/threads\/settings$/, 'set_threads'],
  ['POST', /^\/admin\/ig\/settings$/, 'set_ig'],
  ['POST', /^\/admin\/fb\/backgrounds(\/random|\/\d+)?$/, 'set_bg'],
  ['DELETE', /^\/admin\/fb\/backgrounds\/(\d+)$/, 'set_bg', (m) => m[1]],
  ['POST', /^\/admin\/fb\/guard$/, 'set_guard'],
  ['POST', /^\/admin\/fb\/guard\/pages\/(\d+)$/, 'set_guard', (m) => m[1], ['on']],
  ['POST', /^\/admin\/fb\/rd-grid$/, 'set_rundown', null, ['start', 'end']],
  ['PUT', /^\/admin\/assets\/([^/]+)$/, 'asset_put', (m) => m[1]],
  ['DELETE', /^\/admin\/assets\/([^/]+)$/, 'asset_del', (m) => m[1]]
];
const match = (method, path) => {
  for (const [verb, re, action, target, keys] of RULES) {
    const m = verb === method ? re.exec(path) : null;
    if (m) return { action, post: target ? target(m) : '', keys: keys || [] };
  }
  return null;
};

// 路由前呼叫（本文只能讀一次，先複製）；回 done(response)
export async function watchAdmin(request, env, who, path) {
  const hit = match(request.method, path);
  if (!hit) return async (res) => res;
  const body = hit.keys.length || /\/backgrounds$/.test(path) ? await request.clone().json().catch(() => null) : null;
  return async (res) => {
    if (body && body.dry) return res;   // 試跑不算變更
    const out = await res.clone().json().catch(() => null);
    if (!out || out.ok !== true) return res;
    const actor = who.uid ? { uid: who.uid, name: who.name } : { uid: 'ADMIN', name: '管理員' };
    await audit(env, actor, hit.action, '', hit.post, pick(body, hit.keys));
    return res;
  };
}
