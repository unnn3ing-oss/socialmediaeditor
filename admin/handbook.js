// 管理頁「工作手冊」分頁：內容管理（草稿、送審、審核、發布、停用）與版本紀錄。後端＝server/core/handbook-admin.js。
//   一律用首頁登入的員工憑證（createApi 讀 localStorage），只輸入管理密碼沒有員工身分、不能編輯手冊。
//   伺服器文字一律 textContent；內容只放記憶體，登出時 clear()。
import { createApi, readCompany, COMPANY_KEY } from '../sdk/api.js';
import { askConfirm } from '../ui/confirm.js';
import { createSteps, createShots } from './handbook-steps.js';
import { createExport } from './handbook-export.js';
import { createDocEditor } from './handbook-editor.js';
import { createTree } from './handbook-tree.js';
import { renderDoc, platformPills, plainRuns, PLATFORMS } from '../tools/handbook/doc.js';
import { createPlayer } from '../tools/handbook/player.js';
import { TOOL_LINKS as TOOLS } from '../tools/handbook/links.js';

const TYPES = { text: '段落', steps: '步驟', checklist: '清單', anim: '教學步驟', drill: '直播檢查表', warning: '警告', tip: '提醒', table: '表格', template: '複製模板', link: '工具連結', rule: '規則引用' };
const E = '/handbook/admin';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === 'value') n.value = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
const btn = (text, onClick, attrs = {}) => el('button', { type: 'button', ...attrs, on: { click: onClick } }, text);
const tag = (text, kind) => el('span', { class: 'tag' + (kind ? ' ' + kind : '') }, text);
const rid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clone = (v) => JSON.parse(JSON.stringify(v));
const pad = (v) => String(v).padStart(2, '0');
const when = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// 區塊的純文字（差異比較、看舊版用）
const plain = (b) => [b.content && plainRuns(b.content), b.type === 'image' && `圖 ${String(b.image).slice(-6)}（寬 ${b.width || 100}%）${b.caption || ''}／${b.alt || ''}`, b.when, b.tool && TOOLS[b.tool], b.text, ...(b.items || []), ...(b.steps || []).map((s) => `${s.title}：${s.note}${s.image ? `〔圖 ${s.image.slice(-6)}〕` : ''}${s.box ? `〔框 ${['x', 'y', 'w', 'h'].map((k) => Math.round(s.box[k] * 100)).join(',')}〕` : ''}`),
  ...(b.fields || []), ...(b.hand || []).map((h) => `${h.label}（${h.who}）`), b.next].filter(Boolean).join('、');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export function createHandbookAdmin(root) {
  const api = createApi({ log: false });
  const shots = createShots(api);
  const treeState = { q: '', open: new Set(), hidden: false };   // 分類樹的搜尋與展開狀態，換文章也保留
  const narrow = matchMedia('(max-width: 768px)');
  const exporter = createExport({ api, call: (path, body) => call(path, body), note: (t, bad) => note(t, bad) });
  let epoch = 0, list = null, view = 'content', edit = null, timer = 0, chain = Promise.resolve(), pending = false;

  const call = async (path, body) => {
    const mine = epoch;
    const r = await api.call(E + path, body ? { method: 'POST', body } : {});
    if (mine !== epoch) throw Object.assign(new Error('已離開'), { code: 'gone' });
    return r;
  };
  function clear() {
    epoch++; clearTimeout(timer);
    list = null; edit = null; view = 'content'; pending = false;
    shots.clear();
    exporter.clear();
    document.querySelectorAll('dialog.hb-dlg').forEach((d) => d.remove());
    root.replaceChildren();
  }
  function message(text) { root.replaceChildren(el('h2', {}, '工作手冊'), el('p', { class: 'msg err', role: 'status' }, text)); }
  function failed(e) {
    if (e.code === 'gone') return;
    if (e.code === 'unauthorized') { clear(); message('手冊要用員工編號登入：請回工具箱首頁登入後再打開管理頁。'); return; }
    if (e.code === 'fb_no_perm') { clear(); message('你的權限組沒有「編輯」或「審核與發布」工作手冊的權限。'); return; }
    note(e.message || '操作失敗，請再試一次。', true);
  }
  function note(text, bad) {
    const m = root.querySelector('#hbMsg');
    if (m) { m.textContent = text; m.className = 'msg' + (bad ? ' err' : ' good'); }
  }

  // 表單對話框：回傳欄位值，取消回 null。required 的欄位沒填就不關
  function form(title, fields, okText, extra) {
    return new Promise((resolve) => {
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const inputs = fields.map((f) => el(f.area ? 'textarea' : 'input', { name: f.name, rows: f.area ? '3' : null, type: f.area ? null : 'text', value: f.value || '', 'aria-required': f.required && 'true', placeholder: f.placeholder }));
      const err = el('p', { class: 'msg err', role: 'status' });
      const d = el('dialog', { class: 'hb-dlg', 'aria-label': title },
        el('h2', {}, title), extra || null,
        fields.map((f, i) => el('label', {}, f.label, inputs[i])),
        err,
        el('div', { class: 'row hb-actions' },
          btn(okText ? '先不要' : '關閉', () => done(null), { 'data-cancel': true }),
          okText ? btn(okText, () => {
            const miss = fields.find((f, i) => f.required && !inputs[i].value.trim());
            if (miss) { err.textContent = `請填「${miss.label}」。`; return; }
            done(Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value.trim()])));
          }, { class: 'primary', 'data-ok': true }) : null));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(d);
      d.showModal();
    });
  }

  /* ---------- 骨架與清單 ---------- */
  function shell(...body) {
    root.replaceChildren(
      el('h2', {}, '工作手冊'),
      el('div', { class: 'sub-tabs', role: 'tablist', 'aria-label': '手冊後台' },
        [['content', '內容管理'], ['assets', '教學素材'], ['versions', '版本紀錄'], ...(list.me.publish ? [['export', '文件匯出']] : [])].map(([k, t]) => btn(t, () => go(k), { role: 'tab', 'data-view': k, 'aria-selected': String(view === k) }))),
      el('p', { class: 'msg', id: 'hbMsg', role: 'status' }), ...body.filter(Boolean));
  }
  // 圖片還在上傳時離開，檔案就沒了
  const leaveOk = async () => !edit?.doc?.uploads?.size || askConfirm({ title: '圖片還沒上傳完成', message: '離開後這張圖要重新選檔。', okText: '仍要離開' });
  async function go(next) {
    if (!await leaveOk()) return;
    try {
      await flush();
      view = next; edit = null;
      list = await call('/list');
      if (view === 'content') renderList(); else if (view === 'assets') await renderAssets(); else if (view === 'export') await renderExport(); else renderVersions();
    } catch (e) { failed(e); }
  }
  const status = (a) => [
    a.published ? tag('已發布', 'ok') : tag('未發布', 'warn'),
    a.draft ? tag(a.draft.conflict ? '衝突' : a.draft.state === '待審' ? '待審' : a.draft.reason ? '退回' : '草稿', a.draft.conflict || a.draft.reason ? 'bad' : 'warn') : null,
  ];
  function renderList() {
    const tbody = el('tbody', {}, list.articles.map((a) => el('tr', { 'data-q': `${a.title} ${a.cat} ${a.nav}`.toLowerCase() },
      el('td', {}, el('b', {}, a.title), el('div', { class: 'hb-sub' }, a.cat + (a.nav ? '／' + a.nav : ''))),
      el('td', {}, ...status(a)),
      el('td', {}, a.draft ? `${a.draft.by}・${when(a.draft.updated)}` : '—'),
      el('td', {}, a.work), el('td', {}, a.done), el('td', { class: 'num' }, String(a.off)),
      el('td', {}, el('div', { class: 'hb-row' }, btn('開啟', () => open(a.id)), list.me.edit ? btn('複製', () => copyArticle(a.id)) : null)))));
    shell(
      list.version ? null : el('p', { class: 'hb-note' }, '還沒發布過任何文章，讀者看到的是虛構示例。發布第一篇後示例就會消失，只顯示正式內容。'),
      el('div', { class: 'row' },
        el('input', { type: 'text', class: 'hb-find', 'aria-label': '找文章', placeholder: '找文章', on: { input: (e) => { const q = e.target.value.trim().toLowerCase(); tbody.querySelectorAll('tr').forEach((r) => { r.hidden = !!q && !r.dataset.q.includes(q); }); } } }),
        list.me.edit ? btn('＋ 新增文章', addArticle, { class: 'primary' }) : null,
        list.me.edit ? btn('＋ 新增文件（新版編輯器）', addDoc) : null),
      list.articles.length ? el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, ['文章', '狀態', '草稿最後編輯', '工作狀態', '完整性', '停用區塊', '操作'].map((t) => el('th', {}, t)))), tbody))
        : el('p', {}, '還沒有文章。'));
  }

  /* ---------- 開啟與新增 ---------- */
  const blank = () => ({ id: rid('a'), cat: list.cats[1]?.name || list.cats[0].name, nav: '', title: '', aliases: [], owner: '', review: today(), audience: '', work: '現行', done: '待補充', blocks: [{ id: rid('b'), type: 'text', title: '段落', text: '', quick: true, off: null }] });
  function startEdit(detail, article, rules) {
    edit = { d: detail, a: clone(article), rules: clone(rules), rev: detail ? detail.rev : 0, undo: [], redo: [], key: '', saved: '' };
    view = 'content';
    renderEditor();
  }
  function addArticle() { startEdit(null, blank(), {}); root.querySelector('#hbTitle').focus(); }
  // 新版文件（format 2）：試用期間與舊格式並存
  const blankDoc = () => ({ ...blank(), format: 2, title: '', platforms: [], blocks: [{ id: rid('p'), type: 'paragraph', content: [] }] });
  function addDoc() { startEdit(null, blankDoc(), {}); root.querySelector('#hbTitle').focus(); }
  async function open(id) {
    try {
      await flush();
      const d = await call('/article/' + encodeURIComponent(id));
      startEdit(d, d.draft || d.published, d.draftRules);
    } catch (e) { failed(e); }
  }
  async function copyArticle(id) {
    try {
      const d = await call('/article/' + encodeURIComponent(id));
      const a = clone(d.draft || d.published);
      delete a.ver; delete a.pub;
      a.id = rid('a'); a.title += '（副本）'; a.nav = '';
      a.blocks = a.blocks.map((b) => ({ ...b, id: rid('b') }));
      startEdit(null, a, d.draftRules);
      changed();
    } catch (e) { failed(e); }
  }

  /* ---------- 自動儲存 ---------- */
  const saveState = (text, bad) => {
    const s = root.querySelector('#hbSaveState');
    if (s) { s.textContent = text; s.className = 'msg' + (bad ? ' err' : ''); }
    const r = root.querySelector('#hbRetry');
    if (r) r.hidden = !bad;
  };
  const incomplete = (a) => a.format !== 2 && (!a.title.trim() || a.blocks.some((b) => !b.title.trim() || (b.steps || []).some((s) => !s.title.trim())));
  function changed() {
    pending = true;
    clearTimeout(timer);
    saveState(incomplete(edit.a) ? '標題與區塊標題填好後會自動儲存' : '尚未儲存…', false);
    timer = setTimeout(() => { flush().catch(failed); }, 800);
  }
  // 依序送：每次都拿上一次回來的 rev
  function flush() {
    clearTimeout(timer);
    const target = edit;
    chain = chain.catch(() => {}).then(async () => {
      if (!pending || !target || target !== edit || incomplete(target.a)) return;
      pending = false;
      saveState('儲存中…');
      try {
        const r = await call('/draft', { id: target.a.id, rev: target.rev, article: target.a, rules: target.rules });
        target.rev = r.rev;
        if (target.d) { target.d.state = '草稿'; target.d.reason = ''; target.d.mine = true; }
        else target.d = await call('/article/' + encodeURIComponent(target.a.id));
        saveState(pending ? '尚未儲存…' : target.a.format === 2 ? `已儲存 ${pad(new Date().getHours())}:${pad(new Date().getMinutes())}` : '已儲存草稿');
        paintActions();
      } catch (e) {
        if (e.code === 'gone') return;
        pending = true;
        saveState(`儲存失敗：${e instanceof TypeError ? '連不上後端。' : e.message || '連不上後端'} 你輸入的內容還在這個畫面。`, true);
        throw e;
      }
    });
    return chain.catch((e) => { if (e.code === 'unauthorized' || e.code === 'fb_no_perm') failed(e); throw e; });
  }
  window.addEventListener('beforeunload', (e) => { if (pending) { e.preventDefault(); e.returnValue = ''; } });

  // 改模型：同一欄位連續打字只記一步復原
  function mutate(key, fn, rerender) {
    const snap = JSON.stringify([edit.a, edit.rules]);
    if (edit.key !== key || rerender) { edit.undo.push(snap); if (edit.undo.length > 30) edit.undo.shift(); edit.redo = []; }
    edit.key = rerender ? '' : key;
    fn();
    changed();
    if (rerender) renderEditor(); else paintActions();
  }
  function step(from, to) {
    if (!edit[from].length) return;
    edit[to].push(JSON.stringify([edit.a, edit.rules]));
    [edit.a, edit.rules] = JSON.parse(edit[from].pop());
    edit.key = '';
    changed(); renderEditor();
  }

  /* ---------- 編輯畫面 ---------- */
  const published = (bid) => !!edit.d?.published?.blocks.some((b) => b.id === bid);
  const ruleOf = (id) => edit.rules[id] || edit.d?.rules[id] || { name: '', text: '' };
  function field(label, value, set, opts = {}) {
    const attrs = { value: value || '', disabled: !list.me.edit, 'data-field': opts.name, id: opts.id, rows: opts.rows, on: { input: (e) => mutate(opts.key || opts.name, () => set(e.target.value)) } };
    return el('label', {}, label, el(opts.rows ? 'textarea' : 'input', opts.rows ? attrs : { type: 'text', ...attrs }));
  }
  function select(label, value, options, set, rerender) {
    const s = el('select', { disabled: !list.me.edit, on: { change: (e) => mutate('select', () => set(e.target.value), rerender) } }, options.map(([v, t]) => el('option', { value: v }, t)));
    s.value = value;
    return el('label', {}, label, s);
  }
  function blockFields(b) {
    const k = (n) => `${b.id}:${n}`;
    const lines = (v) => v.split('\n').map((x) => x.trim()).filter(Boolean);
    if (b.type === 'anim') return [
      b.steps ? el('ol', {}, b.steps.map((s) => el('li', {}, s.title, s.stale ? tag('待複核', 'bad') : null))) : el('p', { class: 'hb-sub' }, '還沒有步驟。'),
      // 放在停用的 fieldset 裡也要能看：審核者用它檢查內容
      btn(list.me.edit ? '編輯教學步驟' : '查看教學步驟', () => { edit.stepsOf = b.id; edit.step = 0; renderEditor(); }),
    ];
    if (b.type === 'drill') return [
      field('要檢查的欄位（每行一項）', b.fields.join('\n'), (v) => { b.fields = lines(v); }, { rows: '6', name: 'fields', key: k('fields') }),
      field('交接項目（每行一項：項目 | 負責人）', b.hand.map((h) => `${h.label} | ${h.who}`).join('\n'), (v) => { b.hand = lines(v).map((r) => { const [label, who = ''] = r.split('|').map((c) => c.trim()); return { label, who }; }); }, { rows: '4', name: 'hand', key: k('hand') }),
      field('隔日預發提醒', b.next, (v) => { b.next = v; }, { rows: '2', name: 'next', key: k('next') }),
    ];
    if (['steps', 'checklist', 'anim'].includes(b.type)) return field('每行一項', (b.items || []).join('\n'), (v) => { b.items = lines(v); }, { rows: '4', name: 'items', key: k('items') });
    if (b.type === 'table') return field('每行一列，欄位用 | 分開，第一列是欄名', (b.rows || []).map((r) => r.join(' | ')).join('\n'), (v) => { b.rows = lines(v).map((r) => r.split('|').map((c) => c.trim())); }, { rows: '4', name: 'rows', key: k('rows') });
    if (b.type === 'template') return [field('適用情境', b.when, (v) => { b.when = v; }, { name: 'when', key: k('when') }), field('要複製的文字', b.text, (v) => { b.text = v; }, { rows: '4', name: 'text', key: k('text') })];
    if (b.type === 'link') return [select('開啟哪個工具', b.tool || 'livereq', Object.entries(TOOLS), (v) => { b.tool = v; }), field('按鈕文字', b.text, (v) => { b.text = v; }, { name: 'text', key: k('text') })];
    if (b.type === 'rule') {
      const all = { ...(edit.d?.rules || {}), ...edit.rules };
      const r = ruleOf(b.rule);
      const used = edit.d?.usedBy[b.rule] || [];
      const own = () => (edit.rules[b.rule] = edit.rules[b.rule] || { ...ruleOf(b.rule) });
      return [
        select('共用規則', b.rule, Object.entries(all).map(([id, x]) => [id, x.name || '（新規則）']), (v) => { b.rule = v; }, true),
        list.me.edit ? btn('＋ 建立新規則', () => mutate('rule', () => { const id = rid('r'); edit.rules[id] = { name: '新規則', text: '（請填規則內容）' }; b.rule = id; }, true)) : null,
        field('規則名稱', r.name, (v) => { own().name = v; }, { name: 'rname', key: k('rname') }),
        field('規則內容（改一次，所有引用處一起變）', r.text, (v) => { own().text = v; }, { rows: '3', name: 'rtext', key: k('rtext') }),
        used.length ? el('p', { class: 'hb-sub' }, '目前引用：' + used.join('、')) : null,
      ];
    }
    return field('內容', b.text, (v) => { b.text = v; }, { rows: '3', name: 'text', key: k('text') });
  }
  async function disable(b) {
    const r = await form('停用這個區塊', [
      { name: 'reason', label: '停用原因', required: true },
      { name: 'replace', label: '替代做法', placeholder: '沒填會顯示「未確認」' },
    ], '停用', el('p', {}, '停用後移到該頁最底部、預設收合；發布後讀者才看得到變化。'));
    if (r) mutate('off', () => { b.off = { reason: r.reason, date: today(), replace: r.replace || '未確認' }; }, true);
  }
  function blockBox(b, i) {
    const can = list.me.edit, blocks = edit.a.blocks;
    const move = (to) => mutate('move', () => { [blocks[i], blocks[to]] = [blocks[to], blocks[i]]; }, true);
    return el('fieldset', { class: 'hb-block', disabled: !can && b.type !== 'anim' },
      el('legend', {}, TYPES[b.type], b.off ? tag('已停用', 'bad') : null),
      el('div', { class: 'hb-row hb-head' },
        field('區塊標題', b.title, (v) => { b.title = v; }, { name: 'btitle', key: b.id + ':title' }),
        el('label', { class: 'hb-check' }, el('input', { type: 'checkbox', ...(b.quick ? { checked: true } : {}), on: { change: (e) => mutate('quick', () => { b.quick = e.target.checked; }, true) } }), '速查顯示'),
        btn('↑', () => move(i - 1), { 'aria-label': `上移「${b.title}」`, disabled: !can || i === 0 }),
        btn('↓', () => move(i + 1), { 'aria-label': `下移「${b.title}」`, disabled: !can || i === blocks.length - 1 }),
        !can ? null : b.off ? btn('重新啟用', () => mutate('on', () => { b.off = null; }, true))
          : published(b.id) ? btn('停用', () => disable(b))
            : [btn('停用', () => disable(b)), btn('刪除區塊', () => mutate('del', () => { blocks.splice(i, 1); }, true), { class: 'danger', disabled: blocks.length === 1 })]),
      b.off ? el('p', { class: 'hb-sub' }, `原因：${b.off.reason}　日期：${b.off.date}　替代做法：${b.off.replace}`) : null,
      ...[blockFields(b)].flat());
  }

  function diff() {
    const flat = (a, rules) => {
      const m = new Map();
      if (!a) return m;
      m.set('meta', `標題：${a.title}｜${a.cat}／${a.nav || '不放選單'}｜${a.work}｜${a.done}｜適用 ${a.audience}｜負責 ${a.owner}｜覆核 ${a.review}｜別名 ${(a.aliases || []).join('、')}`);
      m.set('order', '區塊順序：' + a.blocks.map((b) => b.title).join(' → '));
      for (const b of a.blocks) {
        const body = b.type === 'rule' ? `${rules[b.rule]?.name}：${rules[b.rule]?.text}` : b.type === 'table' ? (b.rows || []).map((r) => r.join(' | ')).join(' / ') : plain(b);
        m.set(b.id, `${b.title}${b.off ? '［已停用：' + b.off.reason + '］' : ''}｜${body}`);
      }
      return m;
    };
    const base = edit.d?.rules || {};
    const x = flat(edit.d?.published, base), y = flat(edit.a, { ...base, ...edit.rules });
    const rows = [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k))
      .map((k) => el('div', { class: 'hb-diff' }, x.has(k) ? el('del', {}, '－ ' + x.get(k)) : null, y.has(k) ? el('ins', {}, '＋ ' + y.get(k)) : null));
    form('目前發布版 → 這份草稿', [], '', el('div', { class: 'hb-scroll' }, rows.length ? rows : el('p', {}, '沒有差異。')));
  }

  // 依目前狀態重畫動作列（打字時不重畫整頁，焦點才不會跑掉）
  function paintActions() {
    const bar = root.querySelector('#hbActions');
    if (!bar || !edit) return;
    const d = edit.d, me = list.me, state = d?.state || '';
    const stored = !!state && !pending;
    const canPublish = me.publish && stored && !d.conflict && (me.sys || (state === '待審' && !d.mine));
    const items = [
      me.edit && edit.a.format !== 2 ? btn('↶ 復原', () => step('undo', 'redo'), { disabled: !edit.undo.length }) : null,
      me.edit && edit.a.format !== 2 ? btn('↷ 重做', () => step('redo', 'undo'), { disabled: !edit.redo.length }) : null,
      btn('差異比較', diff),
      me.edit && state === '草稿' && !d.conflict ? btn('送審', submit) : null,
      me.publish && state === '待審' ? btn('退回', reject) : null,
      me.edit && state ? btn('放棄草稿', discard, { class: 'danger' }) : null,
      me.publish ? btn('發布', publish, { class: 'primary', disabled: !canPublish }) : null,
    ].filter(Boolean);
    if (edit.a.format === 2) {
      // 新版頂列：不常用的收進「更多」
      const rare = items.filter((b) => ['差異比較', '放棄草稿'].includes(b.textContent));
      const more = el('details', { class: 'hbe-more', ...(bar.querySelector('.hbe-more')?.open ? { open: true } : {}) }, el('summary', {}, '更多'), el('div', {}, rare));
      bar.replaceChildren(...items.filter((b) => !rare.includes(b) && b.textContent !== '發布'), more, ...items.filter((b) => b.textContent === '發布'));
    } else bar.replaceChildren(...items);
    const why = root.querySelector('#hbWhy');
    why.textContent = !me.publish || canPublish || !state ? '' : d.conflict ? '先處理衝突才能發布。' : state !== '待審' ? '編輯者送審後才能發布。' : d.mine ? '你編輯過這份稿，要由另一位審核者發布。' : '';
    const chip = root.querySelector('#hbState');
    chip.textContent = !state ? (d?.published ? '和發布版一致' : '新文章') : state === '待審' ? '待審' : '草稿';
    chip.className = 'tag ' + (state ? 'warn' : 'ok');
  }

  function renderEditor() {
    if (edit.a.format === 2) { renderDocPage(); return; }
    const stepBlock = edit.stepsOf && edit.a.blocks.find((b) => b.id === edit.stepsOf);
    if (stepBlock) { renderStepView(stepBlock); return; }
    edit.stepsOf = '';
    const a = edit.a, d = edit.d, cat = list.cats.find((c) => c.name === a.cat) || list.cats[0];
    const scroll = document.scrollingElement.scrollTop;
    const adder = el('select', { 'aria-label': '區塊類型' }, Object.entries(TYPES).map(([v, t]) => el('option', { value: v }, t)));
    shell(
      el('div', { class: 'hb-row' }, btn('← 文章清單', () => go('content')), el('span', { id: 'hbState', class: 'tag' }), el('span', { id: 'hbSaveState', class: 'msg', role: 'status' }), btn('重試儲存', () => flush().catch(failed), { id: 'hbRetry', hidden: true })),
      d?.conflict ? el('div', { class: 'hb-note bad' }, el('p', {}, '這篇在你的草稿開始之後又發布過新版本。兩份都保留，不會自動覆蓋；請先看「差異比較」。'),
        list.me.edit ? el('div', { class: 'row' }, btn('看過差異，保留我的草稿', rebase), btn('放棄草稿，改用發布版', discard)) : null) : null,
      d?.reason ? el('p', { class: 'hb-note bad' }, '退回原因：' + d.reason) : null,
      d?.note && d.state === '待審' ? el('p', { class: 'hb-note' }, `送審說明（${d.authors.join('、')}）：${d.note}`) : null,
      el('div', { id: 'hbActions', class: 'hb-row hb-bar' }),
      el('p', { id: 'hbWhy', class: 'hb-sub' }),
      el('div', { class: 'hb-grid' },
        field('文章標題', a.title, (v) => { a.title = v; }, { id: 'hbTitle', name: 'title' }),
        select('分類', a.cat, list.cats.map((c) => [c.name, c.name]), (v) => { a.cat = v; a.nav = ''; }, true),
        select('選單位置', a.nav, [['', '不放進左側選單'], ...cat.items.map((x) => [x, x])], (v) => { a.nav = v; }),
        field('搜尋別名（用逗號分開）', a.aliases.join('、'), (v) => { a.aliases = v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean); }, { name: 'aliases' }),
        field('負責人', a.owner, (v) => { a.owner = v; }, { name: 'owner' }),
        field('覆核日期', a.review, (v) => { a.review = v; }, { name: 'review' }),
        field('適用班別／身分', a.audience, (v) => { a.audience = v; }, { name: 'audience' }),
        select('工作狀態', a.work, ['現行', '暫行', '已停用', '已取代'].map((x) => [x, x]), (v) => { a.work = v; }),
        select('完整性', a.done, ['待確認', '待補充', '已驗證'].map((x) => [x, x]), (v) => { a.done = v; })),
      ...a.blocks.map(blockBox),
      list.me.edit ? el('div', { class: 'row' }, adder, btn('＋ 新增區塊', () => mutate('add', () => {
        const type = adder.value, b = { id: rid('b'), type, title: TYPES[type], quick: true, off: null };
        if (type === 'drill') { b.fields = ['新聞事件', '直播平台', '訊號來源', '值班小編', '社群標題', '社群內文或小編文']; b.hand = [{ label: '交接給導播', who: '值班小編' }]; b.next = ''; }
        if (type === 'link') { b.tool = 'livereq'; b.text = TOOLS.livereq; }
        if (type === 'rule') { b.rule = Object.keys({ ...(d?.rules || {}), ...edit.rules })[0]; if (!b.rule) { b.rule = rid('r'); edit.rules[b.rule] = { name: '新規則', text: '（請填規則內容）' }; } }
        a.blocks.push(b);
      }, true))) : null);
    paintActions();
    document.scrollingElement.scrollTop = scroll;
  }

  // 左側分類樹：目前這篇用畫面上的值（新文章、剛改的標題都看得到）
  function docTree(layout) {
    const a = edit.a;
    const here = { id: a.id, title: a.title, cat: a.cat, nav: a.nav };
    const articles = list.articles.some((x) => x.id === a.id) ? list.articles.map((x) => (x.id === a.id ? here : x)) : [...list.articles, here];
    treeState.open.add(a.cat);
    return createTree({
      cats: list.cats, articles, currentId: a.id, state: treeState,
      canSort: list.me.publish && list.version > 0, sortHint: list.me.publish ? '發布第一篇後才能拖曳排序。' : '',
      onOpen: openFromTree,
      onSearch: async (q) => (await call('/search?q=' + encodeURIComponent(q))).items,
      onOrder: saveOrder,
      onClose: () => toggleTree(layout),
    });
  }
  function toggleTree(layout) {
    if (narrow.matches) layout.classList.toggle('drawer');
    else { treeState.hidden = !treeState.hidden; layout.classList.toggle('no-tree', treeState.hidden); }
  }
  async function openFromTree(id) {
    if (!await leaveOk()) return;
    try { await flush(); list = await call('/list'); await open(id); document.scrollingElement.scrollTop = 0; } catch (e) { failed(e); }
  }
  async function saveOrder(cats) {
    if (!await askConfirm({ title: '調整選單順序？', message: '讀者的左側選單會立即照新順序顯示，版本紀錄會多一版。', okText: '調整' })) return;
    try {
      await flush();
      await call('/order', { v: list.version, cats });
      list = await call('/list');
      renderDocPage();
      note('選單順序已更新。');
    } catch (e) {
      if (e.code === 'hb_conflict') { list = await call('/list'); renderDocPage(); }
      failed(e);
    }
  }

  function renderDocPage() {
    const a = edit.a, d = edit.d, can = list.me.edit;
    const scroll = document.scrollingElement.scrollTop;
    const cat = list.cats.find((c) => c.name === a.cat) || list.cats[0];
    // 黏住的位置要讓開後台頁首；窄版的分頁列也黏在上面，一起讓開
    const side = document.querySelector('nav.side');
    const below = (side && getComputedStyle(side).flexDirection === 'row' ? side.offsetHeight : 0) + (document.querySelector('.top')?.offsetHeight || 0);
    document.documentElement.style.setProperty('--hbe-top', `${below}px`);
    const state = edit.doc || (edit.doc = { focus: null });
    const crumbs = () => `工作手冊 / ${a.cat} / ${a.title || '（未命名）'}`;
    state.publishedIds = new Set((d?.published?.blocks || []).map((b) => b.id));
    // step() 會整頁重畫，游標要放回「新的」編輯器上
    const history = (from, to) => {
      if (!edit[from].length) return;
      const f = state.focus;
      step(from, to);
      const next = edit.editor;
      if (next) next.focus(edit.a.blocks.some((x) => x.id === f?.id && !x.off) ? f.id : next.first(), f?.from || 0);
    };
    let current = null;
    const top = el('div', { class: 'hbe-top' },
      btn('目錄', () => toggleTree(layout), { class: 'hbe-tree-btn' }),
      btn('← 文章清單', () => go('content')),
      el('span', { class: 'hbe-crumbs' }, crumbs()),
      el('span', { id: 'hbState', class: 'tag' }), el('span', { id: 'hbSaveState', class: 'msg', role: 'status' }), btn('重試儲存', () => flush().catch(failed), { id: 'hbRetry', hidden: true }),
      btn(edit.preview ? '返回編輯' : '預覽', () => {
        edit.preview = !edit.preview;
        if (edit.preview) edit.scroll = document.scrollingElement.scrollTop;
        renderDocPage();
        document.scrollingElement.scrollTop = edit.preview ? 0 : edit.scroll || 0;
      }),
      el('div', { id: 'hbActions', class: 'hb-row' }));
    let body;
    if (edit.preview) {
      body = el('div', { class: 'hbe-preview' }, el('h1', {}, a.title || '（未命名）'), platformPills(a.platforms), renderDoc(a, { load: shots.load }));
    } else {
      const title = el('input', { type: 'text', id: 'hbTitle', class: 'hbe-title', 'aria-label': '文章標題', placeholder: '未命名', value: a.title, disabled: !can, on: {
        input: (e) => {
          mutate('title', () => { a.title = e.target.value; });
          root.querySelector('.hbe-crumbs').textContent = crumbs();
          const mine = root.querySelector('.hbt [aria-current="page"]');
          if (mine) mine.textContent = a.title || '（未命名）';
        },
        keydown: (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); current.focus(current.first()); } },
      } });
      const session = edit;
      current = createDocEditor({
        article: a, canEdit: can, state, images: shots,
        // 背景完成的改動（圖片上傳好了）：存檔但不記復原；已離開這篇就不動
        touch: (fn) => { if (edit !== session) return; fn(); changed(); paintActions(); },
        commit: (key, fn) => { mutate(key, fn); paintActions(); },
        undo: () => history('undo', 'redo'), redo: () => history('redo', 'undo'),
        save: () => flush().catch(failed),
        dialog: form,
      });
      edit.editor = current;
      const plat = el('div', { class: 'hbe-plat', role: 'group', 'aria-label': '平台' }, Object.keys(PLATFORMS).map((p) => {
        const on = (a.platforms || []).includes(p);
        const b = btn(platformPills([p]).firstChild, () => mutate('platform', () => { a.platforms = on ? a.platforms.filter((x) => x !== p) : [...(a.platforms || []), p]; }, true) || renderDocPage(), { 'aria-pressed': String(on), 'data-platform': p, disabled: !can });
        return b;
      }));
      const settings = el('details', { class: 'hbe-settings', ...(edit.settings ? { open: true } : {}), on: { toggle: (e) => { edit.settings = e.target.open; } } }, el('summary', {}, '文章設定（分類、狀態、負責人…）'),
        el('fieldset', { class: 'hb-grid', disabled: !can },
          select('分類', a.cat, list.cats.map((c) => [c.name, c.name]), (v) => { a.cat = v; a.nav = ''; }, true),
          select('選單位置', a.nav, [['', '不放進左側選單'], ...cat.items.map((x) => [x, x])], (v) => { a.nav = v; layout.querySelector('.hbt').replaceWith(docTree(layout)); }),
          field('搜尋別名（用逗號分開）', a.aliases.join('、'), (v) => { a.aliases = v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean); }, { name: 'aliases' }),
          field('負責人', a.owner, (v) => { a.owner = v; }, { name: 'owner' }),
          field('覆核日期', a.review, (v) => { a.review = v; }, { name: 'review' }),
          field('適用班別／身分', a.audience, (v) => { a.audience = v; }, { name: 'audience' }),
          select('工作狀態', a.work, ['現行', '暫行', '已停用', '已取代'].map((x) => [x, x]), (v) => { a.work = v; }),
          select('完整性', a.done, ['待確認', '待補充', '已驗證'].map((x) => [x, x]), (v) => { a.done = v; })));
      body = el('div', {}, title, el('div', { class: 'hbe-head' }, plat, settings), current.node);
    }
    const layout = el('div', { class: 'hbe-layout' + (treeState.hidden ? ' no-tree' : ''), on: { keydown: (e) => { if (e.key === 'Escape' && layout.classList.contains('drawer')) { e.preventDefault(); layout.classList.remove('drawer'); layout.querySelector('.hbe-tree-btn').focus(); } } } });
    layout.append(docTree(layout), el('div', { class: 'hbt-shade', on: { click: () => layout.classList.remove('drawer') } }), el('div', { class: 'hbe-page' }, top,
      d?.conflict ? el('div', { class: 'hb-note bad' }, el('p', {}, '這篇在你的草稿開始之後又發布過新版本。兩份都保留，不會自動覆蓋；請先看「差異比較」。'),
        can ? el('div', { class: 'row' }, btn('看過差異，保留我的草稿', rebase), btn('放棄草稿，改用發布版', discard)) : null) : null,
      d?.reason ? el('p', { class: 'hb-note bad' }, '退回原因：' + d.reason) : null,
      d?.note && d.state === '待審' ? el('p', { class: 'hb-note' }, `送審說明（${d.authors.join('、')}）：${d.note}`) : null,
      el('p', { id: 'hbWhy', class: 'hb-sub' }),
      body));
    shell(layout);
    root.querySelector('h2').hidden = true;
    root.querySelector('.sub-tabs').hidden = true;
    paintActions();
    if (pending) saveState('尚未儲存…', false);
    document.scrollingElement.scrollTop = scroll;
  }

  function renderStepView(block) {
    const scroll = document.scrollingElement.scrollTop;
    shell(
      el('div', { class: 'hb-row' }, btn('← 回到文章', () => { edit.stepsOf = ''; renderEditor(); }), el('b', {}, `${edit.a.title || '（未命名）'}／${block.title}`), el('span', { id: 'hbState', class: 'tag' }), el('span', { id: 'hbSaveState', class: 'msg', role: 'status' }), btn('重試儲存', () => flush().catch(failed), { id: 'hbRetry', hidden: true })),
      el('div', { id: 'hbActions', class: 'hb-row hb-bar' }),
      el('p', { id: 'hbWhy', class: 'hb-sub' }),
      createSteps({
        block, edit, canEdit: list.me.edit, shots, mutate, note,
        rerender: renderEditor,
        preview: async () => {
          const player = createPlayer(block.steps, { load: shots.load });
          await form('試播', [], '', player.node);
          player.destroy();
        },
      }));
    paintActions();
    document.scrollingElement.scrollTop = scroll;
  }

  /* ---------- 文件匯出 ---------- */
  async function renderExport() {
    const box = el('div', {});
    shell(box);
    await exporter.show(box, list.me, failed);
  }

  /* ---------- 教學素材 ---------- */
  async function renderAssets() {
    const { items } = await call('/images');
    shell(
      el('p', { class: 'hb-sub' }, '上傳的截圖。換圖會新增一筆，舊圖保留給舊版本使用。'),
      items.length ? el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, ['圖片', '檔名', '尺寸', '上傳者', '時間', '使用處'].map((t) => el('th', {}, t)))),
        el('tbody', {}, items.map((x) => {
          const img = el('img', { class: 'hb-thumb', alt: x.name });
          shots.load('img:' + x.id).then((u) => { img.src = u; }, () => { img.alt = '載入失敗'; });
          return el('tr', {}, el('td', {}, img), el('td', {}, x.name || '—'), el('td', { class: 'num' }, x.w ? `${x.w}×${x.h}` : '—'), el('td', {}, x.by), el('td', { class: 'num' }, when(x.at)), el('td', {}, x.used.join('、') || '目前沒有使用'));
        })))) : el('p', {}, '還沒有上傳過截圖。'));
  }

  /* ---------- 流程動作 ---------- */
  async function act(path, body, done) {
    try {
      await flush();
      await call(path, { id: edit.a.id, rev: edit.rev, ...body });
      pending = false;
      await go('content');
      note(done);
    } catch (e) { failed(e); }
  }
  async function submit() {
    const r = await form('送審', [{ name: 'note', label: '這次改了什麼', area: true }], '送審');
    if (r) act('/submit', r, '已送審，等審核者發布。');
  }
  async function reject() {
    const r = await form('退回這份稿', [{ name: 'reason', label: '退回原因', area: true, required: true }], '退回');
    if (r) act('/reject', r, '已退回給編輯者。');
  }
  async function publish() {
    const waiting = edit.a.format === 2 && edit.a.blocks.find((b) => b.type === 'image' && !b.image);
    if (waiting) {
      note('還有圖片沒上傳完成，請重試或移除後再發布。', true);
      root.querySelector(`.hbe-row[data-id="${waiting.id}"]`)?.scrollIntoView({ block: 'center' });
      return;
    }
    if (await askConfirm({ title: '發布這篇？', message: `「${edit.a.title}」會立即讓有閱讀權限的人看到。${list.version ? '' : '這是第一次發布，虛構示例會一併從前台消失。'}`, okText: '發布' })) act('/publish', {}, '已發布。');
  }
  async function discard() {
    if (await askConfirm({ title: '放棄這份草稿？', message: '草稿內容會刪除，無法復原。已發布的版本不受影響。', okText: '放棄草稿', danger: true })) { pending = false; act('/discard', {}, '已放棄草稿。'); }
  }
  async function rebase() {
    try {
      await flush();
      await call('/rebase', { id: edit.a.id, rev: edit.rev });
      await open(edit.a.id);
      note('已保留你的草稿，請重新送審。');
    } catch (e) { failed(e); }
  }

  /* ---------- 版本紀錄 ---------- */
  function renderVersions() {
    const published = list.articles.filter((a) => a.published);
    const box = el('div', {});
    const pick = el('select', { id: 'hbVerArticle', on: { change: () => load(pick.value) } }, el('option', { value: '' }, '選一篇文章'), published.map((a) => el('option', { value: a.id }, a.title)));
    async function load(id) {
      box.replaceChildren();
      if (!id) return;
      try {
        const { items } = await call('/versions?id=' + encodeURIComponent(id));
        box.replaceChildren(el('div', { class: 'scroll' }, el('table', {},
          el('thead', {}, el('tr', {}, ['版本', '時間', '作者', '審核者', '說明', ''].map((t) => el('th', {}, t)))),
          el('tbody', {}, items.map((x, i) => el('tr', {},
            el('td', { class: 'num' }, 'v' + x.v, i === 0 ? tag('目前', 'ok') : null), el('td', { class: 'num' }, when(x.at)), el('td', {}, x.author), el('td', {}, x.reviewer), el('td', {}, x.note || '—'),
            el('td', {}, el('div', { class: 'hb-row' }, btn('看內容', () => peek(x.v, id)), list.me.publish && i > 0 ? btn('回復成這版', () => restore(x.v, id)) : null))))))),
        el('p', { class: 'hb-sub' }, '回復會建立新版本，舊紀錄保留；共用規則維持現行內容。'));
      } catch (e) { failed(e); }
    }
    async function peek(v, id) {
      try {
        const { article, rules } = await call(`/version/${v}/${encodeURIComponent(id)}`);
        form(`v${v}：${article.title}`, [], '', el('div', { class: 'hb-scroll' }, article.blocks.map((b) => el('div', { class: 'hb-diff' },
          el('b', {}, b.title + (b.off ? '（已停用）' : '')),
          el('p', {}, b.type === 'rule' ? rules[b.rule]?.text || '' : b.type === 'table' ? (b.rows || []).map((r) => r.join(' | ')).join('／') : plain(b))))));
      } catch (e) { failed(e); }
    }
    async function restore(v, id) {
      if (!await askConfirm({ title: `回復成 v${v}？`, message: '會用那一版的內容發布新版本，讀者立即看到。目前版本仍保留在紀錄裡。', okText: '回復' })) return;
      try { await call('/restore', { id, v }); await load(id); note('已回復。'); } catch (e) { failed(e); }
    }
    shell(el('label', {}, '文章', pick), published.length ? box : el('p', {}, '還沒有發布過的文章。'));
  }

  // 在別的分頁登出或換帳號：手冊內容立刻清掉（管理頁本身不一定跟著登出）
  window.addEventListener('storage', async (e) => {
    if (e.key !== COMPANY_KEY || !list) return;
    if (!readCompany(localStorage)) { clear(); message('已登出，手冊內容已從畫面清掉。'); return; }
    const who = list.me.id;
    try {
      const r = await call('/list');
      if (r.me.id !== who) { clear(); go('content'); }
    } catch (err) { failed(err); }
  });

  return { show: () => { if (!list && !edit) go('content'); }, clear };
}
