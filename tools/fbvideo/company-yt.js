import { isYouTubeUrl } from '../ytdl/ext/lib/urls.js';
import * as fx from '../../ui/fx.js';
import { durText, uploadedText, viewsText } from './util.js';

export const TEMP_DIR = 'tbx-company-youtube';
const READ_SIZE = 512 * 1024;
const LIST_LIMIT = 100;
const OLD_LIST_LIMIT = 50;   // 助手 0.11.x 以前一次最多 50 支
const PAGE_SIZE = 10;
const MAX_VIDEO_SIZE = 10 * 1024 * 1024 * 1024;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const TEMP_ID = /^[0-9a-f-]{36}$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lockName = (id) => TEMP_DIR + '/' + id;

function text(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

export async function removeOrphans(dir) {
  for await (const id of dir.keys()) {
    if (!TEMP_ID.test(id)) continue;
    await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
      if (lock) await dir.removeEntry(id).catch(() => {});
    });
  }
}

// 影片進列表前，請助手檢查並整理成 Instagram Reels 收得下的格式（容器：moov 在檔頭、沒有 edit list；編碼：H.264／HEVC＋AAC 48kHz 等）。
// 沒問題就用原票證；整理過回新票證（助手讀完自動刪暫存）。舊助手、沒有 ffmpeg、整理失敗都退回原檔——影片照常加入，
// 規格提醒（mp4check）仍會顯示。回 { ticket, actions }。
export async function prepareForInstagram(request, ticket, onLabel = () => {}) {
  try {
    onLabel('正在檢查 Instagram 影片規格…');
    const done = await request('ig_prepare', { ticket }, 1800000 + 30000);
    if (typeof done?.ticket === 'string' && done.ticket) return { ticket: done.ticket, actions: Array.isArray(done.actions) ? done.actions : [], changed: done.changed === true };
  } catch { /* 用原檔 */ }
  return { ticket, actions: [], changed: false };
}

// A browser File from OPFS holds a disk-backed snapshot. Keep its entry and lock until
// the editor removes the video. A later visit removes unlocked entries after an abrupt close.
// fileName：呼叫端知道的原檔名。助手為 Instagram 規格重新編碼後，暫存檔會改叫 ig-<亂數>.mp4，標題與檔名判斷就讀不到原名，所以優先用它。
export async function appendTemporaryVideo(dir, request, ticket, onProgress, fileName = '') {
  const info = await request('company_file_info', { ticket });
  const { size } = info;
  const name = /\.(mp4|mov)$/i.test(fileName) && !/[\\/]/.test(fileName) ? fileName : info.name;
  if (typeof name !== 'string' || !/\.(mp4|mov)$/i.test(name) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_SIZE) {
    throw new Error('只支援 10 GB 以內的 MP4 或 MOV 影片。');
  }
  const id = crypto.randomUUID();
  let ready, fail;
  const fileReady = new Promise((resolve, reject) => { ready = resolve; fail = reject; });
  const lifetime = navigator.locks.request(lockName(id), async () => {
    let writer;
    try {
      const entry = await dir.getFileHandle(id, { create: true });
      writer = await entry.createWritable();
      onProgress(0, size);
      for (let offset = 0; offset < size; offset += READ_SIZE) {
        const length = Math.min(READ_SIZE, size - offset);
        const { data } = await request('company_file_read', { ticket, offset, length });
        const decoded = atob(data);
        if (decoded.length !== length) throw new Error('影片讀取不完整，請重試。');
        const bytes = Uint8Array.from(decoded, (char) => char.charCodeAt(0));
        await writer.write(bytes);
        onProgress(offset + length, size);
      }
      await writer.close();
      writer = null;
      const blob = await entry.getFile();
      const type = /\.mov$/i.test(name) ? 'video/quicktime' : 'video/mp4';
      const file = new File([blob], name, { type, lastModified: blob.lastModified });
      await new Promise((release) => {
        ready({ file, dispose() { release(); return lifetime; } });
      });
    } finally {
      if (writer) await writer.abort().catch(() => {});
      await dir.removeEntry(id).catch(() => {});
    }
  });
  lifetime.catch(fail);
  return fileReady;
}

function helperMessage(error, fallback) {
  if (error?.code === 'no_extension' || error?.code === 'unknown_op') return '請到「YT 批量下載」確認小編工具箱外掛已安裝且為最新版本。';
  if (error?.code === 'company_file_unavailable') return '下載完成，但助手無法讀取檔案。請重試，或按「＋ 加影片」從下載資料夾選取。';
  if (error?.name === 'QuotaExceededError') return '瀏覽器暫存空間不足。請釋出空間後重試，或從下載資料夾手動加影片。';
  return error?.message || fallback;
}

export function initCompanyYt({ tb, companyDestinations, addCompanyVideo, getCompanySources, setPending = () => {}, onActive = () => {}, cleanTitle = (t) => t }) {
  const $ = (id) => document.getElementById('companyYt' + id);
  const bar = $('Bar'), source = $('Source'), load = $('Load'), sourceNote = $('Note'), catalog = $('Videos');
  const folder = $('Folder'), folderForm = $('FolderForm'), folderPath = $('FolderPath'), folderSave = $('FolderSave'), folderNote = $('FolderNote');
  const jobs = new Map();
  const cards = new Map();
  const pager = $('Pager'), prev = $('Prev'), next = $('Next');
  let page = 0, pageSize = PAGE_SIZE;
  const inPost = window.frameElement?.id === 'postVideoFrame';
  const dialog = document.getElementById('ytCoverDialog');
  const coverImage = document.getElementById('ytCoverImage');
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    coverImage.onerror = null;
    coverImage.removeAttribute('src');
  });
  function openCover(id, title, thumbnail) {
    document.getElementById('ytCoverTitle').textContent = title;
    coverImage.alt = title + ' 的封面';
    coverImage.onerror = () => {
      coverImage.onerror = null;
      coverImage.src = thumbnail.src;
    };
    coverImage.src = 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg';
    dialog.showModal();
  }
  if (inPost) {   // 中欄高度固定：提示放進頻道列的空位，不另起一行擠掉影片
    const keep = $('KeepOpen');
    keep.textContent = '處理中，請勿關閉分頁';
    load.after(keep);
  }
  let initialized = false;
  let shorts = false;
  let revision = 0;
  const views = new Map(); // 每個頻道的影片和 Shorts 各自保留頁碼
  let current = '';
  let pushRevision = 0;
  let pollTimer;
  let polling = false;
  let active = false;
  let transferring = false;
  let tempDir;
  let folderReady = false, folderBusy = false;

  const request = (type, payload, timeout = 10000) => tb.ext.call('ytdl.' + type, payload, { timeout });
  function setNote(value, error = false) {
    sourceNote.textContent = value;
    sourceNote.dataset.error = String(error);
  }

  async function activate() {
    if (initialized) return;
    initialized = true;
    setNote('正在讀取公司頻道設定。');
    try {
      await companyDestinations?.();
      const sources = (await getCompanySources() || []).filter((entry) => isYouTubeUrl(entry?.url));
      if (!sources.length) {
        setNote('尚未設定公司頻道。請管理者在「檔名與標籤」新增 YouTube 頻道或播放清單。');
        return;
      }
      source.replaceChildren(...sources.map(({ name, url }) => new Option(name || url, url)));
      bar.hidden = false;
      await loadVideos();
    } catch (error) {
      initialized = false;
      setNote(helperMessage(error, '無法讀取公司頻道設定，請重試。'), true);
    }
  }
  document.addEventListener('fbvideo:tab', ({ detail }) => {
    if (detail !== 'youtube' && detail !== 'shorts') return;
    shorts = detail === 'shorts';
    if (!initialized) void activate();
    else if (source.value) void loadVideos();
  });

  async function ensureReady() {
    const ready = async () => request('get_status', undefined, 5000);
    let status = await ready();
    if (status?.state !== 'running') {
      await request('start', undefined, 5000);
      for (let n = 0; n < 12; n++) {
        status = await ready();
        if (status?.state === 'running' || ['not_installed', 'forbidden'].includes(status?.state)) break;
        await sleep(500);
      }
    }
    if (status?.state !== 'running') throw new Error('請到「YT 批量下載」安裝並啟動下載助手。');
    if (!status.ready?.companyTransfer) throw new Error('請到「YT 批量下載」更新下載助手後重試。');
    return status.ready;
  }

  function setFolderNote(message, error = false) {
    folderNote.textContent = message;
    folderNote.dataset.error = String(error);
  }

  function updateFolderControls() {
    folderPath.readOnly = !folderReady || folderBusy || active;
    folderSave.disabled = folderPath.readOnly;
  }

  folder.addEventListener('toggle', async () => {
    if (!folder.open || folderBusy) return;
    folderBusy = true;
    updateFolderControls();
    setFolderNote('正在讀取下載資料夾。');
    try {
      const { outputDir } = await ensureReady();
      folderPath.value = outputDir || '';
      folderReady = true;
      setFolderNote(active ? '請等本批影片處理完成再修改。' : '');
    } catch (error) {
      folderReady = false;
      setFolderNote(helperMessage(error, '無法讀取下載資料夾。'), true);
    } finally {
      folderBusy = false;
      updateFolderControls();
    }
  });

  folderForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (folderSave.disabled) return;
    const path = folderPath.value.trim();
    if (!path) { setFolderNote('請輸入下載資料夾路徑。', true); return; }
    folderBusy = true;
    updateFolderControls();
    setFolderNote('正在儲存下載資料夾。');
    try {
      const { outputDir } = await request('set_output_dir', { path });
      folderPath.value = outputDir;
      setFolderNote('下載資料夾已更新。');
    } catch (error) {
      setFolderNote(helperMessage(error, '無法使用這個資料夾。'), true);
    } finally {
      folderBusy = false;
      updateFolderControls();
    }
  });

  function renderCardJob(id) {
    const card = cards.get(id);
    if (!card) return;
    const job = jobs.get(id);
    const failed = job?.phase === 'failed';
    const ready = job?.phase === 'ready';
    card.button.disabled = Boolean(job && !failed);
    card.button.textContent = ready ? '已加入發佈列表' : failed ? '重試下載' : '＋ 加入排序';
    const label = ready ? '' : job?.label ?? '';
    if (label !== card.note.textContent) card.note.textContent = label;
    card.note.dataset.error = String(failed);
    card.state.hidden = !label && !job?.progress;
    card.state.dataset.failed = String(failed);
    if (!failed) delete card.state.dataset.full;
    card.progress.hidden = !job?.progress;
    const pct = job?.progress?.max > 0 ? Math.min(100, Math.max(0, Math.round(job.progress.value / job.progress.max * 100))) : null;
    card.percent.hidden = pct === null;
    card.percent.textContent = pct === null ? '' : pct + '%';
    card.state.style.setProperty('--done', (pct ?? 0) + '%');   // 白色遮罩從這裡蓋到右緣
    if (job?.progress) {
      card.progress.max = job.progress.max;
      card.progress.value = job.progress.value;
    }
  }

  function renderCatalog(items) {
    cards.clear();
    const rows = [];
    for (const item of items) {
      const { id, duration, uploaded } = item ?? {};
      if (typeof id !== 'string' || !YOUTUBE_ID.test(id) || cards.has(id)) continue;
      const title = typeof item.title === 'string' && item.title.trim() || id;
      const url = 'https://www.youtube.com/watch?v=' + id;
      const row = text('li', '', 'yt-card');
      const media = text('button', '', 'yt-media');
      media.type = 'button';
      media.setAttribute('aria-label', '放大封面：' + title);
      media.setAttribute('aria-haspopup', 'dialog');
      const thumbnail = document.createElement('img');
      thumbnail.src = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';
      thumbnail.decoding = 'async';
      thumbnail.referrerPolicy = 'no-referrer';
      thumbnail.addEventListener('error', () => { thumbnail.hidden = true; }, { once: true });
      media.append(thumbnail);
      if (Number.isFinite(duration) && duration > 0) {
        const badge = text('span', durText(duration), 'yt-duration');
        badge.setAttribute('aria-label', '片長 ' + badge.textContent);
        media.append(badge);
      }
      const heading = text('h2', cleanTitle(title) || title, 'yt-title');   // 卡片顯示去掉管理頁設定的後綴
      heading.id = 'yt-title-' + id;
      const info = text('div', '', 'yt-card-info');
      info.append(heading);
      // 上傳時間與觀看次數同一行，卡片高度不變
      const facts = [uploadedText(uploaded), viewsText(item.views)].filter(Boolean).join('・');
      if (facts) { const stamp = text('p', facts, 'yt-uploaded'); stamp.title = '上傳時間與重新整理當下的觀看次數（YouTube 清單只提供近似值）'; info.append(stamp); }
      const actions = text('div', '', 'yt-actions');
      const button = text('button', '', 'btn yt-queue');
      button.type = 'button';
      button.setAttribute('aria-describedby', heading.id);
      button.addEventListener('click', () => startVideo({ id, title, url, duration }));
      const link = text('a', 'YT 預覽', 'yt-link');
      link.append(text('span', '↗'));
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-describedby', heading.id);
      link.lastElementChild.setAttribute('aria-hidden', 'true');
      actions.append(button, link);
      const note = text('p', '', 'yt-note');
      note.setAttribute('role', 'status');
      const progress = document.createElement('progress');
      progress.setAttribute('aria-label', title + '的進度');
      const state = text('div', '', 'yt-job');
      const percent = text('strong', '', 'yt-percent');
      percent.setAttribute('aria-hidden', 'true');   // 進度值由 progress 讀出
      const brief = text('p', '下載失敗\n請按「重試下載」', 'yt-brief');
      brief.setAttribute('aria-hidden', 'true');   // 完整原因在 note
      state.append(percent, brief, note, progress);
      // 失敗時封面只放短訊息；點一下看完整原因（手機沒有滑鼠提示）
      state.addEventListener('click', () => { state.dataset.full = String(state.dataset.full !== 'true'); });
      cards.set(id, { button, note, percent, progress, state });
      renderCardJob(id);
      row.addEventListener('click', event => {
        if (event.target.closest('.yt-actions, .yt-job')) return;
        openCover(id, heading.textContent, thumbnail);
      });
      // 下載狀態疊在封面上：卡片高度不能變，否則中欄自適應分頁會以為放不下而縮頁
      const frame = text('div', '', 'yt-frame');
      frame.append(media, state);
      row.append(frame, info, actions);
      rows.push(row);
    }
    catalog.replaceChildren(...rows);
    catalog.hidden = rows.length === 0;
    showPage(0);
    fitCatalog();
  }

  // 卡片全部建好、只顯示目前這一頁：下載進度照常更新，翻頁不用重讀清單
  function showPage(index) {
    const count = Math.ceil(catalog.children.length / pageSize);
    page = Math.max(0, Math.min(index, count - 1));
    [...catalog.children].forEach((row, n) => { row.hidden = Math.floor(n / pageSize) !== page; });
    pager.hidden = count < 2;
    $('Page').textContent = `第 ${page + 1} / ${count} 頁`;
    prev.disabled = page === 0;
    next.disabled = page >= count - 1;
  }
  // 中欄尺寸會隨側欄拖曳、視窗旋轉與提示列變動。依實際卡片和翻頁列高度逐列試排。
  function fitCatalog(shrinkOnly = false) {
    if (!inPost || !catalog.offsetWidth || !catalog.children.length) return;
    const first = page * pageSize;
    const columns = getComputedStyle(catalog).gridTemplateColumns.split(' ').length;
    const app = document.getElementById('app');
    const limit = shrinkOnly ? pageSize : PAGE_SIZE;
    const rows = Math.max(1, Math.floor(limit / columns));
    for (let n = rows; n >= 1; n--) {
      pageSize = columns * n;
      showPage(0);
      if (n > 1 && app.offsetHeight > innerHeight) continue;
      showPage(Math.floor(first / pageSize));
      if (app.offsetHeight <= innerHeight) break;
    }
  }
  if (inPost) {
    const observer = new ResizeObserver(() => fitCatalog());
    for (const el of [bar, sourceNote, $('KeepOpen'), document.getElementById('tokWarn')]) observer.observe(el);
    window.addEventListener('resize', () => fitCatalog());
    document.fonts.ready.then(() => fitCatalog());
    // 下載進度、錯誤提示可能增加卡片高度。末頁較短時不擴大頁容量，以免跳頁。
    new ResizeObserver(() => {
      if (document.getElementById('app').offsetHeight > innerHeight) fitCatalog(true);
    }).observe(catalog);
  }
  function turnPage(step) {
    showPage(page + step);
    if (!inPost) bar.scrollIntoView({ block: 'nearest' });
  }
  prev.addEventListener('click', () => turnPage(-1));
  next.addEventListener('click', () => turnPage(1));

  async function listVideos(url) {
    try {
      return await request('company_list', { url, limit: LIST_LIMIT }, 125000);
    } catch (error) {
      if (error?.code !== 'bad_limit') throw error;
      return request('company_list', { url, limit: OLD_LIST_LIMIT }, 125000);
    }
  }

  function catalogUrl(value) {
    const url = new URL(value);
    const channel = url.pathname.match(/^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/(?:videos|shorts|streams))?\/?$/);
    if (!channel) return shorts ? '' : value;
    return url.origin + '/' + channel[1] + (shorts ? '/shorts' : '/videos');
  }

  async function loadVideos(refresh = false) {
    if (!source.value) return;
    const url = catalogUrl(source.value);
    if (views.has(current)) views.get(current).first = page * pageSize;
    const id = ++revision;
    if (load.disabled) fx.idle(load, '重新整理');
    if (url !== current) renderCatalog([]);
    current = url;
    if (!url) {
      setNote('播放清單不提供 Shorts，請選擇 YouTube 頻道。');
      return;
    }
    const cached = views.get(url);
    if (!refresh && cached) {
      renderCatalog(cached.items);
      showPage(Math.floor(cached.first / pageSize));
      setNote(cards.size ? '' : '這個頻道或播放清單目前沒有影片。');
      return;
    }
    fx.busy(load, '整理中');
    setNote('正在讀取影片清單。');
    let done = false;
    try {
      await ensureReady();
      if (id !== revision) return;
      const result = await listVideos(url);
      if (id !== revision) return;
      const items = Array.isArray(result.items) ? result.items : [];
      views.set(url, { items, first: 0 });
      renderCatalog(items);
      done = true;
      setNote(cards.size ? '' : '這個頻道或播放清單目前沒有影片。');
    } catch (error) {
      if (id === revision) setNote(helperMessage(error, '讀取影片失敗，請重試。'), true);
    } finally {
      if (id === revision) { if (done) fx.ok(load, '已更新', '重新整理'); else fx.fail(load, '重新整理'); }
    }
  }
  source.addEventListener('change', () => { void loadVideos(); });
  load.addEventListener('click', () => { void loadVideos(true); });

  function startVideo(video) {
    let job = jobs.get(video.id);
    if (job && job.phase !== 'failed') return;
    if (!job) {
      job = { ...video };
      jobs.set(video.id, job);
    }
    void queueDownload(job);
  }

  function setJob(job, phase, label, progress = null) {
    Object.assign(job, { phase, label, progress });
    // 下載中、讀取中、失敗都顯示在上方的影片排序列；加入完成（ready）就換成真的影片列
    setPending(job.id, phase === 'ready' ? null : {
      title: cleanTitle(job.title) || job.title, label, progress, failed: phase === 'failed', waiting: true,
      retry: () => startVideo(job),
      dismiss: () => { jobs.delete(job.id); renderCardJob(job.id); },
    });
    renderCardJob(job.id);
    const busy = [...jobs.values()].some((item) => !['ready', 'failed'].includes(item.phase));
    if (busy !== active) {
      active = busy;
      $('KeepOpen').hidden = !busy;
      onActive(busy);
      updateFolderControls();
      if (folder.open && folderReady && !folderBusy) setFolderNote(active ? '請等本批影片處理完成再修改。' : '');
    }
    const waiting = [...jobs.values()].some((item) => item.phase === 'download');
    if (waiting && !pollTimer) pollTimer = setInterval(refreshQueue, 4000);
    if (!waiting && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function failJob(job, error) {
    const label = helperMessage(error, '處理影片失敗，請重試。');
    setJob(job, 'failed', label);
  }

  async function refreshQueue() {
    if (polling) return;
    polling = true;
    const waiting = new Set([...jobs.values()].filter((job) => job.phase === 'download').map((job) => job.uid));
    const revision = pushRevision;
    try {
      const { state } = await request('queue_get', undefined, 5000);
      if (revision === pushRevision) applyQueue(state, waiting);
    }
    catch (error) {
      for (const job of jobs.values()) {
        if (job.phase === 'download' && waiting.has(job.uid) && ++job.pollErrors >= 2) failJob(job, error);
      }
    } finally { polling = false; }
  }

  function applyQueue(queue, polled) {
    if (!Array.isArray(queue?.items)) return;
    for (const job of jobs.values()) {
      if (job.phase !== 'download') continue;
      job.pollErrors = 0;
      const row = queue.items.find((item) => item.uid === job.uid);
      if (!row) {
        if (polled?.has(job.uid)) failJob(job, new Error('下載工作已移除，請重試。'));
        continue;
      }
      if (row.fileTicket && ['done', 'skipped'].includes(row.status)) {
        job.ticket = row.fileTicket;
        setJob(job, 'transfer-ready', '等待讀取已下載的影片');
        void transferNext();
      } else if (row.status === 'done' || row.status === 'skipped') {
        job.retryFresh = true;
        failJob(job, new Error('已下載，無法從助手讀取影片。請重試，或從下載資料夾手動加影片。'));
      } else if (row.retryAt) {
        setJob(job, 'download', '等待自動重試下載');
      } else if (row.status === 'failed') {
        failJob(job, new Error(row.error || '下載失敗，請重試。'));
      } else if (row.status === 'downloading') {
        job.sawRunning = true;
        const progress = Number.isFinite(row.percent) ? { value: row.percent, max: 100 } : null;
        setJob(job, 'download', '背景下載中', progress);
      } else if (polled?.has(job.uid) && (!queue.hostConnected || queue.aborted || !queue.running && !row.sent && job.sawRunning)) {
        failJob(job, new Error(queue.aborted?.message || '下載已暫停，請重試。'));
      } else {
        job.sawRunning ||= Boolean(queue.running || row.sent);
        setJob(job, 'download', '等候下載');
      }
    }
  }

  tb.ext.on('ytdl', (event) => {
    if (event?.type !== 'queue_state') return;
    pushRevision++;
    applyQueue(event.state);
  });

  async function transferNext() {
    if (transferring) return;
    const job = [...jobs.values()].find((item) => item.phase === 'transfer-ready');
    if (!job) return;
    transferring = true;
    let prepared;
    try {
      setJob(job, 'transferring', '正在讀取已下載的影片');
      if (!navigator.storage?.getDirectory || !navigator.locks) throw new Error('此瀏覽器無法讀取下載的影片，請改用小編工具箱外掛支援的 Chrome。');
      if (!tempDir) {
        const root = await navigator.storage.getDirectory();
        tempDir = await root.getDirectoryHandle(TEMP_DIR, { create: true });
        void removeOrphans(tempDir).catch(() => {});
      }
      const ready = await prepareForInstagram(request, job.ticket, (label) => setJob(job, 'transferring', label));
      prepared = await appendTemporaryVideo(tempDir, request, ready.ticket,
        (value, max) => setJob(job, 'transferring', '正在讀取已下載的影片', { value, max }));
      const cover = await fetchCover(job.url);
      await addCompanyVideo({
        file: prepared.file, title: job.title, duration: job.duration, destinations: [],
        ticket: job.ticket, cover, formatted: ready.changed ? ready.actions : [],
        async dispose() {
          if (job.phase === 'ready') {
            jobs.delete(job.id);
            renderCardJob(job.id);
          }
          await prepared.dispose();
        },
      });
      setJob(job, 'ready', '');
    } catch (error) {
      if (prepared) await prepared.dispose();
      job.retryFresh = ['company_file_unavailable', 'stale_ticket'].includes(error?.code);
      failJob(job, error);
    } finally {
      transferring = false;
      void transferNext();
    }
  }

  // 影片進發佈列表時順便帶入 YouTube 原圖封面；抓不到就維持臉書自動封面，不擋影片加入
  async function fetchCover(url) {
    try {
      const id = new URL(url).searchParams.get('v');
      if (!YOUTUBE_ID.test(id || '')) return null;
      const { data } = await request('company_cover', { id }, 20000);
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/jpeg' });
      return { blob, url: URL.createObjectURL(blob), t: null, auto: true };
    } catch { return null; }
  }

  async function queueDownload(job) {
    setJob(job, 'queueing', '正在排入下載');
    job.sawRunning = false;
    job.pollErrors = 0;
    try {
      await ensureReady();
      const { uid } = await request('company_download', { url: job.url, title: job.title, ...(job.retryFresh ? { retry: true } : {}) }, 30000);
      if (!Number.isInteger(uid)) throw new Error('下載助手沒有回傳工作編號，請重試。');
      job.uid = uid;
      job.retryFresh = false;
      setJob(job, 'download', '等候下載');
      void refreshQueue();
    } catch (error) { failJob(job, error); }
  }

}
