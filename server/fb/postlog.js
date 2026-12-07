// 排程發布「發文紀錄」：臉書送出成功（立即或排程）就寫一列到發文紀錄試算表（2026-12-07）
// 補 POSTLOG_TOKEN 與送出的人（員工編號）後轉給發文紀錄試算表的 Apps Script（docs/postlog-gs/postlog.gs）
// 序號「工具箱-NNNN」由 Apps Script 在鎖內遞增，跨月累加；這裡不編號
import { ok, fail } from '../core/http.js';

const URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+\/|macros\/)s\/[\w-]+\/exec$/;
const logUrl = (env) => String(env.POSTLOG_URL || '').trim();
const logToken = (env) => String(env.POSTLOG_TOKEN || '').trim();
export function postlogState(env) {
  const u = logUrl(env), t = logToken(env);
  if (!u && !t) return 'missing';
  if (!URL_RE.test(u)) return 'url';
  if (!t) return 'token';
  return 'ok';
}

const MAX_ROWS = 20;
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
const NUM_ID = /^\d{1,20}$/;
const POST_URL = /^https:\/\/www\.facebook\.com\/[\w.-]{1,80}$/;
const ARTICLE_URL = /^https:\/\/[\w.-]+\/[^\s]{0,500}$/;
const RD_CELL = /^[^!\r\n]{1,40}![A-Z]{1,3}\d{1,7}$/;

// 只留格式正確的欄位；不合法回 null
export function postlogBody(body) {
  const list = body && body.rows;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_ROWS) return null;
  const rows = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') return null;
    const page = str(r.page, 40), title = str(r.title ?? '', 300), message = str(r.message ?? '', 5000);
    const articleId = r.articleId === '' || r.articleId == null ? '' : NUM_ID.test(String(r.articleId)) ? String(r.articleId) : null;
    const link = r.link === '' || r.link == null ? '' : ARTICLE_URL.test(String(r.link)) ? String(r.link) : null;
    const postUrl = r.postUrl === '' || r.postUrl == null ? '' : POST_URL.test(String(r.postUrl)) ? String(r.postUrl) : null;
    const rd = RD_CELL.test(String(r.rd ?? '')) ? String(r.rd) : '';   // RD 格子格式不對就留空，不擋整筆
    if (!page || !page.trim() || title === null || message === null || articleId === null || link === null || postUrl === null) return null;
    if (!Number.isInteger(r.at) || r.at < 1e9 || r.at > 1e10) return null;
    rows.push({ page: page.trim(), at: r.at, articleId, title, message, link, postUrl, rd });
  }
  return rows;
}

async function forward(env, body) {
  let j = null;
  try {
    // Apps Script 會 302 到 googleusercontent 再回 JSON
    const r = await fetch(logUrl(env), { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: logToken(env), ...body }) });
    j = await r.json().catch(() => null);
  } catch { j = null; }
  if (!j || typeof j !== 'object') return { code: 'postlog_failed', error: '發文紀錄的 Apps Script 沒有回 JSON（確認部署的「誰可以存取」是「所有人」）。' };
  if (!j.ok) return { code: 'postlog_failed', error: '發文紀錄：' + String(j.error || '失敗').slice(0, 200) };
  return { ok: true, data: j };
}

// POST /fb/postlog { rows:[{ page, at, articleId, title, message, link, postUrl, rd }] } → { results:[{ ok, serial, cell, error? }] }
export async function postlogAdd(request, env, body, who) {
  if (postlogState(env) !== 'ok') return fail(request, env, 'postlog_off');
  const rows = postlogBody(body);
  if (!rows) return fail(request, env, 'bad_request');
  const by = who && who.uid ? String(who.uid).slice(0, 40) : '';
  const r = await forward(env, { action: 'log', rows: rows.map((x) => ({ ...x, by })) });
  if (!r.ok) return fail(request, env, r.code, r.error);
  return ok(request, env, { results: Array.isArray(r.data.results) ? r.data.results : [] });
}
