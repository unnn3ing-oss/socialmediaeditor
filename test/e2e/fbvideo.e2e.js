// 影片發布：以 page.route 模擬後端（分段上傳、送出、狀態），不打真的臉書。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { launch } = require('../helpers/browser.js');
const { API_BASE } = require('../helpers/tool-page.js');

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(__dirname, '..', 'fixtures', 'fbvideo');
const SHOT = process.env.SHOT_DIR;
let srv, browser;
test.before(async () => { srv = await serve(ROOT); browser = await launch(); });
test.after(async () => { await browser.close(); await srv.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const PAGES = [{ id: '111', short: '新聞', order: 1, rd: 'news' }, { id: '222', short: '娛樂', order: 2, rd: 'ent' }];
const CH = 400;   // 替身後端每段 400 bytes（測試影片約 1.2KB → 4 段）
const file = (name, src = 'wide') => ({ name, mimeType: 'video/mp4', buffer: fs.readFileSync(path.join(FIX, src + '.mp4')) });

async function newPage(mode = 'admin', viewport = { width: 1280, height: 900 }, opts = {}) {
  const page = await browser.newPage({ viewport });
  // 加入影片現在要先在瀏覽器內檢查／整理檔頭（非同步），測試等列表長出對應數量再往下，避免搶在加入前操作
  const rawSetInputFiles = page.setInputFiles.bind(page);
  page.setInputFiles = async (selector, files, ...rest) => {
    if (selector !== '#fileIn') return rawSetInputFiles(selector, files, ...rest);
    const before = await page.locator('.vq-item').count();
    await rawSetInputFiles(selector, files, ...rest);
    const want = before + (Array.isArray(files) ? files.length : 1);
    await page.waitForFunction((n) => document.querySelectorAll('.vq-item').length >= n, want, { timeout: 3000 }).catch(() => {});
  };
  const errors = [], api = { start: [], retry: [], chunk: [], publish: [], publishPaths: [], stop: [], drop: [], rundown: [], cover: [], igCover: [], igStart: [], igChunk: [], igRelease: [], igCancel: [] };
  const igJobs = new Map();   // Instagram 替身：ref:page -> 工作
  const ups = new Map();
  let hold = null;   // 設成 Promise 時，分段請求等它（測試上傳中）
  let stopHold = null;   // 設成 Promise 時，停止請求等它（測試停止途中分段剛好傳完）
  let failN = 0;   // 接下來 N 個分段回 502（前端每段會自動重試 2 次，所以 3＝這段真的失敗）
  let failPage = opts.failPage;
  const failedAt = Date.parse('2026-12-05T15:00:36.534Z');
  page.on('pageerror', (e) => errors.push(String(e)));
  const view = (id) => {
    const u = ups.get(id);
    const jobs = Object.entries(u.pages).map(([p, j]) => ({ uploadId: id, page: p, kind: u.kind, name: u.name, size: u.size, state: j.state, uploaded: j.state === 'uploading' ? j.next : u.size, ...(j.needsTime ? { needsTime: true } : {}), videoId: 'V' + p, sent: !!j.sent, at: u.at ?? null, title: u.title || '', error: '', created: Date.now(), failedAt: j.state === 'failed' ? failedAt : null }));
    for (const x of jobs) if (u.pages[x.page].needsTime) x.error = u.pages[x.page].error;
    const up = Object.values(u.pages).filter((j) => j.state === 'uploading');
    const s = up.length ? Math.min(...up.map((j) => j.next)) : null;
    return { next: s === null ? null : u.direct ? { direct: u.direct } : { start: s, end: Math.min(s + CH, u.size) }, jobs };
  };
  const finish = (u) => { for (const [pg, j] of Object.entries(u.pages)) if (j.sent && j.state === 'uploaded') j.state = (u.drafts || []).includes(pg) ? 'draft' : u.at ? 'scheduled' : 'processing'; };
  await page.route(API_BASE + '/**', async (r) => {
    const req = r.request(), url = new URL(req.url()), p = url.pathname;
    const json = (data, status = 200) => r.fulfill({ status, headers: CORS, json: status === 200 ? { ok: true, data } : data });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p === '/auth/status') return mode === 'denied' ? json({ ok: false, code: 'unauthorized', error: '請先登入' }, 401) : json({ company: true, admin: true });
    if (mode === 'company' && p.startsWith('/fb/')) return json({ ok: false, code: 'fb_forbidden', error: '關閉', detail: { reason: '測試中' } }, 403);
    if (p === '/fb/pages') return json(opts.pages || PAGES);
    if (p === '/fb/access') return json({ mode: 'admin' });
    if (p === '/fb/me') return json(opts.me || { admin: true, perms: ['view', 'post', 'edit', 'delete'] });
    if (p === '/fb/presets') return json([{ name: '抽獎', body: '留言抽獎！' }]);
    if (p === '/fb/video/settings') return json({ prefixes: ['1118_'], suffixes: opts.suffixes || ['_v2'], reelsTag: '#焦點新聞影音都在TVBS', tags: ['#國際', '#TVBS新聞'], youtubeSource: opts.youtubeSource, youtubeSources: opts.youtubeSources, ...(opts.taiwanOnly ? { taiwanOnly: true } : {}) });
    if (p === '/fb/video/start') {
      const b = JSON.parse(req.postData()); api.start.push(b);
      if (opts.startHold) await opts.startHold;
      if (!ups.has(b.uploadId)) ups.set(b.uploadId, { size: b.size, kind: b.kind, name: b.name, pages: {} });
      const u = ups.get(b.uploadId);
      for (const pg of b.pages) if (!u.pages[pg] || ['stopped', 'canceled'].includes(u.pages[pg].state)) u.pages[pg] = { state: 'uploading', next: 0 };
      if (opts.direct) u.direct = Math.ceil(b.size / 6);
      return json(view(b.uploadId));
    }
    if (p === '/fb/video/retime') {
      const b = JSON.parse(req.postData()); (api.retime ||= []).push(b);
      Object.assign(ups.get(b.uploadId).pages[b.page], { state: 'scheduled', needsTime: false });
      return json(view(b.uploadId));
    }
    if (p === '/fb/video/retry') {
      const b = JSON.parse(req.postData()); api.retry.push(b);
      const u = ups.get(b.uploadId);
      for (const pg of b.pages) if (['failed', 'stopped'].includes(u.pages[pg]?.state)) Object.assign(u.pages[pg], { state: 'uploading', next: 0 });
      return json(view(b.uploadId));
    }
    if (p.startsWith('/fb/video/direct/')) {
      const id = url.searchParams.get('u'), u = ups.get(id), what = p.split('/').pop();
      if (what === 'part') {
        (api.part ||= []).push([Number(url.searchParams.get('start')), req.postDataBuffer().length]);
        api.busy = (api.busy || 0) + 1; api.peak = Math.max(api.peak || 0, api.busy);
        await new Promise((res) => setTimeout(res, 80));
        api.busy--;
        if (opts.partFail) return json({ ok: false, code: 'fb_error', error: '連線中斷' }, 502);
        return json({ ok: true });
      }
      (api[what] ||= []).push(id);
      if (what === 'abort') u.direct = 0;
      else { for (const j of Object.values(u.pages)) if (j.state === 'uploading') { j.state = 'uploaded'; j.next = u.size; } finish(u); }
      return json(view(id));
    }
    if (p === '/fb/video/chunk') {
      const id = url.searchParams.get('u'), s = Number(url.searchParams.get('start'));
      const len = req.postDataBuffer().length;
      if (url.searchParams.get('sharedIg') === '1') api.sharedIg = true;
      api.chunk.push([id, s, len, url.searchParams.get('keep') === '1']);
      if (hold) await hold;
      if (failN > 0) { failN--; return json({ ok: false, code: 'fb_error', error: '連線中斷' }, 502); }
      const u = ups.get(id);
      if (failPage && u.pages[failPage]?.sent) { u.pages[failPage].state = 'failed'; failPage = ''; }
      for (const j of Object.values(u.pages)) if (j.state === 'uploading' && j.next === s) { j.next = s + len; if (j.next >= u.size) j.state = 'uploaded'; }
      finish(u);
      return json(opts.noMs ? view(id) : { ...view(id), ms: opts.fbMs || { read: 0, fwd: 0 } });
    }
    if (p === '/fb/ig/cover') { const b = req.postDataBuffer(); api.igCover.push([url.searchParams.get('u'), b.length]); return json({ ok: true }); }
    if (p === '/fb/video/cover') { const b = req.postDataBuffer(); api.cover.push([url.searchParams.get('u'), b.length, b[0] === 0xff && b[1] === 0xd8]); return json(view(url.searchParams.get('u'))); }
    if (p === '/fb/video/publish' || (p === '/fb/video/publish/tw' && opts.taiwanOnly)) {
      const b = JSON.parse(req.postData()); api.publish.push(b);
      api.publishPaths.push(p);
      const u = ups.get(b.uploadId); u.at = b.pages.find((x) => x.at)?.at ?? null; u.title = b.title; u.drafts = b.pages.filter((x) => x.draft).map((x) => x.page);
      for (const [pg, j] of Object.entries(u.pages)) if (b.pages.some((x) => x.page === pg) && ['uploading', 'uploaded'].includes(j.state)) j.sent = true;
      finish(u);
      if (opts.tooLate) for (const j of Object.values(u.pages)) if (j.sent && j.state !== 'uploading') Object.assign(j, { state: 'failed', needsTime: true, error: '排程時間已太近或超過範圍，請改時間後發布' });
      return json(view(b.uploadId));
    }
    if (p === '/fb/video/stop' || p === '/fb/video/drop') {
      if (p === '/fb/video/stop' && stopHold) await stopHold;
      const b = JSON.parse(req.postData()); api[p.endsWith('stop') ? 'stop' : 'drop'].push(b);
      const u = ups.get(b.uploadId);
      if (u) for (const [pg, j] of Object.entries(u.pages)) if ((!b.page || b.page === pg) && ['uploading', 'uploaded'].includes(j.state)) j.state = b.page ? 'canceled' : 'stopped';
      return json(u ? view(b.uploadId) : { next: null, jobs: [] });
    }
    if (p === '/fb/video/status') { const id = url.searchParams.get('u'); for (const j of Object.values(ups.get(id).pages)) if (j.state === 'processing') j.state = 'published'; return json(view(id)); }
    if (p === '/fb/video/jobs' && opts.jobs) return json(opts.jobs);
    if (p === '/fb/video/jobs') return json([...ups.keys()].flatMap((id) => view(id).jobs.filter((j) => j.sent)));
    if (p === '/fb/ig/accounts') return opts.ig ? json(opts.ig) : json([]);
    if (opts.threads && p === '/fb/threads/video/accounts') return json(opts.threads);
    if (opts.threads && p === '/fb/threads/video/start') {
      const b = JSON.parse(req.postData()); api.thStart = [...(api.thStart || []), b];
      return json(api.thChunk ? { jobId: 'thv-111-' + 'a'.repeat(12) } : { need: true, chunk: 16 * 1024 * 1024 });
    }
    if (opts.threads && p === '/fb/threads/video/chunk') { api.thChunk = (api.thChunk || 0) + 1; return json({}); }
    if (opts.threads && p === '/fb/threads/video/jobs') return json(opts.threadsJobs || []);
    if (opts.threads && p === '/fb/threads/video/cancel') { api.thCancel = JSON.parse(req.postData()); return json({ canceled: true }); }
    if (p === '/fb/ig/start') {
      const b = JSON.parse(req.postData()); api.igStart.push(b);
      const old = igJobs.get(b.ref + ':' + b.page);
      if (old && old.state === 'uploading') return json({ jobs: [{ ...old, uploaded: old.next }], next: { start: old.next, end: Math.min(old.next + CH, old.size) } });   // 接著傳
      const j = { uploadId: b.ref, page: 'ig:' + b.page, igPage: b.page, kind: 'ig', name: b.name, size: b.size, state: 'uploading', next: 0, at: b.at ?? null, error: '', permalink: '', cover: 'done', created: Date.now(), sent: !b.draft };
      igJobs.set(b.ref + ':' + b.page, j);
      // 影片只傳一次（opts.igUrl）：臉書每段都帶 keep 且已傳完 → 後端用 file_url，不回 next
      const kept = api.chunk.filter((c) => c[0] === b.ref);
      if (opts.igUrl && !b.noUrl && kept.length && kept.every((c) => c[3]) && kept.reduce((m, c) => Math.max(m, c[1] + c[2]), 0) >= b.size) {
        Object.assign(j, { state: 'processing', via: 'url' });
        return json({ jobs: [{ ...j, uploaded: j.size }], next: null });
      }
      return json({ jobs: [{ ...j, uploaded: 0 }], next: { start: 0, end: Math.min(CH, b.size) } });
    }
    if (p === '/fb/ig/chunk') {
      const id = url.searchParams.get('u'), pg = url.searchParams.get('p'), s = Number(url.searchParams.get('start')), len = req.postDataBuffer().length;
      api.igChunk.push([id, pg, s, len]);
      if (opts.igHold) await opts.igHold;
      const bad = (opts.igFail || []).find((x) => x.start === s && !x.used);
      if (bad) { bad.used = true; return json({ ok: false, code: bad.code, error: bad.code === 'busy' ? '伺服器暫時忙碌，請稍後再試。' : '需要登入。' }, bad.code === 'busy' ? 503 : 401); }
      const j = igJobs.get(id + ':' + pg); j.next = s + len;
      if (!j.sent && j.next >= j.size && opts.verifyDraft) {
        await new Promise(resolve => setTimeout(resolve, 1600));
        j.state = 'verifying';
      } else if (j.next >= j.size) j.state = !j.sent ? 'uploaded' : j.at ? 'scheduled' : 'processing';
      return json({ ms: opts.igMs, jobs: [{ ...j, uploaded: j.state === 'uploading' ? j.next : j.size }], next: j.state === 'uploading' ? { start: j.next, end: Math.min(j.next + CH, j.size) } : null });
    }
    if (p === '/fb/ig/draft-status') {
      const b = JSON.parse(req.postData());
      const j = igJobs.get(b.ref + ':' + b.page);
      api.checks = (api.checks || 0) + 1;
      if (api.checks === 6) j.state = opts.verifyDraft;
      return json({ jobs: [{ ...j, uploaded: j.size }], next: null });
    }
    if (p === '/fb/ig/cancel') {
      const b = JSON.parse(req.postData()); api.igCancel.push(b);
      const j = igJobs.get(b.ref + ':' + b.page);
      if (j && !j.sent) j.state = 'canceled';
      return json({ jobs: j ? [j] : [], next: null });
    }
    if (p === '/fb/ig/release') {
      const b = JSON.parse(req.postData()); api.igRelease.push(b);
      const j = igJobs.get(b.ref + ':' + b.page);
      if (!j || j.state !== 'uploaded') return json({ ok: false, code: 'bad_request' }, 400);
      Object.assign(j, { state: 'processing', sent: true, at: b.at });
      return json({ jobs: [{ ...j, uploaded: j.size }], next: null });
    }
    if (p === '/fb/ig/status') { const id = url.searchParams.get('ids'); return json({ jobs: [...igJobs.values()].filter((j) => j.uploadId === id).map((j) => { if (j.state === 'processing') { j.state = 'published'; j.permalink = 'https://www.instagram.com/reel/abc/'; } return { ...j, uploaded: j.size }; }), next: null }); }
    if (opts.igJobs && p === '/fb/ig/jobs') return json(opts.igJobs);
    if (opts.igJobs && /^\/fb\/ig\/(un|re)schedule$/.test(p)) {
      const b = JSON.parse(req.postData()); (api.igEdit ||= []).push([p.split('/').pop(), b]);
      const j = opts.igJobs.find((x) => x.uploadId === b.ref && x.igPage === b.page);
      Object.assign(j, p.endsWith('unschedule') ? { state: 'canceled' } : { at: b.at });
      return json({ jobs: [j], next: null });
    }
    if (p === '/fb/ig/jobs') return json([...igJobs.values()].map((j) => ({ ...j, uploaded: j.size })));
    if (p === '/rundown') {
      const b = JSON.parse(req.postData()); api.rundown.push(b);
      if (opts.rundownShort) return json({ results: [] });
      if (opts.rundownBad) return json({ results: b.entries.map((e) => ({ ok: false, page: e.page, error: '找不到時段' })) });
      return json({ results: b.entries.map((e) => ({ ok: true, page: e.page, time: e.time })) });
    }
    return r.fulfill({ status: 404, headers: CORS, json: { ok: false, code: 'not_found' } });
  });
  if (!opts.noToken) await page.addInitScript(() => { try { localStorage.setItem('tbx.company', JSON.stringify({ token: 't', exp: Math.floor(Date.now() / 1000) + 3600 })); } catch {} });
  if (opts.companyYt) await page.addInitScript(({ content, failTicket, coverFail, cleanupFail, manyVideos }) => {
    const id = 'abcdefghijk';
    const bytes = atob(content);
    const state = { running: false, hostConnected: true, items: [] };
    let outputDir = '/home/test/Downloads';
    window.companyFolderChanges = [];
    window.companyDownloadRequests = 0;
    window.companySources = [];
    window.companyCleanups = [];
    window.addEventListener('message', ({ data: message }) => {
      if (message?.source !== 'tbx-web' || !message.nonce) return;
      let data;
      const payload = message.payload;
      switch (message.op) {
        case 'ytdl.get_status': data = { state: 'running', ready: { companyTransfer: true, outputDir } }; break;
        case 'ytdl.set_output_dir':
          outputDir = payload.path;
          window.companyFolderChanges.push(outputDir);
          data = { outputDir };
          break;
        case 'ytdl.company_list':
          window.companySources.push(payload.url);
          if (manyVideos) {
            (window.companyLimits ||= []).push(payload.limit);
            if (payload.limit > 50) { window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok: false, code: 'bad_limit', error: '影片清單一次最多讀取 50 支' }, '*'); return; }
            data = { items: Array.from({ length: 23 }, (_, n) => ({ id: 'paged' + String(n).padStart(6, '0'), title: '分頁影片 ' + (n + 1), duration: 60 })) };
            break;
          }
          data = { items: [
            { id, title: '公司影片測試', duration: 30, uploaded: Math.floor(Date.now() / 1000) - 5 * 3600, views: 12345 },
            { id: 'bcdefghijkl', title: '只有標題的影片' },
            { id: 'cdefghijklm', title: '另一支影片', duration: 180 },
          ] };
          break;
        case 'ytdl.company_download':
          window.companyDownloadRequests++;
          data = { uid: 1 };
          state.items = [{ uid: 1, status: 'downloading', percent: 40 }];
          state.running = true;
          setTimeout(() => {
            state.items = [{ uid: 1, status: 'done', fileTicket: 'ticket' }];
            state.running = false;
            window.postMessage({ source: 'tbx-ext', tool: 'ytdl', type: 'push', data: { type: 'queue_state', state } }, '*');
          }, 600);
          break;
        case 'ytdl.queue_get': data = { state }; break;
        case 'ytdl.queue_remove':
          window.queueRemoves = (window.queueRemoves || []).concat(payload.uid);
          state.items = state.items.filter((i) => i.uid !== payload.uid);
          data = {};
          break;
        case 'ytdl.company_file_info':
          if (failTicket && window.companyDownloadRequests === 1) {
            window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok: false, code: 'company_file_unavailable', error: '影片讀取期限已結束' }, '*');
            return;
          }
          data = { name: 'Reels_測試.mp4', size: bytes.length };
          break;
        case 'ytdl.ig_prepare':
          window.igPrepares = (window.igPrepares || []).concat(payload.ticket);
          data = window.prepScenario === 'changed' ? { ticket: payload.ticket, changed: true, actions: ['把影片資訊移到檔頭', '移除 edit list'] } : { ticket: payload.ticket, changed: false, actions: [] };
          break;
        case 'ytdl.company_cover':
          if (coverFail) { window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok: false, code: 'cover_not_found', error: '找不到封面圖片' }, '*'); return; }
          data = { data: btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4)) };
          window.companyCovers = (window.companyCovers || []).concat(payload.id);
          break;
        case 'ytdl.company_cleanup':
          window.companyCleanups.push(payload.ticket);
          if (cleanupFail) { window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok: false, code: 'download_changed', error: '下載的檔案已被改動或移走，不自動清除' }, '*'); return; }
          data = { removed: ['Reels_測試.mp4', '公司影.jpg'] };
          break;
        case 'ytdl.company_file_read': data = { data: btoa(bytes.slice(payload.offset, payload.offset + payload.length)) }; break;
        default: return;
      }
      window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok: true, data }, '*');
    });
  }, { content: file('Reels_測試.mp4', 'tall').buffer.toString('base64'), failTicket: Boolean(opts.failTicket), coverFail: Boolean(opts.coverFail), cleanupFail: Boolean(opts.cleanupFail), manyVideos: Boolean(opts.manyVideos) });
  if (opts.nas) await page.addInitScript(({ content }) => {
    const bytes = atob(content);
    const now = Date.now();
    const items = [
      { name: 'Reels_甲「測試」.mp4', size: bytes.length, mtime: now - 60000, ticket: 't1', license: '影音授權：Threads／甲', licenseFile: '備註_Reels_甲_測試.txt', licenseNote: null },
      { name: '乙.mp4', size: bytes.length, mtime: now - 50000, ticket: 't2', license: null, licenseFile: null, licenseNote: null },
      { name: '丙.mp4', size: bytes.length, mtime: now - 40000, ticket: 't3', license: '影音授權：民眾 丙', licenseFile: '備註_丙.txt', licenseNote: null },
      { name: '丁.mp4', size: bytes.length, mtime: now - 30000, ticket: 't4', license: null, licenseFile: null, licenseNote: 'many_notes' },
    ];
    window.nasLists = [];
    window.nasArchives = [];
    window.nasScenario = 'ok';
    window.addEventListener('message', ({ data: message }) => {
      if (message?.source !== 'tbx-web' || !message.nonce) return;
      const reply = (ok, data, extra) => window.postMessage({ source: 'tbx-ext', nonce: message.nonce, ok, ...(ok ? { data } : extra) }, '*');
      const payload = message.payload;
      switch (message.op) {
        case 'ytdl.get_status': return reply(true, { state: 'running', ready: { companyTransfer: true, nasFolder: window.nasScenario !== 'old', nasInfo: true } });
        case 'ytdl.nas_list':
          window.nasLists.push(payload);
          if (window.nasScenario === 'missing') return reply(false, null, { code: 'nas_folder_missing', error: '找不到這一天的資料夾' });
          if (window.nasScenario === 'empty') return reply(true, { folder: 'x', items: [], truncated: false });
          return reply(true, { folder: 'x\\' + payload.month + '\\' + payload.day + payload.period, items, truncated: false });
        case 'ytdl.company_file_info': {
          const item = items.find((entry) => entry.ticket === payload.ticket);
          return item ? reply(true, { name: item.name, size: bytes.length }) : reply(false, null, { code: 'stale_ticket', error: '影片讀取期限已結束' });
        }
        case 'ytdl.company_file_read': return reply(true, { data: btoa(bytes.slice(payload.offset, payload.offset + payload.length)) });
        case 'ytdl.ig_prepare':
          window.igPrepares = (window.igPrepares || []).concat(payload.ticket);
          if (window.nasScenario === 'prep_fail') return reply(false, null, { code: 'prepare_failed', error: '整理影片格式失敗' });
          return reply(true, window.nasScenario === 'prep' ? { ticket: payload.ticket, changed: true, actions: ['把影片資訊移到檔頭', '移除 edit list'] } : { ticket: payload.ticket, changed: false, actions: [] });
        case 'ytdl.nas_info': {
          window.nasInfos = (window.nasInfos || []).concat(payload.ticket);
          if (window.nasScenario === 'no_info') return reply(false, null, { code: 'host_outdated', error: '舊助手' });
          return reply(true, { duration: 95, thumb: btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2)) });
        }
        case 'ytdl.nas_archive': {
          window.nasArchives.push(payload.ticket);
          if (window.nasScenario === 'archive_fail') return reply(false, null, { code: 'nas_dest_exists', error: 'x' });
          return reply(true, { moved: ['a.mp4', '備註_a.txt'], to: '已傳' });
        }
        default:
      }
    });
  }, { content: file('Reels_測試.mp4', 'tall').buffer.toString('base64') });
  await page.goto(srv.url + (opts.shell ? '#fbvideo' : 'tools/fbvideo/index.html'));
  return { page, errors, api, ups, setHold: (pr) => { hold = pr; }, setStopHold: (pr) => { stopHold = pr; }, failChunk: (n = 3) => { failN = n; } };
}
const msg = (page) => page.locator('.ed:not([hidden]) .msg').inputValue();
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

test('沒權限：顯示停用頁與原因', async () => {
  const { page, errors } = await newPage('company');
  await page.waitForSelector('#offReason:not([hidden])');
  assert.match(await page.textContent('#offReason'), /測試中/);
  assert.equal(await page.isVisible('#app'), false);
  assert.deepEqual(errors, []);
  await page.close();
});

const ED = '.ed:not([hidden])';

test('每支影片可獨立開關台灣地區限制，預設關閉；舊後端沒有這個選項', async () => {
  const { page: legacy } = await newPage();
  const { page, api } = await newPage('admin', undefined, { taiwanOnly: true });
  try {
    await legacy.setInputFiles('#fileIn', file('原有影片.mp4'));
    await legacy.waitForSelector(ED);
    assert.equal(await legacy.locator(ED + ' .fb-taiwan-option').isHidden(), true);
    await page.setInputFiles('#fileIn', [file('選台灣.mp4'), file('不限地區.mp4')]);
    await page.locator('.vq-pick').first().click();
    const checkbox = page.getByRole('checkbox', { name: 'Facebook 僅限台灣觀看' });
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
    await pickPage(page, '111');
    await page.locator('.vq-pick').last().click();
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
    await checkbox.uncheck();
    await pickPage(page, '111');
    await page.locator('.vq-pick').first().click();
    assert.equal(await checkbox.isChecked(), true);
    await page.click('#sendBtn');
    assert.ok(await until(() => api.publish.length === 2));
    assert.deepEqual(api.publishPaths, ['/fb/video/publish/tw', '/fb/video/publish']);
  } finally { await Promise.all([legacy.close(), page.close()]); }
});
async function pickPage(page, id, on = true) {
  const cb = page.locator(`${ED} .pg input[data-page="${id}"]`);
  if (on) await cb.check(); else await cb.click();
}
const pageMode = (id) => `${ED} .pg[data-page="${id}"] .pg-open`;
const settings = (id) => `${ED} .pg-settings[data-page="${id}"]`;
async function openPageSettings(page, id) {
  const open = page.locator(pageMode(id));
  if (await open.getAttribute('aria-expanded') !== 'true') await open.click();
  return page.locator(settings(id));
}

test('Reels_ 檔名：去前後綴當標題、自動 hashtag、按鈕與自訂標籤、授權行；上傳一次給兩個粉專；送出與 RD', async () => {
  const { page, errors, api, setHold } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_1118_立法院三讀_v2.mp4'));
  await page.waitForSelector(ED);
  // 右欄順序：發布粉專 → 類型 → 影片標題 → 影片內文 → 標籤 → 授權
  const order = await page.$$eval(ED + ' .ed-body .lbl', (l) => l.map((x) => x.firstChild.textContent.trim()));
  assert.deepEqual(order.slice(0, 6), ['發佈粉專', '類型', '影片標題', '影片內文', '標籤（hashtag）', '授權']);
  assert.equal(await page.locator(ED + ' .up').count(), 0, '上傳狀態不在右欄');
  assert.equal(await page.inputValue(ED + ' .title'), '立法院三讀');
  assert.equal(await msg(page), '\n【立法院三讀】\n#焦點新聞影音都在TVBS');
  assert.equal(await page.getAttribute(ED + ' .kind [data-kind=reel]', 'aria-pressed'), 'true');
  await page.click(ED + ' .tag[data-tag="#國際"]');
  // 自訂標籤：補 #、加到 hashtag 行、多一顆按鈕
  await page.fill(ED + ' .tag-in', '颱風 動態');
  await page.press(ED + ' .tag-in', 'Enter');
  assert.equal(await page.getAttribute(ED + ' .tag[data-tag="#颱風動態"]', 'aria-pressed'), 'true');
  await page.fill(ED + ' .lic', '畫面來源：讀者提供');
  await page.dispatchEvent(ED + ' .lic', 'input');
  assert.equal(await msg(page), '\n【立法院三讀】\n#焦點新聞影音都在TVBS #國際 #颱風動態\n畫面來源：讀者提供');
  const v = await msg(page);
  await page.fill(ED + ' .msg', '小編第一行\n小編第二行' + v);
  await page.click(ED + ' .tag[data-tag="#國際"]');
  assert.equal(await msg(page), '小編第一行\n小編第二行\n【立法院三讀】\n#焦點新聞影音都在TVBS #颱風動態\n畫面來源：讀者提供');
  await page.fill(ED + ' .title', '立法院今三讀');
  assert.match(await msg(page), /\n【立法院今三讀】\n/);
  assert.match(await page.textContent('.vq-item.is-cur .vq-name'), /立法院今三讀/, '左欄標題跟著改');
  // 勾兩個粉專 → 上傳（每段只送一次）：先卡住第一段，兩個粉專都開好工作階段再放行
  let release; setHold(new Promise((r) => { release = r; }));
  await pickPage(page, '111');
  await pickPage(page, '222');
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('now');
  await until(() => new Set(api.start.flatMap((x) => x.pages)).size === 2);
  setHold(null); release();
  assert.match(await page.textContent(pageMode('222')), /草稿/, '橫式、非新聞粉專也預設草稿');
  await (await openPageSettings(page, '222')).locator('.pg-mode').selectOption('now');
  assert.match(await page.textContent(pageMode('111')), /立即/);
  assert.match(await page.textContent(pageMode('222')), /立即/);
  await page.waitForSelector('#stText:has-text("上傳完成")');
  assert.deepEqual([...new Set(api.start.flatMap((s) => s.pages))].sort(), ['111', '222']);
  assert.equal(api.start[0].kind, 'reel');
  const seen = api.chunk.map((c) => c[1] + ':' + c[2]);
  assert.equal(seen.length, new Set(seen).size, '同一段不重送');
  await page.click(ED + ' .cm-add');
  await page.selectOption(ED + ' .cm-row select.preset', '0');
  await page.click(ED + ' .warn-btn');
  await page.click(ED + ' .warn-opt[data-w="▲不良行為，請勿模仿"]');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue(ED + ' .warn-text'), '▲不良行為，請勿模仿');
  await page.click('.rd-switch .track');
  assert.equal(await page.isChecked('#rdOn'), true);
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  const b = api.publish[0];
  assert.equal(b.title, '立法院今三讀');
  assert.equal(b.description, '小編第一行\n小編第二行\n【立法院今三讀】\n#焦點新聞影音都在TVBS #颱風動態\n畫面來源：讀者提供');
  assert.deepEqual(b.pages, [{ page: '111', at: null }, { page: '222', at: null }]);
  assert.deepEqual(b.comments, [{ message: '留言抽獎！', delay: 0 }]);
  assert.equal(b.warn, '▲不良行為，請勿模仿', '警語另外帶，不佔 3 則');
  await until(() => api.rundown.length === 1);
  assert.deepEqual(api.rundown[0].entries.map((e) => [e.page, e.text, e.style]), [['news', 'Reels/立法院今', 'video'], ['ent', 'Reels/立法院今', 'video']]);
  assert.equal(await page.isDisabled(ED + ' .title'), true, '送出後鎖住');
  assert.deepEqual(errors, []);
  await page.close();
});

test('上傳計時：上傳狀態下顯示耗時、平均速度與兩段時間；舊後端沒有 ms 只顯示總時間', async () => {
  for (const noMs of [false, true]) {
    const { page, errors, api } = await newPage('admin', undefined, { noMs });
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('計時.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await page.waitForSelector('#stText:has-text("上傳完成")');
    const tm = page.locator(ED + ' .up-time');
    await tm.waitFor();
    const text = await tm.textContent();
    assert.match(text, new RegExp(`^${noMs ? '' : '一般緩衝．'}上傳耗時 \\d+ 秒．平均 [\\d.]+ [MK]B/秒.*（${api.chunk.length} 段）$`), text);
    assert.equal(/傳到伺服器 \d+ 秒｜轉給臉書 \d+ 秒/.test(text), !noMs, text);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('平行上傳：分段同時傳、全部到齊後通知完成，不走逐段上傳；分段失敗自動改回原本方式', async () => {
  for (const partFail of [false, true]) {
    const { page, errors, api } = await newPage('admin', undefined, { direct: true, partFail });
    await page.waitForSelector('#app:not([hidden])');
    const f = file('直傳.mp4');
    await page.setInputFiles('#fileIn', f);
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await page.waitForSelector('#stText:has-text("上傳完成")', { timeout: 30000 });
    assert.equal(api.start[0].direct, true);
    assert.ok(api.peak >= 2 && api.peak <= 4, '同時傳的段數：' + api.peak);
    if (partFail) {
      assert.equal(api.abort.length, 1);
      assert.ok(api.chunk.length > 0, '改回逐段上傳');
    } else {
      assert.equal(api.done.length, 1);
      assert.equal(api.chunk.length, 0);
      assert.equal(api.part.reduce((n, x) => n + x[1], 0), api.start[0].size);
      assert.match(await page.locator(ED + ' .up-time').textContent(), /^平行上傳．/);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('Threads 寫 RD：排程用排程時間、寫到帳號設定的 RD 區段；只勾 Threads 與同時勾臉書都會寫', async () => {
  for (const withFb of [false, true]) {
    const { page, errors, api } = await newPage('admin', undefined, { threads: [{ id: '111', short: '新聞', username: 'tbx', rd: 'threads' }] });
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('Reels_脆.mp4', 'tall'));
    await page.waitForSelector(ED);
    if (withFb) await pickPage(page, '111');
    await page.locator(ED + ' input[data-th="111"]').check();
    await page.locator(ED + ' .pg-th .pg-open').click();
    await page.locator(ED + ' .th-mode').selectOption('now');
    if (!(await page.locator('#rdOn').isChecked())) await page.locator('#rdOn').check({ force: true });
    await page.locator(ED + ' input.slug').fill('測試SLUG');
    await page.locator(ED + ' textarea.msg').fill('內文');
    await page.locator('#sendBtn').click();
    await page.waitForFunction(() => document.querySelector('.th-state')?.textContent.includes('處理中') || document.querySelector('.th-state')?.textContent.includes('已發布'), null, { timeout: 30000 });
    const th = () => api.rundown.flatMap((b) => b.entries).filter((e) => e.page === 'threads');
    for (let i = 0; i < 100 && (th().length < 1 || (withFb && !api.rundown.some((b) => b.entries.some((e) => e.page === 'news')))); i++) await page.waitForTimeout(100);
    assert.deepEqual(th().map((e) => [e.text, e.style]), [['Reels/測試SLUG', 'video']], withFb ? '同時勾臉書' : '只勾 Threads');
    if (withFb) assert.ok(api.rundown.some((b) => b.entries.some((e) => e.page === 'news')), '臉書的 RD 照寫');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('送出紀錄：Threads 影片有自己的卡片與列；已發布附開啟連結', async () => {
  const t = Date.now();
  const threadsJobs = [{ uploadId: 'f'.repeat(32), page: 'th:111', pageName: '新聞 Threads', kind: 'threads', state: 'published', at: null, name: 'a.mp4', size: 1000, title: '只發脆', created: t, error: '', permalink: 'https://www.threads.com/@tbx/post/abc' }];
  const { page, errors } = await newPage('admin', undefined, { threads: [{ id: '111', short: '新聞' }], threadsJobs });
  await page.waitForSelector('#app:not([hidden])');
  await page.click('#videoTabLog');
  const card = page.locator('#logList .log-card').first();
  await card.waitFor();
  assert.match(await card.textContent(), /只發脆.*Threads 影片/);
  await card.locator('.log-head').click();
  assert.match(await card.locator('tbody').textContent(), /新聞 Threads已發布.*開啟 Threads 貼文/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('補送出：送出後內容鎖住、已送出的反灰，沒送過的可勾選補送；只送新的、RD 只寫新的', async () => {
  const { page, errors, api } = await newPage('admin');
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await page.waitForSelector(ED);
  await pickPage(page, '111');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  if (!(await page.locator('#rdOn').isChecked())) await page.locator('#rdOn').check({ force: true });
  await page.locator(ED + ' textarea.msg').fill('內文');
  await page.locator('#sendBtn').click();
  await page.waitForFunction(() => document.querySelector('.ed:not([hidden])').classList.contains('locked'));
  assert.ok(await page.locator(ED + ' input.title').isDisabled(), '內容鎖住');
  const first = page.locator(ED + ' .pg input[data-page="111"]');
  const second = page.locator(ED + ' .pg input[data-page="222"]');
  assert.ok(await first.isDisabled(), '已送出的不能再勾');
  assert.ok(!(await second.isDisabled()), '沒送過的可以勾');
  await second.check();
  await page.waitForFunction(() => /補送出/.test(document.getElementById('sendBtn').textContent) && !document.getElementById('sendBtn').disabled);
  assert.equal(api.start.length, 1, '勾選時還不傳');
  await page.locator('#sendBtn').click();
  await page.waitForFunction(() => document.querySelector('.ed:not([hidden]) .pg input[data-page="222"]').disabled);
  await page.waitForTimeout(800);
  assert.equal(api.publish.length, 2);
  assert.deepEqual(api.publish[1].pages.map((x) => x.page), ['222']);
  assert.equal(api.publish[1].title, api.publish[0].title);
  assert.equal(api.publish[1].description, api.publish[0].description);
  const written = api.rundown.flatMap((r) => r.entries || []);
  assert.equal(written.length, new Set(written.map((e) => e.page)).size, 'RD 不重複：' + JSON.stringify(written));
  assert.deepEqual(written.map((e) => e.page), ['news', 'ent'], 'RD 各寫一次：' + JSON.stringify(written));
  assert.deepEqual(errors, []);
  await page.close();
});

test('發佈設定：排程的日期、時間欄在同一行', async () => {
  for (const width of [1280, 390]) {
    const { page, errors } = await newPage('admin', { width, height: 800 });
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('橫式.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await page.locator(ED + ' .pg-open').first().click();
    const panel = page.locator(ED + ' .pg-settings:visible');
    await panel.locator('select.pg-mode').selectOption('sched');
    const a = await panel.locator('.pg-dt input.dt-date').boundingBox(), b = await panel.locator('.pg-dt input.dt-time').boundingBox();
    assert.ok(Math.abs(a.y - b.y) < 2 && b.x > a.x, `寬 ${width}：日期 y=${a.y}、時間 y=${b.y}`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('類型判斷；每支各自粉專與排程；套用到全部影片；RD 用各粉專時間', async () => {
  const { page, errors, api } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', [file('直式.mp4', 'tall'), file('橫式.mp4', 'wide'), file('Shorts_短.mp4', 'wide')]);
  await until(async () => (await page.$$eval('.vq-thumb img', (l) => l.length)) === 3);
  assert.deepEqual(await page.$$eval('.vq-meta .badge', (l) => l.map((x) => x.textContent)), ['Reels', '橫式', 'Reels']);
  assert.equal(await msg(page), '\n【短】', 'Shorts_ 不自動加 Reels hashtag');
  assert.equal(api.start.length, 0, '沒選粉專不上傳');
  // 第 3 支：新聞立即、娛樂排程（排程才出時間）
  await pickPage(page, '111');
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('now');
  await pickPage(page, '222');
  const entSettings = await openPageSettings(page, '222');
  const dt = entSettings.locator('.pg-dt');
  assert.equal(await dt.isVisible(), false);
  await entSettings.locator('.pg-mode').selectOption('sched');
  assert.equal(await dt.isVisible(), true);
  assert.match(await page.textContent(pageMode('222')), /排程 \d\d\/\d\d \d\d:\d\d/);
  // 第 1 支不要送；套用到全部影片 → 第 1、2 支也是同樣粉專與時間（第 1 支沒勾，不上傳）
  await page.uncheck('.vq-item >> nth=0 >> input[type=checkbox]');
  await page.click(ED + ' .apply-all');
  await page.click('.vq-item >> nth=1 >> .vq-pick');
  assert.match(await page.textContent(pageMode('111')), /立即/);
  assert.match(await page.textContent(pageMode('222')), /排程/);
  await until(async () => (await page.$$eval('.vq-meta', (l) => l.filter((x) => /已上傳/.test(x.textContent)).length)) === 2);
  assert.deepEqual([...new Set(api.start.map((s) => s.name))].sort(), ['Shorts_短.mp4', '橫式.mp4']);
  assert.equal(await page.textContent('#sendBtn'), '全部送出（2 支）');
  if (SHOT) { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOT, 'fbvideo-desktop.png') }); }
  await page.click('.rd-switch .track');
  assert.equal(await page.isChecked('#rdOn'), true);
  await page.click('#sendBtn');
  await until(() => api.publish.length === 2);
  await page.waitForSelector('#sendBtn.fx-ok .fx-chk');   // 送出成功：按鈕綠色打勾
  if (SHOT) { await page.waitForTimeout(400); await page.locator('#foot').screenshot({ path: path.join(SHOT, 'fx-fbvideo-sent.png') }); }
  assert.match(await page.textContent('#sendBtn'), /已送出 2 支|全部上傳完成/);
  for (const b of api.publish) { assert.equal(b.pages[0].at, null); assert.ok(b.pages[1].at > Date.now() / 1000); }
  await until(() => api.rundown.length === 2);
  const ent = api.rundown[0].entries.find((e) => e.page === 'ent'), news = api.rundown[0].entries.find((e) => e.page === 'news');
  assert.notEqual(ent.time, news.time, 'RD 用各粉專自己的時間');
  assert.deepEqual(errors, []);
  await page.close();
});

test('上傳中：擋移除影片與切類型；關分頁要確認；停止上傳後可重新上傳', async () => {
  const { page, errors, api, setHold } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  let release; setHold(new Promise((r) => { release = r; }));
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  await until(() => api.chunk.length >= 1);
  await page.waitForSelector('#stopBtn:not([hidden])');
  await page.click('.vq-rm');
  assert.match(await page.textContent('#toast'), /等上傳完成才能移除/);
  assert.equal(await page.locator('.vq-item').count(), 1);
  await page.click(ED + ' .kind [data-kind=reel]');
  assert.match(await page.textContent('#toast'), /等上傳完成才能切換類型/);
  const unloadBlocked = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(await unloadBlocked(), true, '上傳中關分頁要先確認');
  await page.click('#stopBtn');
  await page.click('#tbxCfYes');
  await page.waitForSelector('#toast:has-text("已停止")');
  release();
  await page.waitForSelector(ED + ' .up-msg:has-text("已停止上傳")');
  assert.equal(api.stop.length, 1);
  assert.equal(await page.isVisible('#stopBtn'), false);
  assert.equal(await unloadBlocked(), false, '停止後不再攔');
  await page.click(ED + ' .up-restart');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  assert.notEqual(api.start[0].uploadId, api.start[api.start.length - 1].uploadId);
  await page.click(`${ED} .pg input[data-page="111"]`);
  await until(() => api.drop.length === 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('清除列表：空列表停用；已傳與未傳並存只問清已傳；只剩未傳整批清', async () => {
  const { page, errors, api } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  assert.equal(await page.isDisabled('#clearBtn'), true, '沒有影片時停用');
  await page.setInputFiles('#fileIn', file('已傳.mp4'));
  await pickPage(page, '111');
  await page.waitForSelector('.vq-meta:has-text("已上傳")');
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  await page.setInputFiles('#fileIn', file('未傳.mp4'));
  await until(async () => (await page.locator('.vq-item').count()) === 2);
  assert.equal(await page.isDisabled('#clearBtn'), false);
  // 已傳＋未傳：只問清已傳；取消不動
  await page.click('#clearBtn');
  assert.equal(await page.textContent('#tbxCfTitle'), '清除已傳的影片？');
  assert.match(await page.textContent('#tbxCfMsg'), /1 支已傳.*1 支還沒傳/);
  await page.click('#tbxCfNo');
  assert.equal(await page.locator('.vq-item').count(), 2);
  await page.click('#clearBtn');
  await page.click('#tbxCfYes');
  await until(async () => (await page.locator('.vq-item').count()) === 1);
  assert.match(await page.textContent('.vq-name'), /未傳/, '未傳的留著');
  // 只剩未傳：整批清
  await page.click('#clearBtn');
  assert.equal(await page.textContent('#tbxCfTitle'), '清除列表？');
  await page.click('#tbxCfYes');
  await until(async () => (await page.locator('.vq-item').count()) === 0);
  assert.equal(await page.isDisabled('#clearBtn'), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('上傳中可取消誤選的 Facebook 粉專，保留其他粉專的上傳與送出', async () => {
  const { page, api, ups, setHold, errors } = await newPage();
  let release;
  setHold(new Promise((resolve) => { release = resolve; }));
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('橫式.mp4'));
    await pickPage(page, '111');
    await pickPage(page, '222');
    assert.ok(await until(() => api.chunk.length && ups.get(api.chunk[0][0]).pages['222']));
    const canceled = page.locator(`${ED} .pg input[data-page="111"]`);
    await canceled.uncheck();
    assert.equal(await canceled.isChecked(), false);
    assert.equal(await canceled.isDisabled(), true);
    assert.equal(await page.locator(`${ED} .pg input[data-page="222"]`).isEnabled(), true);
    assert.equal(await page.locator('#sendBtn').isDisabled(), true);
    assert.equal(api.chunk.length, 1, '只送出當前這段');
    release();
    assert.ok(await until(() => api.drop.length === 1));
    await page.waitForSelector('#stText:has-text("上傳完成")');
    assert.equal(await canceled.isEnabled(), true);
    const uploadId = api.start[0].uploadId;
    assert.deepEqual(api.drop, [{ uploadId, page: '111' }]);
    assert.deepEqual(Object.values(ups.get(uploadId).pages).map((j) => j.state), ['canceled', 'uploaded']);
    assert.deepEqual(api.stop, []);
    await page.click('#sendBtn');
    assert.ok(await until(() => api.publish.length === 1));
    assert.deepEqual(api.publish[0].pages.map((entry) => entry.page), ['222']);
    assert.deepEqual(errors, []);
  } finally { release(); await page.close(); }
});

async function addYoutubeVideo(page) {
  await page.getByRole('tab', { name: 'YouTube 影片' }).click();
  await page.locator('.yt-card').filter({ hasText: '公司影片測試' }).getByRole('button', { name: '＋ 加入排序' }).click();
  await page.getByRole('tab', { name: '發佈列表' }).click();
  await page.locator('#vqList .vq-pending').waitFor();   // 一按加入排序就先出現在影片排序列（占位，沒有預覽圖）
  await page.waitForSelector('.vq-item:not(.vq-pending)', { timeout: 10000 });   // 下載讀完才換成真的影片列
  await page.locator('.vq-pick').first().click();
}

test('公司影片：YouTube 下載的影片自動帶入封面，確定上傳完成後清掉助手下載的影片與封面（一支一次）', async () => {
  const { page, api, errors } = await newPage('admin', undefined, { companyYt: true, youtubeSource: 'https://www.youtube.com/@company/videos' });
  try {
    await addYoutubeVideo(page);
    assert.equal(await page.locator(`${ED} .cover-img img`).count(), 1, '封面欄已帶入');
    assert.deepEqual(await page.evaluate(() => window.companyCovers), ['abcdefghijk']);
    assert.match(await page.textContent(`${ED} .cover-btn`), /更換封面/);
    await pickPage(page, '111');
    assert.deepEqual(await page.evaluate(() => window.companyCleanups), [], '還沒送出不清');
    await page.waitForSelector('#stText:has-text("上傳完成")');
    assert.deepEqual(await page.evaluate(() => window.companyCleanups), [], '上傳完成但還沒送出，檔案還要用');
    await page.click('#sendBtn');
    assert.ok(await until(async () => (await page.evaluate(() => window.companyCleanups.length)) === 1, 10000));
    assert.equal(api.igStart.length, 0, '沒勾 IG，不碰 IG 預傳');
    assert.deepEqual(await page.evaluate(() => window.companyCleanups), ['ticket']);
    await page.waitForFunction(() => /已清掉助手下載/.test(document.getElementById('toast').textContent));
    assert.ok(await until(() => api.cover.length === 1), '封面照常送到後端');
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await page.evaluate(() => window.companyCleanups.length), 1);
    assert.equal(await page.evaluate(() => window.queueRemoves), undefined, '還在列表上，下載清單不動');
    await page.click('#clearBtn');
    await page.locator('dialog[open] button:has-text("清除列表")').click();
    assert.ok(await until(async () => (await page.evaluate(() => (window.queueRemoves || []).join())) === '1'), '清除列表時下載清單一起移除');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('公司影片：抓不到封面照樣加入影片；清除失敗只提示、不影響發布', async () => {
  const { page, errors } = await newPage('admin', undefined, { companyYt: true, youtubeSource: 'https://www.youtube.com/@company/videos', coverFail: true, cleanupFail: true });
  try {
    await addYoutubeVideo(page);
    assert.equal(await page.locator(`${ED} .cover-img img`).count(), 0);
    assert.match(await page.textContent(`${ED} .cover-btn`), /從影片選封面/);
    await pickPage(page, '111');
    await page.click('#sendBtn');
    await page.waitForFunction(() => /沒有清掉助手下載的檔案/.test(document.getElementById('noticeList').textContent), null, { timeout: 10000 });
    assert.match(await page.textContent('#noticeList'), /不自動清除/);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await page.evaluate(() => window.companyCleanups.length), 1, '失敗不重試');
    await page.click('#clearBtn');
    await page.locator('dialog[open] button:has-text("清除列表")').click();
    await page.waitForFunction(() => !document.querySelector('.vq-item'));
    assert.equal(await page.evaluate(() => window.queueRemoves), undefined, '檔案沒清成：下載清單保留');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('上傳中可取消公司影片的 Instagram 預傳，Facebook 仍可完成', async () => {
  let release;
  const igHold = new Promise((resolve) => { release = resolve; });
  const { page, api, errors } = await newPage('admin', undefined, {
    companyYt: true, youtubeSource: 'https://www.youtube.com/@company/videos', ig: IGA, igHold,
  });
  try {
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    await page.locator('.yt-card').filter({ hasText: '公司影片測試' }).getByRole('button', { name: '＋ 加入排序' }).click();
    await page.getByRole('tab', { name: '發佈列表' }).click();
    await pickPage(page, '111');
    await pickPage(page, 'ig:111');
    assert.ok(await until(() => api.igChunk.length === 1));
    const ig = page.locator(`${ED} .pg input[data-page="ig:111"]`);
    await ig.uncheck();
    assert.equal(await ig.isChecked(), false);
    release();
    assert.ok(await until(() => api.igCancel.length === 1));
    assert.equal(api.igChunk.length, 1);
    assert.deepEqual(api.igCancel[0], { ref: api.igStart[0].ref, page: '111' });
    await page.waitForSelector('#stText:has-text("上傳完成")');
    await page.click('#sendBtn');
    assert.ok(await until(() => api.publish.length === 1));
    assert.deepEqual(api.publish[0].pages.map((entry) => entry.page), ['111']);
    assert.deepEqual(api.igRelease, []);
    assert.deepEqual(errors, []);
  } finally { release(); await page.close(); }
});

test('開啟上傳工作時取消唯一粉專，待工作回應後不送任何分段', async () => {
  let release;
  const startHold = new Promise((resolve) => { release = resolve; });
  const { page, api, errors } = await newPage('admin', undefined, { startHold });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('橫式.mp4'));
    await pickPage(page, '111');
    assert.ok(await until(() => api.start.length === 1));
    const target = page.locator(`${ED} .pg input[data-page="111"]`);
    await target.uncheck();
    assert.equal(await target.isChecked(), false);
    release();
    assert.ok(await until(() => api.drop.length === 1 && target.isEnabled()));
    assert.deepEqual(api.chunk, []);
    assert.deepEqual(api.stop, []);
    assert.deepEqual(errors, []);
  } finally { release(); await page.close(); }
});

test('送出後上傳請求失敗：重新上傳以原工作續傳', async () => {
  const { page, errors, api, setHold, failChunk } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  let release; setHold(new Promise((r) => { release = r; }));
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  await until(() => api.chunk.length >= 1);
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  failChunk(); setHold(null); release();
  await page.waitForSelector(ED + ' .up-restart:not([hidden])', { timeout: 20000 });
  assert.match(await page.textContent(ED + ' .up-msg'), /上傳失敗.*失敗時間.*台灣時間/);
  assert.match(await page.textContent('#stText'), /1 支失敗或停止/);
  assert.match(await page.textContent('.vq-err'), /上傳失敗/);
  await page.click(ED + ' .up-restart');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  assert.equal(api.publish.length, 1);
  assert.ok(api.chunk.every(([id]) => id === api.publish[0].uploadId));
  assert.equal(api.stop.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('還沒送出就上傳中斷：重新上傳沿用原工作、從中斷處接著傳', async () => {
  const { page, errors, api, setHold, failChunk } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  let release; setHold(new Promise((r) => { release = r; }));
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  await until(() => api.chunk.length >= 1);
  failChunk(); setHold(null); release();
  await page.waitForSelector(ED + ' .up-restart:not([hidden])', { timeout: 20000 });
  await page.click(ED + ' .up-restart');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  assert.equal(new Set(api.chunk.map(([id]) => id)).size, 1, '沒有換新的上傳');
  assert.equal(api.start.length, 1);
  assert.equal(api.stop.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

for (const width of [1280, 390, 360]) test(`傳完才發現排程太近：列內改時間就發布，不重傳（${width}px，日期、時間、按鈕同一列）`, async () => {
  const { page, errors, api } = await newPage('admin', { width, height: 900 }, { tooLate: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', file('橫式.mp4'));
    await pickPage(page, '111');
    await page.waitForSelector('#stText:has-text("上傳完成")');
    await page.click('#sendBtn');
    const box = page.locator(ED + ' .up-retime');
    await box.waitFor();
    assert.equal(await page.locator(ED + ' .up-restart').isVisible(), false, '重新上傳沒用，不顯示');
    const d = new Date(Date.now() + 2 * 86400000), ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await box.locator('input').first().fill(ymd);
    await box.locator('input').nth(1).fill('10:30');
    await box.locator('input').nth(1).blur();
    const row = await box.evaluate((el) => [...el.querySelectorAll('input, button')].map((e) => { const r = e.getBoundingClientRect(); return { mid: r.top + r.height / 2, r: r.right, cut: e.scrollWidth - e.clientWidth, max: el.getBoundingClientRect().right }; }));
    assert.ok(row.every((x) => Math.abs(x.mid - row[0].mid) <= 3 && x.r <= x.max + 0.5 && x.cut <= 0), '同一列且不被切：' + JSON.stringify(row));
    if (process.env.SHOT) await box.screenshot({ path: process.env.SHOT.replace('.png', `-${width}.png`) });
    await box.getByRole('button', { name: '改時間發布' }).click();
    await page.waitForSelector(ED + ' .up-list:has-text("已排程")');
    assert.equal(api.retime.length, 1);
    assert.equal(api.retime[0].page, '111');
    assert.equal(api.retime[0].at, Math.floor(new Date(`${ymd}T10:30`).getTime() / 1000));
    assert.equal(await box.count(), 0);
    assert.equal(api.retry.length, 0);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('某粉專上傳失敗：顯示重新上傳，只重傳該粉專', async () => {
  const { page, api, setHold } = await newPage('admin', undefined, { failPage: '222' });
  try {
    let release;
    setHold(new Promise((r) => { release = r; }));
    await page.setInputFiles('#fileIn', file('橫式.mp4'));
    await pickPage(page, '111'); await pickPage(page, '222');
    assert.ok(await until(() => api.start.some((r) => r.pages.includes('222'))));
    await page.click('#sendBtn');
    assert.ok(await until(() => api.publish.length === 1));
    setHold(null); release();
    await page.waitForSelector(ED + ' .up-msg:has-text("1 個粉專上傳失敗")');
    assert.match(await page.textContent(ED + ' .up-list'), /失敗時間 12\/05\s+23:00:36（台灣時間）/);
    await page.locator(ED + ' .up-restart').click();
    await page.waitForSelector('#stText:has-text("上傳完成")');
    assert.deepEqual(api.retry.map((r) => r.pages), [['222']]);
    assert.equal(api.retry[0].uploadId, api.publish[0].uploadId);
    assert.equal(api.publish.length, 1);
  } finally { await page.close(); }
});

test('封面：從影片選一格 → 類型右側與左欄縮圖換成封面；送出前先送封面；恢復臉書自動', async () => {
  const { page, errors, api } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('橫式.mp4', 'wide'));
  await page.waitForSelector('.vq-thumb img');
  assert.match(await page.textContent(ED + ' .cover-img'), /自動/);
  const kindBox = await page.locator(ED + ' .kind').boundingBox(), coverBox = await page.locator(ED + ' .cover').boundingBox();
  assert.ok(Math.abs(kindBox.y + kindBox.height / 2 - (coverBox.y + coverBox.height / 2)) < 4, '封面和類型同一列');
  await page.click(ED + ' .cover-btn');
  await page.waitForSelector('#coverDlg[open]');
  await until(async () => (await page.locator('#coverStrip .strip-btn').count()) === 8);
  await page.click('#coverStrip .strip-btn >> nth=5');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbvideo-cover-dlg.png') });
  await page.click('#coverNext');
  await page.click('#coverUse');
  await page.waitForFunction(() => !document.getElementById('coverDlg').open);
  await page.waitForSelector(ED + ' .cover-img img');
  assert.equal(await page.textContent(ED + ' .cover-btn'), '更換封面');
  if (SHOT) await page.locator(ED + ' .cover').screenshot({ path: path.join(SHOT, 'fbvideo-cover.png') });
  assert.equal(await page.getAttribute('.vq-item.is-cur .vq-thumb img', 'src'), await page.getAttribute(ED + ' .cover-img img', 'src'), '左欄縮圖跟著換');
  // 恢復臉書自動 → 再選一次
  await page.click(ED + ' .cover-btn');
  await page.click('#coverAuto');
  await page.waitForSelector(ED + ' .cover-img span:has-text("自動")');
  await page.click(ED + ' .cover-btn');
  await page.click('#coverUse');
  await page.waitForSelector(ED + ' .cover-img img');
  await pickPage(page, '111');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbvideo-cover-row.png') });
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  assert.equal(api.cover.length, 1);
  assert.equal(api.cover[0][0], api.publish[0].uploadId);
  assert.equal(api.cover[0][2], true, 'JPG');
  await page.locator(ED + ' .cover-btn:disabled').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('手機寬度：上方橫向縮圖列，不超出畫面', async () => {
  const { page, errors } = await newPage('admin', { width: 360, height: 780 });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', [file('Reels_手機.mp4', 'tall'), file('第二支.mp4', 'wide'), file('第三支.mp4', 'wide')]);
  await pickPage(page, '111');
  await page.waitForSelector('#stText:has-text("上傳完成")');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(over <= 0, 'overflow ' + over);
  assert.equal(await page.$eval('#vqList', (u) => getComputedStyle(u).flexDirection), 'row');
  if (SHOT) { await page.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); }); await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOT, 'fbvideo-mobile.png') }); }
  assert.deepEqual(errors, []);
  await page.close();
});

test('發布方式：草稿與多文發佈、RD 寫預留格；Reels 不能多文；RD 開關與正方形封面', async () => {
  const pages = [...PAGES, { id: '333', short: '國際', order: 3, rd: 'intl' }];
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 }, { pages });
  await page.waitForSelector('#app:not([hidden])');
  // RD 開關：看得到軌道，點了會開、顏色變成主色
  const track = page.locator('.rd-switch .track');
  assert.ok(await track.isVisible());
  const off = await track.evaluate((e) => getComputedStyle(e).backgroundColor);
  await track.click();
  assert.equal(await page.isChecked('#rdOn'), true);
  assert.ok(await until(async () => (await track.evaluate((e) => getComputedStyle(e).backgroundColor)) !== off), '開了要變色');
  await page.setInputFiles('#fileIn', [file('橫式.mp4', 'wide')]);
  const ED = '.ed:not([hidden])';
  // 封面框是正方形
  const box = await page.locator(ED + ' .cover-img').boundingBox();
  assert.equal(Math.round(box.width), Math.round(box.height));
  assert.equal(await page.textContent(ED + ' .apply-all'), '發布方式全套用');
  await pickPage(page, '111');
  const news = await openPageSettings(page, '111');
  assert.equal(await news.locator('.pg-mode').inputValue(), 'draft');
  // 多文選項獨立於草稿、立即與排程，且只出現尚未直接上傳到的粉專。
  assert.deepEqual(await news.locator('.pg-cross label').allTextContents(), ['娛樂', '國際']);
  await news.locator('.pg-cross input[value="333"]').check();
  await news.locator('.pg-mode').selectOption('sched');
  assert.equal(await news.locator('.pg-cross input[value="333"]').isChecked(), true);
  await news.locator('.pg-mode').selectOption('now');
  assert.match(await page.textContent(pageMode('111')), /立即・多文 1/);
  // 娛樂：草稿；留言提示
  await pickPage(page, '222');
  const ent = await openPageSettings(page, '222');
  await ent.locator('.pg-mode').selectOption('draft');
  assert.equal(await ent.locator('.pg-cross input[value="333"]').count(), 0, '新聞已選的多文目標不再列為娛樂目的地');
  assert.match(await page.textContent(pageMode('222')), /草稿/);
  assert.match(await page.textContent(ED + ' .cm-note'), /娛樂.*不會留言/);
  if (SHOT) { await page.locator(ED).screenshot({ path: path.join(SHOT, 'fbvideo-modes.png') }); await page.locator('#foot').screenshot({ path: path.join(SHOT, 'fbvideo-foot.png') }); }
  await until(async () => /已上傳/.test(await page.textContent('.vq-meta')));
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  assert.deepEqual(api.publish[0].pages, [{ page: '111', at: null, cross: ['333'] }, { page: '222', at: null, draft: true }]);
  await until(() => api.rundown.length === 1, 10000);
  const es = api.rundown[0].entries.map((e) => [e.page, e.text, e.slot || '', e.kind || '']);
  assert.deepEqual(es, [['news', '純影/橫式', '', ''], ['intl', '純影/橫式', 'cross', 'video'], ['ent', '純影/橫式', 'draft', 'video']]);
  // Reels：多文選項不能用
  await page.setInputFiles('#fileIn', [file('Reels_短.mp4', 'tall')]);
  await pickPage(page, '111');
  assert.equal(await (await openPageSettings(page, '111')).locator('.pg-cross-panel').isVisible(), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('粉專膠囊可各自附加多文：新聞草稿、娛樂排程；勾僅限台灣觀看仍可多文，改走 /publish/tw', async () => {
  const pages = [...PAGES, { id: '333', short: '國際' }, { id: '444', short: '少康' }];
  const { page, api, errors } = await newPage('admin', undefined, { pages, taiwanOnly: true });
  try {
    await page.setInputFiles('#fileIn', file('橫式.mp4', 'wide'));
    await pickPage(page, '111');
    const news = await openPageSettings(page, '111');
    assert.equal(await news.locator('.pg-mode').inputValue(), 'draft');
    await news.locator('.pg-cross input[value="222"]').check();
    await news.locator('.pg-cross input[value="333"]').check();
    await pickPage(page, '222');   // 點到選單外，新聞的設定選單先收起；再展開時選項已排除剛勾的娛樂
    await openPageSettings(page, '111');
    assert.equal(await news.locator('.pg-cross input[value="222"]').count(), 0);
    const ent = await openPageSettings(page, '222');
    await ent.locator('.pg-mode').selectOption('sched');
    await ent.locator('.pg-cross input[value="444"]').check();
    await page.waitForSelector('#stText:has-text("上傳完成")');
    await page.locator(ED + ' .fb-taiwan-only').check();
    assert.equal(await news.locator('.pg-cross input[value="333"]').isDisabled(), false, '勾台灣後多文選項仍可用');
    assert.equal(await news.locator('.pg-cross input[value="333"]').isChecked(), true, '勾台灣不清掉已選的多文');
    await page.click('#sendBtn');
    assert.ok(await until(() => api.publish.length === 1));
    assert.deepEqual(api.publish[0].pages[0], { page: '111', at: null, draft: true, cross: ['333'] });
    const scheduled = api.publish[0].pages[1];
    assert.deepEqual([scheduled.page, scheduled.cross], ['222', ['444']]);
    assert.ok(scheduled.at > Date.now() / 1000 + 600);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('開啟時先顯示骨架、不閃「功能停用」；能用換成內容，不能用才顯示停用（fbvideo）', async () => {
  for (const mode of ['admin', 'denied']) {
    const { page, errors } = await newPage(mode);
    let release; const gate = new Promise((r) => { release = r; });
    await page.route(API_BASE + '/auth/status', async (r) => { await gate; return r.fallback(); });   // 後端慢：先擋住
    await page.goto(srv.url + 'tools/fbvideo/index.html');
    await page.waitForSelector('#bootSk .sk');
    await page.waitForTimeout(300);
    assert.equal(await page.isVisible('#bootSk'), true, '先看到骨架');
    assert.equal(await page.isVisible('#offMain'), false, '不閃停用畫面');
    assert.equal(await page.isVisible('#app'), false);
    if (mode === 'admin' && SHOT) await page.screenshot({ path: path.join(SHOT, 'fbvideo-boot.png') });
    release();
    if (mode === 'admin') await page.waitForSelector('#app:not([hidden])');
    else await page.waitForSelector('#offMain:not([hidden])');
    assert.equal(await page.isVisible('#bootSk'), false, '載完收掉骨架');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('權限：vview 才能開影片發布、vpost 才有送出鈕；只有排程發布 view／post 不行', async () => {
  const none = await newPage('admin', { width: 1280, height: 900 }, { me: { admin: false, perms: ['view', 'post', 'edit', 'delete'] } });
  await none.page.waitForSelector('#offMain:not([hidden])');
  assert.match(await none.page.locator('#offTitle').innerText(), /沒有權限/);
  assert.match(await none.page.locator('#offDesc').innerText(), /影片發布/);
  assert.equal(await none.page.isVisible('#app'), false);
  assert.deepEqual(none.errors, []);
  await none.page.close();
  const view = await newPage('admin', { width: 1280, height: 900 }, { me: { admin: false, perms: ['vview'], name: '甲', group: '檢視' } });
  await view.page.waitForSelector('#app:not([hidden])');
  await view.page.waitForFunction(() => !document.getElementById('whoAmI').hidden);
  assert.equal(await view.page.isHidden('#sendBtn'), true, '沒有 vpost 隱藏送出鈕');
  await view.page.close();
  const post = await newPage('admin', { width: 1280, height: 900 }, { me: { admin: false, perms: ['vview', 'vpost'], name: '乙', group: '發文' } });
  await post.page.waitForSelector('#app:not([hidden])');
  await post.page.waitForFunction(() => !document.getElementById('whoAmI').hidden);
  assert.equal(await post.page.isVisible('#sendBtn'), true);
  await post.page.close();
});

test('排2359：只有直式能選；排到今天 23:59；RD 用送出當下時間、slot q2359、Shorts_ 寫 Shorts/；23:49 之後停用', async () => {
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 });
  await page.waitForSelector('#app:not([hidden])');
  const t0 = new Date(); t0.setHours(10, 5, 0, 0);
  await page.clock.setFixedTime(t0);
  await page.locator('.rd-switch .track').click();
  // 橫式：沒有這個選項
  await page.setInputFiles('#fileIn', [file('橫式.mp4', 'wide')]);
  await pickPage(page, '111');
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('now');
  const opt = settings('111') + ' .pg-mode option[value="q2359"]';
  assert.deepEqual(await page.$eval(opt, (o) => [o.hidden, o.disabled]), [true, true]);
  // 檔名是 Reels_ 但畫面是橫的：看長寬，不能選
  await page.setInputFiles('#fileIn', [file('Reels_橫畫面.mp4', 'wide')]);
  await pickPage(page, '111');
  await until(async () => /橫式畫面|檔名/.test(await page.textContent(ED + ' .kind-why')));
  await until(async () => page.$eval(opt, (o) => o.hidden));
  assert.equal(await page.getAttribute(ED + ' .kind [data-kind=reel]', 'aria-pressed'), 'true', '類型仍照檔名＝Reels');
  assert.deepEqual(await page.$eval(opt, (o) => [o.hidden, o.disabled]), [true, true]);
  await page.locator('.vq-item').nth(1).locator('.vq-x, .vq-del, button:has-text("移除")').first().click();
  // 沒有前綴的直式畫面：可以選
  await page.setInputFiles('#fileIn', [file('直式畫面.mp4', 'tall')]);
  await pickPage(page, '111');
  assert.ok(await until(async () => page.$eval(opt, (o) => !o.hidden && !o.disabled)), '直式畫面可選');
  await page.locator('.vq-item').nth(1).locator('button:has-text("移除")').first().click();
  // 直式（Shorts_）
  await page.setInputFiles('#fileIn', [file('Shorts_短.mp4', 'tall')]);
  await pickPage(page, '111');
  assert.deepEqual(await page.$eval(opt, (o) => [o.hidden, o.disabled, o.textContent]), [false, false, '排2359']);
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('q2359');
  assert.match(await page.textContent(pageMode('111')), /排2359/);
  assert.equal(await page.isVisible(settings('111') + ' .pg-dt'), false, '不用選時間');
  if (SHOT) await page.locator(ED).screenshot({ path: path.join(SHOT, 'fbvideo-q2359.png') });
  // 兩支一起送（橫式＝立即、直式＝排2359）
  await until(async () => page.$$eval('.vq-meta', (l) => l.length === 2 && l.every((x) => /已上傳/.test(x.textContent))), 10000);
  const at = Math.floor(new Date(t0).setHours(23, 59, 0, 0) / 1000);
  await page.click('#sendBtn');
  await until(() => api.publish.length >= 2, 10000);
  const pub = api.publish.find((b) => b.pages.some((x) => x.q2359));
  assert.ok(pub, JSON.stringify(api.publish.map((b) => b.pages)));
  assert.deepEqual(pub.pages, [{ page: '111', at, q2359: true }]);
  await until(() => api.rundown.some((r) => r.entries.some((e) => e.slot === 'q2359')), 10000);
  const e = api.rundown.flatMap((r) => r.entries).find((x) => x.slot === 'q2359');
  assert.deepEqual([e.page, e.text, e.kind, e.time, e.style], ['news', 'Shorts/短', 'reel', '10:05', 'video']);
  // 23:50：停用並標示
  const t1 = new Date(t0); t1.setHours(23, 50, 0, 0);
  await page.clock.setFixedTime(t1);
  await page.setInputFiles('#fileIn', [file('Reels_晚.mp4', 'tall')]);
  await pickPage(page, '111');
  await (await openPageSettings(page, '111')).locator('.pg-mode').focus();
  assert.deepEqual(await page.$eval(opt, (o) => [o.disabled, o.textContent]), [true, '排2359（已過 23:49）']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('預設發佈方式：直式＝排2359（任何粉專、IG、Threads），橫式＝草稿（IG、Threads 排程留空）；23:49 後、IG 超過 23 小時的退路', async () => {
  const { page, errors } = await newPage('admin', { width: 1280, height: 900 }, { ig: IGA, threads: [{ id: '111', short: '新聞', username: 'tbx' }] });
  await page.waitForSelector('#app:not([hidden])');
  const ids = ['111', '222', 'ig:111'];
  const modes = async () => [...await Promise.all(ids.map((id) => page.locator(settings(id) + ' .pg-mode').inputValue())),
    await page.locator(ED + ' .th-mode').inputValue()];
  const at = async (h, m) => { const t = new Date(); t.setHours(h, m, 0, 0); await page.clock.setFixedTime(t); };
  const add = async (name, shape) => {
    await page.setInputFiles('#fileIn', [file(name, shape)]);
    await page.waitForSelector(ED + ' .pg input[data-page="ig:111"]', { state: 'attached' });
    for (const id of ids) await pickPage(page, id);
    await page.locator(ED + ' input[data-th="111"]').check();
  };
  const check = async (name, shape, want) => {
    await add(name, shape);
    await until(async () => (await modes()).join() === want.join(), 5000);
    assert.deepEqual(await modes(), want, name);
    assert.deepEqual(await page.$$eval(ED + ' .pg-dt .dt-time', (l) => l.map((x) => x.value)), ['', '', '', ''], '排程時間留空');
    await page.locator('.vq-item').first().locator('button:has-text("移除")').click();
  };
  const Q = ['q2359', 'q2359', 'q2359', 'q2359'], D = ['draft', 'draft', 'sched', 'sched'];
  await at(10, 5);
  // 沒有前綴的直式：長寬晚讀到也要套用
  for (const name of ['Reels_直.mp4', '沒前綴直式.mp4']) await check(name, 'tall', Q);
  for (const name of ['頻道影片.mp4', 'Reels_橫.mp4']) await check(name, 'wide', D);
  await at(23, 50);
  await check('Reels_晚.mp4', 'tall', D);
  await at(0, 30);
  await check('Reels_凌晨.mp4', 'tall', ['q2359', 'q2359', 'sched', 'sched']);
  assert.deepEqual(errors, []);
  await page.close();
});

test('直式預設排2359 直接送出：非新聞粉專、IG、Threads 都排到今天 23:59；自己選過的不被蓋掉；橫式 IG 沒填時間不能送', async () => {
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 }, { ig: IGA, threads: [{ id: '111', short: '新聞', username: 'tbx' }] });
  await page.waitForSelector('#app:not([hidden])');
  const t0 = new Date(); t0.setHours(10, 5, 0, 0);
  await page.clock.setFixedTime(t0);
  await page.setInputFiles('#fileIn', file('Reels_預設.mp4', 'tall'));
  await page.waitForSelector(ED + ' .pg input[data-page="ig:111"]', { state: 'attached' });
  for (const id of ['111', '222', 'ig:111']) await pickPage(page, id);
  await page.locator(ED + ' input[data-th="111"]').check();
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('now');
  await page.click(ED + ' .kind [data-kind=video]');
  await page.click(ED + ' .kind [data-kind=reel]');
  assert.equal(await page.locator(settings('111') + ' .pg-mode').inputValue(), 'now', '自己選的不變');
  await page.fill(ED + ' .msg', '內文\n【標題】');
  await page.click('#sendBtn');
  const at = Math.floor(new Date(t0).setHours(23, 59, 0, 0) / 1000);
  assert.ok(await until(() => api.publish.length === 1 && api.igStart.length === 1 && (api.thStart || []).length >= 1, 15000));
  assert.deepEqual(api.publish[0].pages, [{ page: '111', at: null }, { page: '222', at, q2359: true }]);
  assert.equal(api.igStart[0].at, at);
  assert.equal(api.thStart[0].at, at);
  await page.setInputFiles('#fileIn', file('橫式.mp4', 'wide'));
  await page.click('.vq-item >> nth=1 >> .vq-pick');
  await pickPage(page, 'ig:111');
  await page.fill(ED + ' .msg', '內文\n【標題】');
  await page.click('#sendBtn');
  assert.ok(await until(async () => /請選排程時間/.test(await page.textContent('#noticeList'))));
  assert.equal(api.igStart.length, 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('不符 IG 規格的影片：IG 仍可勾選並顯示原因，臉書照常送出', async () => {
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 }, { ig: IGA });
  await page.waitForSelector('#app:not([hidden])');
  await page.evaluate(() => Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get: () => 2, configurable: true }));
  await page.setInputFiles('#fileIn', file('Reels_太短.mp4', 'tall'));
  await pickPage(page, '111');
  await until(async () => /2 秒/.test(await page.textContent(ED + ' .pg-ig-hint')));
  const ig = page.locator(ED + ' input[data-page="ig:111"]');
  assert.equal(await ig.isDisabled(), false);
  await ig.check();
  assert.equal(await ig.isChecked(), true);
  await (await openPageSettings(page, 'ig:111')).locator('.pg-mode').selectOption('now');
  assert.match(await page.textContent(ED + ' .pg-ig-hint'), /臉書不受影響.*3 秒到 15 分鐘/);
  await page.waitForSelector('#stText:has-text("上傳完成")', { timeout: 20000 });
  await page.click('#sendBtn');
  assert.ok(await until(() => api.publish.length === 1, 10000), '臉書照常送出');
  assert.deepEqual(errors, []);
  await page.close();
});

test('Threads：勾選後送出會傳暫存影片並排程，可取消；只勾 Threads 不發臉書', async () => {
  const { page, errors, api } = await newPage('admin', { width: 1280, height: 900 }, { threads: [{ id: '111', short: '新聞', username: 'tbx' }] });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_脆.mp4', 'tall'));
  const cb = page.locator(ED + ' input[data-th="111"]');
  assert.equal(await cb.isChecked(), false, '預設不勾');
  await cb.check();
  // 和臉書、IG 同一種膠囊：右半顯示方式，點開是發佈設定
  const open = page.locator(ED + ' .pg-th .pg-open');
  assert.notEqual(await open.textContent(), '立即 ▾', '不預設立即');
  await open.click();
  const panel = page.locator(ED + ' .pg-th .pg-settings');
  assert.match(await panel.locator('h3').textContent(), /新聞 Threads的發佈設定/);
  await panel.locator('.th-mode').selectOption('sched');
  assert.match(await open.textContent(), /^排程 .+ ▴$/);
  await page.locator(ED + ' textarea.msg').click();
  assert.equal(await panel.isVisible(), false, '點外面收起');
  await open.click();
  if (SHOT) await page.screenshot({ path: path.join(SHOT, 'fbvideo-threads.png') });
  await page.click('#sendBtn');
  assert.ok(await until(async () => /已排程/.test(await page.textContent(ED + ' .th-state'))), await page.textContent(ED + ' .th-state'));
  assert.equal(api.thStart.length, 2, '要求上傳後再送一次');
  assert.equal(api.thChunk, 1);
  assert.ok(api.thStart[0].at > 0);
  assert.equal(api.publish.length, 0);
  await page.click(ED + ' .th-state button');
  assert.ok(await until(async () => /已取消/.test(await page.textContent(ED + ' .th-state'))));
  assert.deepEqual(errors, []);
  await page.close();
});

test('上傳：單段失敗一次自動重試成功；按送出有「送出中」與結果提示；底部只有一行總進度', async () => {
  const { page, errors, api, failChunk } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  failChunk(1);
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  await page.waitForSelector('#stText:has-text("上傳完成 1／1 支")', { timeout: 20000 });
  assert.equal(await page.isVisible(ED + ' .up-restart'), false, '重試成功，沒有失敗');
  assert.match(await page.textContent(ED + ' .up-list'), /新聞：/);
  await page.click('#sendBtn');
  await page.waitForSelector('#toast:has-text("已送出 1 支")');
  assert.equal(api.publish.length, 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('超過 90 秒的直式影片：不擋送出，自動改走一般影片上傳；90 秒內直式走 Reels', async () => {
  const { page, errors, api } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_長.mp4', 'tall-long'));
  await pickPage(page, '111');
  await until(() => api.start.length >= 1, 10000);
  assert.equal(api.start[0].kind, 'video', '95 秒走一般影片');
  assert.match(await page.textContent(ED + ' .kind-warn'), /上傳方式：一般影片（超過 90 秒/);
  await page.waitForSelector('#stText:has-text("上傳完成")', { timeout: 20000 });
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1);
  await page.setInputFiles('#fileIn', file('Reels_短.mp4', 'tall'));
  await pickPage(page, '111');
  await until(() => api.start.length >= 2, 10000);
  assert.equal(api.start.at(-1).kind, 'reel');
  assert.match(await page.textContent(ED + ' .kind-warn'), /上傳方式：Reels$/);
  if (SHOT) { await page.waitForSelector('#stText:has-text("已上傳"), #stText:has-text("上傳完成")'); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOT, 'fbvideo-upload-a.png') }); }
  assert.deepEqual(errors, []);
  await page.close();
});

test('粉專膠囊常駐，可用鍵盤選取、收合設定，切換影片保留已選模式', async () => {
  const { page, errors } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', [file('第一支.mp4', 'wide'), file('第二支.mp4', 'wide')]);
  await page.locator(ED + ' .pg-list').waitFor();
  assert.equal(await page.isVisible(ED + ' .pg-tip'), true);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.page), '111', '焦點在第一個粉專');
  await page.keyboard.press('Space');
  assert.equal(await page.isVisible(ED + ' .pg-tip'), false);
  assert.match(await page.textContent(pageMode('111')), /草稿/);
  const news = await openPageSettings(page, '111');
  await news.locator('.pg-mode').selectOption('now');
  await news.locator('.pg-mode').press('Escape');
  assert.equal(await news.isVisible(), false);
  assert.equal(await page.locator(pageMode('111')).evaluate((button) => button === document.activeElement), true);
  await page.click('.vq-item:nth-child(1) .vq-pick');
  assert.equal(await page.isVisible(ED + ' .pg-tip'), true);
  assert.equal(await page.isVisible(ED + ' .pg-list'), true);
  await page.click('.vq-item:nth-child(2) .vq-pick');
  assert.match(await page.textContent(pageMode('111')), /立即/);
  assert.equal(await news.isVisible(), false, '已收合的設定不會自動重新開啟');
  assert.deepEqual(errors, []);
  await page.close();
});

test('封面：上傳 PNG 圖片當封面（按鈕變「換一張圖片」、顯示檔名、送出時送到後端）；格式不對提示', async () => {
  const { page, errors, api } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles(ED + ' .cover-file', { name: 'a.gif', mimeType: 'image/gif', buffer: png });
  await page.waitForSelector('#toast:has-text("封面只收 JPG 或 PNG")');
  await page.setInputFiles(ED + ' .cover-file', { name: '封面.png', mimeType: 'image/png', buffer: png });
  await page.waitForSelector(ED + ' .cover-note:has-text("已上傳 封面.png")');
  assert.equal(await page.textContent(ED + ' .cover-up'), '換一張圖片');
  assert.equal(await page.textContent(ED + ' .cover-btn'), '從影片選封面');
  assert.ok(await page.$(ED + ' .cover-img img'));
  await page.waitForSelector('#stText:has-text("上傳完成")', { timeout: 20000 });
  await page.click('#sendBtn');
  await until(() => api.cover.length === 1 && api.publish.length === 1);
  assert.ok(api.cover.length === 1, '封面送到後端');
  assert.deepEqual(errors, []);
  await page.close();
});

test('停止上傳：停止請求還沒回來時分段剛好傳完，網頁不會卡死、狀態變成已停止', async () => {
  const { page, errors, api, setHold, setStopHold } = await newPage();
  await page.waitForSelector('#app:not([hidden])');
  let releaseChunk; setHold(new Promise((r) => { releaseChunk = r; }));
  let releaseStop; setStopHold(new Promise((r) => { releaseStop = r; }));
  await page.setInputFiles('#fileIn', file('橫式.mp4'));
  await pickPage(page, '111');
  await until(() => api.chunk.length >= 1);
  await page.waitForSelector('#stopBtn:not([hidden])');
  await page.click('#stopBtn');
  await page.click('#tbxCfYes');
  await until(() => api.stop.length === 1);
  setHold(null); releaseChunk();                 // 分段先回來（帶著下一段）
  await new Promise((r) => setTimeout(r, 300));
  // 網頁還能回應（卡死的話這個 evaluate 會逾時）
  const alive = await Promise.race([page.evaluate(() => 1), new Promise((r) => setTimeout(() => r(0), 3000))]);
  assert.equal(alive, 1, '網頁沒有回應');
  const n = api.chunk.length;
  releaseStop();
  await page.waitForSelector(ED + ' .up-msg:has-text("已停止上傳")');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(api.chunk.length, n, '停止後不再送下一段');
  assert.deepEqual(errors, []);
  await page.close();
});

test('送出紀錄：每支影片一張卡片預設收合＋狀態膠囊；點開列粉專／狀態／發布時間／開啟貼文（失敗不附）；刷新維持展開', async () => {
  const createdAt = Date.now(); // 列表按建立時間倒序，固定 A 比 B 新，避免跨毫秒時順序改變。
  const jobs = [
    { uploadId: 'u1', page: '111', kind: 'video', name: 'a.mp4', size: 4, state: 'published', videoId: '9001', sent: true, at: null, title: 'A', error: '', created: createdAt, cross: [{ page: '222', status: 'done', error: '', videoId: '9002' }, { page: '333', status: 'failed', error: '不行' }] },
    { uploadId: 'u1', page: '444', kind: 'video', name: 'a.mp4', size: 4, state: 'failed', videoId: '9003', sent: true, at: null, title: 'A', error: '錯', failedAt: Date.parse('2026-12-05T15:00:36.534Z'), created: createdAt, cross: [] },
    { uploadId: 'u2', page: '111', kind: 'reel', name: 'b.mp4', size: 4, state: 'scheduled', videoId: '9004', sent: true, at: Math.floor(Date.now() / 1000) + 3600, title: 'B', error: '', created: createdAt - 1000, cross: [] }
  ];
  const { page, errors } = await newPage('admin', undefined, { jobs });
  await page.waitForSelector('#app:not([hidden])');
  await page.click('#videoTabLog');
  await page.click('#logReload');
  await page.waitForSelector('#logList .log-card');
  assert.equal(await page.locator('#logList .log-card').count(), 2, '一支影片一張卡片');
  assert.equal(await page.isVisible('#logList .log-open >> nth=0'), false, '預設收合');
  assert.deepEqual(await page.$$eval('#logList .log-card:first-child .log-pill', (p) => p.map((x) => x.textContent)), ['已發布 1', '已多文 1', '失敗 2']);
  if (SHOT) await page.locator('#tab-log').screenshot({ path: SHOT + '/fbvideo-log-closed.png' });
  for (const h of await page.$$('#logList .log-head')) await h.click();
  assert.equal(await page.getAttribute('#logList .log-head >> nth=0', 'aria-expanded'), 'true');
  const rows = await page.$$eval('#logList .log-card:first-child tbody tr', (t) => t.map((r) => [...r.cells].map((c) => c.textContent)));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[1].slice(0, 3), ['娛樂（多文自 新聞）', '已多文', '同原粉專']);
  assert.match(rows[3][1], /失敗時間 12\/05\s+23:00:36（台灣時間）/);
  assert.equal(rows[3][2], '—', '失敗沒有發布時間');
  const links = await page.$$eval('#logList .log-open', (as) => as.map((a) => [a.href, a.target, a.title !== '']));
  if (SHOT) await page.locator('#tab-log').screenshot({ path: SHOT + '/fbvideo-log-open.png' });
  await page.click('#logReload');
  await page.waitForFunction(() => document.querySelectorAll('#logList .log-head[aria-expanded=true]').length === 2);
  assert.deepEqual(links.sort(), [
    ['https://www.facebook.com/9001', '_blank', false],
    ['https://www.facebook.com/9002', '_blank', false],
    ['https://www.facebook.com/9004', '_blank', true]
  ]);
  assert.deepEqual(errors, []);
  await page.close();
});

// ===== Instagram =====
test('送出紀錄：排程中的 IG 可改時間（日期、時間、確認鈕同一列）與取消', async () => {
  const at = Math.floor(Date.now() / 60000) * 60 + 2 * 3600;
  const ref = 'c'.repeat(32);
  const igJobs = [{ uploadId: ref, page: 'ig:111', igPage: '111', kind: 'ig', username: 'tvbs_news', name: 'Reels_夜市.mp4', size: 8 * 1048576, state: 'scheduled', at, error: '', permalink: '', created: Date.now(), sent: true }];
  const { page, errors, api } = await newPage('admin', undefined, { jobs: [], ig: [{ page: '111', igId: '9001', username: 'tvbs_news' }], igJobs });
  await page.waitForSelector('#app:not([hidden])');
  await page.click('#videoTabLog');
  await page.click('#logReload');
  await page.click('#logList .log-head');
  assert.equal(await page.locator('.log-edit-row').isVisible(), false);
  await page.getByRole('button', { name: '改時間', exact: true }).click();
  const tops = await page.$$eval('.log-edit-row input, .log-edit-row .btn', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, '同一列：' + tops);
  if (SHOT) await page.screenshot({ path: SHOT + '/ig-resched-desktop.png' });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOT) await page.screenshot({ path: SHOT + '/ig-resched-mobile.png' });
  await page.setViewportSize(size);
  const next = new Date((at + 1800) * 1000);
  await page.locator('.log-edit .dt-time').fill(String(next.getHours()).padStart(2, '0') + String(next.getMinutes()).padStart(2, '0'));
  await page.locator('.log-edit .dt-date').fill(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`);
  await page.getByRole('button', { name: '確認改時間' }).click();
  await page.waitForSelector('.log-edit-row', { state: 'hidden' });
  assert.deepEqual(api.igEdit[0], ['reschedule', { ref, page: '111', at: at + 1800 }]);
  await page.getByRole('button', { name: '取消排程' }).click();
  await page.locator('dialog[open], [role=alertdialog]').getByRole('button', { name: '取消排程' }).click();
  await page.waitForSelector('#logList .job.s-canceled');
  assert.equal(api.igEdit[1][0], 'unschedule');
  assert.equal(await page.getByRole('button', { name: '改時間', exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

const IGA = [{ page: '111', igId: '9001', username: 'tvbs_news' }, { page: '222', igId: '', username: '', error: '缺少 Instagram 權限' }];
test('Instagram 合併協作：主帳號發布一則，勾選的其他帳號只受邀', async () => {
  const ig = [IGA[0], { page: '222', igId: '9002', username: 'tvbs_ent' }];
  const { page, errors, api } = await newPage('admin', undefined, { ig });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_協作.mp4', 'tall'));
  await page.waitForSelector(ED);
  await pickPage(page, 'ig:111');
  await page.locator(ED + ' .ig-merge').check();
  await page.getByRole('button', { name: '@tvbs_ent' }).click();
  assert.equal(await page.inputValue(ED + ' .ig-collab-input'), '@tvbs_ent');
  await pickPage(page, 'ig:222');
  await page.selectOption(ED + ' .ig-main', 'ig:222');
  assert.equal(await page.locator(ED + ' .pg-ig').first().locator('.pg-mode').isVisible(), false);
  assert.match(await page.textContent(ED + ' .ig-collab-auto'), /@tvbs_news/);
  await page.fill(ED + ' .msg', '小編文\n【協作測試】');
  await page.click('#sendBtn');
  await page.locator('#noticeList .notice-item').filter({ hasText: /主帳號不能邀請自己協作/ }).waitFor();   // 送出失敗的原因留在通知中心（不自動消失）
  assert.equal(api.igStart.length, 0);
  await page.fill(ED + ' .ig-collab-input', '@news.extra, @TVBS_NEWS');
  if (SHOT) await page.locator(ED + ' .pg-editor').screenshot({ path: path.join(SHOT, 'fbvideo-ig-collab.png') });
  await page.click('#sendBtn');
  assert.ok(await until(() => api.igStart.length === 1 && api.igChunk.length >= 3, 8000));
  assert.equal(api.igStart[0].page, '222');
  assert.deepEqual(api.igStart[0].collaborators, ['tvbs_news', 'news.extra']);
  assert.equal(api.publish.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：粉專清單多「新聞 IG」（沒連結 IG 的粉專沒有）；發布方式只有立即／排程；只勾 IG 也能送（不呼叫臉書）', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG_測試.mp4', 'tall'));
  await page.waitForSelector(ED);
  await page.waitForSelector(ED + ' .pg input[data-page="ig:111"]', { state: 'attached' });
  assert.equal(await page.locator(ED + ' .pg input[data-page="ig:222"]').count(), 0);
  assert.equal(await page.locator(ED + ' .pg input[data-page]').count(), 3, '新聞、娛樂、新聞 IG');
  assert.equal((await page.textContent(ED + ' .pg.pg-ig .pg-nm')).trim(), '新聞 IG');
  await pickPage(page, 'ig:111');
  const opts = await page.$$eval(`${ED} .pg-settings[data-page="ig:111"] .pg-mode option`, (options) => options.map((option) => option.value));
  assert.deepEqual(opts, ['now', 'sched', 'q2359']);
  await (await openPageSettings(page, 'ig:111')).locator('.pg-mode').selectOption('now');
  if (SHOT) await page.locator('#app').screenshot({ path: SHOT + '/ig-pages.png' });
  assert.notEqual((await page.textContent('#vqList')).includes('未選粉專'), true, '只勾 IG：左側清單不顯示未選粉專');
  await page.fill(ED + ' .msg', '小編文\n【IG 測試】');
  await page.click('#sendBtn');
  await until(() => api.igStart.length === 1 && api.igChunk.length >= 3, 8000);
  assert.equal(api.publish.length, 0, '只選 IG：不呼叫臉書發布');
  assert.equal(api.start.length, 0, '只選 IG：不開臉書上傳');
  assert.match(api.igStart[0].caption, /【IG 測試】/);
  await until(async () => (await page.textContent(ED + ' .up-list')).includes('已發布'), 15000);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：沒有臉書粉專、統一登入連結的帳號（direct）也有自己的 IG 膠囊，只勾它就能送', async () => {
  const id = '17841424759427268';
  const { page, errors, api } = await newPage('admin', undefined, { ig: [{ page: id, igId: id, username: 'tvbs_wealth', name: 'tvbs_wealth', direct: true }] });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_財經.mp4', 'tall'));
  await page.waitForSelector(ED + ` .pg input[data-page="ig:${id}"]`, { state: 'attached' });
  assert.equal((await page.textContent(ED + ' .pg.pg-ig .pg-nm')).trim(), 'tvbs_wealth IG');
  await pickPage(page, 'ig:' + id);
  await (await openPageSettings(page, 'ig:' + id)).locator('.pg-mode').selectOption('now');
  if (SHOT) await page.locator('#app').screenshot({ path: SHOT + '/ig-direct.png' });
  await page.fill(ED + ' .msg', '小編文\n【財經 IG】');
  await page.click('#sendBtn');
  await until(() => api.igStart.length === 1, 8000);
  assert.equal(api.igStart[0].page, id);
  assert.equal(api.publish.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：只勾 IG 且有選封面 → 封面送到 IG 封面路徑（不打臉書封面，不再出現「找不到」通知）', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG_封面.mp4', 'tall'));
  await page.waitForSelector(ED);
  await page.waitForSelector(ED + ' .pg input[data-page="ig:111"]', { state: 'attached' });
  await pickPage(page, 'ig:111');
  await page.click(ED + ' .cover-btn');
  await page.waitForSelector('#coverDlg[open]');
  await until(async () => (await page.locator('#coverStrip .strip-btn').count()) === 8);
  await page.click('#coverStrip .strip-btn >> nth=3');
  await page.click('#coverNext');
  await page.click('#coverUse');
  await page.waitForFunction(() => !document.getElementById('coverDlg').open);
  await page.fill(ED + ' .msg', '小編文\n【IG 封面】');
  await page.click('#sendBtn');
  await until(() => api.igStart.length === 1, 8000);
  assert.equal(api.cover.length, 0, '只發 IG：不打臉書封面路徑');
  assert.equal(api.igCover.length, 1, '封面存到 IG 封面路徑');
  assert.equal(api.igCover[0][0], api.igStart[0].ref, '和 IG 建容器用同一個 ref（伺服器才讀得到）');
  assert.ok(api.igCover[0][1] > 0);
  assert.doesNotMatch(await page.evaluate(() => document.getElementById('toast')?.textContent || ''), /封面沒有送出/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：影片只傳一次暫停中——臉書分段不帶 keep，IG 由瀏覽器分段', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA, igUrl: true });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG_一次.mp4', 'tall'));
  await page.waitForSelector(ED);
  await pickPage(page, '111');
  await pickPage(page, 'ig:111');
  await page.fill(ED + ' .msg', '小編文\n【IG 一次】\n#tag');
  await until(() => api.start.length >= 1);
  await page.click('#sendBtn');
  await until(() => api.igStart.length === 1, 15000);
  assert.ok(api.chunk.length && api.chunk.every((c) => !c[3]), '暫停中：分段不帶 keep');
  await until(() => api.igChunk.length > 0, 15000);
  assert.deepEqual(errors, []);
  await page.close();
});

for (const late of [false, true]) test('R2 平台分流，晚選 IG=' + late, async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA, fbMs: late ? { fbOnly: true, r2Stream: true, r2: 10 } : { r2: 10 } });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG.mp4', 'tall'));
  await page.waitForSelector(ED);
  if (!late) await pickPage(page, 'ig:111');
  await pickPage(page, '111');
  await until(() => api.chunk.length >= 1);
  if (late) await pickPage(page, 'ig:111');
  else assert.equal(api.sharedIg, true);
  await page.fill(ED + ' .msg', '測試影片');
  await page.click('#sendBtn');
  await until(() => api.igChunk.length > 0, 15000);
  assert.equal(api.igStart[0].ref === api.chunk[0][0], !late);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：勾 IG＋臉書送出 → IG 分段上傳、說明帶內文、結果與開啟 IG 貼文；送出紀錄有 IG 列；全套用跳過 IG 不支援的方式', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA, fbMs: { stream: true, fwd: 1632 }, igMs: { r2Stream: true, r2: 10 } });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG_測試.mp4', 'tall'));
  await page.waitForSelector(ED);
  await pickPage(page, '111');
  await pickPage(page, 'ig:111');
  for (const id of ['111', 'ig:111']) {   // 選完先收起浮層，才點得到下一列
    const mode = (await openPageSettings(page, id)).locator('.pg-mode');
    await mode.selectOption('now'); await mode.press('Escape');
  }
  await page.fill(ED + ' .msg', '小編文\n【IG 測試】\n#tag');
  await until(() => api.start.length >= 1);
  assert.deepEqual(api.start[0].pages, ['111'], 'ig: 不進臉書上傳');
  await until(async () => (await page.evaluate(() => document.querySelector('.ed:not([hidden]) .up-list')?.textContent || '')).includes('上傳完成') || api.chunk.length >= 3);
  await page.click('#sendBtn');
  await until(() => api.igStart.length === 1 && api.igChunk.length >= 3, 8000);
  assert.deepEqual(api.publish[0].pages.map((x) => x.page), ['111']);
  assert.equal(api.igStart[0].page, '111');
  assert.match(api.igStart[0].caption, /【IG 測試】/);
  assert.equal(api.igStart[0].at, null);
  assert.deepEqual(api.igChunk.map((c) => c[2]), api.igChunk.map((c, i) => i * 400), '依序分段（每段 400 bytes）');
  await until(async () => (await page.textContent(ED + ' .up-list')).includes('已發布') && (await page.locator(ED + ' .up-list a.log-open').count()) === 1, 15000);
  const txt = await page.textContent(ED + ' .up-list');
  assert.match(await page.textContent(ED + ' .up-time'), /^FB 串流/);
  assert.match(txt, /【R2 串流】新聞 IG：已發布．耗時 \d+ 秒．[\d.]+ [MK]B\/秒（封面已套用）/, 'IG 列有耗時與速度');
  assert.equal(await page.getAttribute(ED + ' .up-list a.log-open', 'href'), 'https://www.instagram.com/reel/abc/');
  if (SHOT) await page.locator('#app').screenshot({ path: SHOT + '/ig-sent.png' });
  await page.click('#videoTabLog'); await page.click('#logReload');
  await page.waitForSelector('#logList .log-card');
  await page.click('#logList .log-head');
  const rows = await page.$$eval('#logList .log-card tbody tr', (t) => t.map((r) => [...r.cells].map((c) => c.textContent)));
  assert.ok(rows.some((r) => r[0] === '新聞 IG' && /已發布/.test(r[1])), JSON.stringify(rows));
  assert.equal(await page.locator('#logList a.log-open[href^="https://www.instagram.com/"]').count(), 1);
  if (SHOT) await page.locator('#tab-log').screenshot({ path: SHOT + '/ig-log.png' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('Instagram：分段遇到伺服器忙碌自動重試；失敗後「重新上傳 IG」從斷掉的地方接著傳、不重發臉書', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA, fbMs: { fbOnly: true, r2Stream: true, r2: 10 }, igFail: [{ start: 400, code: 'busy' }, { start: 800, code: 'unauthorized' }] });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_IG_重試.mp4', 'tall'));
  await page.waitForSelector(ED);
  await pickPage(page, '111');
  await pickPage(page, 'ig:111');
  for (const id of ['111', 'ig:111']) {   // 選完先收起浮層，才點得到下一列
    const mode = (await openPageSettings(page, id)).locator('.pg-mode');
    await mode.selectOption('now'); await mode.press('Escape');
  }
  await page.fill(ED + ' .msg', '小編文\n【IG 重試】\n#tag');
  await until(async () => (await page.evaluate(() => document.querySelector('.ed:not([hidden]) .up-list')?.textContent || '')).includes('上傳完成') || api.chunk.length >= 3);
  await page.click('#sendBtn');
  await until(async () => (await page.textContent(ED + ' .up-list')).includes('需要登入'), 15000);
  assert.deepEqual(api.igChunk.map((c) => c[2]), [0, 400, 400, 800], 'busy 自動重試；需要登入不重試');
  const retry = page.locator(ED + ' .up-ig-retry');
  await retry.waitFor({ state: 'visible' });
  const pubN = api.publish.length;
  await retry.click();
  await until(async () => (await page.textContent(ED + ' .up-list')).includes('已發布'), 15000);
  assert.equal(api.igStart.length, 2);
  assert.notEqual(api.igStart[0].ref, api.chunk[0][0]);
  assert.equal(api.igStart[1].ref, api.igStart[0].ref);
  assert.equal(api.igChunk.filter((c) => c[2] === 0).length, 1, '接著傳，不從頭');
  assert.equal(api.publish.length, pubN, '不重發臉書');
  assert.ok(await retry.isHidden());
  assert.deepEqual(errors, []);
  await page.close();
});

test('排程時間：日期與時間兩欄；時間打 4 碼自動補冒號、↑↓ 10 分、不合法標紅且不能送出', async () => {
  const { page, errors } = await newPage();
  try {
    await page.setInputFiles('#fileIn', file('橫式.mp4', 'wide'));
    await pickPage(page, '111');
    const s = await openPageSettings(page, '111');
    await s.locator('.pg-mode').selectOption('sched');
    const date = s.locator('.pg-dt .dt-date'), time = s.locator('.pg-dt .dt-time');
    assert.equal(await s.locator('.pg-dt input[type=datetime-local]').count(), 0, '不再用 datetime-local');
    assert.match(await date.inputValue(), /^\d{4}-\d{2}-\d{2}$/, '預設日期');
    assert.match(await time.inputValue(), /^\d{2}:\d{2}$/, '預設時間');
    await date.fill('20271210');
    assert.equal(await date.inputValue(), '2027-12-10', '日期打 8 碼自動補成 YYYY-MM-DD');
    await date.fill('2027/1/5'); await date.blur();
    assert.equal(await date.inputValue(), '2027-01-05', '離開欄位統一成 YYYY-MM-DD');
    await date.fill('2027-02-30'); await date.blur();
    assert.equal(await date.getAttribute('aria-invalid'), '', '不存在的日子標紅');
    await date.fill('2027-03-05'); await date.blur();
    assert.equal(await date.getAttribute('aria-invalid'), null);
    assert.equal(await s.locator('.pg-dt button, .pg-dt input[type=date]').count(), 0, '沒有日曆按鈕');
    await date.press('ArrowUp');
    assert.equal(await date.inputValue(), '2027-03-06', '↑ 日期加 1 天');
    await date.fill('2027-03-01'); await date.press('ArrowDown');
    assert.equal(await date.inputValue(), '2027-02-28', '↓ 減 1 天，跨月');
    await time.fill('2130');
    assert.equal(await time.inputValue(), '21:30', '4 碼自動補冒號');
    if (SHOT) { await s.screenshot({ path: path.join(SHOT, 'fbvideo-sched-pair.png') }); }
    await time.press('ArrowUp');
    assert.equal(await time.inputValue(), '21:40');
    await time.press('ArrowDown'); await time.press('ArrowDown');
    assert.equal(await time.inputValue(), '21:20');
    await time.fill('930'); await time.blur();
    assert.equal(await time.inputValue(), '09:30', '離開欄位補零');
    await time.fill('2575'); await time.blur();
    assert.equal(await time.getAttribute('aria-invalid'), '');
    await page.waitForSelector('#stText:has-text("上傳完成")');
    await page.fill(ED + ' .msg', '內文\n【標題】');
    await page.click('#sendBtn');
    assert.match(await page.textContent('#noticeList'), /請選排程時間/);
  } finally { await page.close(); }
  assert.deepEqual(errors, []);
});

test('Instagram：全套用只帶立即／排程（草稿跳過）；排程超過 23 小時擋', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', [file('a.mp4', 'tall'), file('b.mp4', 'wide')]);
  await page.waitForSelector(ED);
  await pickPage(page, '111');
  await pickPage(page, 'ig:111');
  await (await openPageSettings(page, '111')).locator('.pg-mode').selectOption('draft');
  await page.locator(settings('111') + ' .pg-mode').press('Escape');
  await (await openPageSettings(page, 'ig:111')).locator('.pg-mode').selectOption('now');
  await page.locator(settings('ig:111') + ' .pg-mode').press('Escape');
  await page.click(ED + ' .apply-all');
  await page.click('.vq-item >> nth=1');
  const on = await page.$$eval(`${ED} .pg input[data-page]`, (c) => c.filter((x) => x.checked).map((x) => x.dataset.page));
  assert.deepEqual(on, ['111', 'ig:111'], '兩個都帶到第 2 支；IG 為立即');
  const ig = await openPageSettings(page, 'ig:111');
  assert.equal(await ig.locator('.pg-mode').inputValue(), 'now');
  // 排程超過 23 小時
  await ig.locator('.pg-mode').selectOption('sched');
  const far = new Date(Date.now() + 30 * 3600 * 1000); const pad = (n) => String(n).padStart(2, '0');
  await ig.locator('.pg-dt .dt-date').fill(`${far.getFullYear()}-${pad(far.getMonth() + 1)}-${pad(far.getDate())}`);
  await ig.locator('.pg-dt .dt-time').fill(`${pad(far.getHours())}${pad(far.getMinutes())}`);   // 打 4 碼
  await page.fill(ED + ' .msg', '內文\n【標題】');
  await page.click('#sendBtn');
  await until(async () => (await page.textContent('#toast')).includes('23 小時'));
  assert.equal(api.publish.length, 0);
  assert.equal(api.igStart.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('公司影片：窄版切換頻道、鍵盤加入排序，下載完成後在發佈列表勾選平台才上傳', async () => {
  const news = 'https://www.youtube.com/@company/videos';
  const sports = 'https://www.youtube.com/@sports/videos';
  const { page, api, errors } = await newPage('admin', { width: 390, height: 844 }, {
    ig: IGA, companyYt: true, shell: true, youtubeSources: [
      { name: '公司新聞', url: news, enabled: true },
      { name: '公司體育', url: sports, enabled: true },
      { name: '已停用', url: 'https://www.youtube.com/@disabled/videos', enabled: false },
    ],
  });
  try {
    const tool = page.frameLocator('[data-tool="fbvideo"] iframe');
    const youtubeTab = tool.getByRole('tab', { name: 'YouTube 影片' });
    const publishTab = tool.getByRole('tab', { name: '發佈列表' });
    const catalog = tool.locator('#tab-youtube');
    assert.equal(await catalog.isHidden(), true);
    await youtubeTab.press('Enter');
    const card = catalog.locator('.yt-card').filter({ hasText: '公司影片測試' });
    await card.waitFor();
    assert.equal(await card.locator('img').getAttribute('src'), 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');
    assert.equal(await card.getByRole('link', { name: 'YT 預覽' }).getAttribute('href'), 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.deepEqual(await catalog.locator('select option').allTextContents(), ['公司新聞', '公司體育']);
    await catalog.getByLabel('公司頻道').selectOption(sports);
    await card.waitFor();
    assert.deepEqual(await catalog.evaluate(() => window.companySources), [news, sports]);
    assert.equal(await catalog.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (SHOT) await catalog.screenshot({ path: SHOT + '/company-youtube-mobile.png' });
    await publishTab.click();
    const folder = tool.locator('#companyYtFolder');
    await folder.locator('summary').click();
    assert.ok(await until(async () => (await folder.getByLabel('下載資料夾路徑').inputValue()) === '/home/test/Downloads'));
    assert.equal(await folder.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await youtubeTab.click();
    await card.getByRole('button', { name: '＋ 加入排序' }).press('Enter');
    await publishTab.click();
    await tool.locator('#vqList .vq-pending').getByText('公司影片測試', { exact: true }).waitFor();   // 下載中的影片直接顯示在上方影片排序列
    assert.equal(await folder.getByRole('button', { name: '儲存' }).isDisabled(), true);
    await page.evaluate(() => window.tbxShell.focusTool('resize'));
    await page.locator('[data-tool="resize"] iframe').waitFor();
    await page.evaluate(() => window.tbxShell.focusTool('fbvideo'));
    const editor = tool.locator(ED);
    await editor.waitFor();
    assert.match(await editor.locator('.msg').inputValue(), /公司影片測試/);
    assert.equal(api.start.length, 0);
    assert.equal(api.igStart.length, 0);
    assert.equal(await catalog.evaluate(() => window.companyDownloadRequests), 1);

    await editor.locator('input[data-page="111"]').check();
    await editor.locator('input[data-page="ig:111"]').check();
    assert.ok(await until(() => {
      const allBytes = (chunks, size) => chunks.reduce((sum, chunk) => sum + chunk.at(-1), 0) === size;
      return allBytes(api.igChunk, api.igStart[0]?.size) && api.chunk.reduce((sum, chunk) => sum + chunk[2], 0) === api.start[0]?.size;
    }, 10000));
    assert.deepEqual(api.start[0].pages, ['111']);
    assert.deepEqual(api.igStart.map((job) => [job.page, job.draft]), [['111', true]]);
    assert.equal(api.publish.length, 0);
    assert.equal(api.igRelease.length, 0);
    for (const [id, mode] of [['111', 'draft'], ['ig:111', 'now']]) {   // 直式預設排2359；這裡改成固定的方式，結果不受執行時間影響
      await editor.locator(`.pg[data-page="${id}"] .pg-open`).click();
      const select = editor.locator(`.pg-settings[data-page="${id}"] .pg-mode`);
      await select.selectOption(mode); await select.press('Escape');
    }
    await tool.getByRole('button', { name: '全部送出' }).click();
    const okRel = await until(() => api.igRelease.length === 1 && api.publish.length === 1, 12000); if (!okRel) console.log('DBG', api.igRelease.length, api.publish.length, JSON.stringify(api.igStart.map((j) => j.page)), await page.evaluate(() => window.companyCleanups));
    assert.ok(okRel);
    assert.equal(api.publish[0].pages[0].draft, true);
    assert.equal(api.igStart.length, 1, '沿用已上傳的 Instagram 容器');
    assert.deepEqual(api.igCover, [[api.igStart[0].ref, api.igCover[0]?.[1]]], 'YouTube 封面在預傳前就存給 IG 預傳容器');
    assert.ok(api.igCover[0][1] > 0);
    assert.deepEqual(api.igRelease[0], { ref: api.igStart[0].ref, page: '111', at: null });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('公司影片：桌面五欄，發佈列表重試下載交接，再單獨重試失敗的 Instagram 上傳', async () => {
  const youtubeSource = 'https://www.youtube.com/@company/videos';
  const { page, api, errors } = await newPage('admin', { width: 1280, height: 900 }, {
    ig: IGA, companyYt: true, youtubeSource, failTicket: true, igFail: [{ start: 0, code: 'unauthorized' }], suffixes: ['_v2', ' 測試'],
  });
  try {
    const catalog = page.locator('#tab-youtube');
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    const card = catalog.locator('.yt-card').filter({ hasText: '公司影片' });
    await card.waitFor();
    assert.equal(await card.locator('.yt-title').textContent(), '公司影片', '卡片片名依管理頁後綴去尾巴');
    assert.deepEqual(await catalog.evaluate(() => window.companySources), [youtubeSource]);
    assert.equal(await catalog.locator('.yt-card').count(), 3);
    assert.equal(await catalog.locator('.yt-catalog').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length), 5);
    assert.equal(await catalog.locator('.yt-card').filter({ hasText: '只有標題的影片' }).locator('.yt-duration').count(), 0);
    if (SHOT) await catalog.screenshot({ path: SHOT + '/company-youtube-desktop.png' });
    await card.getByRole('button', { name: '＋ 加入排序' }).click();
    await page.getByRole('tab', { name: '發佈列表' }).click();
    const list = page.locator('#vqList');
    assert.equal(await list.locator('.vq-pending').count(), 1, '下載中的影片出現在影片排序列，不是另外的進度區');
    await list.getByText('下載完成，但助手無法讀取檔案。', { exact: false }).waitFor();
    const folder = page.locator('#companyYtFolder');
    await folder.locator('summary').click();
    const output = folder.getByLabel('下載資料夾路徑');
    assert.ok(await until(async () => (await output.inputValue()) === '/home/test/Downloads'));
    await output.fill('  /home/test/公司影片  ');
    await folder.getByRole('button', { name: '儲存' }).click();
    await folder.getByText('下載資料夾已更新。').waitFor();
    assert.equal(await output.inputValue(), '/home/test/公司影片');
    assert.deepEqual(await page.evaluate(() => window.companyFolderChanges), ['/home/test/公司影片']);
    await list.getByRole('button', { name: '重試' }).click();
    const editor = page.locator(ED);
    await editor.waitFor();
    assert.equal(await page.evaluate(() => window.companyDownloadRequests), 2);
    assert.equal(await editor.locator('.title').inputValue(), '公司影片', '發佈列表標題也去掉後綴');
    await editor.locator('input[data-page="111"]').check();
    await editor.locator('input[data-page="ig:111"]').check();

    const igRetry = page.getByRole('button', { name: '重新上傳 IG' });
    await igRetry.waitFor();
    assert.ok(await until(() => [...api.chunk].reduce((sum, chunk) => sum + chunk[2], 0) === api.start[0]?.size));
    const fbChunks = api.chunk.length;
    await igRetry.click();
    assert.ok(await until(() => api.igStart.length === 2 && api.igChunk.length >= 2));
    assert.equal(api.igStart[0].ref, api.igStart[1].ref);
    assert.equal(api.start.length, 1);
    assert.equal(api.chunk.length, fbChunks);
    assert.equal(api.igRelease.length, 0);
    assert.equal(api.publish.length, 0);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('橫式內文：【標題】／小編文／hashtag；切 Reels 小編文搬到標題上方；Facebook 與 Instagram 各一列', async () => {
  const { page, errors, api } = await newPage('admin', undefined, { ig: IGA });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('立法院三讀.mp4', 'wide'));
  await page.waitForSelector(ED);
  await until(async () => (await page.getAttribute(ED + ' .kind [data-kind=video]', 'aria-pressed')) === 'true');
  assert.equal(await msg(page), '【立法院三讀】\n');
  await page.click(ED + ' .tag[data-tag="#國際"]');
  assert.equal(await msg(page), '【立法院三讀】\n\n#國際');
  await page.fill(ED + ' .msg', '【立法院三讀】\n小編文\n#國際');
  await page.click(ED + ' .tag[data-tag="#TVBS新聞"]');
  await page.fill(ED + ' .lic', '畫面：A台');
  await page.dispatchEvent(ED + ' .lic', 'input');
  assert.equal(await msg(page), '【立法院三讀】\n小編文\n#國際 #TVBS新聞\n畫面：A台');
  // Facebook 與 Instagram 分兩列
  const rows = await page.$$eval(ED + ' .pg-row:not([hidden])', (l) => l.map((r) => [r.querySelector('.pg-row-lbl').textContent, [...r.querySelectorAll('.pg-nm')].map((x) => x.textContent.trim())]));
  assert.deepEqual(rows, [['Facebook', ['新聞', '娛樂']], ['Instagram', ['新聞 IG']]]);
  const [fbY, igY] = await page.$$eval(ED + ' .pg-row', (l) => l.map((r) => r.getBoundingClientRect().top));
  assert.ok(igY > fbY, 'IG 在 Facebook 下一列');
  if (SHOT) await page.locator(ED).screenshot({ path: SHOT + '/fbvideo-rows-video.png' });
  // 切 Reels：小編文搬到標題上方
  await page.click(ED + ' .kind [data-kind=reel]');
  assert.equal(await msg(page), '小編文\n【立法院三讀】\n#國際 #TVBS新聞\n畫面：A台');
  await page.click(ED + ' .kind [data-kind=video]');
  assert.equal(await msg(page), '【立法院三讀】\n小編文\n#國際 #TVBS新聞\n畫面：A台');
  // 沒寫小編文：送出不留空行
  await page.fill(ED + ' .msg', '【立法院三讀】\n\n#國際');
  await pickPage(page, '111');
  await until(async () => /已上傳/.test(await page.textContent('.vq-meta')), 10000);
  await page.click('#sendBtn');
  await until(() => api.publish.length === 1, 10000);
  assert.equal(api.publish[0].description, '【立法院三讀】\n#國際');
  assert.deepEqual(errors, []);
  await page.close();
});

test('公司影片：讀 100 支分頁顯示；舊助手退回 50 支，窄版為橫式卡片', async () => {
  const { page, errors } = await newPage('admin', undefined, { companyYt: true, manyVideos: true, youtubeSource: 'https://www.youtube.com/@company/videos' });
  try {
    await page.setViewportSize({ width: 430, height: 800 });
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    await page.getByText('第 1 / 3 頁').waitFor();
    assert.deepEqual(await page.evaluate(() => window.companyLimits), [100, 50]);
    assert.equal(await page.locator('.yt-card:visible').count(), 10);
    assert.equal(await page.getByRole('button', { name: '‹ 上一頁' }).isDisabled(), true);
    const media = await page.locator('.yt-media').first().boundingBox();
    assert.ok(media.width < 160, '窄版縮圖在左側');
    await page.getByRole('button', { name: '下一頁 ›' }).click();
    await page.getByRole('button', { name: '下一頁 ›' }).click();
    assert.equal(await page.locator('.yt-card:visible').count(), 3);
    assert.equal(await page.getByRole('button', { name: '下一頁 ›' }).isDisabled(), true);
    await page.click('#videoTabShorts');
    await page.getByText('第 1 / 3 頁').waitFor();
    assert.equal(await page.evaluate(() => window.companySources.at(-1)), 'https://www.youtube.com/@company/shorts');
    await page.click('#videoTabYoutube');
    await page.getByText('第 3 / 3 頁').waitFor();
    assert.equal(await page.locator('.yt-card:visible').count(), 3);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('公司影片：沒有啟用來源時顯示設定指引，仍可返回發佈列表', async () => {
  const { page, errors } = await newPage('admin', undefined, { companyYt: true, youtubeSources: [] });
  try {
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    await page.getByText('尚未設定公司頻道。', { exact: false }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.companySources), []);
    await page.getByRole('tab', { name: '發佈列表' }).click();
    // 網新影在 YouTube 影片與發佈列表之間；送出紀錄是最後一個分頁
    assert.deepEqual(await page.getByRole('tab').allTextContents(), ['YouTube 影片', 'Shorts', '網新影', '發佈列表', '送出紀錄']);
    await page.getByRole('tab', { name: '送出紀錄' }).click();
    assert.equal(await page.getByRole('tab', { name: '送出紀錄' }).getAttribute('aria-selected'), 'true');
    assert.equal(await page.isVisible('#tab-log'), true);
    assert.equal(await page.isVisible('#tab-new'), false);
    assert.equal(await page.isVisible('#foot'), false);
    await page.getByRole('tab', { name: '發佈列表' }).click();
    await page.getByRole('button', { name: '＋ 加影片' }).waitFor();
    assert.equal(await page.isVisible('#tab-log'), false);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

const NAS_ROOT = '\\\\nas\\共用';
const nasOpen = async (page) => { await page.click('#videoTabNas'); };   // NAS 資料夾是獨立分頁（YouTube 與發佈列表之間）

test('從 NAS 載入：未設定根目錄先引導，套用後讀資料夾，每支影片各自帶自己的授權', async () => {
  const { page, errors } = await newPage('admin', undefined, { nas: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await nasOpen(page);
    assert.match(await page.textContent('#nasBody'), /尚未設定 NAS 根目錄/);
    assert.equal(await page.evaluate(() => window.nasLists.length), 0);
    await page.click('#nasBody .btn');
    assert.equal(await page.locator('#nasSet').getAttribute('open') !== null, true);
    await page.fill('#nasRoot', '共用資料夾');
    await page.click('#nasApply');
    assert.match(await page.textContent('#nasRootNote'), /完整路徑/);
    await page.fill('#nasRoot', NAS_ROOT);
    await page.click('#nasApply');
    assert.match(await page.textContent('#nasRootNote'), /已套用/);
    assert.equal(await page.evaluate(() => localStorage.getItem('tbx.fbvideo.nasRoot')), NAS_ROOT);

    await page.waitForSelector('#nasBody .nas-item');   // 套用後自動重讀
    const today = await page.evaluate(() => { const d = new Date(); return { month: d.getMonth() + 1, day: d.getDate(), noon: d.getHours() < 16 }; });
    const first = await page.evaluate(() => window.nasLists.at(-1));
    assert.deepEqual(first, { root: NAS_ROOT, month: today.month, day: today.day, period: today.noon ? '午間' : '晚間' });

    await page.click('#nasPer [data-per="晚間"]');
    await until(async () => (await page.evaluate(() => window.nasLists.at(-1).period)) === '晚間');
    assert.match(await page.textContent('#nasPath'), new RegExp(`${String(today.month).padStart(2, '0')}${String(today.day).padStart(2, '0')}晚間\\\\網新自製純影\\\\TO社群$`));
    await page.waitForSelector('#nasBody .nas-item');
    const rows = await page.locator('.nas-item').count();
    assert.equal(rows, 4);
    assert.match(await page.locator('.nas-item').nth(0).textContent(), /偵測到授權文件/);
    assert.doesNotMatch(await page.locator('.nas-item').nth(0).textContent(), /影音授權/, '清單不列授權內容');
    assert.equal(await page.locator('.nas-item .chip.ok').nth(0).getAttribute('title'), '影音授權：Threads／甲');
    // 長檔名撐不寬卡片，「加入列表」留在卡片內
    await page.locator('.nas-name').nth(0).evaluate((n) => { n.textContent = 'x'.repeat(400); });
    assert.ok(await page.evaluate(() => document.querySelector('#nasAdd').getBoundingClientRect().right <= document.querySelector('#tab-nas').getBoundingClientRect().right), '加入列表鈕超出卡片');
    assert.match(await page.locator('.nas-item').nth(1).textContent(), /沒有同名 \.txt/);
    assert.match(await page.locator('.nas-item').nth(3).textContent(), /對到多個 txt/);
    if (SHOT) await page.screenshot({ path: SHOT + '/nas-tab-desktop.png' });
    assert.equal(await page.locator('#nasAdd').textContent(), '加入 4 支');
    await page.locator('.nas-item input').nth(1).uncheck();   // 乙不加
    assert.equal(await page.locator('#nasAdd').textContent(), '加入 3 支');
    assert.match(await page.textContent('#nasSum'), /其中 2 支會帶入授權文字/);
    await page.click('#nasAdd');
    await page.waitForFunction(() => document.querySelectorAll('.vq-item').length === 3, null, { timeout: 8000 });

    const names = await page.locator('.vq-name').allTextContents();
    assert.deepEqual(names, ['甲「測試」', '丙', '丁']);   // 列表顯示去掉 Reels_ 與副檔名的標題，和手動加影片一致
    await page.locator('.vq-pick').nth(0).click();
    if (SHOT) await page.screenshot({ path: SHOT + '/nas-added-desktop.png' });
    assert.equal(await page.locator(`${ED} .lic`).inputValue(), '影音授權：Threads／甲');
    assert.match(await msg(page), /\n影音授權：Threads／甲(\n|$)/);
    assert.match(await page.textContent(`${ED} .lic-src-chip`), /備註_Reels_甲_測試\.txt/);
    await page.locator('.vq-pick').nth(1).click();
    assert.equal(await page.locator(`${ED} .lic`).inputValue(), '影音授權：民眾 丙');
    assert.doesNotMatch(await msg(page), /Threads／甲/);
    await page.locator('.vq-pick').nth(2).click();
    assert.equal(await page.locator(`${ED} .lic`).inputValue(), '');
    assert.equal(await page.locator(`${ED} .lic-src`).isHidden(), true);

    await page.locator('.vq-pick').nth(1).click();
    await page.fill(`${ED} .lic`, '影音授權：改過');
    assert.equal(await page.locator(`${ED} .lic-src-edited`).isVisible(), true);
    assert.match(await msg(page), /影音授權：改過/);
    await page.click(`${ED} .lic-src-restore`);
    assert.equal(await page.locator(`${ED} .lic`).inputValue(), '影音授權：民眾 丙');
    assert.doesNotMatch(await msg(page), /改過/);

    assert.equal(await page.locator('#videoTabNew').getAttribute('aria-selected'), 'true', '加入後跳到發佈列表');
    await nasOpen(page);   // 切回 NAS 分頁，保留原本的日期與時段
    await page.waitForSelector('#nasBody .nas-item');
    assert.equal(await page.locator('.nas-item.is-added').count(), 3);
    assert.equal(await page.locator('.nas-item input:disabled').count(), 3);
    assert.equal(await page.locator('#nasAdd').textContent(), '加入列表');   // 乙先前取消勾選，切回分頁仍維持不勾
    await page.locator('.nas-item input:not(:disabled)').check();
    assert.equal(await page.locator('#nasAdd').textContent(), '加入 1 支');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('從 NAS 載入：找不到資料夾、沒有影片、助手過舊都顯示原因，不留空白', async () => {
  const { page, errors } = await newPage('admin', undefined, { nas: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.evaluate((root) => localStorage.setItem('tbx.fbvideo.nasRoot', root), NAS_ROOT);
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    await nasOpen(page);
    for (const [scenario, text] of [['missing', /找不到這一天的資料夾/], ['empty', /資料夾裡沒有 mp4／mov/], ['old', /更新下載助手/]]) {
      await page.evaluate((name) => { window.nasScenario = name; }, scenario);
      await page.click('#nasReload');
      await page.waitForFunction(() => !document.querySelector('#nasBody [role=status]'));
      assert.match(await page.textContent('#nasBody'), text, scenario);
      assert.equal(await page.locator('#nasAdd').isDisabled(), true);
    }
    await page.fill('#nasDate', '2026-13-40');
    assert.match(await page.textContent('#nasPath'), /日期格式/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('網新影：手機不初始化或讀取 NAS，切回桌面才可讀取', async () => {
  const { page, errors } = await newPage('admin', { width: 390, height: 844 }, { nas: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.evaluate((root) => localStorage.setItem('tbx.fbvideo.nasRoot', root), NAS_ROOT);
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    assert.equal(await page.isVisible('#videoTabNas'), false);
    await page.setViewportSize({ width: 320, height: 844 });
    const tabs = page.locator('#tabs');
    assert.equal(await tabs.evaluate(el => new Set([...el.querySelectorAll('button:not([hidden])')].map(b => b.offsetTop)).size), 1);
    await tabs.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    assert.ok(await tabs.evaluate(el => el.scrollLeft > 0));
    await page.click('#videoTabLog');
    await page.waitForSelector('#tab-log:not([hidden])');
    await page.click('#videoTabNew');
    assert.equal(await page.inputValue('#nasRoot'), '');
    await page.evaluate(() => document.querySelector('#videoTabNas').click());
    assert.deepEqual(await page.evaluate(() => window.nasLists), []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await nasOpen(page);
    await page.waitForSelector('#nasBody .nas-item');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector('#tab-new:not([hidden])');
    assert.equal(await page.isVisible('#videoTabNas'), false);
    assert.equal(await page.evaluate(() => window.nasLists.length), 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('網新影：影片卡片有預覽、標題、片長、檔案大小；加入後先以占位列出現在影片排序', async () => {
  const { page, errors } = await newPage('admin', undefined, { nas: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.evaluate((root) => localStorage.setItem('tbx.fbvideo.nasRoot', root), NAS_ROOT);
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    await nasOpen(page);
    await page.waitForSelector('#nasBody .nas-card');
    const first = page.locator('.nas-card').first();
    await first.locator('.nas-thumb img').waitFor();
    assert.equal(await first.locator('.nas-dur').textContent(), '1:35');
    assert.match(await first.locator('.nas-name').textContent(), /^甲「測試」$/, '標題去掉 Reels_ 與副檔名');
    assert.match(await first.locator('.nas-facts').textContent(), /片長 1:35\s+\d+\.\d MB\s+修改/);
    assert.equal(await page.locator('.nas-card .nas-thumb.fx-sk').count(), 0, '四張卡片的預覽都補上了');
    if (SHOT) await page.screenshot({ path: SHOT + '/nas-cards-desktop.png' });
    await page.click('#nasAdd');
    await page.locator('#vqList .vq-pending').first().waitFor();   // 立刻出現在上方的影片排序列
    assert.equal(await page.locator('#nasJobs, #companyYtJobs').count(), 0, '不再有獨立的進度區');
    await page.waitForFunction(() => document.querySelectorAll('.vq-item:not(.vq-pending)').length === 4, null, { timeout: 8000 });
    assert.equal(await page.locator('.vq-pending').count(), 0, '讀完換成真的影片列');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('網新影：助手太舊沒有卡片資訊時，只顯示文字、不報錯', async () => {
  const { page, errors } = await newPage('admin', undefined, { nas: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.evaluate((root) => { localStorage.setItem('tbx.fbvideo.nasRoot', root); window.nasScenario = 'no_info'; }, NAS_ROOT);
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    await page.evaluate(() => { window.nasScenario = 'no_info'; });
    await nasOpen(page);
    await page.waitForSelector('#nasBody .nas-card');
    await page.waitForFunction(() => !document.querySelector('.nas-thumb.fx-sk'));
    assert.equal(await page.locator('.nas-thumb img').count(), 0);
    assert.doesNotMatch(await page.locator('.nas-facts').first().textContent(), /片長/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('YouTube 卡片顯示上傳時間；發布方式選單是粉專按鈕的一部分，浮在按鈕下方不佔版面', async () => {
  const { page, errors } = await newPage('admin', undefined, { companyYt: true, youtubeSource: 'https://www.youtube.com/@company/videos' });
  try {
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    const card = page.locator('.yt-card').filter({ hasText: '公司影片測試' });
    await card.waitFor();
    assert.equal(await card.locator('.yt-uploaded').textContent(), '約 5 小時前・觀看 1.2 萬次');
    assert.equal(await page.locator('.yt-card').filter({ hasText: '只有標題的影片' }).locator('.yt-uploaded').count(), 0);
    if (SHOT) await page.locator('#tab-youtube').screenshot({ path: SHOT + '/yt-uploaded.png' });

    await page.getByRole('tab', { name: '發佈列表' }).click();
    await page.setInputFiles('#fileIn', file('選單測試.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    const pill = page.locator(`${ED} .pg[data-page="111"]`);
    const before = await page.locator(`${ED} .ed-body`).evaluate((node) => node.getBoundingClientRect().height);
    const menu = await openPageSettings(page, '111');
    assert.equal(await menu.isVisible(), true);
    assert.equal(await page.locator(`${ED} .pg-panels`).count(), 0, '沒有獨立的設定區');
    assert.equal(await page.locator(`${ED} .ed-body`).evaluate((node) => node.getBoundingClientRect().height), before, '展開不推擠下方版面');
    const [p, m] = await Promise.all([pill.boundingBox(), menu.boundingBox()]);
    assert.ok(m.y >= p.y + p.height, '選單在按鈕正下方');
    if (SHOT) await page.screenshot({ path: SHOT + '/pg-menu.png' });
    await page.keyboard.press('Escape');
    assert.equal(await menu.isHidden(), true);
    await openPageSettings(page, '111');
    await page.click('#vqSum');   // 點選單外面收起
    assert.equal(await menu.isHidden(), true);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('手動加入的影片 moov 在檔尾：瀏覽器內自動修好並提示，不再警告；瀏覽器修不了的（編碼不符）仍顯示提醒', async () => {
  const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const box = (type, body = Buffer.alloc(0)) => Buffer.concat([u32(8 + body.length), Buffer.from(type), body]);
  const ftyp = box('ftyp', Buffer.concat([Buffer.from('isom'), Buffer.alloc(4)]));
  const mdat = box('mdat', Buffer.alloc(200));
  const moovOf = (codec) => box('moov', box('trak', box(codec, Buffer.alloc(8))));
  const { page, errors } = await newPage();
  try {
    await page.waitForSelector('#app:not([hidden])');
    await page.setInputFiles('#fileIn', [{ name: '檔尾.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([ftyp, mdat, moovOf('avc1')]) }]);
    await page.waitForSelector(ED);
    await page.waitForFunction(() => /moov/.test(document.querySelector('.vq-item')?.dataset.formatted || ''));
    assert.doesNotMatch(await page.textContent('#vqList'), /已整理/, '列表不寫格式整理');
    assert.equal(await page.locator('#toast').isHidden(), true, '格式整理不彈出通知');
    assert.equal(await page.locator(`${ED} .pg-ig-hint`).isHidden(), true);
    await page.setInputFiles('#fileIn', [{ name: 'vp9.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([ftyp, mdat, moovOf('vp09')]) }]);
    await page.waitForFunction(() => document.querySelectorAll('.vq-item').length === 2);
    await page.locator('.vq-pick').last().click();
    await page.waitForFunction((sel) => !document.querySelector(sel + ' .pg-ig-hint').hidden, ED);
    const hint = await page.textContent(`${ED} .pg-ig-hint`);
    assert.match(hint, /vp09/);
    assert.doesNotMatch(hint, /moov/);   // 容器問題已在瀏覽器內修掉
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('網新影：加入前先請助手整理成 Instagram 格式，整理過不寫在列表；助手整理失敗就用原檔照常加入', async () => {
  for (const [scenario, expectToast] of [['prep', /把影片資訊移到檔頭、移除 edit list/], ['prep_fail', null]]) {
    const { page, errors } = await newPage('admin', undefined, { nas: true });
    try {
      await page.waitForSelector('#app:not([hidden])');
      await page.evaluate((root) => localStorage.setItem('tbx.fbvideo.nasRoot', root), NAS_ROOT);
      await page.reload();
      await page.waitForSelector('#app:not([hidden])');
      await page.evaluate((name) => { window.nasScenario = name; }, scenario);
      await nasOpen(page);
      await page.waitForSelector('#nasBody .nas-card');
      await page.locator('.nas-item input').nth(1).uncheck();
      await page.locator('.nas-item input').nth(2).uncheck();
      await page.locator('.nas-item input').nth(3).uncheck();
      await page.click('#nasAdd');
      await page.waitForFunction(() => document.querySelectorAll('.vq-item:not(.vq-pending)').length === 1, null, { timeout: 8000 });
      assert.equal((await page.evaluate(() => window.igPrepares)).length, 1, scenario + '：讀檔前先整理一次');
      const note = await page.locator('.vq-item').getAttribute('data-formatted');
      if (expectToast) assert.match(note, expectToast);
      else assert.match(note, /moov/);   // 助手沒整理：瀏覽器內補修容器（這支範例檔 moov 在檔尾）
      assert.equal(await page.locator('#toast').isHidden(), true, '格式整理不彈出通知');
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
});

async function nasOneVideo(page) {
  await page.waitForSelector('#app:not([hidden])');
  await page.evaluate((root) => localStorage.setItem('tbx.fbvideo.nasRoot', root), NAS_ROOT);
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  await nasOpen(page);
  await page.waitForSelector('#nasBody .nas-item');
  await page.locator('.nas-item input').nth(1).uncheck();
  await page.locator('.nas-item input').nth(2).uncheck();
  await page.locator('.nas-item input').nth(3).uncheck();
  await page.click('#nasAdd');
  await page.waitForFunction(() => document.querySelectorAll('.vq-item').length === 1, null, { timeout: 8000 });
}

test('從 NAS 載入：確定上傳完成後才把影片搬到「已傳」，一支只搬一次', async () => {
  const { page, errors } = await newPage('admin', undefined, { nas: true });
  try {
    await nasOneVideo(page);
    assert.equal(await page.locator('#nasArchiveOn').isChecked(), true, '預設開啟');
    await page.locator('.vq-pick').first().click();
    await pickPage(page, '111');
    assert.equal(await page.evaluate(() => window.nasArchives.length), 0, '還沒送出不搬');
    await page.click('#sendBtn');
    assert.ok(await until(async () => (await page.evaluate(() => window.nasArchives.length)) === 1, 10000));
    assert.deepEqual(await page.evaluate(() => window.nasArchives), ['t1']);
    await page.waitForFunction(() => /移到/.test(document.getElementById('toast').textContent));
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await page.evaluate(() => window.nasArchives.length), 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('從 NAS 載入：關掉自動搬移就不搬；搬失敗只提示、不影響發布', async () => {
  const { page: off, errors: offErrors } = await newPage('admin', undefined, { nas: true });
  const { page: bad, errors: badErrors } = await newPage('admin', undefined, { nas: true });
  try {
    await nasOneVideo(off);
    await nasOpen(off);   // 設定在 NAS 分頁裡
    await off.locator('#nasSet summary').click();
    await off.uncheck('#nasArchiveOn');
    await off.click('#videoTabNew');
    assert.equal(await off.evaluate(() => localStorage.getItem('tbx.fbvideo.nasArchive')), '0');
    await off.locator('.vq-pick').first().click();
    await pickPage(off, '111');
    await off.click('#sendBtn');
    await off.waitForFunction(() => /已送出/.test(document.getElementById('sendBtn').textContent), null, { timeout: 10000 });
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(await off.evaluate(() => window.nasArchives.length), 0);

    await nasOneVideo(bad);
    await bad.evaluate(() => { window.nasScenario = 'archive_fail'; });
    await bad.locator('.vq-pick').first().click();
    await pickPage(bad, '111');
    await bad.click('#sendBtn');
    await bad.waitForFunction(() => /沒有移到「已傳」/.test(document.getElementById('noticeList').textContent), null, { timeout: 10000 });
    assert.match(await bad.textContent('#noticeList'), /同名檔案/);
    assert.equal(await bad.evaluate(() => window.nasArchives.length), 1, '失敗不重試');
    assert.deepEqual([...offErrors, ...badErrors], []);
  } finally { await Promise.all([off.close(), bad.close()]); }
});

// 沒有 RD 區段的粉專（擠看看）本來就不寫 RD：不通知，其他粉專照寫
test('影片發布排入 RD：沒有 RD 區段的粉專（擠看看）不算問題，不跳通知', async () => {
  const { page, errors } = await newPage('admin', undefined, { pages: [{ id: '111', short: '擠看看', order: 1 }, { id: '222', short: '娛樂', order: 2, rd: 'ent' }] });
  try {
    await page.setInputFiles('#fileIn', file('RD測試.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await pickPage(page, '222');
    await page.click('.rd-switch .track');
    await page.click('#sendBtn');
    await page.waitForFunction(() => /RD 已寫入/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
    assert.equal(await page.locator('#noticeList .notice-item', { hasText: /RD/ }).count(), 0);
    assert.doesNotMatch(await page.textContent('#toast'), /沒有對應的 RD/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('影片發布 RD 類型：預設純影，切到業配寫「業配/名稱」style ad', async () => {
  const { page, api, errors } = await newPage('admin');
  try {
    await page.setInputFiles('#fileIn', file('RD測試.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await page.click('.rd-switch .track');
    const kind = page.locator(ED + ' .rd-kind');
    assert.equal(await kind.textContent(), '純影');
    await kind.click();
    assert.equal(await kind.textContent(), '業配');
    await page.fill(ED + ' .slug', '某品牌');
    if (SHOT) { await kind.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SHOT, 'video-ad.png') }); }
    await page.click('#sendBtn');
    await page.waitForFunction(() => /RD 已寫入/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
    const [e] = api.rundown[0].entries;
    assert.deepEqual([e.text, e.style, e.slot], ['業配/某品牌', 'ad', undefined]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

// RD 填入有任何問題都要通知：進通知中心常駐（不自動消失）
for (const [name, opts, expected] of [
  ['伺服器沒有逐筆回報', { rundownShort: true }, /伺服器只回報 0／1 筆/],
  ['RD 寫入被拒', { rundownBad: true }, /找不到時段/],
]) {
  test('影片發布排入 RD：' + name + '時常駐通知', async () => {
    const { page, errors } = await newPage('admin', undefined, opts);
    try {
      await page.setInputFiles('#fileIn', file('RD測試.mp4'));
      await page.waitForSelector(ED);
      await pickPage(page, '111');
      if (opts.pages) await pickPage(page, '222');
      await page.click('.rd-switch .track');
      assert.equal(await page.isChecked('#rdOn'), true);
      await page.click('#sendBtn');
      await page.waitForSelector('#noticeList .notice-item', { timeout: 15000 });
      const text = await page.textContent('#noticeList .notice-item .notice-text');
      assert.match(text, expected);
      assert.match(text, /^RD 有問題：/);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
}

test('通知中心：錯誤進鈴鐺清單不自動消失、可逐則關閉；重新整理仍在，超過一天自動清除', async () => {
  const { page, errors } = await newPage('admin', undefined, { rundownBad: true });
  try {
    await page.waitForSelector('#app:not([hidden])');
    assert.equal(await page.locator('#noticeBadge').isHidden(), true);
    await page.setInputFiles('#fileIn', file('通知.mp4'));
    await page.waitForSelector(ED);
    await pickPage(page, '111');
    await page.click('.rd-switch .track');
    await page.click('#sendBtn');
    await page.waitForSelector('#noticeList .notice-item', { timeout: 15000 });
    assert.equal(await page.locator('#noticePanel').isVisible(), true, '有新問題自動展開');
    assert.equal(await page.textContent('#noticeBadge'), '1');
    await page.waitForTimeout(5000);   // 超過 toast 的秒數仍在
    assert.equal(await page.locator('#noticeList .notice-item').count(), 1);
    await page.click('#noticeClose');
    assert.equal(await page.locator('#noticePanel').isHidden(), true);
    await page.click('#noticeBtn');
    assert.equal(await page.locator('#noticePanel').isVisible(), true);
    // 放進一則兩天前的舊紀錄＋重新整理：舊的被清掉，今天的保留
    await page.evaluate(() => {
      const k = 'tbx.fbvideo.notices';
      const list = JSON.parse(localStorage.getItem(k));
      list.push({ id: 99, text: '兩天前的舊訊息', at: Date.now() - 48 * 3600e3 });
      localStorage.setItem(k, JSON.stringify(list));
    });
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    assert.equal(await page.textContent('#noticeBadge'), '1', '重新整理後保留今天的、清掉兩天前的');
    assert.equal(await page.locator('#noticePanel').isHidden(), true, '重新整理不自動展開');
    await page.click('#noticeBtn');
    assert.doesNotMatch(await page.textContent('#noticeList'), /兩天前/);
    await page.click('#noticeList .notice-x');
    assert.equal(await page.locator('#noticeList .notice-item').count(), 0);
    assert.equal(await page.locator('#noticeBadge').isHidden(), true);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

for (const verifyDraft of ['uploaded', 'published']) test('IG 預傳確認五次後手動確認原容器，防止誤發 ' + verifyDraft, async () => {
  const { page, api, errors } = await newPage('admin', undefined, {
    companyYt: true, youtubeSource: 'https://www.youtube.com/@company/videos', ig: IGA, verifyDraft
  });
  try {
    await page.evaluate(() => {
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => schedule(fn, ms === 60000 ? 120 : ms, ...args);
    });
    await page.getByRole('tab', { name: 'YouTube 影片' }).click();
    await page.locator('.yt-card').filter({ hasText: '公司影片測試' }).getByRole('button', { name: '＋ 加入排序' }).click();
    await page.getByRole('tab', { name: '發佈列表' }).click();
    await pickPage(page, 'ig:111');
    const list = page.locator(ED + ' .up-list');
    await list.getByText(/最後一段傳送中/).waitFor({timeout: 12000});
    const confirm = list.getByRole('button', { name: '重新確認' });
    await confirm.waitFor({timeout: 12000});
    assert.equal(api.checks, 5);
    const n = api.igChunk.length;
    await confirm.click();
    await list.getByText(verifyDraft === 'published' ? /已發布/ : /已上傳，等送出/).waitFor({timeout: 5000});
    assert.equal(api.igRelease.length, 0);
    assert.equal(api.igChunk.length, n);
    assert.equal(api.checks, 6);
    await page.click('#sendBtn');
    if (verifyDraft === 'published') {
      await page.getByText(/以免重複發布/).first().waitFor({timeout: 5000});
      assert.equal(api.igRelease.length, 0);
    } else assert.ok(await until(() => api.igRelease.length === 1));
    assert.equal(api.igStart.length, 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('Instagram 簡稱：勾選項目只顯示後台簡稱，沒設定的維持「〇〇 IG」', async () => {
  const ig = [{ page: '111', igId: '9001', username: 'tvbs_news', label: '新聞IG脆' }, { page: '222', igId: '9002', username: 'tvbs_ent' }];
  const { page, errors } = await newPage('admin', undefined, { ig });
  await page.waitForSelector('#app:not([hidden])');
  await page.setInputFiles('#fileIn', file('Reels_簡稱.mp4', 'tall'));
  await page.waitForSelector(ED + ' input[data-page="ig:222"]');
  const names = await page.$$eval(ED + ' li.pg-ig .pg-nm', (l) => l.map((x) => x.textContent.trim()));
  assert.equal(names[0], '新聞IG脆');
  assert.match(names[1], / IG$/);
  if (process.env.SHOT_DIR) { await page.check(ED + ' input[data-page="ig:111"]'); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'ig-video.png') }); }
  assert.deepEqual(errors, []);
  await page.close();
});
