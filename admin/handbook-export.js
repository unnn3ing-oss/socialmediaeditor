// 管理頁「工作手冊」的文件匯出分頁：DOCX、列印／存成 PDF、受限的 JSON 備份與還原。
//   內容與權限由後端決定（/handbook/admin/export），版本在進分頁時鎖定；產檔時重新向後端要一次並重抓圖片。
import { askConfirm } from '../ui/confirm.js';
import { buildDoc, buildDocx, shotsOf } from './handbook-doc.js';
import { buildZip, readZip } from './handbook-zip.js';

const FORMATS = [['DOCX', 'DOCX 編修'], ['PDF', 'PDF 閱讀列印'], ['JSON', 'JSON 受限備份']];
const SCOPES = [['all', '全部'], ['cat', '分類'], ['many', '多篇'], ['one', '單篇']];
const pad = (v) => String(v).padStart(2, '0');
const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const sha256 = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
};
const btn = (text, onClick, attrs = {}) => el('button', { type: 'button', ...attrs, on: { click: onClick } }, text);

function save(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// 文件模型 → 紙張預覽／列印用的 DOM
function paper(doc, shots, num) {
  return el('article', { class: 'hb-paper' + (num ? ' hb-num' : '') }, doc.map((n) => {
    if (n.t === 'meta') return el('p', { class: 'hb-meta' }, n.text);
    if (n.t === 'toc') return el('nav', {}, el('b', {}, '目錄'), el('ol', {}, n.items.map((t) => el('li', {}, t))));
    if (n.t === 'h1') return el('h2', {}, n.text);
    if (n.t === 'h2') return el('h3', {}, n.text);
    if (n.t === 'h3') return el('h4', {}, n.text);
    if (n.t === 'p') return el('p', {}, n.text);
    if (n.t === 'list') return el(n.kind === 'ordered' ? 'ol' : 'ul', { class: n.kind === 'check' ? 'hb-checks' : null }, n.items.map((t) => el('li', {}, t)));
    if (n.t === 'table') {
      const [head = [], ...rows] = n.rows;
      return el('table', {}, el('thead', {}, el('tr', {}, head.map((c) => el('th', {}, String(c))))), el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, String(c)))))));
    }
    const shot = shots.get(n.key);
    return el('figure', {}, shot ? el('img', { src: shot.url, alt: n.caption }) : el('p', {}, '（圖片載入失敗）'), el('figcaption', {}, n.caption));
  }));
}

// 截圖＋框＋編號＋箭頭畫成一張 PNG
async function annotate(blob, shot) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = Math.min(1600, img.naturalWidth || 1280);
    const h = Math.round((w * (img.naturalHeight || 720)) / (img.naturalWidth || 1280));
    const canvas = el('canvas', { width: w, height: h });
    const g = canvas.getContext('2d');
    g.drawImage(img, 0, 0, w, h);
    const box = shot.box;
    if (box) {
      const x = box.x * w, y = box.y * h, bw = box.w * w, bh = box.h * h, u = w / 100;
      g.strokeStyle = g.fillStyle = '#d9480f';
      g.lineWidth = u * 0.45;
      g.strokeRect(x, y, bw, bh);
      // 箭頭從框外比較寬的那一側指進來
      const down = y + bh / 2 < h / 2;
      const tipX = x + bw / 2, tipY = down ? y + bh : y, tailY = down ? Math.min(h - 2 * u, tipY + 8 * u) : Math.max(2 * u, tipY - 8 * u);
      const dir = down ? 1 : -1;
      g.beginPath(); g.moveTo(tipX, tailY); g.lineTo(tipX, tipY + dir * u * 1.6); g.stroke();
      g.beginPath(); g.moveTo(tipX, tipY); g.lineTo(tipX - u * 1.2, tipY + dir * u * 1.9); g.lineTo(tipX + u * 1.2, tipY + dir * u * 1.9); g.fill();
      const r = u * 2, cx = Math.max(r, x), cy = Math.max(r, y);
      g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = `700 ${r * 1.2}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(shot.n), cx, cy);
    }
    const png = await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('圖片轉檔失敗。'))), 'image/png'));
    return { bytes: new Uint8Array(await png.arrayBuffer()), w, h, url: URL.createObjectURL(png) };
  } finally { URL.revokeObjectURL(url); }
}

export function createExport({ api, call, note }) {
  let epoch = 0, urls = [], state = null, printCleanup = null;
  const dropUrls = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
  function endPrint() { printCleanup?.(); printCleanup = null; }
  function clear() { epoch++; endPrint(); dropUrls(); state = null; }

  const imageBlob = async (ref) => (ref.startsWith('img:')
    ? (await api.call('/handbook/image/' + ref.slice(4), { raw: true })).blob()
    : (await fetch(`../tools/handbook/demo/${ref.slice('demo:'.length)}.svg`)).blob());

  async function render(doc) {
    const shots = new Map();
    for (const s of shotsOf(doc)) {
      try {
        const out = await annotate(await imageBlob(s.ref), s);
        urls.push(out.url);
        shots.set(s.key, out);
      } catch (e) { if (e.code === 'unauthorized' || e.code === 'fb_no_perm') throw e; }
    }
    return shots;
  }

  async function show(root, me, failed) {
    const mine = ++epoch;
    dropUrls();
    const all = await call('/export?old=1');
    if (mine !== epoch) return;
    const cats = [...new Set(all.articles.map((a) => a.cat))];
    state = { fmt: 'DOCX', scope: 'all', cat: cats[0] || '', one: all.articles[0]?.id || '', many: all.articles.map((a) => a.id), img: true, meta: true, toc: true, num: true, old: false, compare: false };
    const s = state;
    let seq = 0;

    const query = (old) => {
      const q = new URLSearchParams({ v: all.version, old: old ? '1' : '0' });
      if (s.scope === 'cat') q.set('cat', s.cat);
      if (s.scope === 'one') q.set('ids', s.one);
      if (s.scope === 'many') q.set('ids', s.many.join(',') || '-');
      return '/export?' + q;
    };
    const make = async (old) => {
      const data = await call(query(old));
      const doc = buildDoc(data, { img: s.img, meta: s.meta, toc: s.toc });
      return { data, doc };
    };
    const run = (fn) => async () => { try { note('產生中…'); await fn(); } catch (e) { failed(e); } };

    const controls = el('div', { class: 'hb-export' });
    const info = el('p', { class: 'hb-sub' });
    const preview = el('div', { class: 'hb-preview' });

    async function refresh() {
      const turn = ++seq;
      const stale = () => turn !== seq || mine !== epoch;
      if (s.fmt === 'JSON') { info.textContent = '完整備份固定包含歷史、草稿、版本與截圖，不含帳號、密鑰與個人閱讀紀錄。'; preview.replaceChildren(); return; }
      if (!all.version) { info.textContent = '還沒有發布過任何內容，沒有東西可以匯出。'; preview.replaceChildren(); return; }
      const views = [];
      for (const old of s.compare ? [false, true] : [s.old]) {
        const { data, doc } = await make(old);
        const shots = await render(doc);
        if (stale()) return;
        views.push({ old, data, node: paper(doc, shots, s.num) });
      }
      const last = views[views.length - 1].data;
      const off = last.articles.reduce((n, a) => n + a.blocks.filter((b) => b.off).length, 0);
      info.textContent = `鎖定發布版 v${all.version}・${last.articles.length} 篇・停用區塊 ${off} 個`;
      preview.className = 'hb-preview' + (s.compare ? ' two' : '');
      preview.replaceChildren(...views.map((v) => el('div', {}, s.compare ? el('b', {}, v.old ? '含歷史匯出' : '一般匯出') : null, v.node)));
    }

    const docx = run(async () => {
      const { doc } = await make(s.old);
      const bytes = buildDocx(doc, await render(doc), { num: s.num });
      await call(query(s.old));   // 下載前再驗一次權限
      if (mine !== epoch) return;
      save(bytes, `工作手冊_v${all.version}_${stamp()}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      note('DOCX 已下載。目錄頁碼要在 Word 裡按「更新功能變數」。');
    });

    const print = run(async () => {
      endPrint();
      const { doc } = await make(s.old);
      const node = paper(doc, await render(doc), s.num);
      await Promise.all([...node.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
      if (mine !== epoch) return;
      const host = el('div', { id: 'hbPrint' }, node);
      const page = el('style', {}, `@page { size: A4; margin: 18mm; ${s.num ? '@bottom-center { content: counter(page); font-size: 10pt; }' : ''} }`);
      const title = document.title;
      document.head.append(page);
      document.body.append(host);
      document.body.classList.add('hb-printing');
      document.title = `工作手冊_v${all.version}_${stamp()}`;
      printCleanup = () => { host.remove(); page.remove(); document.body.classList.remove('hb-printing'); document.title = title; };
      addEventListener('afterprint', endPrint, { once: true });
      note('在列印視窗把目的地選成「另存為 PDF」。');
      window.print();
    });

    const backup = run(async () => {
      const data = await call('/backup');
      const files = [{ name: 'backup.json', bytes: new TextEncoder().encode(JSON.stringify(data)) }];
      for (const i of data.images) {
        const bytes = new Uint8Array(await (await imageBlob('img:' + i.id)).arrayBuffer());
        if (await sha256(bytes) !== i.sha256) throw new Error(`圖片「${i.name || i.id}」下載不完整，請再試一次。`);
        files.push({ name: 'images/' + i.id, bytes });
      }
      if (mine !== epoch) return;
      save(buildZip(files), `工作手冊備份_${stamp()}.zip`, 'application/zip');
      note(`備份已下載：${data.versions.length} 個版本、${data.drafts.length} 份草稿、${data.images.length} 張圖。裡面是內部資料，請放在受管控的位置。`);
    });

    async function restore(file) {
      try {
        note('檢查備份檔…');
        const files = new Map(readZip(new Uint8Array(await file.arrayBuffer())).map((e) => [e.name, e.bytes]));
        let data = null;
        try { data = JSON.parse(new TextDecoder().decode(files.get('backup.json'))); } catch { data = null; }
        if (data?.format !== 'tbx-handbook-backup') throw new Error('這不是工作手冊的備份檔，或檔案已損壞。');
        for (const i of data.images) {
          const bytes = files.get('images/' + i.id);
          if (!bytes || await sha256(bytes) !== i.sha256) throw new Error('備份裡的圖片缺漏或損壞，沒有還原任何資料。');
        }
        note('');
        if (!await askConfirm({ title: '還原這份備份？', message: `${data.versions.length} 個版本、${data.drafts.length} 份草稿、${data.images.length} 張圖。只能還原到空的手冊，不會覆蓋既有內容。`, okText: '還原' })) return;
        note('還原中…');
        for (const i of data.images) await api.call(`/handbook/admin/restore-image?id=${i.id}&sha256=${i.sha256}`, { method: 'POST', body: files.get('images/' + i.id), binary: true });
        await call('/restore-backup', { id: 'backup', backup: data });
        controls.querySelector('#hbRestore')?.closest('label').remove();
        note('已還原。到「內容管理」確認文章。');
      } catch (e) { failed(e); }
    }

    function draw() {
      const seg = (name, items, key) => el('div', { class: 'hb-row', role: 'group', 'aria-label': name }, el('b', {}, name),
        items.map(([v, t]) => btn(t, () => { s[key] = v; draw(); controls.querySelector(`[data-${key}="${v}"]`).focus({ preventScroll: true }); }, { 'data-fmt': key === 'fmt' ? v : null, 'data-scope': key === 'scope' ? v : null, 'aria-pressed': String(s[key] === v), class: 'hb-seg' })));
      const check = (key, text, set) => el('label', { class: 'hb-check' }, el('input', { type: 'checkbox', ...((set ? set.has() : s[key]) ? { checked: true } : {}), on: { change: (e) => { if (set) set.put(e.target.checked); else s[key] = e.target.checked; refresh().catch(failed); } } }), text);
      const select = (key, items) => el('select', { 'aria-label': '選擇範圍', on: { change: (e) => { s[key] = e.target.value; refresh().catch(failed); } } }, items.map(([v, t]) => el('option', { value: v, ...(s[key] === v ? { selected: true } : {}) }, t)));
      const json = s.fmt === 'JSON';
      controls.replaceChildren(...[
        seg('格式', me.sys ? FORMATS : FORMATS.slice(0, 2), 'fmt'),
        ...(json ? [] : [
          seg('範圍', SCOPES, 'scope'),
          s.scope === 'cat' ? select('cat', cats.map((c) => [c, c])) : null,
          s.scope === 'one' ? select('one', all.articles.map((a) => [a.id, a.title])) : null,
          s.scope === 'many' ? el('div', { class: 'hb-row' }, all.articles.map((a) => check('many', a.title, { has: () => s.many.includes(a.id), put: (on) => { s.many = on ? [...s.many, a.id] : s.many.filter((x) => x !== a.id); } }))) : null,
          el('div', { class: 'hb-row' }, check('img', '圖片'), check('meta', '版本資訊'), check('toc', '目錄'), check('num', '頁碼'), check('old', '包含已停用的做法'), check('compare', '對照一般／含歷史')),
        ]),
        el('div', { class: 'hb-row' }, info,
          s.fmt === 'DOCX' ? btn('下載 DOCX', docx, { class: 'primary', disabled: !all.version }) : null,
          s.fmt === 'PDF' ? btn('列印／存成 PDF', print, { class: 'primary', disabled: !all.version }) : null,
          json ? btn('下載完整備份', backup, { class: 'primary' }) : null),
        json && !all.version ? el('label', { class: 'hb-upload' }, '還原備份（只限空的手冊）', el('input', { type: 'file', id: 'hbRestore', class: 'hb-file', accept: '.zip', on: { change: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); } } })) : null,
      ].filter(Boolean));   // replaceChildren 會把 null 印成文字
      refresh().catch(failed);
    }

    root.replaceChildren(controls, preview);
    draw();
  }

  return { show, clear };
}
