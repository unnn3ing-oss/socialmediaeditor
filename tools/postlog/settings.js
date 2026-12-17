// 發文紀錄：設定頁籤（發文者名稱對照、粉專名稱對照；授權名單唯讀）
//   GET/POST /fb/postlog/config；POST 一律送完整 { posters, pages }，成功才採用後端回傳的結果
//   只有 canEdit 為 true 才顯示頁籤；讀不到設定＝沒有設定頁籤，不影響查詢頁。所有資料一律 textContent
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const msgOf = (e) => (e && e.code && e.message) || '連不上伺服器，請稍後再試';

let toastTimer = 0;
function toast(t) {
  const x = $('toast'); x.textContent = t; x.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { x.hidden = true; }, 3200);
}

export async function initSettings({ api, onChange } = {}) {
  let cfg;
  try { cfg = await api.call('/fb/postlog/config'); } catch { return null; }
  if (!cfg || cfg.canEdit !== true) return null;

  let posters = { ...(cfg.posters || {}) }, pages = { ...(cfg.pages || {}) };
  const staff = cfg.staff || {};
  let busy = false;

  const removeBtn = (attr, key) => {
    const b = el('button', 'btn btn-secondary btn-sm', '移除'); b.type = 'button'; b.dataset[attr] = key;
    b.setAttribute('aria-label', '移除 ' + key);
    b.onclick = () => { const next = { ...(attr === 'by' ? posters : pages) }; delete next[key]; save(attr === 'by' ? { posters: next, pages } : { posters, pages: next }); };
    return b;
  };
  const rowOf = (a, b, btn, cls) => {
    const tr = el('tr', cls); tr.append(el('td', cls === 'ro' || a ? 'num' : null, a), el('td', null, b));
    const td = el('td'); if (btn) td.appendChild(btn); tr.appendChild(td); return tr;
  };
  function draw() {
    $('tblBy').tBodies[0].replaceChildren(
      ...Object.entries(posters).map(([k, v]) => rowOf(k, v, removeBtn('by', k))),
      ...Object.entries(staff).map(([k, v]) => rowOf(k, v + '（授權名單）', null, 'ro')));
    $('tblPg').tBodies[0].replaceChildren(...Object.entries(pages).map(([k, v]) => rowOf(k, v, removeBtn('pg', k))));
    for (const b of $('paneS').querySelectorAll('button')) b.disabled = busy;
  }
  // 成功才採用後端回傳；失敗不動本地，回傳 false
  async function save(next) {
    if (busy) return false;
    busy = true; draw();
    try {
      const res = await api.call('/fb/postlog/config', { method: 'POST', body: { posters: next.posters, pages: next.pages } });
      posters = { ...((res && res.posters) || next.posters) }; pages = { ...((res && res.pages) || next.pages) };
      busy = false; draw();
      toast('已儲存');
      if (onChange) onChange({ posters, pages });
      return true;
    } catch (e) {
      busy = false; draw();
      toast(msgOf(e));
      return false;
    }
  }

  $('addBy').onclick = async () => {
    const k = $('addCode').value.trim(), v = $('addName').value.trim();
    if (!k || !v) return toast('代碼與名稱都要填');
    if (await save({ posters: { ...posters, [k]: v }, pages })) { $('addCode').value = ''; $('addName').value = ''; }
  };
  $('addPg').onclick = async () => {
    const k = $('addFrom').value.trim(), v = $('addTo').value.trim();
    if (!k || !v) return toast('兩邊都要填');
    if (await save({ posters, pages: { ...pages, [k]: v } })) { $('addFrom').value = ''; $('addTo').value = ''; }
  };

  // 頁籤：hidden 切換，保留查詢頁的條件與結果
  const show = (q) => {
    $('paneQ').hidden = !q; $('paneS').hidden = q;
    $('tabQ').setAttribute('aria-selected', String(q)); $('tabS').setAttribute('aria-selected', String(!q));
  };
  $('tabQ').onclick = () => show(true); $('tabS').onclick = () => show(false);
  $('tabs').hidden = false;
  draw();
  return { show };
}
