// 工作手冊後台（Phase 3）：草稿、送審、發布、停用、回復。
//   員工憑證＋hb_edit（編輯）或 hb_publish（審核與發布）；每個請求重查。只輸入管理密碼的憑證沒有員工身分，不能用。
//   一篇文章一份草稿（hb_drafts），rev 擋掉舊視窗蓋掉新內容；base／rulesBase 記草稿從哪一版發布內容改的。
//   編輯過草稿的人不能核准自己的稿，系統管理者例外（可不送審直接發布）。停用也走同一套流程；已發布的區塊不能刪。
import { ok, fail, readBody } from './http.js';
import { bearer } from './auth.js';
import { ensureOnce } from './once.js';
import { current, publishVersion, validContent, imagesOf, searchContent } from './handbook.js';
import { uploadImage, listImages, imageExists } from './handbook-images.js';
import { SEED } from './handbook-seed.js';
import { handleHandbookExport } from './handbook-export.js';

const DRAFTS_SQL = 'CREATE TABLE IF NOT EXISTS hb_drafts (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)';
const MAX_BODY = 200000, MAX_NOTE = 200;

// 還沒發布過：虛構示例只給讀者看版型，正式版從空白（只有分類）開始
async function published(env) {
  const cur = await current(env);
  return cur.demo ? { v: 0, data: { cats: SEED.cats, quick: [], rules: {}, articles: [] } } : cur;
}
const bare = (a) => { const { ver, pub, ...rest } = a; return rest; };
const merged = (content, article, rules) => {
  const next = { ...article, pub: '已發布' };
  const at = content.articles.findIndex((a) => a.id === article.id);
  const articles = at < 0 ? [...content.articles, next] : content.articles.map((a, i) => (i === at ? next : a));
  return { ...content, rules: { ...content.rules, ...rules }, articles };
};
const navTaken = (content, a) => !!a.nav && content.articles.some((x) => x.id !== a.id && x.cat === a.cat && x.nav === a.nav);
const usedRules = (article) => article.blocks.filter((b) => b && b.type === 'rule').map((b) => b.rule);

async function draftRow(env, id) {
  const r = await env.DB.prepare('SELECT id, rev, data, updated FROM hb_drafts WHERE id = ?').bind(id).first();
  return r ? { rev: r.rev, updated: r.updated, ...JSON.parse(r.data) } : null;
}
const isConflict = (content, d) => {
  const a = content.articles.find((x) => x.id === d.article.id);
  return (a ? a.ver : 0) !== d.base
    || Object.entries(d.rulesBase).some(([id, was]) => JSON.stringify(content.rules[id] || null) !== was);
};
const packed = (d) => { const { rev, updated, ...rest } = d; return JSON.stringify(rest); };
// 依 rev 更新；別人先改過就寫不進去
async function writeDraft(env, d, rev) {
  const next = rev + 1;
  const r = await env.DB.prepare('UPDATE hb_drafts SET rev = ?, data = ?, updated = ? WHERE id = ? AND rev = ?')
    .bind(next, packed(d), Date.now(), d.article.id, rev).run();
  return r.meta.changes ? next : null;
}

async function list(env, me) {
  const { v, data } = await published(env);
  const rows = (await env.DB.prepare('SELECT id, rev, data, updated FROM hb_drafts ORDER BY updated DESC').all()).results;
  const drafts = new Map(rows.map((r) => [r.id, { rev: r.rev, updated: r.updated, ...JSON.parse(r.data) }]));
  const row = (a, live, d) => ({
    id: a.id, cat: a.cat, nav: a.nav || '', title: a.title, work: a.work, done: a.done, published: live,
    off: a.blocks.filter((b) => b.off).length,
    draft: d ? { state: d.state, by: d.by.name, updated: d.updated, conflict: isConflict(data, d), reason: d.reason || '' } : null,
  });
  const ids = new Set(data.articles.map((a) => a.id));
  const articles = [
    ...data.articles.map((a) => row(drafts.get(a.id)?.article || a, true, drafts.get(a.id))),
    ...[...drafts.values()].filter((d) => !ids.has(d.article.id)).map((d) => row(d.article, false, d)),
  ];
  return { me, version: v, cats: data.cats, articles };
}

async function detail(env, id, me) {
  const { v, data } = await published(env);
  const live = data.articles.find((a) => a.id === id) || null;
  const d = await draftRow(env, id);
  if (!live && !d) return null;
  const usedBy = {};
  for (const a of data.articles) for (const r of usedRules(a)) (usedBy[r] = usedBy[r] || []).push(a.title);
  return {
    me, version: v, cats: data.cats, rules: data.rules, usedBy, published: live,
    draft: d ? d.article : null, draftRules: d ? d.rules : {}, rev: d ? d.rev : 0, state: d ? d.state : '',
    by: d ? d.by.name : '', authors: d ? d.authors.map((x) => x.name) : [], note: d?.note || '', reason: d?.reason || '',
    conflict: d ? isConflict(data, d) : false,
    mine: d ? d.authors.some((x) => x.id === me.id) : false,
  };
}

async function save(env, me, name, b) {
  const { data } = await published(env);
  const old = await draftRow(env, b.id);
  if (b.rev !== (old ? old.rev : 0)) return 'hb_conflict';
  const article = b.article;
  if (!article || article.id !== b.id || !Array.isArray(article.blocks) || !b.rules || typeof b.rules !== 'object') return 'bad_request';
  const rules = {};
  for (const id of usedRules(article)) {
    const r = b.rules[id] ?? old?.rules[id];
    if (r && JSON.stringify(r) !== JSON.stringify(data.rules[id] || null)) rules[id] = { name: r.name, text: r.text };
  }
  const next = merged(data, bare(article), rules);
  // 新版文件可以先沒有標題存草稿，發布時才要求
  const untitled = article.format === 2 && !String(article.title || '').trim();
  if (!validContent(untitled ? merged(data, bare({ ...article, title: '未命名' }), rules) : next)) return 'bad_request';
  const live = data.articles.find((a) => a.id === b.id);
  const ids = new Set(article.blocks.map((x) => x.id));
  // 新版文件的段落可以刪（舊版本留在版本紀錄）；舊格式的區塊只能停用
  if (live && live.format !== 2 && live.blocks.some((x) => !ids.has(x.id))) return 'bad_request';
  if (navTaken(next, article)) return 'hb_nav_taken';
  for (const ref of new Set(imagesOf(article))) if (ref.startsWith('img:') && !(await imageExists(env, ref.slice(4)))) return 'bad_request';
  const who = { id: me.id, name };
  const d = {
    article: bare(article), rules, state: '草稿', by: who,
    base: old ? old.base : live ? live.ver : 0,
    rulesBase: Object.fromEntries(Object.keys(rules).map((id) => [id, old?.rulesBase[id] ?? JSON.stringify(data.rules[id] || null)])),
    authors: [...(old?.authors || []).filter((x) => x.id !== me.id), who],
    note: old?.note || '', reason: '',
  };
  if (old) { const rev = await writeDraft(env, d, old.rev); return rev ? { rev } : 'hb_conflict'; }
  const rev = Date.now();   // 放棄後重建的草稿也不會和舊視窗的 rev 撞號
  const r = await env.DB.prepare('INSERT OR IGNORE INTO hb_drafts (id, rev, data, updated) VALUES (?, ?, ?, ?)').bind(b.id, rev, packed(d), rev).run();
  return r.meta.changes ? { rev } : 'hb_conflict';
}

async function publish(env, me, name, d) {
  if (!String(d.article.title || '').trim()) return 'hb_no_title';
  if (d.article.blocks.some((b) => b.type === 'image' && !b.image)) return 'hb_image_pending';
  if (d.article.blocks.some((b) => (b.steps || []).some((s) => s.stale))) return 'hb_stale';   // 換過圖的步驟要先複核
  for (let tries = 0; tries < 3; tries++) {
    const { v, data } = await published(env);
    if (isConflict(data, d)) return 'hb_conflict';
    const next = merged(data, d.article, d.rules);
    if (navTaken(next, d.article)) return 'hb_nav_taken';
    const r = await publishVersion(env, { base: v, data: next, by: d.authors.map((x) => x.name).join('、'), reviewer: name, note: d.note });
    if (r.ok) {
      await env.DB.prepare('DELETE FROM hb_drafts WHERE id = ? AND rev = ?').bind(d.article.id, d.rev).run();
      return { version: r.v };
    }
    if (r.code !== 'conflict') return r.code === 'too_large' ? 'too_large' : 'bad_request';
  }   // 別篇文章剛好同時發布：用新的基底再試
  return 'hb_conflict';
}

const rows = async (env, limit) => (await env.DB.prepare('SELECT v, author, reviewer, at, note, data FROM hb_versions ORDER BY v DESC LIMIT ?').bind(limit).all()).results;
async function versionArticle(env, v, id) {
  const r = await env.DB.prepare('SELECT data FROM hb_versions WHERE v = ?').bind(v).first();
  if (!r) return null;
  const data = JSON.parse(r.data);
  const article = data.articles.find((a) => a.id === id);
  return article ? { article, rules: Object.fromEntries(usedRules(article).map((x) => [x, data.rules[x]])) } : null;
}

async function restore(env, name, id, v) {
  const old = await versionArticle(env, v, id);
  if (!old) return 'not_found';
  const cur = await published(env);
  const live = cur.data.articles.find((a) => a.id === id);
  if (live && JSON.stringify(bare(live)) === JSON.stringify(bare(old.article))) return 'bad_request';
  // 共用規則維持現行內容（改它會連動其他文章）；只有現行已經沒有的規則才從舊版帶回
  const next = merged(cur.data, old.article, {});
  for (const [rid, rule] of Object.entries(old.rules)) if (!next.rules[rid]) next.rules[rid] = rule;
  if (navTaken(next, old.article)) return 'hb_nav_taken';
  const r = await publishVersion(env, { base: cur.v, data: next, by: name, reviewer: name, note: `回復成 v${v}` });
  return r.ok ? { version: r.v } : r.code === 'conflict' ? 'hb_conflict' : 'bad_request';
}

// 調整左側選單順序：只能重排分類與項目（不增刪改名），直接發一個新版本
const same = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
async function reorder(env, name, b) {
  const cur = await published(env);
  if (!cur.v) return 'hb_order_first';
  if (b.v !== cur.v) return 'hb_conflict';
  const next = b.cats;
  if (!Array.isArray(next) || !next.every((c) => c && typeof c.name === 'string' && Array.isArray(c.items) && c.items.every((x) => typeof x === 'string'))
    || !same(next.map((c) => c.name), cur.data.cats.map((c) => c.name))
    || !next.every((c) => same(c.items, cur.data.cats.find((x) => x.name === c.name).items))) return 'bad_request';
  const cats = next.map((c) => ({ ...cur.data.cats.find((x) => x.name === c.name), items: c.items }));
  const r = await publishVersion(env, { base: cur.v, data: { ...cur.data, cats }, by: name, reviewer: name, note: '調整選單順序' });
  return r.ok ? { version: r.v } : r.code === 'conflict' ? 'hb_conflict' : 'bad_request';
}

// 編輯者的搜尋：有草稿的看草稿，其餘看發布版
async function search(env, q) {
  const { data } = await published(env);
  const drafts = (await env.DB.prepare('SELECT data FROM hb_drafts').all()).results.map((r) => JSON.parse(r.data).article);
  const byId = new Map(data.articles.map((a) => [a.id, a]));
  for (const a of drafts) byId.set(a.id, a);
  return { items: searchContent({ ...data, articles: [...byId.values()].map((a) => ({ ...a, pub: '已發布' })) }, q, true) };
}

export async function handleHandbookAdmin(request, env, path) {
  if (!path.startsWith('/handbook/admin/')) return null;
  const t = await bearer(request, env, 'company');
  if (!t || !t.staff) return fail(request, env, 'unauthorized');
  if (t.staff.self) return fail(request, env, 'fb_self_pending');
  const { perms, level, id: uid, name } = t.staff;
  const me = { id: uid, edit: perms.includes('hb_edit'), publish: perms.includes('hb_publish'), sys: level === 'sys' };
  if (!me.edit && !me.publish) return fail(request, env, 'fb_no_perm');
  await current(env);   // 建 hb_versions
  await ensureOnce(env.DB, DRAFTS_SQL);
  const what = path.slice('/handbook/admin/'.length);
  const reply = (r) => (typeof r === 'string' ? fail(request, env, r) : ok(request, env, r));

  const exported = await handleHandbookExport(request, env, what, me);
  if (exported) return exported;

  if (request.method === 'GET') {
    if (what === 'list') return reply(await list(env, me));
    if (what === 'search') return reply(await search(env, String(new URL(request.url).searchParams.get('q') || '').slice(0, 60)));
    let m = /^article\/([^/]+)$/.exec(what);
    if (m) return reply((await detail(env, m[1], me)) || 'not_found');
    if (what === 'images') {
      const { data } = await published(env);
      const rows = (await env.DB.prepare('SELECT data FROM hb_drafts').all()).results;
      return reply({ items: await listImages(env, [...data.articles, ...rows.map((r) => JSON.parse(r.data).article)]) });
    }
    if (what === 'versions') {
      const id = new URL(request.url).searchParams.get('id') || '';
      const items = (await rows(env, 100)).flatMap((r) => {
        const a = JSON.parse(r.data).articles.find((x) => x.id === id);
        return a && a.ver === r.v ? [{ v: r.v, at: r.at, author: r.author, reviewer: r.reviewer, note: r.note, title: a.title }] : [];
      });
      return reply({ items });
    }
    m = /^version\/(\d{1,9})\/([^/]+)$/.exec(what);
    if (m) return reply((await versionArticle(env, Number(m[1]), m[2])) || 'not_found');
    return reply('not_found');
  }
  if (request.method !== 'POST') return reply('not_found');
  if (what === 'image') return me.edit ? uploadImage(request, env, name) : reply('fb_no_perm');
  const buf = await readBody(request, MAX_BODY);
  if (!buf) return reply('too_large');
  let b = null;
  try { b = JSON.parse(new TextDecoder().decode(buf)); } catch { b = null; }
  if (what === 'order') return reply(!me.publish ? 'fb_no_perm' : b && typeof b === 'object' ? await reorder(env, name, b) : 'bad_request');
  if (!b || typeof b.id !== 'string') return reply('bad_request');
  const need = { draft: 'edit', submit: 'edit', discard: 'edit', rebase: 'edit', reject: 'publish', publish: 'publish', restore: 'publish' }[what];
  if (!need) return reply('not_found');
  if (!me[need]) return reply('fb_no_perm');
  if (what === 'draft') return reply(await save(env, me, name, b));
  if (what === 'restore') return reply(await restore(env, name, b.id, Number(b.v)));

  const d = await draftRow(env, b.id);
  if (!d || d.rev !== b.rev) return reply('hb_conflict');
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE) : '';
  const update = async (patch) => { const rev = await writeDraft(env, { ...d, ...patch }, d.rev); return reply(rev ? { rev } : 'hb_conflict'); };

  if (what === 'submit') return update({ state: '待審', note, reason: '' });
  if (what === 'rebase') {
    const { data } = await published(env);
    const live = data.articles.find((a) => a.id === b.id);
    return update({ state: '草稿', base: live ? live.ver : 0, rulesBase: Object.fromEntries(Object.keys(d.rules).map((id) => [id, JSON.stringify(data.rules[id] || null)])) });
  }
  if (what === 'discard') {
    const r = await env.DB.prepare('DELETE FROM hb_drafts WHERE id = ? AND rev = ?').bind(b.id, d.rev).run();
    return reply(r.meta.changes ? {} : 'hb_conflict');
  }
  if (what === 'reject') {
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, MAX_NOTE) : '';
    if (d.state !== '待審') return reply('hb_not_submitted');
    return reason ? update({ state: '草稿', reason }) : reply('bad_request');
  }
  // publish
  if (!me.sys) {
    if (d.state !== '待審') return reply('hb_not_submitted');
    if (d.authors.some((x) => x.id === me.id)) return reply('hb_own_draft');
  }
  return reply(await publish(env, me, name, d));
}
