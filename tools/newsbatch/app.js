// 新聞批次排程：卡片牆＋右側編輯面板。規則在 plan.js，抓稿套版在 article.js，送出在 send.js
import { tb } from '../../sdk/toolbox.js';
import { loadComposeAssets } from '../../ui/compose/assets.js';
import { createRenderer, clampView, titleRows, loadImg, SIZE } from '../../ui/compose/render.js';
import { charWidth } from '../../sdk/news-rules.js';
import { askConfirm } from '../../ui/confirm.js';
import { isFilled, articleId as cellId } from '../fbpost/rdgrid.js';
import { dateStr } from '../fbpost/time.js';
import { schedule, autoPick, composeMessage, titleProblems, isVideoTitle, inWindow, threadsLen, TH_TEXT_MAX, DEF_WINDOW, LINE_MAX, DEF_LEAD } from './plan.js';
import { syncTitleLine } from '../fbpost/title.js';
import { loadArticle, compose, composeFile } from './article.js';
import { sendOne } from './send.js';

tb.init('newsbatch');
const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 30, MIN = 60000, LEAD_MIN = 15, MAX_AHEAD = 29 * 86400000;   // 後端上限 30 天
const pad = (n) => String(n).padStart(2, '0');
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const inputValue = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const round5 = (ms) => Math.ceil(ms / (5 * MIN)) * 5 * MIN;
const errText = (e) => String((e && e.message) || e || '失敗');

let page = null, renderer = null, assetProblem = '', logoOk = false;
let accounts = [], cats = {}, ribbonOk = { news: false, entertainment: false }, loadingList = false;
const win = () => page?.cfg || DEF_WINDOW;
const accountName = (a) => (a.platform === 'th' ? `Threads・${a.short}` : `臉書・${a.short}`);
let items = [], picked = [], cur = null, shown = PAGE_SIZE, sending = false, busyRd = new Set();
const work = document.createElement('canvas'); work.width = work.height = SIZE;

// ---- 文章與主圖：卡片捲進畫面才抓，最多同時 3 篇 ----
const queue = []; let running = 0;
function need(it) {
  if (it.art || it.loading) return it.loading || Promise.resolve();
  it.loading = new Promise((done) => { queue.push({ it, done }); pump(); });
  return it.loading;
}
function pump() {
  while (running < 3 && queue.length) {
    const { it, done } = queue.shift(); running++;
    loadArticle(tb, it.url).then((art) => { it.art = art; it.heading ??= art.title; it.error = ''; }, (e) => { it.error = errText(e); })
      .finally(() => { running--; it.loading = null; done(); paintCard(it); drawStatus(it); if (cur === it) drawEdit(); drawFoot(); pump(); });
  }
}
const watcher = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { const it = e.target.item; if (it && !it.error) need(it); watcher.unobserve(e.target); } }, { rootMargin: '200px' });

const heading = (it) => it.heading ?? it.title;
const message = (it) => it.msg ?? composeMessage({ lead: it.lead, title: heading(it), caption: it.art?.textCard ? '' : it.art?.caption, tags: it.art?.tags });   // 文字圖沒有照片，不帶圖說
const problems = (it) => (it.error ? ['文章讀取失敗'] : !it.art ? ['讀取中'] : [...titleProblems(heading(it), it.ack),
  ...(it.art.textCard ? (logoOk ? [] : ['公司 Logo 沒載入']) : ribbonOk[it.art.frame] ? [] : ['公司框沒載入']),
  ...(page?.platform === 'th' && threadsLen(message(it)) > TH_TEXT_MAX ? [`超過 Threads ${TH_TEXT_MAX} 字`] : [])]);
const pending = () => picked.filter((x) => x.state !== 'scheduled' && !locked(x));
const startMs = () => new Date($('start').value).getTime();
const startOk = () => startMs() >= Date.now() + LEAD_MIN * MIN - 5 * MIN && startMs() <= Date.now() + MAX_AHEAD;

// 還沒排上的才重新算時間；已排上的時間也算占用
function plan() {
  const busy = new Set($('avoid').checked ? busyRd : []);
  for (const it of items) if ((it.state === 'scheduled' || it.state === 'unknown') && it.at) busy.add(it.at);
  const list = pending();
  const times = schedule(list.length, { start: round5(Math.max(startMs() || 0, Date.now() + LEAD_MIN * MIN)), gap: Number($('gap').value), busy, window: win() });
  return new Map(list.map((it, i) => [it, times[i]]));
}

function paintCard(it) {
  if (!it.canvas || !it.art) return;
  const c = work.getContext('2d');
  compose(renderer, c, it.art, heading(it));
  it.canvas.getContext('2d').drawImage(work, 0, 0, it.canvas.width, it.canvas.height);
}

function mini(box, text, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'mini'; b.textContent = text; b.onclick = (e) => { e.stopPropagation(); fn(); }; box.append(b); }
function chip(box, text, cls = '') { const s = document.createElement('span'); s.className = 'chip ' + cls; s.textContent = text; box.append(s); }
function drawStatus(it, times = plan()) {
  const li = it.li;
  if (!li) return;
  const n = picked.indexOf(it);
  li.className = (n >= 0 ? 'on ' : '') + (locked(it) ? 'done' : '');
  const cb = li.querySelector('input'); cb.checked = n >= 0; cb.disabled = locked(it) || sending;
  li.querySelector('.pick span').textContent = n >= 0 ? `第 ${n + 1} 則` : '';
  const meta = li.querySelector('.meta'); meta.textContent = '';
  meta.append(hm(it.publishedAt) + ' 發布');
  if (page && page.cfg.cats.length > 1) chip(meta, cats[it.cat] || it.cat);
  const rec = it.record?.status;
  if (rec === 'scheduled' && !it.state) chip(meta, '本工具已排過', 'ok');
  if (rec === 'unknown') chip(meta, '結果不明，請到已排程確認', 'bad');
  if (rec === 'claimed') chip(meta, '有人正在送出', 'warn');
  if (rec === 'deleted') chip(meta, '排過但已取消', 'warn');
  if (it.inRd) chip(meta, 'RD／已排程查到，可能重複', 'warn');
  if (it.error) chip(meta, it.error, 'bad');
  if (it.art?.textCard) chip(meta, '文字圖（主圖抓不到）', 'warn');
  const t = times.get(it);
  if (t) { chip(meta, '排 ' + hm(t.at)); if (t.skipped) chip(meta, '已避開占用時段', 'warn'); if (t.moved) chip(meta, '移到發布時段內', 'warn'); if (!it.error && it.art) for (const p of problems(it)) chip(meta, p, p === '字數待確認' ? 'warn' : 'bad'); }
  if (it.state === 'scheduled') chip(meta, '已排程 ' + hm(it.at), 'ok');
  else if (it.state === 'sending') chip(meta, '送出中', 'warn');
  else if (it.state) chip(meta, { failed: '失敗', unknown: '結果不明', taken: '未送出' }[it.state], 'bad');
  if (it.note) chip(meta, it.note, it.state === 'scheduled' ? 'warn' : 'bad');
  if ((rec === 'unknown' || it.state === 'unknown') && !sending) mini(meta, '確認沒發出', () => release(it));
  if (it.state === 'failed' && !sending) { mini(meta, '重試', () => retry(it)); }
}
// 排過、結果不明、別人送出中的不能勾；取消過與失敗的可以手動勾
const locked = (it) => ['scheduled', 'unknown', 'claimed'].includes(it.record?.status) || it.state === 'unknown';

function visible() {
  return items.filter((x) => !($('hideVideo').checked && isVideoTitle(x.title) && !picked.includes(x)));
}
function drawList() {
  watcher.disconnect();
  $('list').textContent = '';
  const list = visible();
  for (const it of list.slice(0, shown)) {
    const li = document.createElement('li'); li.tabIndex = 0; li.item = it; li.setAttribute('aria-label', '預覽與修改：' + it.title); li.dataset.aid = it.aid;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 540; it.canvas = canvas; it.li = li;
    const pick = document.createElement('label'); pick.className = 'pick'; pick.onclick = (e) => e.stopPropagation();
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.setAttribute('aria-label', '勾選 ' + it.title);
    cb.onchange = () => { if (cb.checked) { picked.push(it); need(it); } else picked = picked.filter((x) => x !== it); draw(); };
    pick.append(cb, document.createElement('span'));
    const text = document.createElement('div'); text.className = 'card-text';
    const head = document.createElement('div'); head.className = 'card-head'; head.textContent = it.title;
    const meta = document.createElement('div'); meta.className = 'meta';
    text.append(head, meta); li.append(canvas, pick, text);
    const open = () => { cur = it; it.error = ''; need(it); draw(); $('close').focus(); };
    li.onclick = open;
    li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } };
    $('list').append(li);
    paintCard(it);
    if (!it.art) watcher.observe(li);
  }
  $('more').hidden = list.length <= shown;
}

function drawEdit() {
  $('drawer').hidden = !cur;
  if (!cur) return;
  const n = picked.indexOf(cur), t = plan().get(cur), ready = !!cur.art;
  $('when').textContent = cur.state === 'scheduled' ? '已排程 ' + hm(cur.at) : n < 0 ? '尚未勾選' : `第 ${n + 1} 則・${t ? hm(t.at) : ''}`;
  $('order').textContent = '';
  if (n >= 0 && !sending) for (const [label, d] of [['↑ 提前', -1], ['↓ 延後', 1]]) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mini'; b.textContent = label; b.disabled = n + d < 0 || n + d >= picked.length;
    b.onclick = () => { [picked[n], picked[n + d]] = [picked[n + d], picked[n]]; draw(); }; $('order').append(b);
  }
  const lock = sending || cur.state === 'scheduled';
  for (const [id, val] of [['lead', cur.lead], ['title', heading(cur)], ['msg', message(cur)]]) { if (document.activeElement !== $(id)) $(id).value = val; $(id).disabled = lock || !ready; }
  const lines = titleRows(heading(cur)).lines, widths = lines.map(charWidth), over = widths.some((w) => w > LINE_MAX);
  $('titleHint').className = 'hint ' + (lines.length > 4 ? 'bad' : over ? 'warn' : '');
  $('titleHint').textContent = cur.error ? cur.error : !ready ? '文章讀取中…' : `每行 15 字、最多 4 行・目前 ${widths.join('／')}` + (lines.length > 4 ? '（第 5 行起不會畫出）' : '');
  $('ackRow').hidden = !over || !ready; $('ack').checked = cur.ack; $('zoom').value = cur.art?.view.zoom || 1; $('zoom').disabled = lock || !ready || cur.art.textCard;
  document.querySelector('.zoom').hidden = !!cur.art?.textCard;
  $('cmt').textContent = '第 1 則留言：看更多新聞內容 ' + cur.url + '（送出時加 UTM）';
  $('source').href = cur.url;
  paintPreview();
}
function paintPreview() {
  const c = $('cv').getContext('2d');
  if (cur?.art) compose(renderer, c, cur.art, heading(cur)); else c.clearRect(0, 0, SIZE, SIZE);
}

function drawFoot() {
  const list = pending(), times = plan(), done = picked.length - list.length;
  const bad = list.filter((x) => problems(x).length).length;
  $('sum').textContent = list.length ? `已選 ${list.length} 則・${hm(times.get(list[0]).at)} → ${hm(times.get(list.at(-1)).at)}` : done ? `${done} 則已排程` : '尚未勾選新聞';
  $('why').textContent = assetProblem || (!page ? '沒有可用的社群帳號' : !list.length ? '' : !startOk() ? `起始時間要在 ${LEAD_MIN} 分鐘後、29 天內` : bad ? `還有 ${bad} 則要確認` : '');
  $('account').disabled = sending || loadingList || accounts.length < 2;
  $('send').textContent = sending ? '排程中…' : `排程 ${list.length} 則`;
  $('send').disabled = sending || loadingList || !list.length || bad > 0 || !startOk() || !page || !!assetProblem;
}
function draw() { const times = plan(); for (const it of items) drawStatus(it, times); drawEdit(); drawFoot(); }

// RD 與已排程清單：只用來提示重複、避開時段；讀不到不擋。帳號沒設 RD 區段就不讀不寫
async function loadHints(acct) {
  const busy = new Set(), aids = new Set();
  let rdFail = false;
  const days = acct.rd ? [-3, -2, -1, 0, 1, 2].map((d) => dateStr(Date.now() + d * 86400000)) : [];   // 往前查 3 天：前幾天手動發過的不要再挑
  await Promise.all(days.map(async (date) => {
    try {
      const d = await tb.api.call('/rundown/day', { method: 'POST', body: { date, page: acct.rd } });
      for (const r of d.rows || []) if (isFilled(r.text)) { busy.add(Math.floor(new Date(`${date}T${r.t.padStart(5, '0')}`).getTime() / (5 * MIN)) * 5 * MIN); const a = cellId(r.text) || r.aid; if (a) aids.add(a); }
    } catch { rdFail = true; }
  }));
  try {
    const d = await tb.api.call(acct.platform === 'fb' ? '/fb/scheduled?v=2&page=' + encodeURIComponent(acct.id) : '/fb/threads/scheduled?account=' + acct.id.slice(3));
    for (const x of d.items || []) if (x.aid) aids.add(x.aid);
  } catch { /* 沒檢視權限等：只少一個提示 */ }
  return { busy, aids, note: !acct.rd ? '這個帳號沒設 RD 區段：不避讓、不寫入' : rdFail ? 'RD 讀不到：避讓與重複提示不完整' : '' };
}

async function refresh(fresh, id = page?.id) {
  const q = (id ? '&account=' + encodeURIComponent(id) : '') + (fresh ? '&fresh=1' : '');
  const d = await tb.api.call('/fb/news?v=2' + q);
  accounts = d.accounts; cats = d.cats;
  const next = accounts.find((a) => a.id === d.account) || null;
  if (next?.id !== page?.id) { items = []; picked = []; cur = null; queue.length = 0; shown = PAGE_SIZE; busyRd = new Set(); }
  const switched = next?.id !== page?.id;
  page = next;
  if (switched) { $('list').textContent = ''; $('drawer').hidden = true; watcher.disconnect(); }
  $('account').textContent = '';
  for (const a of accounts) $('account').add(new Option(accountName(a), a.id));
  if (page) $('account').value = page.id;
  $('account').hidden = !accounts.length;
  $('target').textContent = page ? '抓取分類：' + page.cfg.cats.map((c) => cats[c] || c).join('、') + (d.warning ? `（${d.warning}）` : '') : d.accountError;
  $('target').className = 'chip ' + (page ? 'ok' : 'bad');
  $('window').textContent = `發布時段 ${win().open}–${win().close}`;
  if (page && switched) {
    $('gap').value = String(page.cfg.gap); $('count').value = String(page.cfg.count);
    $('start').value = inputValue(inWindow(round5(Date.now() + 30 * MIN), win()));
  }
  $('rd').disabled = $('avoid').disabled = !page?.rd;
  let aids = new Set();
  $('rdNote').textContent = '';
  if (page) { const h = await loadHints(page); busyRd = h.busy; aids = h.aids; $('rdNote').textContent = h.note; }
  const old = new Map(items.map((x) => [x.aid, x]));
  items = d.items.map((x) => {
    const prev = old.get(x.aid) || { aid: x.aid, url: x.url, title: x.title, cat: x.cat, publishedAt: x.at, lead: '', msg: null, ack: false };
    if (prev.art?.textCard && prev.state !== 'scheduled') prev.art = null;   // 重新抓取時主圖再試一次
    return Object.assign(prev, { record: x.record, inRd: aids.has(x.aid) && prev.state !== 'scheduled' });
  });
  picked = picked.filter((x) => items.includes(x));
  picked.forEach(need);   // 重新抓取清掉的文字圖要重抓
  drawList();
  draw();
  return switched;
}
// 換帳號、重新抓取：期間鎖住送出與帳號選單
async function load(fresh, id) {
  if (sending || loadingList) return;
  loadingList = true; $('reload').disabled = true; drawFoot();
  let switched = false;
  try { switched = await refresh(fresh, id); }
  catch (e) { $('why').textContent = errText(e); if (page) $('account').value = page.id; return; }
  finally { loadingList = false; $('reload').disabled = false; $('account').disabled = accounts.length < 2; }
  if (switched) pickAuto(); else draw();
}
function pickAuto() {
  if (sending) return;
  const keep = picked.filter((x) => x.state === 'scheduled');
  picked = [...keep, ...autoPick(items.filter((x) => !keep.includes(x) && !x.state), Number($('count').value))];
  picked.forEach(need);
  cur = null;
  drawList();
  draw();
}

async function run(list, times) {
  if (sending || !list.length) return;
  if (list.some((it) => !(times.get(it).at >= Date.now() + 11 * MIN))) { draw(); $('why').textContent = '排定時間太近了，請再按一次確認新時間'; return; }
  sending = true;
  tb.busy('新聞排程送出中，請不要關閉頁面');
  for (const it of list) Object.assign(it, { state: 'sending', note: '', at: times.get(it).at });
  draw();
  try {
    for (const it of list) {
      let out;
      try {
        const image = await composeFile(renderer, it.art, heading(it));
        out = await sendOne(tb, { aid: it.aid, url: it.url, title: titleRows(heading(it)).lines.join(' ').trim(), slugTitle: heading(it), kind: it.art.textCard ? 'textimg' : 'template', message: message(it), at: it.at, image }, { page, writeRd: $('rd').checked });
      } catch (e) { out = { status: 'failed', note: errText(e) }; }
      Object.assign(it, { state: out.status, note: out.note });
      if (out.status === 'scheduled') it.record = { status: 'scheduled' };
      if (out.status === 'unknown') it.record = { status: 'unknown' };
      if (out.status === 'taken') it.record = { status: out.record };
      if (out.status === 'taken' || out.status === 'unknown') picked = picked.filter((x) => x !== it);   // 移出勾選，不擋其他則
      draw();
    }
  } finally {
    sending = false;
    tb.busy(null);
    draw();
  }
}

async function retry(it) {
  if (sending || loadingList) return;
  if (assetProblem || !page || problems(it).length) { $('why').textContent = assetProblem || problems(it).join('、') || '沒有可用的社群帳號'; return; }
  const list = [it], times = new Map([[it, schedule(1, { start: round5(Math.max(startMs() || 0, Date.now() + LEAD_MIN * MIN)), gap: Number($('gap').value), window: win(), busy: new Set([...($('avoid').checked ? busyRd : []), ...items.filter((x) => x.state === 'scheduled').map((x) => x.at)]) })[0]]]);
  if (await askConfirm({ title: `重新排到 ${accountName(page)}？`, message: `${hm(times.get(it).at)}　${titleRows(heading(it)).lines.join(' ')}`, okText: '確認排程' })) run(list, times);
}
// 結果不明的稿：人確認臉書上沒有，才解除鎖定（下次送出用新的 sendId）
async function release(it) {
  if (sending || loadingList) return;
  if (!(await askConfirm({ title: '確定沒有發出去？', message: '請先到排程發布「已排程」和粉專確認。解除後可以重排，若其實已排上會變成重複貼文。', okText: '確定沒發出', danger: true }))) return;
  try { await tb.api.call('/fb/news/result', { method: 'POST', body: { aid: it.aid, page: page.id, status: 'deleted' } }); }
  catch (e) { $('why').textContent = '解除失敗：' + errText(e); return; }
  Object.assign(it, { record: { status: 'deleted' }, state: '', note: '', at: 0 });
  draw();
}

// ---- 事件 ----
$('lead').oninput = (e) => {
  if (cur.msg != null) { const lines = cur.msg.split('\n'); if (lines[0] === (cur.lead.trim() || DEF_LEAD)) { lines[0] = e.target.value.trim() || DEF_LEAD; cur.msg = lines.join('\n'); } }
  cur.lead = e.target.value; draw();
};
$('title').oninput = (e) => { cur.heading = e.target.value; if (cur.msg != null) cur.msg = syncTitleLine(cur.msg, cur.heading); cur.ack = false; paintCard(cur); draw(); };
$('msg').oninput = (e) => { cur.msg = e.target.value; draw(); };
$('ack').onchange = (e) => { cur.ack = e.target.checked; draw(); };
$('zoom').oninput = (e) => { if (!cur?.art) return; cur.art.view.zoom = Number(e.target.value); clampView(cur.art.image, cur.art.view); paintPreview(); };
$('zoom').onchange = () => paintCard(cur);
let drag = null;
$('cv').onpointerdown = (e) => { if (!cur?.art || $('zoom').disabled) return; drag = { x: e.clientX, y: e.clientY }; $('cv').setPointerCapture(e.pointerId); };
$('cv').onpointermove = (e) => {
  if (!drag) return;
  const k = SIZE / $('cv').clientWidth, v = cur.art.view;
  v.x += (e.clientX - drag.x) * k; v.y += (e.clientY - drag.y) * k; drag = { x: e.clientX, y: e.clientY };
  clampView(cur.art.image, v); paintPreview();
};
$('cv').onpointerup = $('cv').onpointercancel = () => { if (drag) { drag = null; paintCard(cur); } };
const closeDrawer = () => { const it = cur; cur = null; draw(); it?.li?.focus(); };
$('close').onclick = closeDrawer;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cur && !document.querySelector('dialog[open]')) closeDrawer(); });
for (const id of ['start', 'gap', 'avoid']) $(id).onchange = draw;
$('hideVideo').onchange = () => { drawList(); draw(); };
$('count').onchange = pickAuto;
$('pick').onclick = pickAuto;
$('more').onclick = () => { shown += PAGE_SIZE; drawList(); draw(); };
$('clear').onclick = () => { if (sending) return; picked = picked.filter((x) => x.state === 'scheduled'); draw(); };
$('reload').onclick = () => load(true);
$('account').onchange = (e) => load(false, e.target.value);
$('send').onclick = async () => {
  const list = pending(), times = plan();
  const lines = list.map((it) => `${hm(times.get(it).at)}　${titleRows(heading(it)).lines.join(' ')}${it.inRd ? '（可能重複）' : ''}${it.art.textCard ? '（文字圖）' : ''}`);
  if (await askConfirm({ title: `排程 ${list.length} 則到 ${accountName(page)}？`, message: lines.join('\n'), okText: '確認排程' })) run(list, times);
};

// ---- 啟動 ----
function off(title, text, btn, onClick) {
  $('app').hidden = true; $('off').hidden = false;
  $('offTitle').textContent = title; $('offText').textContent = text;
  $('offBtn').hidden = !btn; if (btn) { $('offBtn').textContent = btn; $('offBtn').onclick = onClick; }
}
(async () => {
  let st = null;
  try { st = await tb.api.call('/auth/status'); } catch (e) { if (!e?.code || /^http_5/.test(e.code)) { off('連不上伺服器', '請稍後再試。', '重新檢查', () => location.reload()); return; } }
  if (!st?.company) { off('需要登入', '用員工編號登入後就能使用。', '登入', () => tb.company.login()); try { window.parent.tbxShell?.onCompany((c) => { if (c?.unlocked) location.reload(); }); } catch { /* 單獨開啟 */ } return; }
  $('start').max = inputValue(Date.now() + MAX_AHEAD);
  const assets = await loadComposeAssets(tb);
  renderer = createRenderer(assets);
  await renderer.ready;
  ribbonOk = { news: !!(await loadImg(assets.ribbonNews)), entertainment: !!(await loadImg(assets.ribbonEnt)) };
  logoOk = !!(await loadImg(assets.logo));
  assetProblem = !assets.fontLoaded ? '公司標題字型沒載入，不能送出：' + (assets.fontError || '') : '';
  $('app').hidden = false;
  try { await refresh(false); } catch (e) {
    off('新聞批次排程 無法使用', errText(e) + (e?.detail?.reason ? `（${e.detail.reason}）` : ''), '重新檢查', () => location.reload());
    return;
  }
  pickAuto();
})();
