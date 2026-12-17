// 趨勢與留言巡檢共用的純函式（不打臉書、不碰資料庫）
//   設計：docs/superpowers/specs/2026-12-04-trends-guard-poll-design.md §4、§5.2
import { classify } from './reports.js';

const MIN = 60000;
const DAY = 24 * 60 * MIN;
const YOUNG = 3 * 60 * MIN;        // 3 小時內的貼文每輪都讀瀏覽
const EARLY = 2 * 60 * MIN;        // 基準＝發文後 0～2 小時的速度
const HIST = 6;                    // 「近 20 分鐘」小長條：最近 6 次速度
const BASE_KEEP = 50;              // 每粉專滾動基準樣本數
export const BASE_MIN_SAMPLES = 3; // 樣本不足不標飆升／上升（冷啟動 base=0 會全部標飆升）

export const TREND_DEFAULTS = { on: false, surgeX: 3, riseX: 1.5, minView: 50, minEng: 3, minAgeMin: 8, tickerMax: 10 };

// ---- 網址 ----
// 臉書外連轉址 l.facebook.com/l.php?u=… → 原網址
export function unwrapFb(url) {
  try {
    const u = new URL(String(url || ''));
    if (/(^|\.)facebook\.com$/.test(u.hostname) && u.pathname === '/l.php' && u.searchParams.get('u')) return u.searchParams.get('u');
  } catch { /* 不是網址 */ }
  return String(url || '');
}
// 文章 ID：新聞網 news.tvbs.com.tw/<分類>/<數字> → 數字；其他 http(s) 網址 → 小寫 host＋path（去結尾斜線、不含參數）
export function articleId(url) {
  let u;
  try { u = new URL(unwrapFb(url)); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  const host = u.hostname.toLowerCase();
  const m = /^\/(?:[^/]+\/)+(\d{3,12})\/?$/.exec(u.pathname);   // 取網址最後一段數字（含 /entertainment/variety/4062309 這種兩層分類）
  if (host === 'news.tvbs.com.tw' && m) return m[1];
  return (host + u.pathname.replace(/\/+$/, '')).toLowerCase();
}

// 同步發文用的完整網址：解轉址、去 utm_*／fbclid（排程發布會自己加粉專的 UTM）；不是 http(s) 回空
export function cleanHref(url) {
  let u;
  try { u = new URL(unwrapFb(url)); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k) || k === 'fbclid') u.searchParams.delete(k);
  u.hash = '';
  return u.toString();
}

// ---- 貼文 ----
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };
export function engOf(p) {
  return num(p && p.reactions && p.reactions.summary && p.reactions.summary.total_count)
    + num(p && p.comments && p.comments.summary && p.comments.summary.total_count)
    + num(p && p.shares && p.shares.count);
}
const commentsOf = (p) => num(p && p.comments && p.comments.summary && p.comments.summary.total_count);
// 標題：第一個【…】的內容，沒有就第一行；最多 40 字
export function titleOf(message) {
  const s = String(message || '');
  const m = /【([^】\n]{1,200})】/.exec(s);
  const t = (m ? m[1] : s.split('\n').find((x) => x.trim()) || '').trim();
  return [...t].slice(0, 40).join('');
}
// 完整內文（給即時文章卡展開貼文用）：去掉頭尾空白、連續空行收成一行，最多 200 字，超過加「…」
export function textOf(message) {
  const s = String(message || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const chars = [...s];
  return chars.length > 200 ? chars.slice(0, 200).join('') + '…' : s;
}
function safePic(u) {
  try { const x = new URL(String(u || '')); return x.protocol === 'https:' && /(^|\.)fbcdn\.net$/.test(x.hostname) ? x.toString() : ''; } catch { return ''; }
}
const r1 = (v) => Math.round(v * 10) / 10;

// 合併新讀到的清單與瀏覽數到上一份快照；回新陣列（24 小時外修剪，清單沒回但還在 24 小時內的照留）
//   ins：Map<貼文 id, { views, clicks }>（這輪有讀瀏覽的才有）
export function mergeSnap(prev, list, ins, now) {
  const old = new Map((prev || []).map((p) => [p.id, p]));
  const out = new Map();
  for (const g of list || []) {
    if (!g || !g.id) continue;
    const created = Date.parse(String(g.created_time || '').replace(/\+0000$/, 'Z'));
    if (!Number.isFinite(created) || now - created > DAY) continue;
    const o = old.get(g.id) || null;
    const eng = engOf(g);
    const iv = ins && ins.get(g.id);
    const views = iv && iv.views > 0 ? iv.views : (o ? o.views : null);
    const clicks = iv && iv.clicks != null ? iv.clicks : (o ? o.clicks : null);
    const vat = iv ? now : (o ? o.vat : 0);
    let espeed = null, vspeed = null;   // 瀏覽速度只用這輪剛讀到的，沒讀就退回互動速度（不沿用舊值）
    if (o && now > o.at) espeed = r1(Math.max(0, (eng - o.eng) / ((now - o.at) / MIN)));
    if (iv && iv.views > 0 && o && o.views > 0 && o.vat && now > o.vat) vspeed = r1(Math.max(0, (iv.views - o.views) / ((now - o.vat) / MIN)));
    const speed = vspeed != null ? vspeed : espeed;
    const early = now - created <= EARLY;
    const p = {
      id: g.id, created, title: titleOf(g.message), text: textOf(g.message), type: classify(g), pic: safePic(g.full_picture),
      eng, views, clicks, ccount: commentsOf(g), at: now, vat,
      prevEng: o ? o.eng : null, prevViews: o ? o.views : null, prevAt: o ? o.at : null,
      espeed, vspeed, speed, prevSpeed: o ? o.speed : null, basis: vspeed != null ? 'view' : 'eng',
      hist: [...(o ? o.hist : []), ...(speed != null ? [speed] : [])].slice(-HIST),
      ev: early ? Math.max(o && o.ev || 0, espeed || 0) : (o ? o.ev : 0),
      vv: early ? Math.max(o && o.vv || 0, vspeed || 0) : (o ? o.vv : 0),
      based: o ? !!o.based : false,
      firstView: o && o.firstView ? o.firstView : (views > 0 ? now : 0),
      noInsAt: o ? o.noInsAt || 0 : 0, url: o ? o.url : '', href: o ? o.href || '' : '', linkTry: o ? o.linkTry : 0, gc: o ? o.gc : 0, gcCount: o ? o.gcCount : 0, viral: o ? o.viral : null,
      link: g.attachments && g.attachments.data && g.attachments.data[0] && g.attachments.data[0].unshimmed_url ? String(g.attachments.data[0].unshimmed_url) : ''
    };
    out.set(p.id, p);
  }
  for (const o of prev || []) if (!out.has(o.id) && now - o.created <= DAY) out.set(o.id, o);
  return [...out.values()].sort((a, b) => b.created - a.created);
}

// ---- 基準 ----
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// samples：{ view:number[], eng:number[] }（存在 fb_trend_snap 的 base:<page> 列）
export function baseOf(samples) {
  const v = (samples && samples.view) || [], e = (samples && samples.eng) || [];
  return { view: v.length >= BASE_MIN_SAMPLES ? median(v) : 0, eng: e.length >= BASE_MIN_SAMPLES ? median(e) : 0, nView: v.length, nEng: e.length };
}
// 貼文滿 2 小時時把它前 2 小時的最高速度記進樣本（每篇只記一次；會改 posts 的 based）
export function recordBase(samples, posts, now) {
  const view = [...((samples && samples.view) || [])], eng = [...((samples && samples.eng) || [])];
  for (const p of posts || []) {
    if (p.based || now - p.created < EARLY) continue;
    if (p.vv > 0) view.push(p.vv);
    if (p.ev > 0) eng.push(p.ev);
    p.based = true;
  }
  return { view: view.slice(-BASE_KEEP), eng: eng.slice(-BASE_KEEP) };
}

// ---- 標籤 ----
// 'surge'｜'rise'｜'hot'｜'calc'｜''；hotIds＝各粉專累計前 3 名
export function label(p, base, cfg, hotIds, now) {
  if (p.speed == null || p.prevAt == null) return 'calc';
  const isView = p.basis === 'view';
  const b = isView ? base.view : base.eng;
  const n = isView ? base.nView : base.nEng;
  const min = isView ? cfg.minView : cfg.minEng;
  if ((now - p.created) / MIN >= cfg.minAgeMin && n >= BASE_MIN_SAMPLES && b > 0 && p.speed >= min) {
    if (p.speed >= cfg.surgeX * b) return 'surge';
    if (p.speed >= cfg.riseX * b && p.prevSpeed != null && p.speed > p.prevSpeed) return 'rise';
  }
  return hotIds && hotIds.has(p.id) ? 'hot' : '';
}
// 每粉專累計前 3 名（有瀏覽用瀏覽，沒有用互動）
export function hotIdsOf(posts) {
  const key = (p) => (p.views > 0 ? p.views : p.eng);
  return new Set([...(posts || [])].sort((a, b) => key(b) - key(a)).slice(0, 3).map((p) => p.id));
}

// ---- 這輪要讀瀏覽的貼文 ----
export const NO_INS_MS = 6 * 3600000;
export function pickInsightIds(posts, now, max = 10) {
  posts = posts.filter((p) => !(p.noInsAt && now - p.noInsAt < NO_INS_MS));   // 臉書回 100 的貼文 6 小時內不讀（例如分享貼文）
  const young = posts.filter((p) => now - p.created <= YOUNG).sort((a, b) => b.created - a.created);
  const pick = young.slice(0, max).map((p) => p.id);
  if (pick.length < max) {
    const older = posts.filter((p) => now - p.created > YOUNG).sort((a, b) => (a.vat || 0) - (b.vat || 0));
    for (const p of older) { if (pick.length >= max) break; pick.push(p.id); }
  }
  return pick;
}

// ---- 留言巡檢：規則 2 爆文 ----
export function isViral(p, g, isMain, lab) {
  return num(p.views) >= (isMain ? g.viewMain : g.viewOther) || num(p.eng) >= (isMain ? g.engMain : g.engOther) || lab === 'surge';
}

// ---- 每輪對外呼叫預算（Graph＋D1＋KV＋GA4 合計）----
export class Budget {
  constructor(limit = 45) { this.limit = limit; this.n = 0; }
  take(n = 1) { if (this.n + n > this.limit) return false; this.n += n; return true; }
  get used() { return this.n; }
  get left() { return this.limit - this.n; }
}
