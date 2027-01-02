// 影片發布：從 NAS 資料夾載入影片（畫面與互動）。純邏輯在 nas.js，組資料夾與讀檔在下載助手。
// 檔名、txt 內容都來自 NAS，一律用 textContent 顯示。
import { appendTemporaryVideo, prepareForInstagram, removeOrphans, TEMP_DIR } from './company-yt.js';
import { sizeText, durText } from './util.js';
import * as fx from '../../ui/fx.js';
import {
  PERIODS, defaultPeriod, dayText, parseDay, folderText, rootProblem, loadRoot, saveRoot, loadArchive, saveArchive, licenseState, nasMessage, itemKey,
  cardTitle,
} from './nas.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}
const coded = (code) => Object.assign(new Error(code), { code });

export function initNas({ tb, addNasVideo, toast = () => {}, setPending = () => {}, onActive = () => {}, onAdded = () => {} }) {
  const $ = (id) => document.getElementById(id);
  const dateIn = $('nasDate'), perBox = $('nasPer'), pathBox = $('nasPath'), body = $('nasBody');
  const sumBox = $('nasSum'), addBtn = $('nasAdd'), reloadBtn = $('nasReload');
  const setBox = $('nasSet'), rootIn = $('nasRoot'), rootNote = $('nasRootNote');
  if (!dateIn) return;
  let active = false, started = false;   // active＝NAS 分頁正在顯示；started＝第一次進分頁已讀過

  const request = (type, payload, timeout = 10000) => tb.ext.call('ytdl.' + type, payload, { timeout });
  const store = (() => { try { return window.localStorage; } catch { return null; } })();
  const state = { root: loadRoot(store), period: defaultPeriod(), items: [], folder: '', picked: new Set(), loadId: 0, info: new Map() };
  const added = new Set();   // 這次開著頁面已加入的影片（路徑＋大小＋修改時間），重新讀取時標示「已加入列表」
  const jobs = new Set();
  const queue = [];
  let running = false;
  let tempDir = null;

  rootIn.value = state.root;
  const archiveBox = $('nasArchiveOn');
  archiveBox.checked = loadArchive(store);
  archiveBox.addEventListener('change', () => saveArchive(store, archiveBox.checked));

  // ===== 路徑設定 =====
  function setRootNote(message, error = false) {
    rootNote.textContent = message;
    rootNote.dataset.error = String(error);
  }
  $('nasRootForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = rootIn.value.trim();
    const problem = rootProblem(value);
    if (problem) { setRootNote(problem, true); return; }
    state.root = value;
    saveRoot(store, value);
    setRootNote('已套用：' + value);
    if (active) void load();
  });
  $('nasClear').addEventListener('click', () => {
    rootIn.value = ''; state.root = ''; saveRoot(store, '');
    setRootNote('已清除。');
    if (active) renderPath();
  });

  // ===== 對話框 =====
  function periodButtons() {
    for (const b of perBox.querySelectorAll('[data-per]')) {
      const on = b.dataset.per === state.period;
      b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    }
  }
  function renderPath() {
    const day = parseDay(dateIn.value);
    pathBox.textContent = '';
    if (!state.root) { pathBox.textContent = '尚未設定 NAS 根目錄'; return null; }
    if (!day) { pathBox.textContent = '日期格式請填 YYYY-MM-DD'; return null; }
    pathBox.textContent = folderText(state.root, day.month, day.day, state.period);
    return day;
  }
  function notice(kind, title, message, action) {
    const box = el('div', '', 'nas-state' + (kind ? ' ' + kind : ''));
    if (title) box.append(el('b', title));
    if (message) box.append(el('p', message));
    if (action) box.append(action);
    if (kind === 'bad' || kind === 'warn') box.setAttribute('role', 'alert');
    body.replaceChildren(box);
    sync();
  }
  function selectable() { return state.items.filter((item) => !added.has(itemKey(state.folder, item))); }
  function sync() {
    const list = [...body.querySelectorAll('li.nas-item input[type=checkbox]:not(:disabled)')];
    const picked = list.filter((box) => box.checked);
    addBtn.disabled = !picked.length;
    addBtn.textContent = picked.length ? '加入 ' + picked.length + ' 支' : '加入列表';
    const withLicense = picked.filter((box) => state.items[Number(box.dataset.i)]?.license).length;
    sumBox.textContent = picked.length ? '其中 ' + withLicense + ' 支會帶入授權文字' : '';
    const all = $('nasAll');
    if (all) { all.checked = list.length > 0 && picked.length === list.length; all.indeterminate = picked.length > 0 && picked.length < list.length; }
  }
  function renderItems() {
    if (!state.items.length) { notice('warn', '資料夾裡沒有 mp4／mov', '資料夾存在但還沒有影片。檔案放進去後按「重新讀取」。'); return; }
    const ul = el('ul', '', 'nas-list');
    const head = el('li', '', 'nas-all');
    const all = el('input'); all.type = 'checkbox'; all.id = 'nasAll';
    const allLabel = el('label', '全選'); allLabel.htmlFor = 'nasAll';
    head.append(all, allLabel, el('span', '共 ' + state.items.length + ' 支', 'hint'));
    ul.append(head);
    state.items.forEach((item, index) => {
      const key = itemKey(state.folder, item);
      const done = added.has(key);
      const row = el('li', '', 'nas-item nas-card' + (done ? ' is-added' : ''));
      const box = el('input'); box.type = 'checkbox'; box.dataset.i = String(index);
      box.disabled = done; box.checked = !done && state.picked.has(key);
      box.setAttribute('aria-label', '選取 ' + item.name);
      // 預覽圖與片長由助手逐支補上（NAS 讀影片頭可能很慢），補上前先顯示骨架
      const thumb = el('span', '', 'nas-thumb');
      const info = state.info.get(key);
      if (info?.thumb) { const img = el('img'); img.alt = ''; img.src = 'data:image/jpeg;base64,' + info.thumb; thumb.append(img); }
      else if (!info) thumb.classList.add('fx-sk');
      thumb.dataset.key = key;
      if (info?.duration) thumb.append(el('span', durText(info.duration), 'nas-dur'));
      const text = el('span', '', 'nas-text');
      const name = el('span', cardTitle(item.name), 'nas-name'); name.title = item.name;
      text.append(name);
      const meta = el('span', '', 'nas-meta');
      const facts = [info?.duration ? '片長 ' + durText(info.duration) : '', sizeText(item.size), '修改 ' + new Date(item.mtime).toTimeString().slice(0, 5)].filter(Boolean);
      const factsEl = el('span', facts.join('　'), 'nas-facts'); factsEl.dataset.key = key;
      meta.append(factsEl);
      if (done) meta.append(' ', el('span', '已加入列表', 'chip'));
      const lic = licenseState(item);
      const chip = el('span', '', 'chip ' + (lic.kind === 'ok' ? 'ok' : lic.kind === 'warn' ? 'warn' : ''));
      chip.append(lic.kind === 'ok' ? '✓ ' : '', el('span', lic.kind === 'ok' ? '偵測到授權文件' : lic.text));
      if (lic.kind === 'ok') chip.title = lic.text;
      const licLine = el('span', '', 'nas-meta');
      licLine.append(chip);
      text.append(meta, licLine);
      row.append(box, thumb, text);
      ul.append(row);
    });
    if (state.truncated) ul.append(el('li', '只列出前 50 支影片，請把已處理的影片移開後重新讀取。', 'hint'));
    body.replaceChildren(ul);
    sync();
  }
  // 卡片資訊逐支補上：每次最多 2 支同時讀，列表換掉（重新讀取）就停；讀不到的卡片只顯示文字
  function factsText(item, info) {
    return [info?.duration ? '片長 ' + durText(info.duration) : '', sizeText(item.size), '修改 ' + new Date(item.mtime).toTimeString().slice(0, 5)].filter(Boolean).join('　');
  }
  function paintInfo(item) {
    const key = itemKey(state.folder, item), info = state.info.get(key) || {};
    for (const thumb of body.querySelectorAll('.nas-thumb')) {
      if (thumb.dataset.key !== key) continue;
      thumb.classList.remove('fx-sk');
      thumb.replaceChildren();
      if (info.thumb) { const img = el('img'); img.alt = ''; img.src = 'data:image/jpeg;base64,' + info.thumb; thumb.append(img); }
      if (info.duration) thumb.append(el('span', durText(info.duration), 'nas-dur'));
    }
    for (const facts of body.querySelectorAll('.nas-facts')) if (facts.dataset.key === key) facts.textContent = factsText(item, info);
  }
  async function loadInfo(loadId) {
    const todo = state.items.filter((item) => !state.info.has(itemKey(state.folder, item)));
    const worker = async () => {
      while (todo.length && loadId === state.loadId) {
        const item = todo.shift();
        const key = itemKey(state.folder, item);
        let info = {};
        try { info = (await request('nas_info', { ticket: item.ticket }, 60000)) || {}; } catch { /* 舊助手、沒有 ffmpeg 或讀不到：只顯示文字 */ }
        if (loadId !== state.loadId) return;
        state.info.set(key, info);
        paintInfo(item);
      }
    };
    await Promise.all([worker(), worker()]);
  }
  body.addEventListener('change', (event) => {
    if (event.target.id === 'nasAll') {
      for (const box of body.querySelectorAll('li.nas-item input:not(:disabled)')) box.checked = event.target.checked;
    }
    state.picked = new Set([...body.querySelectorAll('li.nas-item input:checked')].map((box) => itemKey(state.folder, state.items[Number(box.dataset.i)])));
    sync();
  });

  async function ensureReady() {
    let status = await request('get_status', undefined, 5000);
    if (status?.state !== 'running') {
      await request('start', undefined, 5000);
      for (let n = 0; n < 12; n++) {
        status = await request('get_status', undefined, 5000);
        if (status?.state === 'running' || ['not_installed', 'forbidden'].includes(status?.state)) break;
        await sleep(500);
      }
    }
    if (status?.state !== 'running') throw coded('host_disconnected');
    if (!status.ready?.nasFolder) throw coded('host_outdated');
  }

  async function load() {
    const day = renderPath();
    addBtn.disabled = true; sumBox.textContent = '';
    if (!state.root) {
      const go = el('button', '前往設定', 'btn btn-secondary btn-sm'); go.type = 'button';
      go.addEventListener('click', () => { setBox.open = true; rootIn.focus(); });
      notice('warn', '尚未設定 NAS 根目錄', '請先在「NAS 路徑設定」填入根目錄，例如 \\\\伺服器\\資料夾。', go);
      return;
    }
    if (!day) { notice('warn', '日期不正確', '請填 YYYY-MM-DD，例如 ' + dayText() + '。'); return; }
    const id = ++state.loadId;
    fx.busy(reloadBtn, '讀取中');
    let done = false;
    notice('', '', '正在透過下載助手讀取資料夾…');
    body.firstChild.setAttribute('role', 'status');
    try {
      await ensureReady();
      const result = await request('nas_list', { root: state.root, month: day.month, day: day.day, period: state.period }, 60000);
      if (id !== state.loadId) return;
      state.items = Array.isArray(result?.items) ? result.items : [];
      state.folder = String(result?.folder || '');
      state.truncated = result?.truncated === true;
      state.picked = new Set(selectable().map((item) => itemKey(state.folder, item)));
      renderItems();
      done = true;
      void loadInfo(state.loadId);
    } catch (error) {
      if (id !== state.loadId) return;
      state.items = [];
      notice(error?.code === 'host_outdated' || error?.code === 'host_disconnected' || error?.code === 'no_extension' ? 'warn' : 'bad',
        error?.code === 'nas_folder_missing' ? '找不到這一天的資料夾' : '無法讀取 NAS 資料夾', nasMessage(error));
    } finally {
      if (id === state.loadId) { if (done) fx.ok(reloadBtn, '已更新', '重新讀取'); else fx.fail(reloadBtn, '重新讀取'); }
    }
  }

  // 第一次進 NAS 分頁：日期＝今天、時段依時間判斷，並自動讀資料夾；之後切回來保留原狀態，要更新按「重新讀取」
  document.addEventListener('fbvideo:tab', ({ detail }) => {
    active = detail === 'nas';
    if (!active || started) return;
    started = true;
    dateIn.value = dayText();
    state.period = defaultPeriod();
    periodButtons();
    setBox.open = !state.root;
    void load();
  });
  reloadBtn.addEventListener('click', () => { void load(); });
  perBox.addEventListener('click', (event) => {
    const b = event.target.closest('[data-per]');
    if (!b || !PERIODS.includes(b.dataset.per) || b.dataset.per === state.period) return;
    state.period = b.dataset.per;
    periodButtons();
    void load();
  });
  let dateTimer = 0;
  dateIn.addEventListener('input', () => {
    renderPath();
    clearTimeout(dateTimer);
    if (parseDay(dateIn.value)) dateTimer = setTimeout(() => { void load(); }, 350);
  });

  // ===== 加入列表：逐支從助手讀進瀏覽器暫存，再和手動加影片一樣進列表 =====
  addBtn.addEventListener('click', () => {
    const picked = [...body.querySelectorAll('li.nas-item input:checked:not(:disabled)')].map((box) => state.items[Number(box.dataset.i)]);
    if (!picked.length) return;
    for (const item of picked) {
      const key = itemKey(state.folder, item);
      if (added.has(key)) continue;
      added.add(key);
      startJob({ ...item, key });
    }
    if (state.items.length) renderItems();   // 這幾支標成「已加入列表」
    onAdded();   // 跳到發佈列表，看著影片一支支讀進來
  });

  // 讀取中、失敗都顯示在上方的影片排序列（和 YouTube 下載同一套）；讀完換成真的影片列
  function show(job, patch) {
    Object.assign(job, patch);
    setPending(job.item.key, {
      title: cardTitle(job.item.name), label: job.label, progress: job.progress, failed: job.failed, waiting: true,
      retry: job.canRetry ? () => { job.canRetry = false; added.add(job.item.key); queue.push(job); void pump(); } : null,
      dismiss: () => { jobs.delete(job); },
    });
  }

  function startJob(item) {
    const job = { item, failed: false, label: '等待讀取', progress: null, canRetry: false };
    jobs.add(job);
    show(job, {});
    queue.push(job);
    onActive(true);
    void pump();
  }

  function finishJob(job, ok) {
    if (ok) { jobs.delete(job); setPending(job.item.key, null); }
    if (![...jobs].some((j) => !j.failed)) onActive(false);
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const job = queue.shift();
        show(job, { failed: false, canRetry: false, label: '等待讀取', progress: null });
        let prepared;
        try {
          if (!navigator.storage?.getDirectory || !navigator.locks) throw new Error('此瀏覽器無法暫存影片，請改用小編工具箱外掛支援的 Chrome。');
          if (!tempDir) {
            const root = await navigator.storage.getDirectory();
            tempDir = await root.getDirectoryHandle(TEMP_DIR, { create: true });
            void removeOrphans(tempDir).catch(() => {});
          }
          const ready = await prepareForInstagram(request, job.item.ticket, (label) => show(job, { label, progress: null }));
          show(job, { label: '正在從 NAS 讀取影片，請保持網站分頁開啟' });
          prepared = await appendTemporaryVideo(tempDir, request, ready.ticket, (value, max) => {
            show(job, { progress: { value, max } });
          }, job.item.name);
          const { key } = job.item;
          await addNasVideo({
            file: prepared.file, license: job.item.license || '', licenseFile: job.item.licenseFile || '', ticket: job.item.ticket, formatted: ready.changed ? ready.actions : [],
            async dispose() { added.delete(key); await prepared.dispose(); },
          });
          finishJob(job, true);
        } catch (error) {
          if (prepared) await prepared.dispose();
          added.delete(job.item.key);
          show(job, { failed: true, label: nasMessage(error), progress: null, canRetry: !['stale_ticket', 'company_file_unavailable'].includes(error?.code) });
          finishJob(job, false);
          toast('NAS 影片沒有加入：' + job.item.name);
        }
      }
    } finally { running = false; }
  }

  return {
    archiveEnabled: () => archiveBox.checked,
    // 上傳確定完成後：把這支影片與同名 txt 搬進同資料夾的「已傳」
    archive: (ticket) => request('nas_archive', { ticket }, 60000),
  };
}
