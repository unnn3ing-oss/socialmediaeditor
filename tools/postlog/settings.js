// 發文紀錄：設定頁籤（同事的其他工具帳號、其他帳號對照、粉專名稱對照）
//   GET/POST /fb/postlog/config；POST 一律送完整 { posters, pages, links }，成功才採用後端回傳的結果
//   權限：只有 canEdit===true 才建立頁籤與設定面板（沒權限的人 DOM 裡沒有同事資料）；讀不到設定＝沒有設定頁籤，不影響查詢頁
//   儲存一律串行：每次以「上一次成功回傳」為基底重組；失敗只還原該列／該次操作。所有資料一律 textContent
import { parseAccounts } from './calc.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const msgOf = (e) => (e && e.code && e.message) || '連不上伺服器，請稍後再試';
const lc = (s) => String(s).toLowerCase();

let toastTimer = 0;
function toast(t) {
  const x = $('toast'); x.textContent = t; x.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { x.hidden = true; }, 3200);
}

// 面板骨架：只有靜態文字，沒有任何使用者資料
const PANE_HTML = `
<div class="note"><b>工具箱</b>發文者寫的是員工編號，系統會自動依「授權名單」換成姓名。<b>辛酸人</b>等其他工具寫的是帳號，請在下面「同事的其他工具帳號」填入每個人的帳號；搜尋姓名時，會連同這些帳號一起找。</div>
<div class="panel">
  <h2>同事的其他工具帳號</h2>
  <p class="hint">填他在辛酸人等其他工具發文用的帳號。一個人可填多個，用逗號分隔；離開欄位就自動儲存。名單很長時用搜尋框篩選。</p>
  <div class="srch"><input id="stSearch" type="search" placeholder="搜尋姓名、員工編號或帳號" aria-label="搜尋同事"><span class="hint" id="stCount" aria-live="polite"></span></div>
  <div class="stlist" id="stList" role="list"></div>
</div>
<div class="set set-gap">
  <div class="panel">
    <h2>其他帳號對照</h2>
    <p class="hint">不在授權名單的帳號（例如已離職的同事）。顯示順序：同事填的帳號 → 這裡 → 授權名單 → 原值。</p>
    <table class="tbl" id="tblBy"><thead><tr><th>帳號</th><th>顯示名稱</th><th></th></tr></thead><tbody></tbody></table>
    <div class="add"><input id="addCode" placeholder="帳號" aria-label="帳號" maxlength="40"><input id="addName" placeholder="顯示名稱" aria-label="顯示名稱" maxlength="20"><button class="btn btn-secondary btn-sm" id="addBy" type="button">新增</button></div>
  </div>
  <div class="panel">
    <h2>粉專名稱對照</h2>
    <p class="hint">同一個粉專在兩個工具名稱不同時，統一成一個名稱顯示。</p>
    <table class="tbl" id="tblPg"><thead><tr><th>試算表寫的</th><th>顯示成</th><th></th></tr></thead><tbody></tbody></table>
    <div class="add"><input id="addFrom" placeholder="試算表寫的" aria-label="試算表寫的" maxlength="40"><input id="addTo" placeholder="顯示成" aria-label="顯示成" maxlength="20"><button class="btn btn-secondary btn-sm" id="addPg" type="button">新增</button></div>
  </div>
</div>
<p class="hint set-foot">需有「修改發文紀錄的發文者別名與粉專名稱」權限才看得到這個頁籤。授權名單（員工編號 → 姓名）為唯讀，在管理頁維護。</p>`;

export async function initSettings({ api, onChange } = {}) {
  let cfg;
  try { cfg = await api.call('/fb/postlog/config'); } catch { return null; }
  if (!cfg || cfg.canEdit !== true) return null;

  // committed＝最近一次成功的後端回傳；一切儲存都以它為基底
  let committed = { posters: { ...(cfg.posters || {}) }, pages: { ...(cfg.pages || {}) }, links: { ...(cfg.links || {}) } };
  const staff = cfg.staff || {};

  // ---- 建立頁籤與面板（只在有權限時） ----
  const tabs = $('tabs');
  const tabQ = el('button', null, '查詢'); tabQ.id = 'tabQ'; tabQ.type = 'button'; tabQ.setAttribute('role', 'tab'); tabQ.setAttribute('aria-selected', 'true'); tabQ.setAttribute('aria-controls', 'paneQ');
  const tabS = el('button', null, '設定'); tabS.id = 'tabS'; tabS.type = 'button'; tabS.setAttribute('role', 'tab'); tabS.setAttribute('aria-selected', 'false'); tabS.setAttribute('aria-controls', 'paneS');
  tabs.append(tabQ, tabS);
  const paneS = el('section'); paneS.id = 'paneS'; paneS.setAttribute('role', 'tabpanel'); paneS.setAttribute('aria-label', '設定'); paneS.hidden = true;
  paneS.innerHTML = PANE_HTML;   // 靜態骨架；資料一律 textContent
  $('paneQ').after(paneS);

  // ---- 串行儲存佇列 ----
  let chain = Promise.resolve();
  // build(committed) → 下一版 { posters, pages, links }，或丟出 Error(原因)（不送出）；回傳 { ok, error, skipped }
  function enqueue(build) {
    const task = chain.then(async () => {
      let next;
      try { next = build(committed); } catch (e) { return { ok: false, error: e.message || String(e) }; }
      if (!next) return { ok: true, skipped: true };
      try {
        const res = await api.call('/fb/postlog/config', { method: 'POST', body: { posters: next.posters, pages: next.pages, links: next.links } });
        committed = { posters: { ...((res && res.posters) || next.posters) }, pages: { ...((res && res.pages) || next.pages) }, links: { ...((res && res.links) || next.links) } };
        if (onChange) onChange({ posters: committed.posters, pages: committed.pages });
        return { ok: true };
      } catch (e) { return { ok: false, error: msgOf(e), code: e && e.code }; }
    });
    chain = task.catch(() => {});
    return task;
  }
  const ownerOf = (links, acc, exceptId) => Object.keys(links).find((id) => id !== exceptId && links[id].some((a) => lc(a) === lc(acc)));

  // ---- 同事列 ----
  const rows = new Map();   // id → { row, inp, err, stat }
  const accOf = (id) => (committed.links[id] || []).join(', ');
  const setStat = (r, text, cls) => { r.stat.textContent = text; r.stat.className = 'stat' + (cls ? ' ' + cls : ''); };
  const setErr = (r, msg) => { r.err.hidden = !msg; r.err.textContent = msg || ''; r.inp.setAttribute('aria-invalid', msg ? 'true' : 'false'); };

  async function saveRow(id) {
    const r = rows.get(id), raw = r.inp.value;
    const { list, error } = parseAccounts(raw);
    if (error) { setErr(r, error); setStat(r, '未儲存', 'bad'); return; }   // 格式錯誤：保留輸入讓使用者修正
    setErr(r, ''); setStat(r, '儲存中…');
    const res = await enqueue((base) => {
      const clash = list.map((a) => [a, ownerOf(base.links, a, id)]).find(([, o]) => o);
      if (clash) throw new Error(`「${clash[0]}」已經填給 ${staff[clash[1]] || clash[1]}`);
      const poster = list.find((a) => Object.keys(base.posters).some((k) => lc(k) === lc(a)));
      if (poster) throw new Error(`「${poster}」已在「其他帳號對照」，請先移除那一筆`);
      if ((base.links[id] || []).join(',') === list.join(',')) return null;   // 沒變就不送
      const links = { ...base.links };
      if (list.length) links[id] = list; else delete links[id];
      return { posters: base.posters, pages: base.pages, links };
    });
    const typedSince = r.inp.value !== raw;   // 儲存途中又改了這格：保留新輸入，由它自己的 change 去存
    if (res.ok) {
      if (!typedSince) r.inp.value = accOf(id);
      setErr(r, ''); setStat(r, '已儲存 ✓', 'ok');
    } else {
      if (!typedSince) r.inp.value = accOf(id);
      setErr(r, String(res.error || '').replace(/[。.]+$/, '') + '，已還原成原本的值' + (res.code === 'bad_request' ? '。請重新整理後再試' : '')); setStat(r, '失敗', 'bad');
    }
    applyFilter();
  }

  function buildRows() {
    const list = $('stList');
    const ids = Object.keys(staff);
    if (!ids.length) { list.appendChild(el('div', 'stempty', '授權名單目前沒有同事')); return; }
    for (const id of ids) {
      const row = el('div', 'strow'); row.setAttribute('role', 'listitem'); row.dataset.row = id;
      const cell = el('div', 'cell');
      const inp = el('input'); inp.dataset.st = id; inp.value = accOf(id);
      inp.placeholder = '例：az38837，多個用逗號分隔'; inp.setAttribute('aria-label', `${staff[id]} 的其他工具帳號`);
      inp.autocomplete = 'off'; inp.spellcheck = false;
      const err = el('div', 'err'); err.hidden = true;
      cell.append(inp, err);
      const stat = el('div', 'stat'); stat.setAttribute('aria-live', 'polite');
      row.append(el('div', 'sid num', id), el('div', 'snm', staff[id]), cell, stat);
      list.appendChild(row);
      rows.set(id, { row, inp, err, stat });
      inp.onchange = () => saveRow(id);
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    }
  }
  // 搜尋只切換 hidden，不重建列：輸入到一半的值與狀態不會被洗掉
  function applyFilter() {
    const q = lc($('stSearch').value.trim());
    let shown = 0;
    for (const [id, r] of rows) {
      const hit = !q || lc(staff[id]).includes(q) || lc(id).includes(q) || lc(r.inp.value).includes(q) || accOf(id).toLowerCase().includes(q);
      r.row.hidden = !hit; if (hit) shown++;
    }
    $('stCount').textContent = `共 ${rows.size} 位，顯示 ${shown} 位`;
    let empty = $('stList').querySelector('.stempty[data-nomatch]');
    if (rows.size && !shown) { if (!empty) { empty = el('div', 'stempty', '沒有符合的同事'); empty.dataset.nomatch = '1'; $('stList').appendChild(empty); } }
    else if (empty) empty.remove();
  }
  $('stSearch').addEventListener('input', applyFilter);

  // ---- 其他帳號對照／粉專對照 ----
  const removeBtn = (attr, key) => {
    const b = el('button', 'btn btn-secondary btn-sm', '移除'); b.type = 'button'; b.dataset[attr] = key;
    b.setAttribute('aria-label', '移除 ' + key);
    b.onclick = async () => {
      const res = await enqueue((base) => {
        const map = { ...(attr === 'by' ? base.posters : base.pages) }; delete map[key];
        return attr === 'by' ? { ...base, posters: map } : { ...base, pages: map };
      });
      draw(); toast(res.ok ? '已儲存' : res.error);
    };
    return b;
  };
  const rowOf = (a, b, btn) => {
    const tr = el('tr'); tr.append(el('td', a && /^[A-Za-z0-9_.-]+$/.test(a) ? 'num' : null, a), el('td', null, b));
    const td = el('td'); td.appendChild(btn); tr.appendChild(td); return tr;
  };
  function draw() {
    $('tblBy').tBodies[0].replaceChildren(...Object.entries(committed.posters).map(([k, v]) => rowOf(k, v, removeBtn('by', k))));
    $('tblPg').tBodies[0].replaceChildren(...Object.entries(committed.pages).map(([k, v]) => rowOf(k, v, removeBtn('pg', k))));
  }
  async function addTo(field, k, v) {
    const res = await enqueue((base) => {
      if (field === 'posters') {
        const o = ownerOf(base.links, k, null);
        if (o) throw new Error(`「${k}」已經填給 ${staff[o] || o}，請從同事的帳號欄修改`);
      }
      return { ...base, [field]: { ...base[field], [k]: v } };
    });
    draw();
    if (res.ok) toast('已儲存'); else toast(res.error);
    return res.ok;
  }
  $('addBy').onclick = async () => {
    const k = $('addCode').value.trim(), v = $('addName').value.trim();
    if (!k || !v) return toast('代碼與名稱都要填');
    if (await addTo('posters', k, v)) { $('addCode').value = ''; $('addName').value = ''; }
  };
  $('addPg').onclick = async () => {
    const k = $('addFrom').value.trim(), v = $('addTo').value.trim();
    if (!k || !v) return toast('兩邊都要填');
    if (await addTo('pages', k, v)) { $('addFrom').value = ''; $('addTo').value = ''; }
  };

  // 頁籤：hidden 切換，保留查詢頁的條件與結果
  const show = (q) => {
    $('paneQ').hidden = !q; paneS.hidden = q;
    tabQ.setAttribute('aria-selected', String(q)); tabS.setAttribute('aria-selected', String(!q));
  };
  tabQ.onclick = () => show(true); tabS.onclick = () => show(false);
  tabs.hidden = false;
  buildRows(); applyFilter(); draw();
  return { show };
}
