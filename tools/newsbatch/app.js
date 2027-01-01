// 新聞批次排程：卡片牆＋右側編輯面板。規則在 plan.js，抓稿套版在 article.js，送出在 send.js
import { button, renderBoard } from './board.js';
import { tb } from '../../sdk/toolbox.js';
import { loadComposeAssets } from '../../ui/compose/assets.js';
import { createRenderer, clampView, coverGeometry, titleRows, loadImg, SIZE, MAX_ZOOM } from '../../ui/compose/render.js';
import { charWidth } from '../../sdk/news-rules.js';
import { askConfirm } from '../../ui/confirm.js';
import { isFilled, articleId as cellId } from '../fbpost/rdgrid.js';
import { dateStr } from '../fbpost/time.js';
import { stripLead } from '../fbpost/util.js';
import { avatar, labelled } from './identity.js';
import { schedule, autoPick, wrapTitle, dropStaleBreaking, composeMessage, titleProblems, isVideoTitle, inWindow, threadsLen, TH_TEXT_MAX, DEF_WINDOW, LINE_MAX } from './plan.js';
import { syncTitleLine, titleCheck } from '../fbpost/title.js';
import { createTitleEditor } from '../fbpost/titleedit.js';
import { createComments } from '../fbpost/comments.js';
import { loadArticle, compose, composeFile, TITLE_PX, TEXT_PX } from './article.js';
import { sendOne } from './send.js';

tb.init('newsbatch');
const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 30, MIN = 60000, LEAD_MIN = 15, MAX_AHEAD = 29 * 86400000;   // 後端上限 30 天
const pad = (n) => String(n).padStart(2, '0');
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const inputValue = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const round5 = (ms) => Math.ceil(ms / (5 * MIN)) * 5 * MIN;
const errText = (e) => String((e && e.message) || e || '失敗');

let titleEd = null, comments = null, cmFor = null;
let page = null, renderer = null, assetProblem = '', logoOk = false;
let accounts = [], cats = {}, ribbonOk = { news: false, entertainment: false }, loadingList = false;
const win = () => page?.cfg || DEF_WINDOW;
const accountName = (a) => (a.platform === 'th' ? `Threads・${a.short}` : `臉書・${a.short}`);
let items = [], picked = [], cur = null, shown = PAGE_SIZE, sending = false, busyRd = new Set();
const sessions = new Map();
let days = new Map(), filter = 'all', boardDate = '', rdReading = false;
const controls = ['gap','count','start','hideVideo','avoid','rd'];
function remember() {
  if (!page) return;
  const settings = controls.map(id => $(id).type === 'checkbox' ? $(id).checked : $(id).value);
  sessions.set(page.id, { items, picked, settings, shown, filter, scroll: document.querySelector('.wrap').scrollTop });
}
const active = x => !locked(x) && x.state !== 'scheduled';
const queued = id => (id === page?.id ? picked : sessions.get(id)?.picked || []).filter(active);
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
    loadArticle(tb, it.url).then((art) => { it.art = art; it.error = ''; }, (e) => { it.error = errText(e); })
      .finally(() => { running--; it.loading = null; done(); if (items.includes(it)) {
          paintCard(it);
          if (filter === 'check') draw();
          else { drawStatus(it); if (cur === it) drawEdit(); drawFoot(); }
        }
        pump(); });
  }
}
const watcher = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { const it = e.target.item; if (it && !it.error) need(it); watcher.unobserve(e.target); } }, { rootMargin: '200px' });

// 沒手改過標題時，每次依目前時間重算（快訊過 2 小時自動拿掉）
const heading = (it) => it.heading ?? wrapTitle(dropStaleBreaking(it.art?.title ?? it.rawTitle, it.publishedAt));
const message = (it) => (it.msg != null ? (it.heading == null && dropStaleBreaking(it.rawTitle, it.publishedAt) !== it.rawTitle ? it.msg.replace(/【快訊[／/]/, '【') : it.msg) : composeMessage({ title: heading(it), caption: it.art?.textCard ? '' : it.art?.caption, tags: it.art?.tags }));   // 文字圖沒有照片，不帶圖說
// 實際送出的貼文內容：小編文沒填時，第一行的空行拿掉
const posted = (it) => stripLead(message(it));
const problems = (it) => (it.error ? ['文章讀取失敗'] : !it.art ? ['讀取中'] : [...titleProblems(heading(it), it.ack),
  ...(it.art.textCard ? (logoOk ? [] : ['公司 Logo 沒載入']) : ribbonOk[it.art.frame] ? [] : ['公司框沒載入']),
  ...(page?.platform === 'th' && threadsLen(posted(it)) > TH_TEXT_MAX ? [`超過 Threads ${TH_TEXT_MAX} 字`] : []),
  ...(page?.platform === 'fb' && commentsOf(it).comments.some((c) => !c.message) ? ['有空白的留言'] : [])]);
// 第 2、3 則留言與警語（排程發布同一個元件的 state）→ 送出用的格式；Threads 沒有留言
const commentsOf = (it) => ({
  lead: (it.cmtLead || '').trim(),
  comments: (it.comments?.extras || []).map((x) => ({ message: x.message.trim(), delay: Number(x.delay) || 0 })),
  warn: (it.comments?.warn || '').trim()
});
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
  it.canvas.classList.remove('sk');
  it.canvas.getContext('2d').drawImage(work, 0, 0, it.canvas.width, it.canvas.height);
}

function mini(box, text, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'mini'; b.textContent = text; b.onclick = (e) => { e.stopPropagation(); fn(); }; box.append(b); }
function chip(box, text, cls = '', tip = '') { const s = document.createElement('span'); s.className = 'chip ' + cls; s.textContent = text; if (tip) s.title = tip; box.append(s); }
function drawStatus(it, times = plan()) {
  it.title = dropStaleBreaking(it.rawTitle, it.publishedAt);
  const li = it.li;
  if (!li) return;
  const head = li.querySelector('.card-head');
  if (head.textContent !== it.title) { head.textContent = it.title; paintCard(it); }
  const n = picked.indexOf(it);
  li.className = (n >= 0 ? 'on ' : '') + (locked(it) ? 'done' : '');
  const cb = li.querySelector('input'); cb.checked = n >= 0; cb.disabled = locked(it) || sending;
  li.querySelector('.pick span').textContent = n >= 0 ? `第 ${n + 1} 則` : '';
  const meta = li.querySelector('.meta'); meta.textContent = '';
  meta.append(hm(it.publishedAt) + ' 上稿');
  if (page && page.cfg.cats.length > 1) chip(meta, cats[it.cat] || it.cat);
  const rec = it.record?.status;
  if (rec === 'scheduled' && !it.state) chip(meta, '本工具已排過', 'ok');
  if (rec === 'unknown') chip(meta, '結果不明，請到已排程確認', 'bad');
  if (rec === 'claimed') chip(meta, '有人正在送出', 'warn');
  if (rec === 'deleted') chip(meta, '排過但已取消', 'warn');
  if (it.inRd) chip(meta, '可能已發佈', 'warn', 'RD 或已排程清單查到同一篇');
  if (it.error) chip(meta, it.error, 'bad');
  const others = accounts.filter(a => a.id !== page?.id && queued(a.id).some(x=>x.aid === it.aid));
  if (others.length) chip(meta, '另排於 ' + others.map(a=>a.short).join('、'), 'ok');
  li.classList.toggle('current', cur === it);
  if (it.art?.textCard) chip(meta, it.art.image ? '底色圖卡' : '文字圖（主圖抓不到）', 'warn');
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

function openItem(it) {
  drag = null;
  cur = it;
  it.error = '';
  need(it);
  draw();
  document.querySelector('.d-body').scrollTop = 0;
  $('close').focus({preventScroll:true});
}
function visible() {
  if (filter !== 'all') return pending().filter(x => filter === 'selected' || problems(x).length);
  return items.filter((x) => !($('hideVideo').checked && isVideoTitle(x.title) && !picked.includes(x)));
}
function drawList() {
  watcher.disconnect();
  for (const it of items) it.li = it.canvas = null;
  $('list').textContent = '';
  const list = visible();
  for (const it of list.slice(0, shown)) {
    const li = document.createElement('li'); li.tabIndex = 0; li.item = it; li.setAttribute('aria-label', '預覽與修改：' + it.title); li.dataset.aid = it.aid;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 540; it.canvas = canvas; it.li = li; canvas.className = 'sk';
    const pick = document.createElement('label'); pick.className = 'pick'; pick.onclick = (e) => e.stopPropagation();
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.setAttribute('aria-label', '勾選 ' + it.title);
    cb.onchange = () => { if (cb.checked) { picked.push(it); need(it); } else picked = picked.filter((x) => x !== it); draw(); };
    pick.append(cb, document.createElement('span'));
    const text = document.createElement('div'); text.className = 'card-text';
    const head = document.createElement('div'); head.className = 'card-head'; head.textContent = it.title;
    const meta = document.createElement('div'); meta.className = 'meta';
    text.append(head, meta); li.append(canvas, pick, text);
    const open = () => openItem(it);
    li.onclick = open;
    li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } };
    $('list').append(li);
    paintCard(it);
    if (!it.art) watcher.observe(li);
  }
  $('empty').hidden = !!list.length;
  $('empty').textContent = filter === 'all' ? '目前沒有候選新聞' : '沒有符合篩選條件的新聞';
  $('more').hidden = list.length <= shown;
}

const canEdit = () => !!cur?.art && !sending && cur.state !== 'scheduled';
const canCrop = () => canEdit() && !cur.art.textCard && !!cur.art.image;
const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; };
function drawEdit() {
  $('drawer').hidden = !cur;
  if (!cur) { cmFor = null; titleEd?.end(); return; }
  const n = picked.indexOf(cur), t = plan().get(cur), ready = !!cur.art;
  $('when').textContent = cur.state === 'scheduled' ? '已排程 ' + hm(cur.at) : n < 0 ? '尚未勾選' : `第 ${n + 1} 則・${t ? hm(t.at) : ''}`;
  $('order').textContent = '';
  if (n >= 0 && !sending) for (const [label, d] of [['↑ 提前', -1], ['↓ 延後', 1]]) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mini'; b.textContent = label; b.disabled = n + d < 0 || n + d >= picked.length;
    b.onclick = () => { [picked[n], picked[n + d]] = [picked[n + d], picked[n]]; draw(); }; $('order').append(b);
  }
  const lock = sending || cur.state === 'scheduled';
  if (cmFor !== cur) {   // 換一篇才把那篇的留言放回元件
    titleEd?.end();
    cmFor = cur;
    $('leadBubbleHead').textContent = page.short;
    $('leadAvatar').replaceChildren(avatar(page, false));
    comments.load(cur.comments);
  }
  $('cmtBox').hidden = page.platform === 'th';
  $('cmtBox').inert = lock || !ready;
  for (const [id, val] of [['lead', cur.cmtLead || ''], ['title', heading(cur)], ['msg', message(cur)]]) { if (document.activeElement !== $(id)) $(id).value = val; $(id).disabled = lock || !ready; grow($(id)); }
  $('leadBubbleUrl').textContent = $('leadBubbleUrl').href = cur.url;
  const check = titleCheck(heading(cur)), over = titleRows(heading(cur)).lines.map(charWidth).some((w) => w > LINE_MAX);
  $('titleHint').className = cur.error || !check.ok ? 'bad' : '';
  $('titleHint').textContent = cur.error ? cur.error : !ready ? '文章讀取中…' : check.text.replace('（仍可送出）', '（要勾確認才能送出）');
  $('ackRow').hidden = !over || !ready; $('ack').checked = cur.ack;
  const length = page.platform === 'th' ? threadsLen(posted(cur)) : [...posted(cur)].length;
  $('msgCount').textContent = page.platform === 'th' ? `${length}／${TH_TEXT_MAX} 字` : `${length} 字`;
  $('msgCount').className = page.platform === 'th' && length > TH_TEXT_MAX ? 'bad' : '';
  renderEditor(lock, ready);
  $('source').href = cur.url;
  paintPreview();
}
function paintPreview() {
  const c = $('cv').getContext('2d');
  // 預覽上編輯中：標題由疊上去的輸入框顯示，畫布不畫，避免兩層字
  if (cur?.art) compose(renderer, c, cur.art, titleEd?.editing() ? '' : heading(cur)); else c.clearRect(0, 0, SIZE, SIZE);
}

function drawFoot() {
  const list = pending(), times = plan(), done = picked.length - list.length;
  const outside = list.some(x=>times.get(x).at > Date.now()+MAX_AHEAD);
  const unread = page?.rd && $('avoid').checked && list.some(x=>days.get(dateStr(times.get(x).at)) === null);
  const bad = list.filter((x) => problems(x).length).length;
  $('sum').textContent = list.length ? `已選 ${list.length} 則・${hm(times.get(list[0]).at)} → ${hm(times.get(list.at(-1)).at)}` : done ? `${done} 則已排程` : '尚未勾選新聞';
  $('why').textContent = assetProblem || (!page ? '沒有可用的社群帳號' : !list.length ? '' : !startOk() ? `起始時間要在 ${LEAD_MIN} 分鐘後、29 天內` : outside ? '排程超過 29 天，請調整時間' : unread ? 'RD 讀取失敗，請重讀或取消避開' : bad ? `還有 ${bad} 則要確認` : '');
  renderDesk(times);
  $('account').disabled = sending || rdReading || loadingList || accounts.length < 2;
  $('send').textContent = sending ? '排程中…' : `排程 ${list.length} 則`;
  $('send').disabled = sending || rdReading || loadingList || !list.length || unread || outside || bad > 0 || !startOk() || !page || !!assetProblem;
}
function draw() {
  const cards = $('list').children;
  const wanted = visible().slice(0,shown);
  if (cards.length !== wanted.length || wanted.some((it,i)=>it !== cards[i].item)) drawList();
  const times = plan();
  for (const it of items) drawStatus(it, times);
  drawEdit();
  drawFoot();
}

// RD 與已排程清單：只用來提示重複、避開時段；讀不到不擋。帳號沒設 RD 區段就不讀不寫
async function loadHints(acct, selectedDate) {
  const busy = new Set(), aids = new Set(), dates = new Map();
  let rdFail = false;
  const days = acct.rd ? [-3, -2, -1, 0, 1, 2].map((d) => dateStr(Date.now() + d * 86400000)) : [];   // 往前查 3 天：前幾天手動發過的不要再挑
  if (acct.rd && selectedDate && !days.includes(selectedDate)) days.push(selectedDate);
  await Promise.all(days.map(async (date) => {
    try {
      const d = await tb.api.call('/rundown/day', { method: 'POST', body: { date, page: acct.rd } });
      if (!Array.isArray(d.rows)) throw Error('RD 格式不符');
      dates.set(date, { ...d, read: hm(Date.now()).slice(-5) });
      for (const r of d.rows || []) if (isFilled(r.text)) { busy.add(Math.floor(new Date(`${date}T${r.t.padStart(5, '0')}`).getTime() / (5 * MIN)) * 5 * MIN); const a = cellId(r.text) || r.aid; if (a) aids.add(a); }
    } catch { dates.set(date,null); rdFail = true; }
  }));
  try {
    const d = await tb.api.call(acct.platform === 'fb' ? '/fb/scheduled?v=2&page=' + encodeURIComponent(acct.id) : '/fb/threads/scheduled?account=' + acct.id.slice(3));
    for (const x of d.items || []) if (x.aid) aids.add(x.aid);
  } catch { /* 沒檢視權限等：只少一個提示 */ }
  return { busy, aids, dates, note: !acct.rd ? '這個帳號沒設 RD 區段：不避讓、不寫入' : rdFail ? 'RD 讀不到：避讓與重複提示不完整' : '' };
}

async function refresh(fresh, id = page?.id, early = null) {
  remember();
  let saved = sessions.get(id);
  const q = (id ? '&account=' + encodeURIComponent(id) : '') + (fresh ? '&fresh=1' : '') + extraQuery(saved?.picked || []);
  const d = await (early || tb.api.call('/fb/news?v=2' + q));
  accounts = d.accounts; cats = d.cats;
  const next = accounts.find((a) => a.id === d.account) || null;
  if (!next) saved = null;
  if (next?.id !== page?.id) {
    for (const it of items) it.canvas = it.li = null;
    items = saved?.items || [];
    picked = saved?.picked || [];
    cur = null;
    filter = saved?.filter || 'all';
    shown = saved?.shown || PAGE_SIZE;
    busyRd = new Set();
    days = new Map();
  }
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
  if (switched) {
    for (const [i,id] of controls.entries()) {
      if ($(id).type === 'checkbox') $(id).checked = saved?.settings?.[i] ?? true;
      else if (saved?.settings) $(id).value = saved.settings[i];
    }
    boardDate = '';
  }
  $('rd').disabled = $('avoid').disabled = !page?.rd;
  let aids = new Set();
  $('rdNote').textContent = '';
  if (page) { const h = await loadHints(page, $('start').value.slice(0,10)); days = h.dates; busyRd = h.busy; aids = h.aids; $('rdNote').textContent = h.note; }
  const old = new Map(items.map((x) => [x.aid, x]));
  items = d.items.map((x) => {
    const prev = old.get(x.aid) || { aid: x.aid, url: x.url, title: x.title, rawTitle: x.title, cat: x.cat, publishedAt: x.at, cmtLead: '', comments: null, msg: null, ack: false };
    old.delete(x.aid);
    if (fresh && prev.art?.textCard && !prev.art.image && prev.state !== 'scheduled') prev.art = null;   // 重新抓取時主圖再試一次
    return Object.assign(prev, { record: x.record, inRd: aids.has(x.aid) && prev.state !== 'scheduled' });
  });
  for (const x of old.values()) {
    if (!page || (!picked.includes(x) && !x.edited && !x.state && !x.shared)) continue;
    x.record = d.extraRecords?.[x.aid] ?? x.record;
    x.inRd = aids.has(x.aid);
    items.push(x);
  }
  picked = picked.filter(x => !locked(x) || x.state === 'scheduled');
  if (cur && !items.includes(cur)) cur = null;
  if (cur) need(cur);
  picked.forEach(need);   // 重新抓取清掉的文字圖要重抓
  drawList();
  draw();
  if (switched) document.querySelector('.wrap').scrollTop = saved?.scroll || 0;
  return switched && !saved;
}
// 換帳號、重新抓取：期間鎖住送出與帳號選單
async function load(fresh, id) {
  if (sending || loadingList || rdReading) return;
  loadingList = true; $('app').inert = true; $('reload').disabled = true; drawFoot();
  let switched = false;
  try { switched = await refresh(fresh, id); }
  catch (e) {
    loadingList = false;
    drawFoot();
    $('why').textContent = errText(e);
    if (page) $('account').value = page.id;
    return;
  } finally { $('app').inert = false; loadingList = false; }
  if (switched) cur = null;
  draw();
}
function pickAuto() {
  if (sending || !page) return;
  filter = 'all';
  const keep = picked.filter((x) => x.state === 'scheduled');
  picked = [...keep, ...autoPick(items.filter((x) => !keep.includes(x) && !x.state), Number($('count').value))];
  picked.forEach(need);
  cur = null;
  drawList();
  draw();
}

async function run(list, times) {
  if (sending || loadingList || rdReading || !list.length) return;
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
        out = await sendOne(tb, { aid: it.aid, url: it.url, title: titleRows(heading(it)).lines.join(' ').trim(), slugTitle: heading(it), kind: it.art.textCard ? 'textimg' : 'template', message: posted(it), at: it.at, image, ...commentsOf(it) }, { page, writeRd: $('rd').checked });
      } catch (e) { out = { status: 'failed', note: errText(e) }; }
      Object.assign(it, { state: out.status, note: out.note });
      if (out.writtenRow) {
        const date = dateStr(it.at), data = days.get(date);
        if (data) days.set(date, { ...data, rows: [...(data.rows || []), out.writtenRow] });
        busyRd.add(it.at);
      }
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
  if (sending || loadingList || rdReading) return;
  if (assetProblem || !page || problems(it).length) { $('why').textContent = assetProblem || problems(it).join('、') || '沒有可用的社群帳號'; return; }
  const list = [it], times = new Map([[it, schedule(1, { start: round5(Math.max(startMs() || 0, Date.now() + LEAD_MIN * MIN)), gap: Number($('gap').value), window: win(), busy: new Set([...($('avoid').checked ? busyRd : []), ...items.filter((x) => x.state === 'scheduled').map((x) => x.at)]) })[0]]]);
  if (page.rd && $('avoid').checked && !days.get(dateStr(times.get(it).at))) {
    $('why').textContent = '請先重新讀取該日 RD，再重試';
    return;
  }
  if (await askConfirm({ title: `重新排到 ${accountName(page)}？`, message: `${hm(times.get(it).at)}　${titleRows(heading(it)).lines.join(' ')}`, okText: '確認排程' })) run(list, times);
}
// 結果不明的稿：人確認臉書上沒有，才解除鎖定（下次送出用新的 sendId）
async function release(it) {
  if (sending || loadingList || rdReading) return;
  if (!(await askConfirm({ title: '確定沒有發出去？', message: '請先到排程發布「已排程」和粉專確認。解除後可以重排，若其實已排上會變成重複貼文。', okText: '確定沒發出', danger: true }))) return;
  try { await tb.api.call('/fb/news/result', { method: 'POST', body: { aid: it.aid, page: page.id, status: 'deleted' } }); }
  catch (e) { $('why').textContent = '解除失敗：' + errText(e); return; }
  Object.assign(it, { record: { status: 'deleted' }, state: '', note: '', at: 0 });
  draw();
}

// ---- 事件 ----
$('lead').oninput = (e) => { cur.edited = true; cur.cmtLead = e.target.value; draw(); };
// 第 2、3 則與警語：元件自己管畫面，這裡把目前內容記回這一篇
for (const type of ['input', 'change', 'click']) $('cmtBox').addEventListener(type, (e) => {
  if (!cur || e.target === $('lead')) return;
  const next = comments.state();
  if (JSON.stringify(next) === JSON.stringify(cur.comments || { extras: [], warn: '' })) return;
  cur.comments = next; cur.edited = true; draw();
});
$('title').oninput = (e) => { cur.edited = true; cur.heading = e.target.value; if (cur.msg != null) cur.msg = syncTitleLine(cur.msg, cur.heading); cur.ack = false; paintCard(cur); draw(); };
$('msg').oninput = (e) => { cur.edited = true; cur.msg = e.target.value; draw(); };
$('ack').onchange = (e) => { cur.ack = e.target.checked; draw(); };
let drag = null;
$('cv').onpointerdown = (e) => { if (!canCrop() || e.button !== 0) return; drag = { x: e.clientX, y: e.clientY }; $('cv').setPointerCapture(e.pointerId); };
$('cv').onpointermove = (e) => {
  if (!drag || !canCrop()) return;
  const k = SIZE / $('cv').clientWidth, v = cur.art.view;
  v.x += (e.clientX - drag.x) * k; v.y += (e.clientY - drag.y) * k; drag = { x: e.clientX, y: e.clientY };
  clampView(cur.art.image, v); updateCrop();
};
$('cv').onpointerup = $('cv').onpointercancel = () => { if (drag) { drag = null; paintCard(cur); } };
const closeDrawer = () => { const it = cur; drag = null; cur = null; draw(); it?.li?.focus(); };
$('close').onclick = closeDrawer;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cur && !document.querySelector('dialog[open]')) closeDrawer(); });
for (const id of ['start', 'gap', 'avoid']) $(id).onchange = () => { boardDate = ''; draw(); };
$('hideVideo').onchange = () => { drawList(); draw(); };
$('count').onchange = pickAuto;
$('pick').onclick = pickAuto;
$('more').onclick = () => { shown += PAGE_SIZE; drawList(); draw(); };
$('clear').onclick = () => { if (sending) return; picked = picked.filter((x) => x.state === 'scheduled'); draw(); };
$('reload').onclick = () => load(true);
$('account').onchange = (e) => load(false, e.target.value);
$('send').onclick = async () => {
  const list = pending(), times = plan();
  const lines = list.map((it) => `${hm(times.get(it).at)}${busyRd.has(times.get(it).at) ? '（RD 衝突）' : ''}　${titleRows(heading(it)).lines.join(' ')}${it.inRd ? '（可能已發佈）' : ''}${it.art.textCard ? '（文字圖）' : ''}${page.platform === 'fb' && commentsOf(it).comments.length ? `（另 ${commentsOf(it).comments.length} 則留言）` : ''}${page.platform === 'fb' && commentsOf(it).warn ? '（警語留言）' : ''}\n${posted(it)}\n`);
  if (await askConfirm({ title: `排程 ${list.length} 則到 ${accountName(page)}？`, message: (page.rd && $('rd').checked ? '同步寫入 RD' : '不寫入 RD') + '\n' + lines.join('\n'), okText: '確認排程' })) run(list, times);
};

// ---- 啟動 ----
function off(title, text, btn, onClick) {
  $('boot').hidden = true; $('app').hidden = true; $('off').hidden = false;
  $('offTitle').textContent = title; $('offText').textContent = text;
  $('offBtn').hidden = !btn; if (btn) { $('offBtn').textContent = btn; $('offBtn').onclick = onClick; }
}
(async () => {
  let st = null;
  try { st = await tb.api.call('/auth/status'); } catch (e) { if (!e?.code || /^http_5/.test(e.code)) { off('連不上伺服器', '請稍後再試。', '重新檢查', () => location.reload()); return; } }
  if (!st?.company) { off('需要登入', '用員工編號登入後就能使用。', '登入', () => tb.company.login()); try { window.parent.tbxShell?.onCompany((c) => { if (c?.unlocked) location.reload(); }); } catch { /* 單獨開啟 */ } return; }
  $('start').max = inputValue(Date.now() + MAX_AHEAD);
  const early = tb.api.call('/fb/news?v=2'); early.catch(() => {});   // 新聞清單和公司素材同時抓
  const assets = await loadComposeAssets(tb);
  renderer = createRenderer(assets);
  await renderer.ready;
  comments = createComments({ tb });
  titleEd = createTitleEditor({ canvas: $('cv'), input: $('title'), renderer, mode: () => (cur?.art?.textCard ? 'color' : 'image'), px: () => (cur?.art?.textCard ? TEXT_PX : TITLE_PX), ready: canEdit, redraw: paintPreview, light: () => false });
  ribbonOk = { news: !!(await loadImg(assets.ribbonNews)), entertainment: !!(await loadImg(assets.ribbonEnt)) };
  logoOk = !!(await loadImg(assets.logo));
  assetProblem = !assets.fontLoaded ? '公司標題字型沒載入，不能送出：' + (assets.fontError || '') : '';
  $('app').inert = true; $('app').hidden = false;
  try { await refresh(false, undefined, early); } catch (e) {
    off('新聞批次排程 無法使用', errText(e) + (e?.detail?.reason ? `（${e.detail.reason}）` : ''), '重新檢查', () => location.reload());
    return;
  }
  draw();   // 進頁面不預先勾選，按「開始挑稿」或自己勾
  $('boot').hidden = true;
  $('app').inert = false;
})();

// 右欄和縮圖共用同一個 view，送出也交給相同的 renderer。縮放手感同排程發布（只用滾輪與拖曳）
function updateCrop() {
  cur.edited = true;
  paintPreview();
  paintCard(cur);
}
$('cv').addEventListener('wheel', (e) => {
  if (!canCrop()) return;
  e.preventDefault();
  const { image, view } = cur.art;
  const before = coverGeometry(image, view).s;
  view.zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * Math.exp(-e.deltaY * 0.0015)));
  const f = coverGeometry(image, view).s / before;
  view.x *= f; view.y *= f;
  clampView(image, view);
  updateCrop();
}, { passive: false });
$('next').onclick = () => {
  const list = visible();
  if (list.length) openItem(list[(list.indexOf(cur)+1)%list.length]);
};
$('togglePick').onclick = () => {
  if (picked.includes(cur)) picked = picked.filter(x => x !== cur);
  else picked.push(cur);
  draw();
};
$('accept').onclick = closeDrawer;
function renderEditor(lock, ready) {
  $('editName').replaceChildren(labelled(page, page.short + '・編輯'));
  $('togglePick').textContent = picked.includes(cur) ? '移出排程' : '排入此篇';
  $('togglePick').disabled = lock || locked(cur);
  $('accept').disabled = !ready || lock || !!problems(cur).length;
  $('accept').title = problems(cur).join('、');
  $('panHelp').textContent = cur.art?.image && !cur.art.textCard ? '點圖上標題可直接改・拖曳移動照片・滾輪縮放' : '點圖上標題可直接改';
  $('formats').replaceChildren();
  $('destinations').replaceChildren();
  if (!ready || lock) return;
  const art = cur.art;
  art.originalFrame ??= art.frame;
  for (const [mode,label] of [['auto','依分類'],['news','新聞藍'],['text','底色圖卡']]) {
    const b = button($('formats'), label, () => {
      cur.edited = true;
      art.mode = mode;
      art.textCard = mode === 'text';
      art.frame = mode === 'news' ? 'news' : art.originalFrame;
      paintCard(cur);
      draw();
    }, (art.mode || (art.textCard ? 'text' : 'auto')) === mode);
    b.disabled = !art.image && mode !== 'text';
  }
  if (accounts.length < 2) return;
  const title = document.createElement('b');
  title.textContent = '同篇分轉 ・ 加入其他社群待排';
  $('destinations').append(title);
  for (const a of accounts.filter(x=>x.id !== page.id)) {
    const existing = queued(a.id).find(x=>x.aid === cur.aid);
    const dest = button($('destinations'), (existing ? '✓ ' : '＋ ') + a.short, async () => {
      if (!existing) return transfer([cur],[a]);
      if (await askConfirm({ title:'移出 ' + accountName(a) + ' 的待排清單？', message: existing.title, okText:'移出待排' })) {
        const dest = sessions.get(a.id);
        dest.picked = dest.picked.filter(x=>x !== existing);
        draw();
      }
    }, !!existing);
    dest.prepend(avatar(a));
  }
}

function renderDesk(times) {
  const disabled = sending || loadingList || rdReading;
  const channelScroll = $('channels').scrollLeft;
  $('channels').replaceChildren();
  $('activeName').replaceChildren(...(page ? [labelled(page, accountName(page))] : []));
  for (const a of accounts) {
    const b = button($('channels'), a.short + '　' + queued(a.id).length + ' 則', () => {
      if (page?.id !== a.id) load(false,a.id);
    }, page?.id === a.id);
    b.disabled = disabled;
    const sub = document.createElement('small');
    sub.textContent = (a.platform === 'th' ? 'Threads' : 'Facebook') + ' ・ ' + a.cfg.cats.map(x=>cats[x]||x).join('、');
    b.prepend(avatar(a));
    b.append(sub);
  }
  $('channels').scrollLeft = channelScroll;
  const pos = $('rail').scrollLeft;
  $('rail').replaceChildren();
  for (const [it,t] of times) {
    const b = button($('rail'), (dateStr(t.at) === dateStr(startMs()) ? hm(t.at).slice(-5) : hm(t.at)) + '　' + it.title, ()=>openItem(it));
    b.title = hm(t.at) + ' ' + it.title;
    if (problems(it).length) b.classList.add('warn');
    if (it.canvas && it.art) {
      const thumb = document.createElement('canvas');
      thumb.width = thumb.height = 56;
      thumb.getContext('2d').drawImage(it.canvas,0,0,56,56);
      b.prepend(thumb);
    }
  }
  $('rail').scrollLeft = pos;
  $('filters').replaceChildren();
  const list = pending();
  for (const [id,label,n] of [['all','全部',items.filter(x=>!$('hideVideo').checked || !isVideoTitle(x.title) || picked.includes(x)).length],['selected','已選',list.length],['check','待確認',list.filter(x=>problems(x).length).length]]) {
    button($('filters'),label+' '+n,()=>{filter=id;shown=PAGE_SIZE;drawList();draw();},filter===id);
  }
  $('pick').textContent = list.length ? '重新挑稿' : '開始挑稿';
  $('share').disabled = disabled || !list.length || accounts.length<2 || list.some(x=>!x.art);
  $('share').textContent = '批次分轉（' + list.length + '）';
  $('overview').disabled = disabled;
  for (const id of ['start','gap','count','pick','hideVideo','clear','reload']) $(id).disabled = disabled;
  $('avoid').disabled = $('rd').disabled = !page?.rd || disabled;
  const date = boardDate || dateStr(startMs() || Date.now());
  renderBoard({ page, date, days, times, disabled, reading: rdReading, open:openItem,
    shift(step) {
      const day = new Date(date + 'T12:00');
      day.setDate(day.getDate() + step);
      boardDate = dateStr(day.getTime());
      drawFoot();
    },
    setStart(at) { $('start').value = inputValue(at); boardDate = ''; draw(); },
    reload() { readDay(date, true); } });
  if (!disabled && page?.rd) {
    const limit = dateStr(Date.now()+MAX_AHEAD);
    const missing = [date,...Array.from(times.values(), t=>dateStr(t.at))]
      .find(d=>!days.has(d) && d <= limit && d >= dateStr(Date.now()-3*86400000));
    if (missing) readDay(missing);
  }
}

// 跨日計畫補讀超過原六日查重範圍的日期。失敗保留明確的未知狀態。
async function readDay(date, fresh = false) {
  if (rdReading || sending || loadingList || !page?.rd) return;
  rdReading = true;
  drawFoot();
  try {
    const d = await tb.api.call('/rundown/day',{method:'POST',body:{date,page:page.rd,fresh}});
    if (!Array.isArray(d.rows)) throw Error('RD 格式不符');
    for (const at of busyRd) if (dateStr(at) === date) busyRd.delete(at);
    for (const row of d.rows || []) if (isFilled(row.text)) {
      const at = Date.parse(date+'T'+row.t.padStart(5,'0'));
      busyRd.add(Math.floor(at/(5*MIN))*5*MIN);
    }
    days.set(date,{...d,read:hm(Date.now()).slice(-5)});
    if (![...days.values()].includes(null)) $('rdNote').textContent = '';
  } catch {
    days.set(date,null);
    $('rdNote').textContent = 'RD 讀不到，避讓可能不完整';
  } finally {
    rdReading = false;
    draw();
  }
}

// 分轉目標的抓稿分類可能不同，要求伺服器一併回傳這批新聞的既有紀錄。
function extraQuery(list) {
  return list.length ? '&include=' + list.map(it=>it.aid).join(',') : '';
}
function copyDraft(it) {
  const {aid,url,title,rawTitle,cat,publishedAt,cmtLead,msg,heading,ack,art} = it;
  return {aid,url,title,rawTitle,cat,publishedAt,cmtLead,comments:it.comments && structuredClone(it.comments),msg,heading,ack,shared:true,art:{...art,view:{...art.view}}};
}
async function transfer(list,targets) {
  if (sending || loadingList || rdReading || !list.length || !targets.length) return;
  $('app').inert = true;
  const reports = [];
  $('why').textContent = '核對目標社群的排程紀錄…';
  try {
    for (const a of targets) {
      try {
        const dest = sessions.get(a.id) || { items:[],picked:[] };
        const news = await tb.api.call('/fb/news?v=2&account='+encodeURIComponent(a.id)+extraQuery(list));
        if (news.account !== a.id) throw Error('帳號未啟用');
        const blocked = new Set(news.items.filter(locked).map(x=>x.aid));
        const hints = await loadHints(a, dest.settings?.[2]?.slice(0,10));
        for (const aid of hints.aids) blocked.add(aid);
        const additions = [];
        for (const it of list) {
          const prev = dest.items.find(x=>x.aid===it.aid);
          if (blocked.has(it.aid) || locked({record:news.extraRecords?.[it.aid]}) ||
            (prev && (!active(prev) || prev.inRd || dest.picked.includes(prev)))) continue;
          additions.push([it,prev]);
        }
        reports.push(a.short+' 新增 '+additions.length+' 則、略過 '+(list.length-additions.length)+' 則');
        if (!additions.length) continue;
        if (!await askConfirm({title:'分轉到 '+accountName(a)+'？',message:reports.at(-1)+'。只加入待排，切換社群後再確認排程。',okText:'加入待排'})) {
          reports.pop();
          continue;
        }
        for (const [it,prev] of additions) {
          const target = prev || copyDraft(it);
          if (!prev) dest.items.push(target);
          else if (!prev.edited && !prev.shared) {
            if (prev.loading) await prev.loading;
            Object.assign(prev,copyDraft(it),{error:''});
          }
          dest.picked.push(target);
        }
        sessions.set(a.id,dest);
      } catch(e) { reports.push(a.short+' 分轉失敗：'+errText(e)); }
    }
  } finally {
    $('app').inert = false;
    draw();
    $('why').textContent = reports.join('；');
  }
}
function popup(title) {
  const dialog = $('picker');
  const h = document.createElement('h2');
  h.textContent = title;
  dialog.replaceChildren(h);
  dialog.showModal();
  return dialog;
}
$('share').onclick = () => {
  const dialog = popup('批次分轉');
  const targets = new Set();
  for (const a of accounts.filter(x=>x.id!==page.id)) {
    const label = document.createElement('label'), input = document.createElement('input');
    label.className = 'inline';
    input.type = 'checkbox';
    input.onchange = () => {
      if (input.checked) targets.add(a); else targets.delete(a);
      apply.disabled = !targets.size;
    };
    label.append(input, avatar(a), accountName(a)+' ・ 已選重複 '+queued(a.id).filter(x=>picked.some(y=>y.aid===x.aid)).length+' 則');
    dialog.append(label);
  }
  button(dialog,'取消',()=>dialog.close());
  const apply = button(dialog,'核對分轉',()=>{ dialog.close(); transfer(pending(),[...targets]); });
  apply.disabled = true;
};
$('overview').onclick = () => {
  const all = accounts.flatMap(a=>queued(a.id));
  const dialog = popup('各社群總覽');
  dialog.append(new Set(all.map(x=>x.aid)).size+' 則新聞，共 '+all.length+' 篇待排貼文');
  for (const a of accounts) {
    const p = document.createElement('p'), list = queued(a.id);
    button(p,accountName(a)+' ・ '+list.length+' 則',()=>{dialog.close();if(a.id!==page?.id) load(false,a.id);}).prepend(avatar(a));
    p.append(list.map(x=>x.title).join('、'));
    dialog.append(p);
  }
  button(dialog,'返回',()=>dialog.close());
};
