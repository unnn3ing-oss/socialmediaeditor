import { signToken, readToken, passwordMatches } from './token.js';
import { ok, fail, readBody, sleep } from './http.js';
import { findStaff, touchSeen, cardsOf, dashOf, normId, touchLogin, registerStaff, MAX_NAME, getProfile, setContact, cleanContact, CONTACT_MSG, authRow, reserveTry, failTry, clearFails, storePassword } from './staff.js';
import { listNotices, readNotice } from '../fb/notices.js';
import { myMsgs, readMyMsg } from './msgs.js';
import { readSelfReg, takeRegSlot, selfBlocked } from './selfreg.js';
import { hiddenToolsFor } from './toolperm.js';
import { guardAdminLogin } from './loginguard.js';
import { pwProblem, hashPassword, verifyPassword, codeHash, safeEqual, MAX_FAILS, LOCK_MS } from './password.js';

export const MIN_SECRET = 32;
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
export const nowSec = () => Math.floor(Date.now() / 1000);
export const sessionTtl = (env) => num(env.SESSION_DAYS, 30) * 86400;
export const secretOk = (env) => typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= MIN_SECRET;
export const failDelay = (env) => num(env.FAIL_DELAY_MS, 1000);

// 驗 Bearer 憑證，kind 必須相符；有效回 { kind, exp, adm, uid, staff }，否則 null
//   員工登入的憑證（uid）每次都查授權名單：被移除、停用，或密碼版本（pv）對不上（改過密碼／被重置）就當成無效（立即撤銷）
//   staff＝{ id, name, group, groupName, perms, level, pwVer }
export async function bearer(request, env, kind) {
  if (!secretOk(env)) return null;
  const m = /^Bearer (\S+)$/.exec(request.headers.get('authorization') || '');
  if (!m) return null;
  const t = await readToken(env.SESSION_SECRET, m[1], nowSec());
  if (!t || t.kind !== kind) return null;
  // 公司密碼與首頁管理員密碼都已拿掉：沒有員工編號的舊公司憑證（含 adm:1）一律無效
  if (kind === 'company' && !t.uid) return null;
  if (t.uid) {
    const staff = await findStaff(env, t.uid);
    if (!staff || staff.pwVer !== t.pv) return null;
    t.staff = staff;
    await touchSeen(env, staff);   // 最後使用時間（管理頁名單、目前在線）
  }
  return t;
}

// 讀登入 JSON；本文壞掉或太大回 null
async function readLogin(request) {
  const buf = await readBody(request, 2048);
  if (!buf) return null;
  try {
    const b = JSON.parse(new TextDecoder().decode(buf));
    return b && typeof b === 'object' ? b : {};
  } catch (e) { return null; }
}
async function readPassword(request) {
  const b = await readLogin(request);
  return b === null ? null : typeof b.password === 'string' ? b.password : '';
}

// 密碼登入共用（公司、管理各用一組）：secretName 是 env 裡的密碼名稱
export async function loginWith(request, env, kind, secretName, ttlSec) {
  if (!secretOk(env) || typeof env[secretName] !== 'string' || !env[secretName]) return fail(request, env, 'misconfigured');
  const password = await readPassword(request);
  if (password === null) return fail(request, env, 'bad_request');
  let guard;
  try { guard = await guardAdminLogin(env, request); } catch { return fail(request, env, 'busy'); }   // 記不了次數就不比對
  if (guard.until) return adminLockedRes(request, env, guard.until);
  if (!(await passwordMatches(password, env[secretName]))) {
    const until = await guard.fail();
    await sleep(failDelay(env));
    return until ? adminLockedRes(request, env, until) : fail(request, env, 'bad_password');
  }
  await guard.ok();
  const exp = nowSec() + ttlSec;
  return ok(request, env, { token: await signToken(env.SESSION_SECRET, kind, exp), exp });
}

// 前端登入（只有員工編號＋自己的密碼；公司密碼與首頁管理員密碼登入已拿掉）。POST /auth 本文：
//   { staffId }                         → 查下一步：{ next:'password' | 'setup' }（查不到或停用 bad_staff）
//   { staffId, password }               → 登入
//   { staffId, code, newPassword }      → 第一次登入／被重置：用設定碼設密碼並登入（系統管理者可用管理員密碼代替設定碼）
//   { register:true, staffId, staffId2, name } → 自行註冊（selfreg.js 開放時）：兩次編號一致、編號完全不存在才建立；
//                                          回 { code, exp }（10 分鐘一次性密碼），接著照「設定密碼」那條送 { staffId, code, newPassword }
//   查不到時 bad_staff 的 detail.register＝目前開放註冊（前端決定要不要顯示「註冊」）
//   連錯（密碼或設定碼）5 次鎖 15 分鐘：locked（detail.until 毫秒）；錯誤回 bad_password（detail.left 剩幾次）
export const ADMIN_FRONT_TTL = 12 * 3600;   // 舊版首頁管理員憑證（已不再發出，留著讀舊憑證）
const staffInfo = (s) => ({ id: s.id, name: s.name, group: s.groupName, level: s.level });

async function issue(request, env, id, ver) {
  const staff = await findStaff(env, id);
  if (!staff) return fail(request, env, 'bad_staff');
  await touchLogin(env, staff.id);
  const exp = nowSec() + sessionTtl(env);
  const manage = staff.level === 'sys' || cardsOf(staff.perms).length > 0 || dashOf(staff.perms).length > 0;
  return ok(request, env, { token: await signToken(env.SESSION_SECRET, 'company', exp, false, staff.id, ver), exp, staff: staffInfo(staff), manage, hide: await hiddenToolsFor(env, staff) });
}
// 管理密碼沒有後台重置，訊息不提重置
const adminLockedRes = (request, env, until) => fail(request, env, 'locked', '密碼錯誤次數太多，請 ' + Math.max(1, Math.ceil((until - Date.now()) / 60000)) + ' 分鐘後再試。', { until });
const lockedRes = (request, env, row) => fail(request, env, 'locked', '連續輸入錯誤太多次，請 ' + Math.max(1, Math.ceil((row.lockUntil - Date.now()) / 60000)) + ' 分鐘後再試，或請管理者重置密碼。', { until: row.lockUntil });
// 比對密碼／設定碼「前」先呼叫：占不到回 null（回 lockedRes）
const reserve = (env, row) => reserveTry(env, row, MAX_FAILS, LOCK_MS);
async function wrong(request, env, row, tries, msg, clearSetup = false) {
  const r = await failTry(env, row, tries.n, MAX_FAILS, LOCK_MS, clearSetup);
  await sleep(failDelay(env));
  if (r.locked) return lockedRes(request, env, { lockUntil: r.until });
  return fail(request, env, 'bad_password', msg + '還可以再試 ' + r.left + ' 次。', { left: r.left });
}

async function companyLogin(request, env) {
  if (!secretOk(env)) return fail(request, env, 'misconfigured');
  const body = await readLogin(request);
  if (body === null) return fail(request, env, 'bad_request');
  if (typeof body.staffId !== 'string') return fail(request, env, 'bad_request', '請輸入員工編號。');
  if (body.register === true) return selfRegister(request, env, body);
  const row = await authRow(env, body.staffId).catch(() => null);
  if (!row) {
    await sleep(failDelay(env));
    const reg = await readSelfReg(env).catch(() => ({ on: false }));
    return fail(request, env, 'bad_staff', undefined, { register: !!reg.on });
  }
  if (row.lockUntil > Date.now()) return lockedRes(request, env, row);
  const next = row.hasPw ? 'password' : 'setup';

  // 設定密碼
  if (typeof body.code === 'string' || typeof body.newPassword === 'string') {
    if (row.hasPw) return fail(request, env, 'bad_request', '這個帳號已經設過密碼，請直接輸入密碼登入。');
    const problem = pwProblem(body.newPassword);
    if (problem) return fail(request, env, 'bad_request', problem);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!row.sys && (!row.setupHash || row.setupExp <= Date.now())) { await sleep(failDelay(env)); return fail(request, env, 'setup_expired'); }
    const tries = await reserve(env, row);
    if (tries.until) return lockedRes(request, env, { lockUntil: tries.until });
    let good = !!row.setupHash && row.setupExp > Date.now() && /^\d{6}$/.test(code) && safeEqual(await codeHash(env.SESSION_SECRET, row.id, code), row.setupHash);
    let guard = 'setup';
    // 系統管理者本人：可以用管理員密碼代替設定碼（部署後第一次設定用）
    if (!good && row.sys && typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD) { good = await passwordMatches(code, env.ADMIN_PASSWORD); if (good) guard = 'nopw'; }
    if (!good) return wrong(request, env, row, tries, '設定碼不對，', true);
    const ver = await storePassword(env, row, await hashPassword(body.newPassword), guard);
    if (!ver) return wrong(request, env, row, tries, '設定碼不對，', true);
    return issue(request, env, row.id, ver);
  }

  // 登入
  if (typeof body.password === 'string') {
    if (!row.hasPw) return fail(request, env, 'need_setup');
    const tries = await reserve(env, row);
    if (tries.until) return lockedRes(request, env, { lockUntil: tries.until });
    if (!(await verifyPassword(body.password, row.hash, row.salt))) return wrong(request, env, row, tries, '密碼不對，');
    await clearFails(env, row.id);
    return issue(request, env, row.id, row.ver);
  }

  // 只查下一步
  return ok(request, env, { next });
}

// 自行註冊：{ register:true, staffId, staffId2, name }
//   已存在（含停用、系統管理者）一律回 reg_taken（不透露差別）；註冊關閉回 reg_closed；同一個 IP 每小時超過上限回 reg_limit
async function selfRegister(request, env, body) {
  const reg = await readSelfReg(env).catch(() => ({ on: false }));
  if (!reg.on) return fail(request, env, 'reg_closed');
  const id = normId(body.staffId);
  if (!id) return fail(request, env, 'bad_request', '員工編號只能是英數字、- 或 _，最多 20 字。');
  if (normId(body.staffId2) !== id) return fail(request, env, 'bad_request', '兩次輸入的員工編號不一樣。');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || [...name].length > MAX_NAME) return fail(request, env, 'bad_request', '姓名必填，最多 ' + MAX_NAME + ' 字。');
  if (!(await takeRegSlot(env, request))) return fail(request, env, 'reg_limit');
  const r = await registerStaff(env, id, name).catch(() => null);
  if (r && r.full) return fail(request, env, 'reg_full');
  if (!r) { await sleep(failDelay(env)); return fail(request, env, 'reg_taken'); }
  return ok(request, env, { staffId: id, code: r.code, exp: r.exp });
}

// 變更自己的密碼：{ password（目前）, newPassword } → 新憑證（其他裝置登出）
async function changePassword(request, env) {
  const t = await bearer(request, env, 'company');
  if (!t) return fail(request, env, 'unauthorized');
  if (!t.staff) return fail(request, env, 'fb_need_staff', '需要用員工編號登入。');
  const b = await readLogin(request);
  if (!b) return fail(request, env, 'bad_request');
  const problem = pwProblem(b.newPassword);
  if (problem) return fail(request, env, 'bad_request', problem);
  const row = await authRow(env, t.staff.id);
  if (!row) return fail(request, env, 'unauthorized');
  if (row.lockUntil > Date.now()) return lockedRes(request, env, row);
  const tries = await reserve(env, row);
  if (tries.until) return lockedRes(request, env, { lockUntil: tries.until });
  if (!row.hasPw || !(await verifyPassword(typeof b.password === 'string' ? b.password : '', row.hash, row.salt))) return wrong(request, env, row, tries, '目前密碼不對，');
  const ver = await storePassword(env, row, await hashPassword(b.newPassword));
  return issue(request, env, row.id, ver);
}

// 員工自己的資料：GET 讀（姓名、權限組、分機），POST { contact } 只能改自己的分機
// 留言失敗通知（server/fb/notices.js）：發文者收自己發的；系統管理者與權限組有 notify 收全部（all）；canRetry＝能不能按「重新留言」
async function myNotices(request, env) {
  const t = await bearer(request, env, 'company');
  if (!t) return fail(request, env, 'unauthorized');
  if (!t.staff) return ok(request, env, { enabled: false, items: [] });
  const perms = t.staff.perms || [];
  const all = t.staff.level === 'sys' || perms.includes('notify');
  const items = await listNotices(env, all ? null : t.staff.id);
  const can = { post: perms.includes('post'), video: perms.includes('vpost') };
  return ok(request, env, { enabled: true, all, items: items.map((x) => ({ ...x, canRetry: x.kind === 'video' ? can.video : can.post })) });
}

// 已讀：發文者＝自己處理完（handled）；看全部的人（系統管理者／notify）＝結案。body { postId }
async function readMyNotice(request, env) {
  const t = await bearer(request, env, 'company');
  if (!t) return fail(request, env, 'unauthorized');
  if (!t.staff) return fail(request, env, 'fb_need_staff', '需要用員工編號登入。');
  const b = await readLogin(request);
  const postId = b && typeof b.postId === 'string' ? b.postId : '';
  if (!/^\d{1,30}(?:_\d{1,30})?$/.test(postId)) return fail(request, env, 'bad_request');
  const all = t.staff.level === 'sys' || (t.staff.perms || []).includes('notify');
  const r = await readNotice(env, postId, { uid: t.staff.id, name: t.staff.name }, all);
  if (!r) return fail(request, env, 'not_found');
  return ok(request, env, { state: r });
}

async function staffMe(request, env) {
  const t = await bearer(request, env, 'company');
  if (!t) return fail(request, env, 'unauthorized');
  if (!t.staff) return fail(request, env, 'fb_need_staff', '需要用員工編號登入。');
  if (request.method === 'POST') {
    const b = await readLogin(request);
    const contact = b ? cleanContact(b.contact) : null;
    if (contact === null) return fail(request, env, 'bad_request', CONTACT_MSG);
    await setContact(env, t.staff.id, contact);
  }
  return ok(request, env, await getProfile(env, t.staff.id));
}

export async function handleAuth(request, env, path) {
  if (path === '/auth' && request.method === 'POST') return companyLogin(request, env);
  if (path === '/staff/me' && (request.method === 'GET' || request.method === 'POST')) return staffMe(request, env);
  if (path === '/staff/me/password' && request.method === 'POST') return changePassword(request, env);
  if (path === '/staff/me/notices' && request.method === 'GET') return myNotices(request, env);
  if (path === '/staff/me/notices/read' && request.method === 'POST') return readMyNotice(request, env);
  if ((path === '/staff/me/msgs' && request.method === 'GET') || (path === '/staff/me/msgs/read' && request.method === 'POST')) {
    const t = await bearer(request, env, 'company');
    if (!t) return fail(request, env, 'unauthorized');
    if (!t.staff) return ok(request, env, { items: [] });
    if (await selfBlocked(env, t.staff)) return path === '/staff/me/msgs' ? ok(request, env, { items: [] }) : fail(request, env, 'fb_self_pending');
    return path === '/staff/me/msgs' ? myMsgs(request, env, t.staff) : readMyMsg(request, env, t.staff);
  }
  if (path === '/auth/status' && request.method === 'GET') {
    if (!secretOk(env)) return fail(request, env, 'misconfigured');
    const t = await bearer(request, env, 'company');
    if (!t) return fail(request, env, 'unauthorized');
    const data = { company: true, exp: t.exp, ...(t.staff ? { staff: staffInfo(t.staff) } : {}) };
    // manage：首頁要不要顯示「管理頁」按鈕（管理員密碼登入，或員工層級至少有一張卡片）
    data.manage = !!t.staff && (t.staff.level === 'sys' || cardsOf(t.staff.perms).length > 0 || dashOf(t.staff.perms).length > 0);
    // hide：首頁卡片與上方選單要隱藏的工具 id（無員工身分者視同沒有權限）
    data.hide = await hiddenToolsFor(env, t.staff);
    // 剩不到一半效期就續一張；舊的到期前仍有效。管理員憑證不續（續了會變成普通憑證，到期請重新輸入）
    if (t.exp - nowSec() < sessionTtl(env) / 2) {
      const exp = nowSec() + sessionTtl(env);
      data.renew = { token: await signToken(env.SESSION_SECRET, 'company', exp, false, t.uid, t.pv), exp };
    }
    return ok(request, env, data);
  }
  return null;
}
