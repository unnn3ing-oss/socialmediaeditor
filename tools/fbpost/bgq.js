// 背景送出清單（畫面）：網頁＝頁首右側膠囊「背景送出中 N 則 ▾」；外掛側邊欄＝併進「即時狀態」按鈕
//   清單每列：送出中（進度）／等待中／完成（×）／失敗（重新編輯、再試一次、×）；側邊欄下方另列留言失敗
import { $, fmt, copyText, COMMENT, alertLine, postWait } from './util.js';

const WARN = { done: '警語已留言', queued: '警語幾秒內自動留言', armed: '警語排程後補留言', retry: '警語稍後重試', failed: '警語排定失敗' };
import { busy, idle, shake } from '../../ui/fx.js';

const side = () => document.documentElement.classList.contains('is-side');

export function createBgqUI({ queue, shortOf, live, onRestore, onRetry }) {
  const pill = $('bgqBtn'), wrap = $('bgqWrap'), pop = $('bgqPop'), list = $('bgqList');
  let lastFail = 0;
  // 結束過的（完成／失敗）：data-done 累計數（完成只留 5 則，不能用清單長度）；新完成的觸發「送出成功」
  const seenDone = new Set(), seenOk = new Set();
  let primed = false;
  const tag = (kind) => { const t = document.createElement('span'); t.className = 'fail-tag ' + (kind === 'post' ? 'is-post' : 'is-comment'); t.textContent = kind === 'post' ? '貼文' : '留言'; return t; };

  // 清單跟著按的按鈕出現（網頁：列表頁「即時狀態」或視窗內膠囊；側邊欄：即時狀態）
  const open = (from) => {
    if (!queue.list().length) return;
    const host = (from && from.closest('header')) || pill.closest('header');
    if (pop.parentElement !== host) host.append(pop);
    pop.hidden = false; if (live) live.hideTip(); pill.setAttribute('aria-expanded', 'true'); render(); };
  const close = (focus) => { if (pop.hidden) return; const fromLive = !pill.closest('header').contains(pop); pop.hidden = true; pill.setAttribute('aria-expanded', 'false'); if (focus) (fromLive ? $('liveState') : pill).focus(); };
  const toggle = (from) => (pop.hidden ? open(from) : close());
  pill.addEventListener('click', () => toggle(pill));
  document.addEventListener('pointerdown', (e) => {
    if (pop.hidden || pop.contains(e.target) || wrap.contains(e.target) || $('liveState').contains(e.target)) return;
    close();
  });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } });
  pill.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(true); } });

  // 每粉專的結果一行（與原本送出結果相同的寫法）
  function pageLine(r) {
    let t = shortOf(r.page) + '：';
    if (r.ok && r.dup) {
      t += (r.scheduled ? '先前已排程' : '先前已發布') + '，這次未重送';
      if (r.scheduled && r.at) t += '（' + fmt(r.at * 1000) + '）';
      return { ok: true, text: t };
    }
    if (r.ok && r.threads) {   // Threads 由後端背景工作發布
      if (r.scheduled) t += '排程成功' + (r.at ? '（' + fmt(r.at * 1000) + '）' : '') + '，到點由後端發布（含回覆）';
      else t += r.th === 'running' ? '已送出，後端還在處理（稍後完成）' : '發布成功';
      if (r.replyErrors && r.replyErrors.length) t += '；' + r.replyErrors.map((x) => `第 ${x.n} 則回覆失敗（${x.error}）`).join('；');
      return { ok: true, text: t };
    }
    if (r.ok) {
      t += r.scheduled ? '排程成功' : '發布成功';
      if (r.scheduled && r.at) t += '（' + fmt(r.at * 1000) + '）';
      t += '；' + (COMMENT[r.comment] || '') + ((r.comment === 'failed' || r.comment === 'retry') && r.commentError ? '（' + r.commentError + '）' : '');
      if (r.preview === 'tried') t += '；第 1 則已試移除預覽（請到粉專確認）';
      else if (r.preview === 'failed') t += '；第 1 則移除預覽失敗' + (r.previewError ? '（' + r.previewError + '）' : '');
      if (r.warn) t += '；' + (WARN[r.warn] || '') + ((r.warn === 'failed' || r.warn === 'retry') && r.warnError ? '（' + r.warnError + '）' : '');
      if (r.extra) t += `；另排 ${r.extra} 則留言`;
      if (r.extraError) t += `；第 2、3 則留言排定失敗（${r.extraError}）`;
      return { ok: true, text: t };
    }
    if (r.unknown) return { ok: false, text: t + '待確認（' + (r.error || '結果不明') + '）：可能已經發出，請先到「已排程／已發佈」確認' };
    return { ok: false, text: t + '貼文失敗（' + (r.error === 'fb_bad_time' ? '排程時間必須在 10 分鐘到 30 天之間' : (r.error || '未知原因')) + '）' };
  }

  // 耗時（找慢在哪）：總秒數＋臉書／Threads／RD；游標移上看各粉專（後端：發文、含留言排定）
  const sec = (ms) => (ms / 1000).toFixed(1);
  function timingText(j) {
    const t = j.timing; if (!t || !Number.isFinite(t.total)) return null;
    const parts = [`臉書 ${sec(t.fb || 0)}`, ...(Number.isFinite(t.th) ? [`Threads ${sec(t.th)}`] : []), ...(t.rd >= 50 ? [`RD ${sec(t.rd)}`] : [])];
    const title = (j.results || []).filter((r) => r.ms && Number.isFinite(r.ms.total))
      .map((r) => `${shortOf(r.page)}：${Number.isFinite(r.ms.pub) ? `發文 ${sec(r.ms.pub)} 秒、` : ''}共 ${sec(r.ms.total)} 秒`).join('\n');
    return { text: `耗時 ${sec(t.total)} 秒（${parts.join('・')}）`, title };
  }

  function item(j) {
    const li = document.createElement('li'); li.className = 'bgq-item is-' + j.status; li.dataset.id = j.id;
    const row = document.createElement('div'); row.className = 'bgq-row';
    const ic = document.createElement('span'); ic.className = 'bgq-ic'; ic.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span'); name.className = 'bgq-name'; name.textContent = j.label || '（沒有標題）';
    if (j.status === 'fail') row.append(ic, tag('post'), name); else row.append(ic, name);
    if (j.status === 'ok' || (j.status === 'fail' && !j.editing)) {
      const x = document.createElement('button'); x.type = 'button'; x.className = 'bgq-x'; x.textContent = '×';
      x.setAttribute('aria-label', '從清單移除'); x.title = j.status === 'fail' ? '移除（不再重送）' : '移除';
      x.onclick = async () => { await queue.remove(j.id); if (!queue.list().length) close(); };
      row.append(x);
    }
    li.append(row);
    const sub = document.createElement('div'); sub.className = 'bgq-sub';
    if (j.editing) sub.textContent = '編輯中（在新增發文視窗，送出成功才會從清單清掉）';
    else if (j.status === 'wait') sub.textContent = '等待中・' + j.pages.join('、');
    else if (j.status === 'run') sub.textContent = (j.progress || '送出中') + '・' + j.pages.join('、');
    else {
      const rs = (j.results || []).map(pageLine);
      if (j.status === 'fail' && j.error) rs.unshift({ ok: false, text: j.error });
      for (const x of rs) { const s = document.createElement('span'); s.className = x.ok ? 'ok' : 'bad'; s.textContent = x.text; sub.append(s); }
      for (const line of j.rdLines || []) { const s = document.createElement('span'); s.className = /失敗|未寫入/.test(line) ? 'bad' : 'rd'; s.textContent = line; sub.append(s); }
      if (j.status === 'ok' && !rs.length) sub.textContent = '完成';
      const tm = timingText(j);
      if (tm) { const s = document.createElement('span'); s.className = 'tm'; s.textContent = tm.text; s.title = tm.title; sub.append(s); }
    }
    li.append(sub);
    // RD 沒寫進去：一鍵複製
    if (j.rdFailed && j.rdFailed.text) {
      const rd = document.createElement('div'); rd.className = 'bgq-rd';
      const t = document.createElement('span'); t.textContent = 'RD 沒寫進去，請手動貼上：' + j.rdFailed.text + (j.rdFailed.where && j.rdFailed.where.length ? `（${j.rdFailed.where.join('、')}）` : '');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.textContent = '複製';
      b.onclick = async () => { b.textContent = (await copyText(j.rdFailed.text)) ? '已複製' : '複製失敗'; };
      rd.append(t, b); li.append(rd);
    }
    if (j.status === 'fail' && !j.editing) {
      const acts = document.createElement('div'); acts.className = 'bgq-acts';
      const back = document.createElement('button'); back.type = 'button'; back.className = 'btn btn-secondary btn-sm'; back.textContent = '重新編輯';
      back.onclick = async () => { close(); await onRestore(j); };
      const re = document.createElement('button'); re.type = 'button'; re.className = 'btn btn-primary btn-sm'; re.textContent = '再試一次';
      const note = document.createElement('p'); note.className = 'bgq-note'; note.hidden = true;
      re.onclick = async () => {
        busy(re, '重送');
        const msg = await onRetry(j);
        idle(re, '再試一次');
        if (msg) { note.textContent = msg; note.hidden = false; shake(re); }
      };
      acts.append(back, re); li.append(acts, note);
    }
    return li;
  }

  // 側邊欄：下方列出留言失敗（原本即時狀態小視窗的內容）
  function renderLive() {
    const box = $('bgqLive');
    const items = side() && live ? live.items() : [];
    box.hidden = !items.length; box.textContent = '';
    if (!items.length) return;
    const cf = items.filter((x) => !postWait(x.error)).length, cw = items.length - cf;
    const h = document.createElement('p'); h.className = 'bgq-h'; h.textContent = [cf ? `留言失敗 ${cf} 則` : '', cw ? `等待發布 ${cw} 則` : ''].filter(Boolean).join('・');
    const ul = document.createElement('ul');
    for (const x of items.slice(0, 5)) {
      const li = document.createElement('li');
      if (postWait(x.error)) li.className = 'is-wait';
      li.append(tag('comment'), alertLine(x));
      ul.append(li);
    }
    const go = document.createElement('button'); go.type = 'button'; go.className = 'btn btn-secondary btn-sm'; go.textContent = '到已發佈查看';
    go.onclick = () => { close(); live.goList(); };
    box.append(h, ul, go);
  }

  function render() {
    const jobs = queue.list(), c = queue.counts();
    // 膠囊（網頁）
    wrap.hidden = side() || !jobs.length;
    pill.classList.toggle('is-run', c.active > 0);
    pill.classList.toggle('is-bad', !c.active && c.fail > 0);
    pill.classList.toggle('is-ok', !c.active && !c.fail && c.ok > 0);
    // 新完成的（這次頁面開著時送完的）：即時狀態跳「送出成功」
    let newOk = false;
    for (const j of jobs) {
      if (j.status === 'ok' || j.status === 'fail') seenDone.add(j.id + ':' + (j.doneAt || 0));
      if (j.status === 'ok' && !seenOk.has(j.id)) { seenOk.add(j.id); if (primed) newOk = true; }
    }
    primed = true;
    $('bgqText').textContent = c.active ? `背景送出中 ${c.active} 則 ▾` : c.fail ? `貼文失敗 ${c.fail} 則 ▾` : `已送出 ${c.ok} 則 ▾`;
    pill.dataset.done = String(seenDone.size); pill.dataset.active = String(c.active);   // 給測試與除錯看（累計，不會因只留 5 則變少）
    if (live) live.setQueue({ active: c.active, fail: c.fail, ok: c.ok, total: jobs.length });
    if (newOk && live && live.okFlash) live.okFlash();
    if (newOk && !side()) { pill.classList.add('is-okflash'); clearTimeout(render.okT); render.okT = setTimeout(() => pill.classList.remove('is-okflash'), 3000); }
    if (c.fail > lastFail) shake(side() ? $('liveState') : pill);
    lastFail = c.fail;
    if (!jobs.length) { close(); }
    if (pop.hidden) return;
    list.textContent = '';
    // 失敗在最上面，再來送出中／等待中，最後是完成；同類最新的在上面（2026-12-01）
    const rank = (j) => (j.status === 'fail' ? 0 : j.status === 'ok' ? 2 : 1);
    const order = jobs.map((j, i) => [j, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map((x) => x[0]);
    renderLive();   // 留言有問題（側邊欄）放在清單最上方
    for (const j of order) list.append(item(j));
  }
  return { render, open, close, toggle };
}
