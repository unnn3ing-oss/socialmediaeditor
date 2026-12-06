import { isYouTubeUrl } from '../ytdl/ext/lib/urls.js';
import * as fx from '../../ui/fx.js';

const SOURCE_KEY = 'tbx.fbvideo.companyYoutubeSource';
const TEMP_DIR = 'tbx-company-youtube';
const READ_SIZE = 512 * 1024;
const LIST_LIMIT = 30;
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

function choice(value, caption) {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = value;
  const label = document.createElement('label');
  label.append(input, document.createTextNode(caption));
  return label;
}

async function removeOrphans(dir) {
  for await (const id of dir.keys()) {
    if (!TEMP_ID.test(id)) continue;
    await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
      if (lock) await dir.removeEntry(id).catch(() => {});
    });
  }
}

// A browser File from OPFS holds a disk-backed snapshot. Keep its entry and lock until
// the editor removes the video. A later visit removes unlocked entries after an abrupt close.
async function appendTemporaryVideo(dir, request, ticket, onProgress) {
  const { name, size } = await request('company_file_info', { ticket });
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
  if (error?.name === 'QuotaExceededError') return '瀏覽器暫存空間不足。請釋出空間後重試，或從下載資料夾手動加影片。';
  return error?.message || fallback;
}

export function initCompanyYt({ tb, companyDestinations, addCompanyVideo, getCompanySource, onActive = () => {} }) {
  const $ = (id) => document.getElementById('companyYt' + id);
  const section = $(''), dest = $('Dest'), dialog = $('Dialog'), pick = $('Pick'), choices = $('Videos'), confirm = $('Confirm');
  const source = $('Source'), form = $('SourceForm'), load = $('Load'), sourceNote = $('Note'), jobsList = $('Jobs');
  const destinations = new Map();
  const jobs = new Map();
  let videos = new Map();
  let loadedSource = '';
  let companySource = '';
  let loading = false;
  let pushRevision = 0;
  let pollTimer;
  let polling = false;
  let active = false;
  let transferring = false;
  let tempDir;

  const request = (type, payload, timeout = 10000) => tb.ext.call('ytdl.' + type, payload, { timeout });
  const checked = (root) => [...root.querySelectorAll('input:checked')].map((input) => input.value);
  const pickedVideos = () => checked(choices).filter((id) => !jobs.has(id));
  const syncSelection = () => {
    pick.disabled = checked(dest).length === 0;
    confirm.disabled = loading || !pickedVideos().length || pick.disabled;
  };
  const setNote = (value, error = false) => {
    sourceNote.textContent = value;
    sourceNote.dataset.error = String(error);
  };
  try { source.value = localStorage.getItem(SOURCE_KEY) || ''; } catch { /* 設定可不儲存 */ }

  Promise.resolve().then(companyDestinations).then((list) => {
    companySource = getCompanySource?.() || '';
    if (companySource) {
      const managed = $('Managed');
      managed.textContent = companySource;
      managed.hidden = false;
      $('SourceField').hidden = true;
      source.disabled = true;
      form.classList.add('is-managed');
      load.textContent = '重新讀取';
    }
    for (const platform of list) {
      destinations.set(String(platform.id), platform.short);
      dest.append(choice(String(platform.id), platform.short));
    }
    section.hidden = destinations.size === 0;
  }).catch(() => {});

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
  }

  function renderChoices() {
    const selected = new Set(checked(choices));
    const rows = [];
    for (const [id, video] of videos) {
      const row = document.createElement('li');
      const used = jobs.has(id);
      const label = choice(id, used ? video.title + '（已選取）' : video.title);
      label.firstElementChild.disabled = used;
      label.firstElementChild.checked = !used && selected.has(id);
      row.append(label);
      rows.push(row);
    }
    choices.replaceChildren(...rows);
    choices.hidden = rows.length === 0;
    syncSelection();
  }

  async function loadVideos() {
    if (loading) return;
    const url = companySource || source.value.trim();
    if (!isYouTubeUrl(url)) {
      setNote('請輸入公司 YouTube 頻道或播放清單網址。', true);
      return;
    }
    loading = true;
    loadedSource = '';
    videos = new Map();
    renderChoices();
    source.disabled = true;
    fx.busy(load, '讀取中');
    setNote('正在讀取影片清單。');
    try {
      await ensureReady();
      const { items } = await request('company_list', { url, limit: LIST_LIMIT }, 125000);
      for (const item of items || []) {
        if (!YOUTUBE_ID.test(item.id) || videos.has(item.id)) continue;
        const canonical = 'https://www.youtube.com/watch?v=' + item.id;
        videos.set(item.id, { id: item.id, title: item.title?.trim() || item.id, url: canonical, duration: item.duration });
      }
      loadedSource = url;
      if (!companySource) {
        try { localStorage.setItem(SOURCE_KEY, url); } catch { /* 仍可選影片 */ }
      }
      setNote(videos.size ? '' : '這個頻道或播放清單目前沒有可選的影片。');
    } catch (error) {
      setNote(helperMessage(error, '讀取影片失敗，請重試。'), true);
    } finally {
      loading = false;
      source.disabled = Boolean(companySource);
      fx.idle(load, companySource ? '重新讀取' : '讀取影片');
      renderChoices();
    }
  }

  dest.addEventListener('change', syncSelection);
  choices.addEventListener('change', syncSelection);
  source.addEventListener('input', () => {
    if (source.value.trim() === loadedSource) return;
    videos = new Map();
    renderChoices();
    setNote('');
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); void loadVideos(); });
  pick.addEventListener('click', () => {
    $('Targets').textContent = '上傳平台：' + checked(dest).map((id) => destinations.get(id)).join('、');
    dialog.showModal();
    const url = companySource || source.value.trim();
    if (url && url !== loadedSource) void loadVideos();
  });
  $('Close').addEventListener('click', () => dialog.close());

  function setJob(job, phase, label, progress = null) {
    job.phase = phase;
    if (job.note.textContent !== label) job.note.textContent = label;
    job.note.dataset.error = String(phase === 'failed');
    job.retry.hidden = phase !== 'failed';
    job.progress.hidden = !progress;
    if (progress) { job.progress.max = progress.max; job.progress.value = progress.value; }
    const busy = [...jobs.values()].some((item) => !['ready', 'failed'].includes(item.phase));
    if (busy !== active) {
      active = busy;
      $('KeepOpen').hidden = !busy;
      onActive(busy);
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
      prepared = await appendTemporaryVideo(tempDir, request, job.ticket,
        (value, max) => setJob(job, 'transferring', '正在讀取已下載的影片', { value, max }));
      await addCompanyVideo({
        file: prepared.file, title: job.title, duration: job.duration, destinations: job.destinations,
        async dispose() {
          if (job.phase === 'ready') {
            jobs.delete(job.id);
            job.element.remove();
            jobsList.hidden = !jobs.size;
            if (dialog.open) renderChoices();
          }
          await prepared.dispose();
        },
      });
      setJob(job, 'ready', '已加入影片發布清單');
    } catch (error) {
      if (prepared) await prepared.dispose();
      job.retryFresh = ['company_file_unavailable', 'stale_ticket'].includes(error?.code);
      failJob(job, error);
    } finally {
      transferring = false;
      void transferNext();
    }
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

  function registerJob(video, ids) {
    const element = document.createElement('li');
    const note = text('span', '', 'company-yt-hint');
    note.setAttribute('role', 'status');
    const retry = text('button', '重試下載交接', 'btn btn-secondary');
    retry.type = 'button';
    const progress = document.createElement('progress');
    progress.setAttribute('aria-label', video.title + '的進度');
    const job = { ...video, destinations: ids, element, note, progress, retry };
    retry.addEventListener('click', () => {
      if (job.phase !== 'failed') return;
      void queueDownload(job);
    });
    element.append(text('span', video.title), note, progress, retry);
    jobs.set(video.id, job);
    jobsList.append(element);
    jobsList.hidden = false;
    void queueDownload(job);
  }

  confirm.addEventListener('click', () => {
    const ids = checked(dest), picked = pickedVideos();
    if (!ids.length || !picked.length) return;
    for (const id of picked) registerJob(videos.get(id), ids);
    renderChoices();
    dialog.close();
  });
}
