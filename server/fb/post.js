// 發文：同時最多 3 個粉專（FB_PAR），對每個粉專立即或排程；有圖排程照 Meta 官方範例（暫存照片 → /feed attached_media）
import { graph, GraphError } from './graph.js';
import { pageTokens, pageUtm, pageSettings } from './pages.js';
import { commentText, postComment, editAfterPost, npMethodFor, postFirstNoPreview, MAX_LEAD as MAX_COMMENT_LEAD } from './comment.js';
import { armTimer } from './timer.js';
import { claimSend, finishSend } from './sends.js';
import { BG_MAX_CHARS } from './bgpresets.js';

export { commentLink, commentText } from './comment.js';

export const MIN_LEAD = 600;            // 排程至少晚 10 分鐘
export const MAX_LEAD = 30 * 86400;     // 最多 30 天
export const MAX_IMAGE = 8 * 1024 * 1024;
export const MAX_IMAGES = 10;                 // 多圖（照片框）最多 10 張
export const MAX_IMAGES_TOTAL = 25 * 1024 * 1024;   // 後端要先讀進記憶體再轉送臉書：合計壓在 25MB
const MAX_MESSAGE = 63206;

export const timeOk = (at, now = Math.floor(Date.now() / 1000)) => Number.isInteger(at) && at >= now + MIN_LEAD && at <= now + MAX_LEAD;

// 驗證表單；不合法回 null
// 第 2、3 則留言：[{ message, delay（距上一則幾分鐘，5 的倍數，0～1440） }] → [{ message, offset（距發布幾分鐘） }]；不合法回 null
export const MAX_EXTRAS = 2;
// 第 2、3 則留言帶上「第幾則」（通知與列表顯示用）
const numbered = (extras) => extras.map((x, i) => ({ ...x, n: i + 2 }));
export function parseExtras(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  let list;
  try { list = JSON.parse(String(raw)); } catch { return null; }
  if (!Array.isArray(list) || list.length > MAX_EXTRAS) return null;
  let offset = 0;
  const out = [];
  for (const c of list) {
    const message = c && typeof c.message === 'string' ? c.message.trim() : '';
    const delay = c && c.delay;
    if (!message || [...message].length > 8000) return null;
    if (!Number.isInteger(delay) || delay < 0 || delay > 1440 || delay % 5) return null;
    offset += delay;
    out.push({ message, offset });
  }
  return out;
}

// 警語留言（2026-11-26）：獨立一則，與第 1 則同時（排在第 1 則之後、offset 0），不佔第 2、3 則名額
export const MAX_WARN = 2000;
export function parseWarn(raw) {
  if (raw === null || raw === undefined) return '';
  const w = String(raw).replace(/\r\n/g, '\n').trim();
  return [...w].length > MAX_WARN ? null : w;
}

export const KINDS = ['template', 'textimg', 'text', 'photo'];   // photo＝原圖（不套版）
// 通知用的貼文摘要（≤40 字）：有整行【標題】用標題，沒有用第一行有字的
export const TITLE_MAX = 40;
export function summaryOf(message) {
  const lines = String(message || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  const t = lines.map((l) => /^【(.+)】$/.exec(l)).find(Boolean);
  const s = t ? t[1].trim() : (lines.find(Boolean) || '');
  const a = [...s];
  return a.length > TITLE_MAX ? a.slice(0, TITLE_MAX).join('') + '…' : s;
}
export function parsePostForm(fd) {
  const message = String(fd.get('message') || '');
  const link = String(fd.get('link') || '').trim();
  const images = fd.getAll('image').filter((x) => x && typeof x === 'object' && x.size > 0);
  const lead = fd.has('commentLead') ? String(fd.get('commentLead')) : undefined;   // 沒給＝預設「看更多新聞內容」
  if (message.length > MAX_MESSAGE) return null;
  if (lead !== undefined && ([...lead.trim()].length > MAX_COMMENT_LEAD || /[\r\n]/.test(lead.trim()))) return null;
  if (!link || !/^https?:\/\/[^\s]+$/i.test(link)) return null;   // 文章網址必填（第 1 則留言、RD 都要用）
  // 圖片：1 張＝一般有圖貼文；2～10 張＝多圖貼文（照片框）
  if (images.length > MAX_IMAGES) return null;
  let total = 0;
  for (const im of images) {
    if (!['image/jpeg', 'image/png'].includes(im.type) || im.size > MAX_IMAGE) return null;
    total += im.size;
  }
  if (total > MAX_IMAGES_TOTAL) return null;
  const files = images;
  const file = files[0] || null;
  if (!message.trim() && !file) return null;
  // 文字背景（只限純文字、≤130 字）；代號是否在清單由路由查 findBackground
  const bg = fd.has('bg') ? String(fd.get('bg')) : '';
  if (bg && (!/^\d{6,20}$/.test(bg) || file || [...message.replace(/\r\n/g, '\n')].length > BG_MAX_CHARS)) return null;
  let targets;
  try { targets = JSON.parse(String(fd.get('targets') || '')); } catch { return null; }
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 20) return null;
  const seen = new Set();
  for (const t of targets) {
    if (!t || typeof t.page !== 'string' || !/^\d{1,30}$/.test(t.page) || seen.has(t.page)) return null;
    if (t.at !== null && !Number.isInteger(t.at)) return null;
    seen.add(t.page);
  }
  const extras = parseExtras(fd.get('comments'));
  if (!extras) return null;
  const warn = parseWarn(fd.get('warn'));
  if (warn === null) return null;
  // sendId：前端每則發文一組（防重複發文）；沒帶＝不記錄（舊頁面）
  const sendId = fd.has('sendId') ? String(fd.get('sendId')) : '';
  if (sendId && !/^[A-Za-z0-9-]{8,64}$/.test(sendId)) return null;
  // retry：使用者確認過要重送的「待確認」粉專
  let retry = [];
  if (fd.has('retry')) {
    try { retry = JSON.parse(String(fd.get('retry'))); } catch { return null; }
    if (!Array.isArray(retry) || !retry.every((id) => seen.has(id))) return null;
  }
  // kind：發文類型（只用在操作紀錄）；沒帶或不認得＝不記
  const kind = KINDS.includes(String(fd.get('kind') || '')) ? String(fd.get('kind')) : '';
  // noPreview：這次送出要不要試著移除第 1 則留言的連結預覽（實驗功能，後端再查發文者適不適用）
  const noPreview = String(fd.get('noPreview') || '') === '1';
  return { message, link, lead, file, files, bg, extras, warn, sendId, retry, kind, noPreview, targets: targets.map((t) => ({ page: t.page, at: t.at })) };
}

// 臉書回 200 卻沒帶編號：貼文可能已經發出，當「結果不明」（待確認，不能直接重送）；照片上傳那步還沒有貼文，當一般失敗
const idOf = (d, uncertain, key = 'id') => {
  const v = d && (d[key] || d.id);
  if (typeof v !== 'string' && typeof v !== 'number') throw new GraphError(-1, uncertain ? '臉書沒有回傳貼文編號，貼文可能已發出，請到「已發佈」確認' : '臉書沒有回傳照片編號', 200, undefined, uncertain);
  const t = String(v);
  if (!t || t === 'undefined' || t === 'null') throw new GraphError(-1, uncertain ? '臉書沒有回傳貼文編號，貼文可能已發出，請到「已發佈」確認' : '臉書沒有回傳照片編號', 200, undefined, uncertain);
  return t;
};

// 多圖：每張先上傳成未發布照片（排程另加 temporary），再用 /feed 的 attached_media 合成一則貼文
//   照片上傳失敗＝還沒有貼文，可安全重送（不算結果不明）
async function publishMulti(env, page, token, { message, files, at }) {
  const ids = [];
  for (const f of files) {
    const fd = new FormData();
    fd.set('source', f, f.name || 'image.jpg');
    fd.set('published', 'false');
    if (at !== null) fd.set('temporary', 'true');
    try { ids.push(idOf(await graph(env, 'POST', '/' + page + '/photos', fd, token), false)); }
    catch (e) { if (e instanceof GraphError) e.uncertain = false; throw e; }
  }
  const params = { message };
  ids.forEach((id, i) => { params[`attached_media[${i}]`] = { media_fbid: id }; });
  if (at !== null) Object.assign(params, { published: 'false', scheduled_publish_time: at, unpublished_content_type: 'SCHEDULED' });
  const d = await graph(env, 'POST', '/' + page + '/feed', params, token);
  return idOf(d, true);
}
async function publishOne(env, page, token, { message, file, files, bg, at }) {
  if (files && files.length > 1) return publishMulti(env, page, token, { message, files, at });
  if (file) {
    if (at === null) {
      const fd = new FormData();
      fd.set('source', file, file.name || 'image.jpg');
      fd.set('caption', message);
      fd.set('published', 'true');
      const d = await graph(env, 'POST', '/' + page + '/photos', fd, token);
      return idOf(d, true, 'post_id');
    }
    const fd = new FormData();
    fd.set('source', file, file.name || 'image.jpg');
    fd.set('published', 'false');
    fd.set('temporary', 'true');
    let photo;
    // 暫存照片不會發布：這步結果不明也能安全重送，當一般失敗
    try { photo = await graph(env, 'POST', '/' + page + '/photos', fd, token); idOf(photo, false); } catch (e) { if (e instanceof GraphError) e.uncertain = false; throw e; }
    const d = await graph(env, 'POST', '/' + page + '/feed', {
      message,
      'attached_media[0]': { media_fbid: String(photo.id) },
      published: 'false',
      scheduled_publish_time: at,
      unpublished_content_type: 'SCHEDULED'
    }, token);
    return idOf(d, true);
  }
  const params = at === null ? { message } : { message, published: 'false', scheduled_publish_time: at };
  if (bg) params.text_format_preset_id = bg;
  const d = await graph(env, 'POST', '/' + page + '/feed', params, token);
  return idOf(d, true);
}

// who：送出的人（{ uid }），記給留言計時器，留言失敗通知只給他（和看全部的人）
// 同時處理幾個粉專（2026-12-04 加速）：粉專權杖的速率限制是各粉專分開算（推論），同時發不同粉專不會互相擠
export const FB_PAR = 3;
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0, err = null;
  // 某個粉專丟出非預期錯誤：不再開始新的粉專，等進行中的做完再丟出（與原本逐一處理時一樣：後面的不送）
  const worker = async () => { while (i < list.length && !err) { const k = i++; try { out[k] = await fn(list[k], k); } catch (e) { err = err || e; } } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
  if (err) throw err;
  return out;
}

export async function createPosts(env, form, who = null) {
  const by = who && who.uid ? String(who.uid).slice(0, 20) : '';
  const title = summaryOf(form.message);
  const np = form.link ? await npMethodFor(env, !!form.noPreview, by) : null;   // 第 1 則移除連結預覽（實驗功能）：'a'|'b'|null
  const [tokens, conf] = await Promise.all([pageTokens(env), form.link ? pageSettings(env).catch(() => null) : null]);   // UTM 一次讀完
  const utmOf = async (page) => {
    if (!conf) return pageUtm(env, page, !form.file);
    const c = conf.get(page);
    return c ? (!form.file ? (c.utm_text || '') : (c.utm || '')) : '';
  };
  const now = Math.floor(Date.now() / 1000);
  return pool(form.targets, FB_PAR, (t) => onePage(t));

  async function onePage(t) {
    const t0 = Date.now();
    const scheduled = t.at !== null;
    const r = { page: t.page, ok: false, scheduled, ...(scheduled ? { at: t.at } : {}), comment: 'none' };
    const done = () => { r.ms = { ...(r.ms || {}), total: Date.now() - t0 }; return r; };
    const p = tokens.get(t.page);
    if (!p) { r.error = '找不到這個粉專（token 沒有管理權限）'; return r; }
    if (scheduled && !timeOk(t.at, now)) { r.error = 'fb_bad_time'; return r; }
    const sid = form.sendId;
    if (sid) {
      let c;
      try { c = await claimSend(env, sid, t.page, { retry: (form.retry || []).includes(t.page), scheduled, at: scheduled ? t.at : null }); }
      catch { r.error = '無法記錄送出狀態，這個粉專未送出'; return r; }
      if (!c.claimed) {
        if (c.status === 'ok') {   // 這則先前已成功：不重送、不留言
          Object.assign(r, { ok: true, dup: true, postId: c.postId, scheduled: c.scheduled, comment: 'none' });
          if (c.scheduled && c.at) r.at = c.at; else delete r.at;
        } else { r.unknown = true; r.error = c.status === 'pending' ? '上一次送出還沒有結果' : '上一次送出結果不明'; }
        return r;
      }
    }
    try {
      const tp = Date.now();
      r.postId = await publishOne(env, t.page, p.token, { message: form.message, file: form.file, files: form.files, bg: form.bg, at: t.at });
      r.ms = { pub: Date.now() - tp };
      r.ok = true;
      if (sid) await finishSend(env, sid, t.page, 'ok', r.postId);
    } catch (e) {
      if (!(e instanceof GraphError)) throw e;
      r.error = String(e.message).slice(0, 200);
      if (e.uncertain) r.unknown = true;   // 臉書可能已發出：待確認，不能直接重送
      if (sid) await finishSend(env, sid, t.page, e.uncertain ? 'unknown' : 'failed');
      return done();
    }
    const extras = form.extras || [];
    const warnItem = form.warn ? [{ message: form.warn, offset: 0, warn: true }] : [];
    const first = form.link ? commentText(form.link, await utmOf(t.page).catch(() => ''), form.lead) : null;
    const errText = (e) => String((e && e.message) || e).slice(0, 200);
    const base = { pageId: t.page, postId: r.postId, by, title, ptype: form.kind || undefined, pageName: p.name };
    if (scheduled) {
      // 排程：第 1 則（有網址才有）與第 2、3 則一起交給計時器，發布後依序留
      const items = [...(first ? [{ message: first, offset: 0, n: 1, ...(np ? { np } : {}) }] : []), ...numbered([...warnItem, ...extras])];
      if (!items.length) return done();
      try {
        await armTimer(env, { ...base, at: t.at, items });
        if (first) r.comment = 'armed';
        if (warnItem.length) r.warn = 'armed';
        if (extras.length) r.extra = extras.length;
      } catch (e) {
        if (first) { r.comment = 'failed'; r.commentError = errText(e); }
        if (warnItem.length) { r.warn = 'failed'; r.warnError = errText(e); }
        if (extras.length) r.extraError = errText(e);
      }
      return done();
    }
    // 立即（2026-12-04 加速）：留言全部交給計時器（第 2、3 則的「發布後 N 分鐘」改從發布當下算，比舊做法早 60 秒），貼文一發出就回結果（計時器幾秒內依序留第 1 則、警語、第 2、3 則，
    //   移除預覽／再編輯／重試也由計時器做）；計時器排不上才退回下面「當場留」的舊做法
    const all = [...(first ? [{ message: first, offset: 0, n: 1, ...(np ? { np } : {}) }] : []), ...numbered([...warnItem, ...extras])];
    if (!all.length) return done();
    try {
      // published：貼文剛剛由臉書回應成功發出，計時器不用再問「發布了沒」（那一步需要讀取權限，可能被擋）
      await armTimer(env, { ...base, at: Math.floor(Date.now() / 1000), published: true, immediateExtras: true, items: all });
      if (first) r.comment = 'queued';
      if (warnItem.length) r.warn = 'queued';
      if (extras.length) r.extra = extras.length;
      return done();
    } catch (e) {
      // 計時器確定沒排上才退回當場留；沒收到回應（可能已排上）不當場留，避免重複留言
      if (!e || !e.refused) {
        const msg = '計時器沒有回應，留言可能仍會自動留上，請到「已發佈」確認';
        if (first) { r.comment = 'failed'; r.commentError = msg; }
        if (warnItem.length) { r.warn = 'failed'; r.warnError = msg; }
        if (extras.length) r.extraError = msg;
        return done();
      }
    }
    await inlineComments(r, p, first, warnItem, extras, base, errText);
    return done();
  }

  // 舊做法（計時器排不上時）：第 1 則最重要，先馬上留；失敗就連同第 2、3 則交給計時器，由計時器先重試第 1 則，成功後才留後面的
  async function inlineComments(r, p, first, warnItem, extras, base, errText) {
    let firstOk = false, firstUnsure = false;
    if (first) {
      try {
        let cid;
        if (np) { const x = await postFirstNoPreview(env, p.token, r.postId, first, np); cid = x.id; r.preview = x.preview; if (x.previewError) r.previewError = x.previewError; }
        else cid = await postComment(env, p.token, r.postId, first);
        r.comment = 'done'; firstOk = true;
        if (!np) await editAfterPost(env, p.token, cid, first, by);
      }
      catch (e) { r.comment = 'failed'; r.commentError = errText(e); firstUnsure = !(e instanceof GraphError) || !!e.uncertain; }
    }
    // 警語：第 1 則成功（或沒有第 1 則）就馬上留；失敗交給計時器（沒收到回應＝先查再留）
    let warnLeft = warnItem;
    if (warnItem.length && (firstOk || !first)) {
      try { await postComment(env, p.token, r.postId, form.warn); r.warn = 'done'; warnLeft = []; }
      catch (e) { warnLeft = [{ ...warnItem[0], ...(!(e instanceof GraphError) || e.uncertain ? { recheck: true } : {}) }]; }
    }
    // 第 1 則：臉書明確回錯誤＝確定沒留，計時器直接重留；沒收到回應＝可能已留，計時器先查再留（recheck）
    // 已留成功的警語仍佔編號（第 2 則），後面的照原編號
    const rest = numbered([...warnItem, ...extras]).filter((x) => !x.warn || warnLeft.length).map((x) => (x.warn && warnLeft[0].recheck ? { ...x, recheck: true } : x));
    const items = [...(first && !firstOk ? [{ message: first, offset: 0, n: 1, ...(firstUnsure ? { recheck: true } : {}), ...(np ? { np } : {}) }] : []), ...rest];
    if (!items.length) return;
    try {
      await armTimer(env, { ...base, at: Math.floor(Date.now() / 1000), published: true, immediateExtras: extras.some((x) => x.offset === 0), items });
      if (first && !firstOk) r.comment = 'retry';
      if (warnLeft.length) r.warn = 'retry';
      if (extras.length) r.extra = extras.length;
    } catch (e) {
      if (warnLeft.length) { r.warn = 'failed'; r.warnError = errText(e); }
      if (extras.length) r.extraError = errText(e);
    }
  }
}
