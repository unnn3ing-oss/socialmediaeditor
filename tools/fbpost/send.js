// 送出：檢查 → 整則（含照片）放進背景送出佇列（queue.js）→ 畫面清空；佇列一次送一則：組 FormData → /fb/post → 排入 RD
// 結果看背景送出清單（bgq.js）；失敗可「重新編輯」（整則回到送出當下、已成功的粉專鎖住、沿用 sendId）或「再試一次」
import { $, errText, confirmBox, threadsLen, TH_MAX } from './util.js';

import { BG_MAX } from './compose.js';
import { stepMode } from './steps.js';
import { busy, idle, fail, ok } from '../../ui/fx.js';
import { newJobId } from './queue.js';

// 欄位層級錯誤：標 aria-invalid 並指向 #sendErr，讓螢幕閱讀器知道是哪一格有問題；使用者再輸入就解除
function flagField(el) {
  if (!el) return;
  el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', 'sendErr');
  el.addEventListener('input', () => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }, { once: true });
}
import { writePostlog } from './postlog.js';
import { check, timeStr } from './time.js';

const newSendId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

// 結果不明（可能已發出）：連不上、逾時、5xx、回應格式不對；判斷集中在 sdk/api.js（舊版 tb 沒有就用原判斷）
const legacyUnsure = (e) => !e || !e.code || e.code === 'bad_response' || /^http_5/.test(e.code);

export function createSender({ tb, composer, targets, rd, comments, history, queue, onRestored }) {
  // 防重複發文：同一則（同一個文章網址、還沒清空）沿用同一組 sendId，後端會跳過已成功的粉專
  const isUnsure = (e) => (typeof tb.api.isUnknownState === 'function' ? tb.api.isUnknownState(e) : legacyUnsure(e));
  const SEND_TIMEOUT = 300000;   // 送出 5 分鐘沒回應＝結果不明（同一個 sendId 再送不會重複發）
  let sendId = newSendId(), sentLink = null;
  const unknown = new Set();   // 上次結果不明（可能已發出）的粉專
  function updateButton() {
    const n = targets.count(), noPhoto = composer.needsPhoto();
    const thLen = targets.threadsOn() ? threadsLen(composer.text()) : 0, thOver = thLen > TH_MAX;   // 勾了 Threads：超過 500 字擋送出
    const b = $('sendBtn');
    if (b.getAttribute('aria-busy') !== 'true' && !b.classList.contains('fx-bad') && !b.classList.contains('fx-ok')) idle(b, `${restored ? '再試一次' : stepMode() ? '送出貼文' : '全部送出'}（${n} 個粉專）`, { disabled: n === 0 || noPhoto || thOver });
    if (restored) paintRestore();
    // 自動提示（沒勾粉專、照片套圖沒照片）：使用者送出時的錯誤訊息不蓋掉
    const auto = !n ? '請先勾選要發的粉專' : thOver ? `Threads 最多 ${TH_MAX} 字（目前 ${thLen} 字，emoji 以位元組計），請縮短內容或取消勾選 Threads` : noPhoto ? '照片套圖需要照片，請貼上或選一張照片，或改用純文字' : '';
    if (!$('sendErr').textContent || $('sendErr').dataset.auto) { $('sendErr').textContent = auto; $('sendErr').dataset.auto = auto ? '1' : ''; }
  }

  // 手機沒有游標：點一下送出鈕（停用時也算）顯示提示約 3 秒
  let tipTimer = 0;
  $('sendWrap').addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    $('sendWrap').classList.add('tip-on');
    clearTimeout(tipTimer); tipTimer = setTimeout(() => $('sendWrap').classList.remove('tip-on'), 3000);
  });

  // ---- 3 秒緩衝（2026-12-01）：按鈕主色由左往右填滿，左側「停止」（或 Esc）可取消；填滿才送出 ----
  //   測試可設 window.__tbxSendDelay（毫秒，0＝不等）
  let arming = false;
  function countdown(btn) {
    const ms = Number.isFinite(globalThis.__tbxSendDelay) ? globalThis.__tbxSendDelay : 3000;
    if (ms <= 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const stop = $('sendStop'), t0 = performance.now();
      let raf = 0;
      const label = (left) => { btn.textContent = `${Math.max(1, Math.ceil(left / 1000))} 秒後送出…`; };
      const tick = (now) => {
        const el = now - t0;
        btn.style.setProperty('--p', Math.min(100, (el / ms) * 100) + '%');
        label(ms - el);
        if (el < ms) raf = requestAnimationFrame(tick);
      };
      const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
      const end = (go) => {
        cancelAnimationFrame(raf); clearTimeout(tm);
        document.removeEventListener('keydown', esc, true);
        stop.hidden = true; stop.onclick = null;
        btn.classList.remove('arming'); btn.style.removeProperty('--p');
        arming = false;
        resolve(go);
      };
      arming = true;
      idle(btn, null);   // 收掉「準備中」轉圈
      btn.classList.add('arming'); btn.setAttribute('aria-busy', 'true');   // aria-busy：手機兩步驟期間不能上一步／取消
      btn.style.setProperty('--p', '0%'); label(ms);
      stop.hidden = false; stop.onclick = () => end(false);
      document.addEventListener('keydown', esc, true);
      const tm = setTimeout(() => end(true), ms);
      raf = requestAnimationFrame(tick);
      stop.focus({ preventScroll: true });
    });
  }

  // 送出後（外掛側邊欄、網頁）：捲回最上方，游標停在文章網址
  function toTop() {
    for (const el of document.querySelectorAll('.post-body, .compose > .left, .compose > .right, .veil')) el.scrollTop = 0;
    const link = $('link');
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: 'nearest' });
  }

  // ---- 送出：檢查 → 3 秒緩衝 → 整則存進背景送出佇列 → 畫面清空，可以馬上寫下一則 ----
  $('sendBtn').addEventListener('click', async () => {
    if (arming) return;
    const err = $('sendErr'); err.textContent = ''; err.dataset.auto = '';
    const c = targets.collect();
    if (c.error) { err.textContent = c.error; return; }
    const extra = comments.collect();
    if (extra.error) { err.textContent = extra.error; return; }
    if (!/^https?:\/\/\S+$/i.test($('link').value.trim())) { err.textContent = '請貼上文章網址（第 1 則留言和排入 RD 都要用到）。'; flagField($('link')); return; }
    if (!c.targets.length) return;
    if (composer.needsPhoto()) { err.textContent = '照片套圖需要照片，請貼上或選一張照片，或改用純文字'; return; }
    if (targets.threadsOn() && threadsLen(composer.text()) > TH_MAX) { err.textContent = `Threads 最多 ${TH_MAX} 字，請縮短內容或取消勾選 Threads`; return; }
    const btn = $('sendBtn'); busy(btn, '準備中');
    let failed = false, queued = false;
    try {
      const images = await composer.images();   // 照片框可多張；其他 0 或 1 張
      const image = images[0] || null;
      const msg = composer.text();   // 純文字＝標題框；其他＝貼文內容（開頭空行已拿掉）
      if (!msg.trim() && !image) { err.textContent = composer.mode() === 'text' ? '請在預覽上輸入貼文內容。' : '請輸入貼文內容，或貼上網址帶入照片。'; if (composer.mode() !== 'text') flagField($('msg')); failed = true; return; }
      const bg = image ? '' : composer.bg();
      if (bg && [...msg].length > BG_MAX) { err.textContent = `有文字背景的貼文最多 ${BG_MAX} 字（目前 ${[...msg].length} 字），請縮短內容或把背景改成「無」。`; failed = true; return; }
      // 純文字（沒附圖）用各粉專的「文字」UTM；沒設定的提醒一下（留言連結不會加 UTM）
      if (!image) {
        const miss = c.targets.map((t) => targets.page(t.page)).filter((p) => p && p.noTextUtm).map((p) => p.short);
        if (miss.length && !(await confirmBox('沒有設定文字 UTM', `${miss.join('、')} 沒有設定純文字貼文的 UTM，第 1 則留言的文章連結不會加 UTM。仍要送出嗎？（可到管理頁「粉專設定」填寫）`))) return;
      }
      if (!(await countdown(btn))) {   // 按了停止：內容都保留
        idle(btn, null); updateButton();
        err.textContent = '已停止送出'; err.dataset.auto = '1';
        $('sendWrap').classList.add('tip-on'); clearTimeout(tipTimer); tipTimer = setTimeout(() => $('sendWrap').classList.remove('tip-on'), 3000);
        btn.focus();
        return;
      }
      busy(btn, '送出中');
      const link = $('link').value.trim();
      if (link !== sentLink) { sendId = newSendId(); sentLink = link; unknown.clear(); }   // 換了文章＝新的一則
      const unsure = c.targets.map((t) => t.page).filter((id) => unknown.has(id));
      if (unsure.length && !(await confirmBox('上次送出結果不明', `${unsure.map((id) => targets.shortOf(id)).join('、')} 上次送出時沒有收到臉書的結果，可能已經發出。請先到「已排程／已發佈」確認；確定沒有發出才按「確定」重送，否則按「返回」並取消勾選這些粉專。`))) return;
      const title = $('title').value;
      const job = {
        id: newJobId(), at: Date.now(), sendId,
        label: (composer.mode() === 'text' ? msg : title || msg).split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 40) || link,
        pages: c.targets.map((t) => targets.shortOf(t.page)),
        payload: {
          msg, images, bg, link, title, mode: composer.mode(),
          lead: $('lead').value.trim(),
          noPreview: !$('npChk').hidden && $('noPreview').checked,
          comments: extra.comments, warn: extra.warn,
          kind: composer.raw() ? 'photo' : ({ image: 'template', color: 'textimg', text: 'text' }[composer.mode()] || ''),   // 操作紀錄：套版／字圖／文字／照片（照片框）
          targets: c.targets, retry: unsure,
          rd: rd.state()
        },
        okBefore: restored ? restored.okResults : [],
        hist: composer.snapshot(),   // 再發一次用
        // 重新編輯用：送出當下的整個編輯狀態
        state: { composer: composer.state(), comments: comments.state(), targets: targets.state(), rd: rd.state(), noPreview: $('noPreview').checked }
      };
      const adding = restored ? queue.replace(restored.jobId, job) : queue.add(job);   // 先進清單（同步），存 IndexedDB 在背景；重新編輯的取代原本那則
      queued = true;
      clearAll();
      toTop();
      await adding;
      ok(btn, '已加入背景送出', null, updateButton, { disabled: true });
    } catch (e) {
      err.textContent = errText(e); failed = true;
    } finally {
      if (!queued) {
        idle(btn, null);
        updateButton();
        if (failed) fail(btn, btn.textContent, { disabled: btn.disabled });   // 放在 updateButton 之後，紅色抖動才不會馬上被洗掉
      }
    }
  });

  // ---- 背景送出一則（佇列呼叫，一次一則） ----
  async function runJob(job, progress) {
    const p = job.payload, tgAll = p.targets;
    const mkForm = (tg) => {
      const fd = new FormData();
      fd.append('message', p.msg);
      fd.append('sendId', job.sendId);
      const re = (p.retry || []).filter((id) => tg.some((t) => t.page === id));
      if (re.length) fd.append('retry', JSON.stringify(re));
      if (p.link) {
        fd.append('link', p.link);
        if (p.lead) fd.append('commentLead', p.lead);   // 沒輸入＝後端預設「看更多新聞內容」
        if (p.noPreview) fd.append('noPreview', '1');   // 實驗功能：只限這次
      }
      if (p.comments.length) fd.append('comments', JSON.stringify(p.comments));
      if (p.warn) fd.append('warn', p.warn);
      for (const f of p.images) fd.append('image', f, f.name);
      if (p.bg) fd.append('bg', p.bg);
      fd.append('kind', p.kind);
      fd.append('targets', JSON.stringify(tg));
      return fd;
    };
    const sentAt = Date.now();
    // Threads 帳號（id 以 th: 開頭）走 /fb/threads/post，其餘是臉書粉專
    const isTh = (t) => String(t.page).startsWith('th:');
    const fbAll = tgAll.filter((t) => !isTh(t)), thAll = tgAll.filter(isTh);
    let results = [];
    if (!fbAll.length) { /* 只發 Threads */ }
    else if (p.images.length > 1 && fbAll.length > 1) {
      // 多圖：一個粉專送一次（每個粉專要呼叫臉書「張數＋1」次，全部擠在一個請求會超過後端單次的對外呼叫上限）
      results = [];
      for (let i = 0; i < fbAll.length; i++) {
        const t = fbAll[i];
        progress(`送出中（第 ${i + 1}／${fbAll.length} 個粉專）`);
        try { results.push(...((await tb.api.call('/fb/post', { method: 'POST', body: mkForm([t]), timeout: SEND_TIMEOUT })).results || [])); }
        catch (e) {
          // 連不上／後端當掉（沒有錯誤碼、回應格式不對、5xx）＝可能已發出，當待確認；後端明確拒絕（驗證、權限等）＝確定沒發
          const uns = isUnsure(e);
          results.push({ page: t.page, ok: false, unknown: uns, error: (uns ? '沒有收到結果，可能已經發出：' : '') + errText(e) });
        }
      }
    } else {
      progress(`送出中（${fbAll.length} 個粉專）`);
      results = (await tb.api.call('/fb/post', { method: 'POST', body: mkForm(fbAll), timeout: SEND_TIMEOUT })).results || [];
    }
    const tFb = Date.now();
    // Threads 放在臉書之後：先送出（排程或後端背景工作），立即發布的結果在佇列外面等（最多 3 分鐘），下一則不用等（2026-12-04）
    const thResults = [], polls = [];
    for (let i = 0; i < thAll.length; i++) {
      progress(`送出到 Threads（第 ${i + 1}／${thAll.length} 個）`);
      const s = await startThreads(thAll[i], job);
      thResults.push(s.res);
      if (s.wait) polls.push(s);
    }
    const tTh = Date.now();
    const waiting = new Set(polls.map((x) => x.res.page));
    results = [...results, ...thResults];
    if (history && job.hist) history.save(job.hist, results.filter((r) => r.ok && r.postId).map((r) => String(r.postId)));
    // RD：還在等 Threads 結果的先不寫，等結果出來再寫（發布失敗就不寫）
    const rdArgs = { pageOf: targets.page, link: p.link, title: p.title, sentAt, mode: p.mode, on: p.rd && p.rd.on, slug: p.rd ? p.rd.slug : '', kind: (p.rd && p.rd.kind) || 'default' };
    if (p.rd && p.rd.on) progress('寫入 RD');
    // 上次等 Threads 結果時關了頁面（重送全是 dup）：那些 Threads 的 RD 還沒寫，照新的寫
    const prevPending = new Set(job.rdPending || []);
    const forRd = (list) => list.map((r) => (r.dup && r.ok && prevPending.has(r.page) ? { ...r, dup: false } : r));
    const now1 = forRd(results.filter((r) => !waiting.has(r.page)));
    const NONE = { lines: [], failed: null, missing: null };
    const rdOut0 = !polls.length || now1.some((r) => r.ok) ? await rd.write({ results: now1, ...rdArgs }) : NONE;   // 只有等結果的 Threads：等結果出來再寫
    // 發文紀錄試算表：臉書送出成功就寫（RD 位置用剛寫入的格子）
    const logArgs = { pageOf: targets.page, link: p.link, title: p.title, msg: p.msg, sentAt };
    const logLines = await writePostlog(tb, { results: now1, ...logArgs, cells: rdOut0.cells || {} });   // 立即發布的 Threads 等結果出來再寫
    const rdOut = logLines.length ? { ...rdOut0, lines: [...rdOut0.lines, ...logLines] } : rdOut0;
    const timing = { fb: tFb - sentAt, ...(thAll.length ? { th: tTh - tFb } : {}), rd: Date.now() - tTh, total: Date.now() - sentAt };
    const finish = (res, rdx) => {
      const all = [...(job.okBefore || []).filter((o) => !res.some((r) => r.page === o.page)), ...res];
      const okAll = all.length > 0 && tgAll.every((t) => all.some((r) => r.page === t.page && r.ok)) && all.every((r) => r.ok);
      return { status: okAll ? 'ok' : 'fail', results: all, rdLines: [...(job.rdLines || []), ...rdx.lines], rdFailed: mergeRd(job.rdFailed, rdx.failed), rdMissing: rdx.missing, error: '', timing, rdPending: [] };
    };
    const out = finish(results, rdOut);
    if (!polls.length) return out;
    // 背景收尾：等 Threads 結果 → 換掉結果、補寫 RD
    const tail = (async () => {
      progress('Threads 發布中…');
      const fin = await Promise.all(polls.map((x) => x.wait(progress)));
      const res = results.map((r) => fin.find((f) => f.page === r.page) || r);
      // 第一次已寫過（或已知缺文章 ID／SLUG）：第二次的「沒有要寫的」說明不重複顯示
      const fin2 = forRd(fin);
      const rd2 = rdOut.missing || !fin2.some((r) => r.ok && !r.dup) ? NONE : await rd.write({ results: fin2, ...rdArgs });
      const lines = rdOut.lines.length ? rd2.lines.filter((l) => !/^RD：(成功的粉專都沒有設定 RD 區段|先前已送出)/.test(l)) : rd2.lines;
      const log2 = await writePostlog(tb, { results: fin2, ...logArgs, cells: rd2.cells || {} });
      return finish(res, { lines: [...rdOut.lines, ...lines, ...log2], failed: mergeRd(rdOut.failed, rd2.failed), missing: rdOut.missing || rd2.missing });
    })();
    return { ...out, rdPending: [...waiting], tail };   // rdPending 會跟著這則存進 IndexedDB
  }
  queue.setRunner(runJob);

  // ---- Threads：一個帳號送一次（同一份文字／圖片；文章網址、警語、第 2、3 則變成回覆鏈，由後端工作一步一步發）----
  // 回傳 { res（送出當下的結果）, wait?(progress)（立即發布：等後端結果，回最終結果） }
  async function startThreads(t, job) {
    const p = job.payload, page = t.page, res = (o) => ({ page, threads: true, scheduled: t.at !== null, ...(t.at !== null ? { at: t.at } : {}), ...o });
    const fd = new FormData();
    fd.append('account', page.slice(3));
    fd.append('text', p.msg);
    fd.append('sendId', job.sendId);
    if ((p.retry || []).includes(page)) fd.append('retry', '1');
    if (t.at !== null) fd.append('at', String(t.at));
    if (p.link) { fd.append('link', p.link); if (p.lead) fd.append('commentLead', p.lead); }
    if (p.comments.length) fd.append('comments', JSON.stringify(p.comments));
    if (p.warn) fd.append('warn', p.warn);
    for (const f of p.images) fd.append('image', f, f.name);
    fd.append('kind', p.kind);
    let d;
    try { d = await tb.api.call('/fb/threads/post', { method: 'POST', body: fd, timeout: SEND_TIMEOUT }); }
    catch (e) {
      const uns = isUnsure(e);
      return { res: res({ ok: false, unknown: uns, error: (uns ? '沒有收到結果，可能已經發出：' : '') + errText(e) }) };
    }
    if (!d || !d.ok) return { res: res({ ok: false, unknown: !!(d && d.unknown), error: (d && d.error) || '未知原因' }) };
    if (d.dup) return { res: res({ ok: true, dup: true, scheduled: !!d.scheduled, ...(d.at ? { at: d.at } : {}) }) };
    if (t.at !== null) return { res: res({ ok: true, jobId: d.jobId, th: 'queued' }) };
    return { res: res({ ok: true, jobId: d.jobId, th: 'running' }), wait: (progress) => waitThreads(res, d.jobId, progress) };
  }
  // 立即發布：後端背景處理（約 10～60 秒），等結果最多 3 分鐘；逾時就當「背景處理中」
  async function waitThreads(res, jobId, progress) {
    const d = { jobId };
    const until = Date.now() + (Number.isFinite(globalThis.__tbxThreadsWait) ? globalThis.__tbxThreadsWait : 180000);
    const gap = Number.isFinite(globalThis.__tbxThreadsGap) ? globalThis.__tbxThreadsGap : 4000;
    while (Date.now() < until) {
      progress('Threads 發布中…');
      await new Promise((r) => setTimeout(r, gap));
      let st = null;
      try { st = ((await tb.api.call(`/fb/threads/status?ids=${encodeURIComponent(d.jobId)}`, { timeout: 20000 })) || {})[d.jobId]; } catch { /* 下次再問 */ }
      if (!st) continue;
      if (st.status === 'done') return res({ ok: true, jobId: d.jobId, th: 'done', replyErrors: (st.result && st.result.replyErrors) || [], ...(st.result && st.result.permalink ? { permalink: st.result.permalink } : {}) });
      if (st.status === 'failed' || st.status === 'canceled') return res({ ok: false, jobId: d.jobId, error: st.error || '發布失敗' });
    }
    return res({ ok: true, jobId: d.jobId, th: 'running' });
  }
  // RD 沒寫進去：保留前一次的（重送後複製鈕不消失），同一篇文章合併粉專
  function mergeRd(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return { ...b, where: [...new Set([...(a.where || []), ...(b.where || [])])] };
  }

  // 失敗的粉專（沒有結果＝整個請求失敗，全部算失敗）
  const failedTargets = (j) => j.payload.targets.filter((t) => !(j.results || []).some((r) => r.page === t.page && r.ok));
  const bare = (s) => String(s).replace(/粉專?$/, '');

  // ---- 清單「再試一次」：排程時間已過要重新編輯；待確認的先問 ----
  async function retryJob(j) {
    const tg = failedTargets(j);
    if (!tg.length) return '';
    const late = tg.filter((t) => t.at && !check(t.at * 1000).ok);
    if (late.length) return `${late.map((t) => targets.shortOf(t.page)).join('、')}的排程時間已過或太近，請按「重新編輯」改時間`;
    const uns = (j.results || []).filter((r) => r.unknown && tg.some((t) => t.page === r.page)).map((r) => r.page);
    if (uns.length && !(await confirmBox('上次送出結果不明', `${uns.map((id) => targets.shortOf(id)).join('、')} 上次送出時沒有收到臉書的結果，可能已經發出。請先到「已排程／已發佈」確認；確定沒有發出才按「確定」重送。`))) return '';
    await queue.retry(j.id, { payload: { ...j.payload, targets: tg, retry: uns }, okBefore: (j.results || []).filter((r) => r.ok),
      pages: tg.map((t) => targets.shortOf(t.page)) });
    return '';
  }

  // ---- 重新編輯：整則回到送出當下（可再改），已成功的粉專鎖住，沿用同一個 sendId；清單那則保留到送出成功 ----
  let restored = null;
  async function restoreJob(j) {
    if (!j.state) return;
    if (composer.hasContent() && !(await confirmBox('重新編輯這則失敗的發文？', '新增發文裡正在編輯的內容會被取代。', { yes: '重新編輯並取代', no: '返回' }))) return;
    const job = queue.get(j.id);
    if (!job || job.status !== 'fail') return;
    clearAll();
    const okResults = (job.results || []).filter((r) => r.ok);
    try { await composer.load(job.state.composer); }
    catch (e) { clearAll(); $('sendErr').textContent = '重新編輯失敗：' + errText(e); return; }
    if (!(await queue.edit(job.id, true))) { clearAll(); return; }   // 載入途中那則已被再試一次／移除：不要編輯，免得同一則重複送
    comments.load(job.state.comments);
    rd.load(job.state.rd);
    $('noPreview').checked = !!job.state.noPreview; $('npNote').hidden = !$('noPreview').checked;
    targets.load(job.state.targets, okResults.map((r) => r.page));
    sendId = job.sendId; sentLink = job.payload.link; unknown.clear();
    for (const r of job.results || []) if (r.unknown) unknown.add(r.page);
    const failNames = failedTargets(job).map((t) => targets.shortOf(t.page));
    const firstBad = (job.results || []).find((r) => !r.ok);
    const reason = job.error || (firstBad ? (firstBad.unknown ? '結果不明' : firstBad.error === 'fb_bad_time' ? '排程時間不合法' : firstBad.error || '未知原因') : '未知原因');
    restored = { jobId: job.id, okResults, okNames: okResults.map((r) => targets.shortOf(r.page)), failNames, reason };
    idle($('sendBtn'), null);   // 剛送出時的打勾還在：直接收掉，按鈕改「再試一次」
    paintRestore(); updateButton();
    if (onRestored) onRestored();
  }

  function paintRestore() {
    const bar = $('restoreBar');
    if (!restored) { bar.hidden = true; return; }
    const { failNames, okNames, reason } = restored;
    const m = $('restoreMsg'); m.textContent = '';
    const b = document.createElement('b'); b.textContent = `${failNames.map(bare).join('、')}粉專發布失敗`;
    const rest = okNames.length ? `，按送出只重送${failNames.length === 1 ? bare(failNames[0]) : `這 ${failNames.length} 個`}・${okNames.join('、')}已成功` : '，按送出全部重送';
    m.append(b, `（${reason}）${rest}`);
    const late = targets.lateList();
    $('restoreLate').hidden = !late.length;
    $('restoreLate').textContent = late.map((x) => (x.at <= Date.now() ? `${bare(x.short)}的排程時間 ${timeStr(x.at)} 已過，請改時間或改立即發布` : `${bare(x.short)}：${x.msg}`)).join('；');
    bar.hidden = false;
  }
  // 排程時間會隨時間過期：開著時每 30 秒重畫紅框／紅字
  setInterval(() => { if (restored) { targets.repaint(); paintRestore(); } }, 30 * 1000);

  function clearAll() {
    if (restored) queue.edit(restored.jobId, false);   // 不編輯了：清單那則回到失敗（可再重新編輯或再試一次）
    sendId = newSendId(); sentLink = null; unknown.clear(); restored = null; paintRestore();
    composer.reset(); targets.reset(); rd.reset(); comments.reset();
    $('noPreview').checked = false; $('npNote').hidden = true;
    $('results').textContent = ''; $('sendErr').textContent = '';
    document.dispatchEvent(new Event('fbpost:cleared'));   // 手機兩步驟回 ①
  }
  $('clearBtn').addEventListener('click', async () => {
    if (!(await confirmBox('清空這則發文', '網址、圖片、標題、貼文內容、粉專勾選和結果都會清掉。', { danger: true, yes: '清空' }))) return;
    clearAll();
  });

  return { updateButton, clearAll, restoreJob, retryJob };
}
