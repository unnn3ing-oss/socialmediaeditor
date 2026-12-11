// =====================================================================================
// 設計：字型註冊表與載入器（網頁版專用，外掛不需要；updater.js／deploy.js 的 SKIP 會略過 design-*）
//
// 瀏覽器掛在 QPTDesign.fonts，node 用 module.exports（test/design-fonts.test.js）。
// 原則：沒用到的字型完全不發請求。google 來源用 unicode-range 分片，所以文字出現新字時要補載對應分片。
// source:'file' 若有 slices（仙人掌明體）＝分片模式：核心常用字一片先載，其餘字依 unicode-range 分片，輸入出現片外字時才補載對應分片
// （沿用 ensureText）；分片表由 scripts/split-cactus-font.py 產生在 design-font-slices.js。原整檔 woff2 保留作備援，分片表缺席時退回整檔。
// 載入失敗不拋錯：狀態設為 failed、resolve false，畫面維持備用字型，不阻擋編輯與匯出。
// 與 edit-fx.js 的載入器同一種模式，但依接縫原則自備一份，不引用它。
// =====================================================================================
(function (root) {
  'use strict';

  const SANS_FALLBACK = '"PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif';
  const SERIF_FALLBACK = '"Noto Serif TC", "Songti TC", "PMingLiU", "MingLiU", serif';
  const GOOGLE_CSS = 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@900&family=Noto+Serif+TC:wght@400;700&display=swap';
  const COMPANY_ID = 'WHZ-Heavy';        // 公司字型：只有取得 font.title 時才出現
  const PUBLIC_DEFAULT_ID = 'noto-sans-tc-900';
  const SAMPLE = '字體測試ABC123';

  // ---- 分片表（仙人掌明體）：瀏覽器由 design-font-slices.js 先掛在 QPTDesign.fontSlices；node 直接 require ----
  function loadSliceTable(root) {
    const q = root.QPTDesign && root.QPTDesign.fontSlices;
    if (q) return q;
    try { if (typeof require === 'function') return require('./design-font-slices.js'); } catch (e) { /* 沒有分片表：退回整檔 */ }
    return {};
  }
  // 字型檔網址：優先相對「本腳本」解析。發布包裡本腳本被改指向 /_v/<雜湊>/…（見 build-dist.js），字型就跟著走長快取副本；
  // 取不到本腳本網址（node、舊環境）時維持原本相對文件的字串。
  const SCRIPT_SRC = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || '';
  function fileUrl(rel) {
    if (!SCRIPT_SRC) return rel;
    try { return new URL(rel, SCRIPT_SRC).href; } catch (e) { return rel; }
  }

  // "41-5A,3000" → [[0x41,0x5A],[0x3000,0x3000]]
  function parseRanges(str) {
    const out = [];
    for (const part of String(str || '').split(',')) {
      const m = /^\s*([0-9a-f]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
      if (!m) continue;
      const lo = parseInt(m[1], 16), hi = m[2] ? parseInt(m[2], 16) : lo;
      out.push([lo, hi]);
    }
    return out;
  }
  // 把所有分片的碼位範圍攤平排序，之後用二分搜尋找出「某字在哪一片」；各片互不重疊（有重疊時先出現的片優先）
  function buildSliceIndex(slices) {
    const flat = [];
    (slices || []).forEach((s, i) => { for (const [lo, hi] of parseRanges(s.ranges)) flat.push([lo, hi, i]); });
    flat.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    function find(cp) {
      let lo = 0, hi = flat.length - 1, hit = -1;
      while (lo <= hi) {            // 找最後一個 start <= cp 的範圍
        const mid = (lo + hi) >> 1;
        if (flat[mid][0] <= cp) { hit = mid; lo = mid + 1; } else hi = mid - 1;
      }
      // 範圍不重疊時只看 hit；保險起見往前掃幾筆（重疊時 hi 較大者可能在前面）
      for (let k = hit; k >= 0 && k > hit - 4; k--) if (flat[k][0] <= cp && cp <= flat[k][1]) return flat[k][2];
      return -1;
    }
    return { find, size: flat.length };
  }
  // 一段文字需要哪些分片（字型沒有的字略過；空白字元若字型有字寬也算，不能略過）→ 升冪的分片編號陣列
  function slicesForText(index, text) {
    const need = new Set();
    for (const ch of String(text || '')) {
      const i = index.find(ch.codePointAt(0));
      if (i >= 0) need.add(i);
    }
    return [...need].sort((a, b) => a - b);
  }
  // FontFace 的 unicodeRange 描述子字串
  function toUnicodeRange(str) {
    return parseRanges(str).map(([lo, hi]) => (lo === hi ? 'U+' + lo.toString(16).toUpperCase() : 'U+' + lo.toString(16).toUpperCase() + '-' + hi.toString(16).toUpperCase())).join(',');
  }

  // 順序即選單順序
  const FONTS = [
    { id: COMPANY_ID, name: '粗體（預設）', family: 'WHZ-Heavy', weight: 400, source: 'blobfile', company: true, fallback: SANS_FALLBACK },
    { id: PUBLIC_DEFAULT_ID, name: '粗體（預設）', family: 'Noto Sans TC', weight: 900, source: 'google', fallback: SANS_FALLBACK },
    { id: 'noto-serif-tc-400', name: '思源宋體', family: 'Noto Serif TC', weight: 400, source: 'google', fallback: SERIF_FALLBACK },
    { id: 'noto-serif-tc-700', name: '思源宋體 粗', family: 'Noto Serif TC', weight: 700, source: 'google', fallback: SERIF_FALLBACK },
    { id: 'cactus', name: '仙人掌明體', family: 'Cactus Classical Serif', weight: 400, source: 'file', url: 'fonts/cactus-classical-serif.woff2', slices: 'cactus', fallback: SERIF_FALLBACK },
    { id: 'system', name: '系統黑體', family: null, weight: 400, source: 'system', fallback: SANS_FALLBACK },
  ];
  const BY_ID = {};
  for (const f of FONTS) BY_ID[f.id] = f;
  const COMPANY_FONT = BY_ID[COMPANY_ID];

  function createFonts(env) {
    env = env || {};
    const doc = env.document;
    const FontFaceCtor = env.FontFace;
    const setT = env.setTimeout || (typeof setTimeout !== 'undefined' ? setTimeout : null);
    const clearT = env.clearTimeout || (typeof clearTimeout !== 'undefined' ? clearTimeout : () => {});

    const states = {};              // id → 'loading'|'loaded'|'failed'（沒有 = idle）
    const baseLoads = {};           // id → Promise<boolean>（字型本身的載入，只做一次）
    const requested = {};           // id → Set<字元>（google 字型已要求過的字）
    const tables = env.fontSlices || loadSliceTable(root);   // 分片表（node 測試可由 env.fontSlices 注入）
    const sliceInfo = {};           // id → { list, index, faces:[FontFace], started:Map<編號, Promise<boolean>> }（分片模式的字型才有）
    const listeners = new Set();
    let gen = 0;
    let linkAdded = false;

    // 公司字型網址（有密碼時由 tool.js 設定）；沒設就不提供 WHZ-Heavy，預設改 Noto Sans TC 900
    let titleUrl = env.titleUrl || null;
    const hasCompany = () => !!titleUrl;
    const defaultId = () => (hasCompany() ? COMPANY_ID : PUBLIC_DEFAULT_ID);
    const usable = f => !!f && (!f.company || hasCompany());
    const get = id => (usable(BY_ID[id]) ? BY_ID[id] : BY_ID[defaultId()]);
    function configure(opts) { if (opts && opts.titleUrl) titleUrl = opts.titleUrl; }
    function notify(id, what) {
      for (const cb of [...listeners]) { try { cb(id, what); } catch (e) { /* 通知失敗不影響其他人 */ } }
    }
    function setState(id, st) { states[id] = st; notify(id, st); }
    function bump() { gen++; }

    function state(id) {
      const f = BY_ID[id];
      if (!usable(f)) return states[defaultId()] || 'idle';
      if (f.source === 'system') return 'loaded';
      return states[id] || 'idle';
    }
    function list() { return FONTS.filter(usable).map(f => ({ id: f.id, name: f.name, state: state(f.id) })); }
    const resolve = id => get(id).id;

    function fontCss(id, size) {
      const f = get(id);
      const fam = f.family ? `"${f.family}", ` : '';
      return `${f.weight} ${size}px ${fam}${f.fallback}`;
    }

    const hasFonts = () => !!(doc && doc.fonts && typeof doc.fonts.load === 'function');
    // 插入 Google Fonts 樣式表（只插一次），回傳「樣式表載好」的 Promise。
    // 要等樣式表載好才能 document.fonts.load：否則 @font-face 還沒註冊，load 會立刻回空陣列，被誤當成「已載入」；
    // 樣式表載入失敗（離線、被擋）時 reject，字型狀態就會變成 failed。沒有 load 事件可等的環境（node 測試的 stub）直接視為載好。
    let linkReady = null;
    function ensureLink() {
      if (linkReady) return linkReady;
      if (linkAdded || !doc || !doc.createElement || !doc.head) return (linkReady = Promise.resolve());
      linkAdded = true;
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = GOOGLE_CSS;
      if (typeof link.addEventListener === 'function') {
        linkReady = new Promise((res, rej) => {
          link.addEventListener('load', () => res(), { once: true });
          link.addEventListener('error', () => rej(new Error('Google Fonts 樣式表載入失敗')), { once: true });
        });
        linkReady.catch(() => {});
      } else linkReady = Promise.resolve();
      doc.head.appendChild(link);
      return linkReady;
    }
    const spec = f => `${f.weight} 80px "${f.family}"`;

    // 分片模式：file 字型有分片表才啟用（沒有就走整檔）
    const sliceList = f => (f.source === 'file' && f.slices && tables && Array.isArray(tables[f.slices]) && tables[f.slices].length ? tables[f.slices] : null);
    const isChunked = f => !!sliceList(f);
    function sliceState(f) {
      let st = sliceInfo[f.id];
      if (!st) {
        const list = sliceList(f);
        st = sliceInfo[f.id] = { list, index: buildSliceIndex(list), faces: [], started: new Map() };
      }
      return st;
    }
    // 開始載入指定分片（已開始就沿用同一個 Promise；失敗會清掉，下次輸入同一個字會重試）
    function startSlices(f, ids) {
      const st = sliceState(f);
      const jobs = [];
      for (const i of ids) {
        let p = st.started.get(i);
        if (!p) {
          const face = st.faces[i];
          p = Promise.resolve().then(() => face.load()).then(() => true, () => { st.started.delete(i); return false; });
          st.started.set(i, p);
        }
        jobs.push(p);
      }
      return Promise.all(jobs).then(r => { if (!r.every(Boolean)) throw new Error('字型分片載入失敗'); });
    }

    // 一次 document.fonts.load；成功 → gen+1 並通知 loaded，失敗 → failed
    function runLoad(id, promiseFn) {
      let p;
      try { p = Promise.resolve(promiseFn()); } catch (e) { p = Promise.reject(e); }
      return p.then(() => { bump(); setState(id, 'loaded'); return true; },
        () => { bump(); setState(id, 'failed'); return false; });
    }

    function load(id) {
      const f = get(id);
      id = f.id;
      if (f.source === 'system') return Promise.resolve(true);
      if (baseLoads[id]) return baseLoads[id];
      let p;
      if (f.source === 'blobfile') {
        if (!doc || !doc.fonts || typeof FontFaceCtor !== 'function' || !titleUrl) {
          p = Promise.resolve(false); bump(); setState(id, 'failed');
        } else {
          setState(id, 'loading');
          p = runLoad(id, () => {
            const face = new FontFaceCtor(f.family, `url("${titleUrl}")`, { display: 'swap' });
            return Promise.resolve(face.load()).then(loaded => { doc.fonts.add(loaded || face); });
          });
        }
      } else if (f.source === 'google') {
        if (!hasFonts()) p = Promise.resolve(false);
        else {
          setState(id, 'loading');
          const linkP = ensureLink();
          const set = requested[id] || (requested[id] = new Set());
          for (const ch of SAMPLE) set.add(ch);
          p = runLoad(id, () => linkP.then(() => doc.fonts.load(spec(f), SAMPLE)));
        }
      } else if (f.source === 'file') {
        if (!doc || !doc.fonts || typeof FontFaceCtor !== 'function') {
          p = Promise.resolve(false); bump(); setState(id, 'failed');
        } else {
          setState(id, 'loading');
          if (isChunked(f)) {
            // 分片：每片一個 FontFace（帶 unicodeRange）全部先註冊，讓瀏覽器知道各字該找哪一片；只實際下載核心片（編號 0）與已出現文字用到的片
            p = runLoad(id, () => {
              const st = sliceState(f);
              st.list.forEach((s, i) => {
                const face = new FontFaceCtor(f.family, `url("${fileUrl('fonts/' + s.file)}") format("woff2")`, { display: 'swap', unicodeRange: toUnicodeRange(s.ranges) });
                st.faces[i] = face;
                doc.fonts.add(face);
              });
              const set = requested[id] || (requested[id] = new Set());
              for (const ch of SAMPLE) set.add(ch);
              const need = new Set([0, ...slicesForText(st.index, [...set].join(''))]);
              return startSlices(f, [...need]);
            });
          } else {
            p = runLoad(id, () => {
              const face = new FontFaceCtor(f.family, `url("${fileUrl(f.url)}") format("woff2")`, { display: 'swap' });
              return Promise.resolve(face.load()).then(loaded => { doc.fonts.add(loaded || face); });
            });
          }
        }
      } else p = Promise.resolve(true);
      baseLoads[id] = p;
      return p;
    }

    // 只對這個字型還沒要求過的新字元發請求（google 分片）；沒有新字元就不發請求
    function ensureText(id, text) {
      const f = get(id);
      id = f.id;
      if (isChunked(f)) return ensureChunked(f, text);
      if (f.source !== 'google') return load(id);
      const set = requested[id] || (requested[id] = new Set());
      const fresh = [];
      for (const ch of String(text || '')) {
        if (/\s/.test(ch) || set.has(ch)) continue;
        set.add(ch); fresh.push(ch);
      }
      if (!fresh.length) return states[id] === 'failed' ? Promise.resolve(false) : (baseLoads[id] || Promise.resolve(true));
      if (!hasFonts()) return Promise.resolve(false);
      const linkP = ensureLink();
      if (!states[id]) setState(id, 'loading');
      return runLoad(id, () => linkP.then(() => doc.fonts.load(spec(f), fresh.join(''))));
    }

    // 分片字型的補載：算出文字用到哪些分片，只對「還沒開始載」的片發請求；全都載過就不發請求
    function ensureChunked(f, text) {
      const id = f.id;
      const set = requested[id] || (requested[id] = new Set());
      for (const ch of String(text || '')) if (!/\s/.test(ch)) set.add(ch);
      return load(id).then(ok => {
        if (!ok) return false;
        const st = sliceState(f);
        const todo = slicesForText(st.index, text).filter(i => !st.started.has(i));
        if (!todo.length) return states[id] !== 'failed';
        setState(id, 'loading');
        return runLoad(id, () => startSlices(f, todo));
      });
    }

    // 匯出前呼叫：等文件用到的所有字型（與其文字分片）載好；最多等 timeout，超時回 false（用備用字型繼續）
    function ready(docu, opts) {
      const timeout = opts && opts.timeout != null ? opts.timeout : 10000;
      const texts = {};
      for (const pg of (docu && docu.pages) || []) {
        for (const o of (pg && pg.objects) || []) {
          if (!o || o.type !== 'text') continue;
          const id = get(o.font).id;
          texts[id] = (texts[id] || '') + (o.text || '');
        }
      }
      const jobs = Object.keys(texts).map(id =>
        load(id).then(ok => (get(id).source === 'google' || isChunked(get(id)) ? ensureText(id, texts[id]).then(ok2 => ok && ok2) : ok)));
      const all = Promise.all(jobs).then(r => r.every(Boolean));
      if (!setT) return all;
      let timer;
      const timeoutP = new Promise(res => { timer = setT(() => res(false), timeout); });
      return Promise.race([all, timeoutP]).then(v => { clearT(timer); return v; });
    }

    function onFontLoad(cb) { listeners.add(cb); return () => listeners.delete(cb); }

    return { list, fontCss, state, load, ensureText, ready, onFontLoad, configure, resolve, defaultId, gen: () => gen };
  }

  const api = { createFonts, FONTS, GOOGLE_CSS, COMPANY_ID, PUBLIC_DEFAULT_ID, parseRanges, buildSliceIndex, slicesForText, toUnicodeRange };
  const Q = root.QPTDesign = root.QPTDesign || {};
  if (root.document) Q.fonts = createFonts(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
