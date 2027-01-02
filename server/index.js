// 小編工具箱後端（Cloudflare Worker）。路由表見 docs/superpowers/specs/2026-11-05-toolbox-design.md 第 6 節
import { toolRoutes } from './routes.gen.js';
import { json, fail, preflight, setApiPrefix, stripApiPrefix, API_PREFIX } from './core/http.js';
import { handleAuth } from './core/auth.js';
import { handleAssets } from './core/assets.js';
import { handleAdmin, adminExtras } from './core/admin.js';
import { handleLogs, adminLogs, cleanup, logEvent } from './core/logs.js';
import { handleFetch } from './core/fetch.js';
import { handleFb, adminFb } from './fb/index.js';
import { handleFbHook } from './fb/webhook.js';
import { adminGuard, cleanupGuard } from './fb/guard.js';
import { cleanupSends } from './fb/sends.js';
import { cleanupNotices } from './fb/notices.js';
import { adminStaff, cleanupAudit, StaffDbError } from './core/staff.js';
import { adminMsgs, cleanupMsgs } from './core/msgs.js';
import { handleSiteVis, adminSiteVis } from './core/sitevis.js';
import { adminPostlogSwitch } from './core/toolperm.js';
import { adminSelfReg } from './core/selfreg.js';
import { blockAiBot } from './core/aibots.js';
import { handlePublic, cleanupPublic } from './core/pubimg.js';
import { handlePubVideo, cleanupVideo } from './core/pubvideo.js';
import { adminThreads, threadsCron, handleThreadsCallback } from './fb/threads.js';
import { adminIgNames } from './fb/ig.js';
import { adminIgLogin, iglCron, handleIgLoginCallback } from './fb/iglogin.js';
import { sweep, SWEEP_CRON, viewsQuiet } from './fb/sweep.js';
import { dutyTick, threadsTick, threadsEarlyDue } from './fb/duty.js';
import { warmGa4, pollGa4 } from './fb/trends.js';
import { ensureSettings } from './core/once.js';
import { adminGa4, handleGa4Callback } from './core/ga4.js';
import { handleLinepush, adminLinepush } from './core/linepushset.js';
import { handleUsage } from './core/usage.js';
import { handleHandbook } from './core/handbook.js';
import { handleHandbookAdmin } from './core/handbook-admin.js';
import { handleHandbookImage } from './core/handbook-images.js';

// 每日清理一天最多一次：fb_settings k='daily_run' 記 UTC 日期，先寫再跑
async function dailyOnce(env, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    await ensureSettings(env);
    const r = await env.DB.prepare("INSERT INTO fb_settings (k, v, updated) VALUES ('daily_run', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated WHERE fb_settings.v != excluded.v").bind(day, now).run();
    return !!(r && r.meta && r.meta.changes);
  } catch { return true; }   // 記不了就照跑（清理本身可重複執行）
}

adminExtras.push(adminLogs, adminGuard, adminFb, adminStaff, adminMsgs, adminSiteVis, adminPostlogSwitch, adminSelfReg, adminThreads, adminIgLogin, adminIgNames, adminGa4, adminLinepush);

const TOOL_PREFIX = /^\/t\/([a-z][a-z0-9-]{1,30})(\/.*)?$/;

// 依序嘗試各模組；模組不處理就回 null
const modules = [
  (req, env, ctx, path) => handleAuth(req, env, path),
  (req, env, ctx, path) => handleSiteVis(req, env, path),
  (req, env, ctx, path) => handleLinepush(req, env, path),
  (req, env, ctx, path) => handleAssets(req, env, path),
  (req, env, ctx, path) => handleLogs(req, env, path),
  (req, env, ctx, path) => handleUsage(req, env, path),
  (req, env, ctx, path) => handleHandbookImage(req, env, path),
  (req, env, ctx, path) => handleHandbookAdmin(req, env, path),
  (req, env, ctx, path) => handleHandbook(req, env, path),
  (req, env, ctx, path) => handleFetch(req, env, path),
  (req, env, ctx, path) => handleFbHook(req, env, path, ctx),
  (req, env, ctx, path) => handleThreadsCallback(req, env, path),
  (req, env, ctx, path) => handleIgLoginCallback(req, env, path),
  (req, env, ctx, path) => handleGa4Callback(req, env, path),
  (req, env, ctx, path) => handleFb(req, env, ctx, path),
  (req, env, ctx, path) => handleAdmin(req, env, path)
];

// 這次 cron 是不是該暖 GA4 快取：只在台灣時間 07:30–01:00（跨午夜，01:00 不含）、且 UTC 分鐘數整除 20
//（每 4 分鐘一次的 cron 會剛好碰到 0、20、40 分）
export const WARM_FROM = 7 * 60 + 30, WARM_TO = 60;   // 台灣時間分鐘數：07:30、01:00
export const warmDue = (event) => {
  const ms = Number(event && event.scheduledTime) || Date.now();
  if (Math.floor(ms / 60000) % 20 !== 0) return false;
  const tw = Math.floor((ms + 8 * 3600000) / 60000) % 1440;
  return tw >= WARM_FROM || tw < WARM_TO;
};

// 每天 03:17（UTC 19:17）清理日誌與排程發布操作紀錄（90 天）、防重複發文紀錄（7 天）、留言守門紀錄（30 天）等；一天最多跑一次
async function runDaily(env, ctx) {
  if (!(await dailyOnce(env, Date.now()))) return;
  ctx.waitUntil(Promise.all([cleanup(env, Date.now()), cleanupAudit(env, Date.now()), cleanupSends(env, Date.now()), cleanupGuard(env, Date.now()), cleanupNotices(env, Date.now()).catch(() => {}), cleanupMsgs(env, Date.now()), cleanupPublic(env, Date.now()).catch(() => {}), cleanupVideo(env, Date.now()).catch(() => {}), threadsCron(env, Date.now()).catch(() => {}), iglCron(env, Date.now()).catch(() => {})]));
}
// 單一 Worker 版只留一條每分鐘的 cron（帳號 cron 數量有上限），每日清理改在這條裡於 UTC 19:17 那一分鐘觸發
export const DAILY_AT = 19 * 60 + 17;
export const dailyDue = (event) => Math.floor((Number(event && event.scheduledTime) || Date.now()) / 60000) % 1440 === DAILY_AT;

// 每分鐘 cron（2026-12-11 起取代每 4 分鐘那條，帳號 cron 總數不變）：
//   ① 有人看趨勢頁／社群 PV 跑馬燈時，刷新 GA4 共用快取（沒人看不碰 GA4）；沒人看時維持原本每 20 分鐘暖一次
//   ② 每 4 分鐘（UTC 分鐘數整除 4）才跑背景巡檢與值班流量，節奏同舊 cron
export const POLL_CRON = '* * * * *';
export const sweepDue = (event) => Math.floor((Number(event && event.scheduledTime) || Date.now()) / 60000) % 4 === 0;

// 缺檔的請求會進到這裡；_headers 的 /_v/* 長快取連 404 一起套用，部署切換瞬間抓到缺檔會被瀏覽器記一年
function uncachedError(res) {
  if (res.status < 400) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'no-store');
  return out;
}

export default {
  async fetch(request, env, ctx) {
    try {
      // 單一 Worker 版（wrangler.cloudflare.toml 綁了 ASSETS）：/api/* 是 API，其餘全部交給靜態網站；
      // 舊部署沒有 ASSETS，路徑照舊（也容許 /api 前綴）
      const pathname = new URL(request.url).pathname;
      const stripped = stripApiPrefix(pathname);
      if (stripped === null && env.ASSETS && typeof env.ASSETS.fetch === 'function') return uncachedError(await env.ASSETS.fetch(request));
      if (request.method === 'OPTIONS') return preflight(request, env);
      if (stripped !== null) setApiPrefix(request, API_PREFIX);
      const path = (stripped !== null ? stripped : pathname).replace(/\/+$/, '') || '/';
      const pub = await handlePublic(request, env, path);   // /pub/<名>：給 Threads／IG 抓的暫存圖片，不擋爬蟲（Meta 用 cURL 抓）
      if (pub) return pub;
      const pubv = await handlePubVideo(request, env, path);   // /pubv/<tok>.mp4：給 Instagram 用 file_url 抓的暫存影片（pubvideo.js）
      if (pubv) return pubv;
      const bot = blockAiBot(request, path);   // 防 AI 解析：自報身分的 AI 爬蟲一律 403
      if (bot) return bot;

      const tm = TOOL_PREFIX.exec(path);
      if (tm) {
        const mod = Object.prototype.hasOwnProperty.call(toolRoutes, tm[1]) ? toolRoutes[tm[1]] : null;
        if (!mod || typeof mod.handle !== 'function') return fail(request, env, 'not_found');
        return await mod.handle(request, env, ctx, tm[2] || '/');
      }

      for (const m of modules) {
        const res = await m(request, env, ctx, path);
        if (res) return res;
      }
      return fail(request, env, 'not_found');
    } catch (e) {
      // 讀員工名單時資料庫暫時出錯：回 busy（前端可重試），原文記錯誤紀錄
      if (e instanceof StaffDbError) {
        const p = logEvent(env, 'auth', 'staff_db', '', e.message).catch(() => {});
        if (ctx && ctx.waitUntil) ctx.waitUntil(p);
        return fail(request, env, 'busy');
      }
      return json(request, env, { ok: false, code: 'misconfigured', error: '後端發生未預期的錯誤。' }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const cron = event && event.cron;
    if (cron === POLL_CRON) {
      const now = Number(event.scheduledTime) || Date.now();
      ctx.waitUntil(Promise.all([
        pollGa4(env, now).then((polled) => (polled || !warmDue(event) ? null : warmGa4(env, now))).catch(() => {}),
        sweepDue(event) ? sweep(env, now, { noViews: viewsQuiet(now) }).catch((e) => logEvent(env, 'sweep', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})) : null,
        sweepDue(event) ? dutyTick(env, now).catch((e) => logEvent(env, 'duty', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})) : null,
        sweepDue(event) || threadsEarlyDue(now) ? threadsTick(env, now).catch((e) => logEvent(env, 'duty', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})) : null,
        dailyDue(event) ? runDaily(env, ctx).catch(() => {}) : null
      ]));
      return;
    }
    // 每 4 分鐘：背景巡檢（趨勢採樣＋留言巡檢）
    if (cron === SWEEP_CRON) {
      // 值班流量：時段到了就記（與背景巡檢開關無關）；兩件事各自失敗各自記
      ctx.waitUntil(Promise.all([
        sweep(env, Date.now(), { noViews: viewsQuiet(Date.now()) }).catch((e) => logEvent(env, 'sweep', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})),
        dutyTick(env, Date.now()).catch((e) => logEvent(env, 'duty', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})),
        threadsTick(env, Date.now()).catch((e) => logEvent(env, 'duty', 'crash', '', String(e && e.message || e).slice(0, 300)).catch(() => {})),
        // 每 20 分鐘暖一次 GA4 快取（這個 cron 每 4 分鐘一次，取分鐘數能被 20 整除的那次）
        warmDue(event) ? warmGa4(env, Date.now()).catch(() => {}) : null
      ]));
      return;
    }
    // 其他 cron 一律當每日清理（本機 wrangler.toml 拼法可能不同），但一天最多跑一次（防每幾分鐘的 cron 拼錯而一直清理、續期）
    await runDaily(env, ctx);
  }
};
export { FbCommentTimer } from './fb/timer.js';
