// 錯誤紀錄讀取時補兩樣（舊紀錄一併適用，資料表不改）：
//   explain＝[{ label, zh, en }]：中文說明與英文原文分開，給管理頁「詳細」視窗
//   account／platform＝page 欄沒有值時，從 detail 認出社群帳號
import { all } from './db.js';
import { zhError, zhMeta, zhContainer } from '../fb/errzh.js';

const HAN = /[\u4e00-\u9fff]/;
const part = (zh, en, label = '') => ({ ...(label ? { label } : {}), zh: zh || '', en: en || '' });

// 臉書：detail＝「完整說明\n臉書原文：…」；舊紀錄只有原文
function facebook(code, detail) {
  const at = detail.indexOf('臉書原文：');
  const en = at >= 0 ? detail.slice(at + 5).trim() : HAN.test(detail) ? '' : detail;
  const desc = at >= 0 ? detail.slice(0, at).trim() : HAN.test(detail) ? detail : '';
  const m = /臉書碼 (\d+)(?:-(\d+))?/.exec(desc) || /^comment_failed:(\d+)/.exec(code);
  return [part(desc || (en ? zhError(m && m[1], m && m[2], en) : ''), en)];
}

// Threads／Instagram 的一段：「第1則 建立回覆｜Threads：訊息（code 1, HTTP 500）」
function metaSegment(seg) {
  const n = /^第\d+則/.exec(seg);
  let body = seg.slice(n ? n[0].length : 0).trim();
  const bar = body.indexOf('｜');
  const label = [n && n[0], bar >= 0 ? body.slice(0, bar).trim() : ''].filter(Boolean).join('・');
  if (bar >= 0) body = body.slice(bar + 1);
  const m = /(Threads|Instagram)：(.*)$/s.exec(body);
  if (!m) {
    const box = /（([A-Z_]+)：[^（）]*（([A-Z_]+)））/.exec(body);
    if (box) return part(body, box[1] + '：' + box[2], label);
    const old = /（([A-Z]+)：([A-Z_]+)）/.exec(body);   // 舊紀錄：（ERROR：FAILED_…）
    if (old) return part(body.replace(old[2], zhContainer(old[2])), old[1] + '：' + old[2], label);
    return HAN.test(body) ? part(body, '', label) : part('', body, label);
  }
  let msg = m[2], extra = '';
  const tail = /（((?:code -?\d+)?(?:, )?(?:HTTP \d{3})?)）(.*)$/s.exec(msg);
  if (tail && tail[1]) { extra = tail[1] + tail[2]; msg = msg.slice(0, tail.index); }
  const lead = m.index ? body.slice(0, m.index).replace(/（$/, '') : '';
  const c = /code (-?\d+)/.exec(extra);
  let zh, en;
  const done = HAN.test(msg) && (/（碼 (\d+)：(.*?)）?$/s.exec(msg) || /（([^（）\u4e00-\u9fff]+)）?$/s.exec(msg));
  if (done) { en = done[done.length - 1]; zh = m[1] + '：' + msg.slice(0, done.index) + (done.length > 2 ? '（碼 ' + done[1] + '）' : ''); }
  else if (HAN.test(msg)) { zh = m[1] + '：' + msg; en = ''; }
  else {
    en = msg.replace(/）+$/, '');
    zh = zhMeta(m[1], c && c[1], en).replace(/（(?:碼 (-?\d+)：)?[^（）]*）$/, (_, k) => (k ? '（碼 ' + k + '）' : ''));
  }
  return part(lead ? lead + '：' + zh : zh, en ? en + (extra ? '（' + extra + '）' : '') : '', label);
}

export function explain(code, detail) {
  const d = String(detail || '');
  if (/^(comment_failed|read_denied)/.test(code)) return d ? facebook(code, d) : [];
  if (/^(threads_|igl_)/.test(code)) {
    const text = d.replace(/^@[^：]+：/, '');
    return text ? text.split(/；(?=第\d+則)/).map(metaSegment) : [];
  }
  if (code === 'fb_code_1') {
    const en = d.split(' @ ')[0];
    return [part(zhError(1, 0, en), en)];
  }
  if (code === 'fb_throttle') {
    const [head, en] = d.split('．原文：');
    const c = /code (\d+)/.exec(head);
    const where = head.split('．').slice(1).join('・');
    return [part(zhError(c && c[1], 0, '') + (where ? '\n呼叫來源：' + where : ''), en)];
  }
  if (!d) return [];
  return [HAN.test(d) ? part(d, '') : part('', d)];
}

export async function withExplain(env, rows) {
  let th = [], pages = null;
  if (rows.some((r) => /^threads_/.test(r.code))) {
    try { th = await all(env, 'SELECT id, username, short FROM threads_accounts'); } catch { /* 還沒有帳號表 */ }
  }
  if (rows.some((r) => r.code === 'fb_code_1' && !r.page)) {
    try { pages = new Map((await all(env, 'SELECT id, short FROM fb_pages')).map((p) => [String(p.id), p.short])); } catch { /* 還沒有粉專表 */ }
  }
  return rows.map((r) => {
    const out = { ...r, explain: explain(r.code, r.detail) };
    if (r.page) return out;
    const who = /^(threads_|igl_)/.test(r.code) ? /^@([^：]+)：/.exec(r.detail || '') : null;
    if (who) {
      const ig = r.code.startsWith('igl_');
      const a = !ig && th.find((x) => x.username === who[1] || String(x.id) === who[1]);
      return { ...out, account: (a && a.short) || '@' + who[1], accountTip: '@' + ((a && a.username) || who[1]), platform: ig ? 'Instagram' : 'Threads' };
    }
    if (r.code === 'fb_code_1') {
      const m = /page=(\d+)/.exec(r.detail || '');
      if (m) return { ...out, account: (pages && pages.get(m[1])) || m[1], accountTip: '粉專 ID ' + m[1] };
    }
    if (r.code === 'fb_throttle') return { ...out, account: /使用者權杖/.test(r.detail || '') ? '不分帳號' : '未記錄', accountTip: /使用者權杖/.test(r.detail || '') ? '這次限流是使用者權杖的呼叫' : '舊紀錄沒有存是哪個粉專' };
    return out;
  });
}
