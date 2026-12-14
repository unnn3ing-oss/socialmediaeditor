// 側邊欄（版面照網新快速排程）：頂列「網頁版」＋分頁「發文／YT 下載／狀態與更新」。
// 發文分頁嵌入網站的 panel.html?tool=fbpost（後端 toolbox-api）；狀態分頁的公司模式與一鍵檢測由嵌入頁用 postMessage 回報。
// 更新邏輯在 updater.js。
// 兩個網站並存：GitHub Pages（子路徑 /socialmediaeditor/）與 Cloudflare（根路徑 /，API 在 /api）。
// 預設嵌入 Cloudflare 新站（3.92 起）；在側板的 localStorage 設 tbx-site=github 可退回嵌入 GitHub 站（切換期的備援）。
const SITES = { github: 'https://unnn3ing-oss.github.io/socialmediaeditor/', cloudflare: 'https://toolbox-site.19jpz-3.workers.dev/' };
const siteKey = (() => { try { return localStorage.getItem('tbx-site') === 'github' ? 'github' : 'cloudflare'; } catch (e) { return 'cloudflare'; } })();
const SITE = SITES[siteKey];
const SITE_ORIGIN = new URL(SITE).origin;
const PANEL = SITE + 'panel.html?tool=fbpost';
const YTDL_PANEL = SITE + 'panel.html?tool=ytdl&embed=side';

// 「開啟網頁版」開 Cloudflare 新站
document.getElementById('openSite').addEventListener('click', () => { chrome.tabs.create({ url: SITES.cloudflare }); });
const VER = `v${self.Updater.verOf(chrome.runtime.getManifest())}`;
document.getElementById('extVer').textContent = VER;
document.getElementById('extVer2').textContent = VER;

// ---- 分頁：記住上次停在哪一頁；切換只隱藏，不重建（發文內容不會消失）----
(function () {
  const tabs = { post: [document.getElementById('tabPost'), document.getElementById('panePost')],
    ytdl: [document.getElementById('tabYtdl'), document.getElementById('paneYtdl')],
    info: [document.getElementById('tabInfo'), document.getElementById('paneInfo')] };
  const ytdlFrame = document.getElementById('ytdlApp');
  function show(name) {
    for (const [k, [tab, pane]] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', String(k === name));
      tab.tabIndex = k === name ? 0 : -1;   // 目前分頁才在 Tab 順序內，其餘用方向鍵
      pane.hidden = k !== name;
    }
    if (name === 'ytdl' && !ytdlFrame.src) ytdlFrame.src = YTDL_PANEL; // 第一次切過來才載入，之後只隱藏不重建
    try { localStorage.setItem('tbx-sp-tab', name); } catch (e) { /* 存不了就算了 */ }
  }
  for (const [k, [tab]] of Object.entries(tabs)) tab.addEventListener('click', () => show(k));
  // ←→／Home／End 換分頁（WAI-ARIA tabs 慣例）
  const order = Object.keys(tabs);
  for (const [k, [tab]] of Object.entries(tabs)) tab.addEventListener('keydown', (e) => {
    const i = order.indexOf(k);
    const j = e.key === 'ArrowRight' ? (i + 1) % order.length : e.key === 'ArrowLeft' ? (i - 1 + order.length) % order.length : e.key === 'Home' ? 0 : e.key === 'End' ? order.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault(); show(order[j]); tabs[order[j]][0].focus();
  });
  let saved = 'post';
  try { const v = localStorage.getItem('tbx-sp-tab'); saved = Object.hasOwn(tabs, v || '') ? v : 'post'; } catch (e) { /* 預設發文 */ }
  show(saved);
})();

// ---- 發文分頁與嵌入頁的訊息（只接受網站來源、而且是這個 iframe）----
(function () {
  const frame = document.getElementById('app');
  const companyEl = document.getElementById('companyStatus');
  const runBtn = document.getElementById('hcRun'), sumEl = document.getElementById('hcSum'), listEl = document.getElementById('hcList');
  const ICON = { ok: '✅', warn: '⚠️', skip: '➖' };
  const TIMEOUT = 15000;
  let pending = null, seq = 0;
  const post = (msg) => { try { frame.contentWindow.postMessage({ source: 'tbx-sidepanel', ...msg }, SITE_ORIGIN); } catch (e) { /* iframe 還沒好 */ } };

  function setCompany(m) {
    if (m.unlocked) {
      const d = new Date(m.exp * 1000).toLocaleString('zh-TW', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      companyEl.textContent = `已解鎖（到 ${d}）`; companyEl.className = 'status ok';
    } else { companyEl.textContent = '尚未登入：在「發文」分頁用員工編號登入'; companyEl.className = 'status warn'; }
  }
  function renderRows(items) {
    listEl.replaceChildren(...items.map((r) => {
      const li = document.createElement('li'); li.className = 'hc-row'; li.dataset.id = r.id; li.dataset.state = r.state;
      const ic = document.createElement('span'); ic.className = 'hc-ic'; ic.textContent = ICON[r.state] || '⚠️';
      const b = document.createElement('b'); b.textContent = r.label;
      const t = document.createElement('span'); t.className = 'hc-text'; t.textContent = r.text;
      li.append(ic, b, t); return li;
    }));
    const bad = items.filter((r) => r.state === 'warn').length;
    sumEl.textContent = bad ? `${bad} 項需要處理` : '全部正常';
    sumEl.className = 'hc-sum ' + (bad ? 'warn' : 'ok');
  }
  function finish(items) { pending = null; runBtn.disabled = false; renderRows(items); }

  window.addEventListener('message', (e) => {
    if (e.origin !== SITE_ORIGIN || e.source !== frame.contentWindow) return;
    const m = e.data;
    if (!m || m.source !== 'tbx-panel') return;
    if (m.type === 'company') setCompany(m);
    else if (m.type === 'check' && pending && m.id === pending.id) { clearTimeout(pending.timer); finish(Array.isArray(m.items) ? m.items : []); }
  });

  runBtn.addEventListener('click', () => {
    if (pending) return;
    runBtn.disabled = true; sumEl.textContent = '檢測中…'; sumEl.className = 'hc-sum'; listEl.replaceChildren();
    const id = ++seq;
    pending = { id, timer: setTimeout(() => finish([{ id: 'panel', label: '發文頁', state: 'warn', text: '沒有回應：檢查網路，或切到「發文」分頁等它載入完再試' }]), TIMEOUT) };
    post({ type: 'check', id });
  });

  frame.addEventListener('load', () => post({ type: 'hello' }));
  frame.src = PANEL;
})();

(function () {
  const card = document.getElementById('updateCard');
  const statusEl = document.getElementById('upStatus');
  const skEl = document.getElementById('upSk');
  const checkBtn = document.getElementById('upCheckBtn');
  const applyBtn = document.getElementById('upApplyBtn');
  const folderEl = document.getElementById('upFolder');
  let latest = null, busy = false;

  // ---- 外掛內的彈窗（取代瀏覽器的 confirm／alert）----
  // modal({ title, body:[字串或節點], buttons:[{ label, value, primary }], progress:0～1 或 null })
  // 回傳按下的按鈕 value；按 Esc 回 'cancel'（進度中不能關）；換下一個畫面時前一個回 null
  const dlg = document.getElementById('upDlg');
  const dlgTitle = document.getElementById('upDlgTitle'), dlgBody = document.getElementById('upDlgBody');
  const dlgProg = document.getElementById('upDlgProg'), dlgBar = document.getElementById('upDlgBar'), dlgBtns = document.getElementById('upDlgBtns');
  let answer = null;
  const para = (text, cls) => { const p = document.createElement('p'); p.textContent = text; if (cls) p.className = cls; return p; };
  const code = (text) => { const c = document.createElement('code'); c.textContent = text; return c; };
  const list = (items) => { const ul = document.createElement('ul'); for (const t of items) { const li = document.createElement('li'); li.textContent = t; ul.append(li); } return ul; };
  function setProgress(v) { dlgProg.hidden = v == null; if (v != null) dlgBar.style.width = Math.round(Math.max(0, Math.min(1, v)) * 100) + '%'; }
  function modal({ title, body = [], buttons = [], progress = null }) {
    if (answer) answer(null);
    dlgTitle.textContent = title;
    dlgBody.replaceChildren(...body.map((x) => (typeof x === 'string' ? para(x) : x)));
    setProgress(progress);
    dlgBtns.replaceChildren();
    const p = new Promise((resolve) => { answer = (v) => { answer = null; resolve(v); }; });
    for (const b of buttons) {
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'btn ' + (b.primary ? 'btn-primary' : 'btn-secondary'); el.textContent = b.label;
      el.addEventListener('click', () => answer && answer(b.value));
      dlgBtns.append(el);
    }
    if (!dlg.open) dlg.showModal();
    (dlgBtns.querySelector('.btn-primary') || dlgBtns.querySelector('button') || dlg).focus();
    return p;
  }
  function closeModal() { if (answer) answer(null); if (dlg.open) dlg.close(); }
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (!busy) { if (answer) answer('cancel'); dlg.close(); } });

  function show(msg, hasUpdate) {
    statusEl.textContent = msg;
    statusEl.classList.toggle('has-update', !!hasUpdate);
  }
  const ver = (v) => (v ? `v${v}` : '');
  function updateHeadline(info) {
    const n = `${info.changed.length} 個檔案不同`;
    if (!info.version) return `有新版本（${n}）`;
    if (info.version === info.localVersion) return `有新版本（版本號仍是 ${ver(info.version)}，${n}）`;
    return `有新版本 ${ver(info.version)}（目前 ${ver(info.localVersion)}，${n}）`;
  }
  const fmtDate = (iso) => new Date(iso).toLocaleString('zh-TW', { hour12: false });

  // 選過資料夾就記住（之後都更新到同一個位置）；還沒選過，按更新時彈窗會先帶著選
  async function refreshFolderHint() {
    const saved = await Updater.hasSavedFolder();
    folderEl.hidden = !saved;
    const m = applyBtn.dataset.mode;
    applyBtn.textContent = m === 'all' ? '全部更新' : m === 'yt' ? '更新下載助手' : saved ? '更新到最新版' : '選擇資料夾並更新';
  }

  // 選資料夾的說明：用安裝檔裝的在「文件」裡；不確定就看擴充功能詳細資料頁的「來源」
  function folderBody(saved) {
    const link = document.createElement('button');
    link.type = 'button'; link.className = 'up-link'; link.textContent = '開啟擴充功能詳細資料頁（看「來源」那一行）';
    link.addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
    return [
      saved ? '之前記住的資料夾打不開（可能被移走、改名，或沒有允許存取），請重新選一次。' : '第一次更新要選這個外掛所在的資料夾，選一次就會記住，之後都更新到同一個位置。',
      '用安裝檔裝的，位置是「文件」裡的：', code('toolbox-ext'),
      'Chrome 問「要讓這個擴充功能編輯檔案嗎」時，請按允許。',
      link,
    ];
  }
  // 選資料夾；選錯會說明並讓人重選。回傳資料夾，取消回 null
  async function chooseFolder(saved) {
    let msg = null;
    for (;;) {
      const a = await modal({ title: saved ? '重新選擇外掛資料夾' : '選擇外掛資料夾（只需一次）',
        body: msg ? [para(msg, 'bad'), ...folderBody(saved)] : folderBody(saved),
        buttons: [{ label: '取消', value: 'cancel' }, { label: '選擇資料夾', value: 'pick', primary: true }] });
      if (a !== 'pick') return null;
      try { const dir = await Updater.pickFolder(); await refreshFolderHint(); return dir; } catch (err) {
        if (err && err.name === 'AbortError') return null;
        msg = err && err.name === 'SecurityError' ? '沒有取得資料夾的存取權限，請再選一次並按允許。' : Updater.zhError(err, '選擇資料夾失敗');
      }
    }
  }

  // ---- YT 下載助手：透過背景的 ytdl 動作查狀態與更新（側邊欄不直接碰下載助手）----
  // yt.state：na（查不到）｜notinstalled｜forbidden｜offline｜ok
  let yt = { state: 'na', version: '', hasUpdate: false, count: 0, sha: '' };
  const ytVerEl = document.getElementById('ytVer2'), ytHintEl = document.getElementById('ytHint');
  const sendOp = (op, payload) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage({ op, payload: payload || {} }, (r) => { void (chrome.runtime.lastError); resolve(r || null); }); }
    catch (e) { resolve(null); }
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function queryHelper() {
    const next = { state: 'na', version: '', hasUpdate: false, count: 0, sha: '' };
    try {
      let st = await sendOp('ytdl.get_status');
      let state = st && st.ok && st.data && st.data.state;
      if (state === 'stopped') {   // 沒連線就先試著連一下（最多等 5 秒）
        await sendOp('ytdl.start');
        for (let i = 0; i < 10 && state === 'stopped'; i++) { await sleep(500); st = await sendOp('ytdl.get_status'); state = st && st.ok && st.data && st.data.state; }
      }
      if (state === 'not_installed') next.state = 'notinstalled';
      else if (state === 'forbidden') next.state = 'forbidden';
      else if (state === 'running') {
        const r = await sendOp('ytdl.update_info');
        if (r && r.ok && r.data) {
          Object.assign(next, { state: 'ok', version: r.data.hostVersion || '', hasUpdate: !!r.data.hasUpdate && r.data.hostChecked !== false, count: r.data.hostCount || 0, sha: r.data.latestSha || '' });
        } else next.state = 'offline';
      } else if (state) next.state = 'offline';
    } catch (e) { /* 查不到就當作無法查詢，不影響外掛更新 */ }
    yt = next;
  }
  function openYtTab() { const t = document.getElementById('tabYtdl'); if (t) t.click(); }
  function renderRows() {
    const extUp = !!(latest && latest.hasUpdate);
    const extEl = document.getElementById('extVer2');
    extEl.textContent = extUp && latest.version && latest.version !== latest.localVersion ? `${ver(latest.localVersion)} → ${ver(latest.version)}` : VER;
    extEl.classList.toggle('has-update', extUp);
    ytVerEl.className = 'num';
    ytHintEl.hidden = true; ytHintEl.replaceChildren();
    const hint = (text, withLink) => {
      ytHintEl.append(text);
      if (withLink) { const b = document.createElement('button'); b.type = 'button'; b.className = 'up-link'; b.textContent = '前往「YT 下載」安裝'; b.addEventListener('click', openYtTab); ytHintEl.append(' ', b); }
      ytHintEl.hidden = false;
    };
    if (yt.state === 'ok') {
      ytVerEl.textContent = (yt.version ? ver(yt.version) : '已連線') + (yt.hasUpdate ? `　有更新（${yt.count} 個檔案）` : '');
      if (yt.hasUpdate) ytVerEl.classList.add('has-update');
    } else if (yt.state === 'notinstalled') { ytVerEl.textContent = '未安裝'; hint('只要裝一次，之後會跟著外掛一起更新。', true); }
    else if (yt.state === 'forbidden') { ytVerEl.textContent = '不允許連線'; ytVerEl.classList.add('bad'); hint('下載助手沒有授權這個外掛，請到「YT 下載」分頁看說明。', true); }
    else if (yt.state === 'offline') { ytVerEl.textContent = '未連線'; hint('下載助手沒有在執行，開啟後再按「檢查更新」。'); }
    else ytVerEl.textContent = '無法查詢';
    // 按鈕：任何一邊有更新就顯示；兩邊都有叫「全部更新」
    const ytUp = yt.state === 'ok' && yt.hasUpdate;
    applyBtn.hidden = !(extUp || ytUp);
    applyBtn.dataset.mode = extUp && ytUp ? 'all' : extUp ? 'ext' : 'yt';
    return { extUp, ytUp };
  }

  function setChecking(on) {
    card.setAttribute('aria-busy', String(on));
    skEl.hidden = !on;
    statusEl.hidden = on;
    checkBtn.disabled = on;
  }

  async function check() {
    setChecking(true);
    ytVerEl.textContent = '檢查中…'; ytVerEl.className = 'num';
    const helperP = queryHelper();
    try {
      latest = await Updater.checkLatest();
      if (latest.hasUpdate) {
        show(`${updateHeadline(latest)}：${(latest.notes[0] && latest.notes[0].summary) || latest.message}｜${fmtDate(latest.date)}`, true);
        document.getElementById('infoDot').hidden = false;
        chrome.action.setBadgeText({ text: '新' }).catch(() => {});
        chrome.action.setBadgeBackgroundColor({ color: '#d92d20' }).catch(() => {});
      } else {
        show(latest.localNewer ? `本機版本 ${ver(latest.localVersion)} 比 GitHub 上的 ${ver(latest.version)} 新，不需要更新`
          : `已是最新版本${latest.version ? ' ' + ver(latest.version) : ''}（${fmtDate(latest.date)}）`);
        document.getElementById('infoDot').hidden = true;
        chrome.action.setBadgeText({ text: '' }).catch(() => {});
      }
    } catch (err) {
      latest = null;
      show(Updater.zhError(err, '檢查更新失敗'));
    }
    await helperP;
    const { extUp, ytUp } = renderRows();
    if (ytUp) document.getElementById('infoDot').hidden = false;
    if (extUp || ytUp) await refreshFolderHint();
    setChecking(false);
    if (extUp) offerUpdate();
  }

  // 打開側邊欄查到新版：同一版只主動彈一次（按「稍後」就不再彈，卡片上的按鈕隨時能更新）
  const OFFER_KEY = 'tbx-sp-offered';
  async function offerUpdate() {
    let seen = '';
    try { seen = localStorage.getItem(OFFER_KEY) || ''; } catch (e) { /* 存不了就每次都問 */ }
    if (seen === latest.sha || dlg.open) return;
    try { localStorage.setItem(OFFER_KEY, latest.sha); } catch (e) { /* 無妨 */ }
    const notes = (latest.notes || []).flatMap((n) => [para(n.summary || '')].concat(n.items.length ? [list(n.items)] : []));
    const a = await modal({ title: updateHeadline(latest), body: notes.length ? notes : [latest.message || ''],
      buttons: [{ label: '稍後', value: 'later' }, { label: '立即更新', value: 'go', primary: true }] });
    if (a === 'go') apply(); else if (a) closeModal();
  }

  // 下載 i/n 算前半、寫入 i/n 算後半
  function progressOf(msg) {
    const m = /^(下載|寫入) (\d+)\/(\d+)/.exec(msg);
    return m ? ((m[1] === '寫入' ? +m[3] : 0) + +m[2]) / (2 * +m[3]) : null;
  }

  async function apply() {
    const extUp = !!(latest && latest.hasUpdate), ytUp = yt.state === 'ok' && yt.hasUpdate;
    if ((!extUp && !ytUp) || busy) return;
    applyBtn.disabled = checkBtn.disabled = true;
    let ytErr = '', ytDone = false;
    try {
      // 先把資料夾處理好（Chrome 的權限詢問要在這次點擊裡問；之後下載助手更新可能要好幾十秒）
      let dir = null;
      if (extUp) {
        dir = await Updater.getFolder({
          onPrompt: () => modal({ title: '等待 Chrome 允許存取資料夾…', body: ['如果 Chrome 跳出「要讓這個擴充功能編輯檔案嗎」，請按允許。', '10 秒內沒有回應，會改成請你重新選擇資料夾。'] }),
        });
        if (!dir) dir = await chooseFolder(await Updater.hasSavedFolder());
        if (!dir) { closeModal(); show('已取消，沒有更新任何檔案'); applyBtn.disabled = checkBtn.disabled = false; return; }
      }
      busy = true;
      // 1) 下載助手先更新（失敗不擋外掛，最後一起告知）
      if (ytUp) {
        modal({ title: extUp ? '更新中（1/2）：YT 下載助手' : '更新 YT 下載助手', body: ['下載並替換檔案中，完成後助手會自動重新啟動…', '請不要關閉側邊欄。'] });
        const r = await sendOp('ytdl.update_apply', { sha: yt.sha });
        if (r && r.ok) { ytDone = true; yt.hasUpdate = false; } else ytErr = (r && r.error) || '下載助手沒有回應';
      }
      // 2) 外掛
      if (extUp) {
        modal({ title: ytUp ? '更新中（2/2）：外掛' : '更新中', body: ['準備下載…', '請不要關閉側邊欄。'], progress: 0 });
        await Updater.apply(dir, latest, (msg) => {
          if (!busy) return;
          dlgBody.firstChild.textContent = msg; setProgress(progressOf(msg) ?? Number(dlgBar.style.width.replace('%', '')) / 100);
        }, async (risks) => {
          busy = false;
          const a = await modal({ title: '這次更新會增加權限', body: ['新版的 manifest.json 有以下變動：', list(risks), para('只有信任這份更新時才要繼續。', 'bad')],
            buttons: [{ label: '取消更新', value: 'cancel' }, { label: '繼續更新', value: 'go', primary: true }] });
          if (a !== 'go') return false;
          busy = true;
          modal({ title: '更新中', body: ['寫入檔案…', '請不要關閉側邊欄。'], progress: 0.5 });
          return true;
        });
        if (ytErr) {
          busy = false;
          const a = await modal({ title: '外掛已更新，下載助手沒有更新', body: [`外掛已更新到 ${ver(latest.version) || '最新版'}，但 YT 下載助手更新失敗：`, para(ytErr, 'bad'), '外掛重新載入後，可以再按一次「更新下載助手」重試。'],
            buttons: [{ label: '稍後再重新載入', value: 'later' }, { label: '重新載入外掛', value: 'reload', primary: true }] });
          show('外掛已更新；下載助手更新失敗');
          if (a === 'reload') chrome.runtime.reload(); else closeModal();
          return;
        }
        modal({ title: '更新完成', body: [`${ytDone ? '外掛與下載助手都已更新到最新版' : `已更新到 ${ver(latest.version) || '最新版'}`}，馬上重新載入外掛。`], progress: 1 });
        show('更新完成，重新載入擴充功能…');
        setTimeout(() => chrome.runtime.reload(), 900);
        return;
      }
      // 只有下載助手要更新：不用重新載入外掛
      busy = false;
      if (ytErr) {
        const a = await modal({ title: '下載助手沒有更新成功', body: [para(ytErr, 'bad')], buttons: [{ label: '關閉', value: 'close' }, { label: '重試', value: 'retry', primary: true }] });
        show('下載助手更新失敗');
        applyBtn.disabled = checkBtn.disabled = false;
        if (a === 'retry') apply(); else closeModal();
        return;
      }
      closeModal();
      show('YT 下載助手已更新');
      applyBtn.disabled = checkBtn.disabled = false;
      await check();
    } catch (err) {
      busy = false;
      const cancelled = err && err.name === 'AbortError';
      const msg0 = cancelled ? '已取消，沒有更新任何檔案' : err && err.name === 'SecurityError' ? '沒有取得資料夾的存取權限' : `更新失敗：${Updater.zhError(err, '發生未知錯誤')}`;
      const msg = ytDone ? `下載助手已更新，但外掛${msg0}` : msg0;
      show(msg);
      applyBtn.disabled = checkBtn.disabled = false;
      if (cancelled) { closeModal(); return; }
      const a = await modal({ title: '沒有更新成功', body: [para(msg, 'bad'), '下載的檔案都驗證過才會寫入；如果是寫入途中出錯，按「重試」會再寫一次。'],
        buttons: [{ label: '關閉', value: 'close' }, { label: '重新選擇資料夾', value: 'repick' }, { label: '重試', value: 'retry', primary: true }] });
      if (a === 'retry') apply();
      else if (a === 'repick') { const d = await chooseFolder(true); if (d) apply(); else closeModal(); }
      else closeModal();
    } finally { busy = false; }
  }

  checkBtn.addEventListener('click', check);
  applyBtn.addEventListener('click', apply);
  document.getElementById('upRepick').addEventListener('click', async () => {
    const d = await chooseFolder(true);
    closeModal();
    if (d) show('已改用新選的資料夾，之後都更新到這裡');
  });
  check();   // 打開側邊欄就檢查一次
})();
