// FB RUNDOWN Apps Script 補丁：影片「草稿」「被多文的粉專」「放待排 2359」填今天欄右邊的預留格（貼法見 docs/rundown-gs-draft-slot.md）
// 這段貼在 rundown.gs 最後面；用到 rundown.gs 原有的 rdStr、rdFindSection、rdBlocks、rdFindSheetName、rdFindDateCol、rdPad。
// 不插新列；只把格子文字換成 純影/SLUG（Reels/SLUG）並置中，其他格式保留預留格原本的（本來就是綠色）。
//
// 規則（今天欄＝x，看右邊第 1～8 欄）
//   草稿：只找現在前後 3 小時內的時段區塊，由近到遠（2026-12-26）；多文：從「現在」所在區塊開始，再往前後相近的區塊找：
//   橫式草稿：標記「純影已上傳」下面第一格「純影/」；標記「草稿內」下面第一格「純影/」或「網新/」
//   Reels 草稿：標記含「2359」（例：2359、排2359）下面第一格「reels/」（不分大小寫）
//   以上都沒有空格 → 同區塊其他欄（不含「多文」欄）的第一格「純影/」（Reels：「reels/」）
//   多文：標記「多文」或「多文內」下面，最後一格有內容的下面第一格「純影/」（沒有就失敗，不退回別欄）
// 2026-12-25「純影已上傳」欄改規則：預留格用完**不寫到欄位下面**，往右接同標題欄的「純影/」（超過第 8 欄也接）；
//   每欄都沒預留格才在右邊加一欄：寫同樣的標題，並鋪和最右欄同數量的「純影/」（沿用原格式）。下面的「欄滿」規則只剩其他標記欄使用。
// 2026-12-14 追加（欄滿自動換欄）：每個標記欄往下最多 RDSL_CAP（15）格內容（標題不算）；找不到可填的預留格時：
//   1. 原標記欄下面還沒滿 15 → 寫在內容下面第一個空白格（區塊裡沒空間 → 在區塊最後一列下面插 2 列）
//   2. 滿了 → 往右找：同標題的欄（先前自動換出來的）接著填；空欄（標題格空、下面只有空白或預留格）直接寫並覆蓋預留格；
//      有別的東西 → 只在這個區塊的列範圍把該欄起的格子往右推一欄（insertCells），再寫
//      新的欄第一格寫標題（和原標記同字、同格式），內容從標題下一格開始
//   3. 寫入的格子若是區塊最後一列（貼近下一個時段），在區塊最後一列下面插入一整列，兩個時段之間至少留一列
// 回傳多了：header:{row,col,text}、insertCells:{from,to,col}、insertRows:{after,n}、gapAfter（0 起算＝插在該列後面）
// 標記＝不含「/」的格子（避免「4042359/文字/…」被當成 2359）；比對前去掉空白。

var RDSL_SPAN = 8, RDSL_DRAFT_NEAR = 180;   // 草稿只填現在前後 3 小時內的時段
function rdslNorm(v) { return String(v == null ? '' : v).replace(/\s+/g, ''); }
function rdslMarker(v) {
  var s = rdslNorm(v);
  if (!s || s.indexOf('/') >= 0) return '';
  if (s === '純影已上傳') return 'video';
  if (s === '草稿內') return 'draft';
  if (s === '多文' || s === '多文內') return 'cross';
  if (s.indexOf('2359') >= 0) return 'reel';
  return '';
}
function rdslIs(v, list) { var s = rdslNorm(v).toLowerCase(); return list.indexOf(s) >= 0; }
// 這種標記收哪些預留格；slot 不用這種標記回 null
function rdslAccept(mark, slot, kind) {
  if (slot === 'cross') return mark === 'cross' ? ['純影/'] : null;
  if (kind === 'reel') return mark === 'reel' ? ['reels/'] : null;
  if (mark === 'video') return ['純影/'];
  if (mark === 'draft') return ['純影/', '網新/'];
  return null;
}
// 區塊找的順序：現在所在的區塊、再往後、往前交替
function rdslOrder(blocks, want) {
  var cur = 0;
  blocks.forEach(function (b, i) { if (b.min <= want && (blocks[cur].min > want || b.min > blocks[cur].min)) cur = i; });
  var out = [cur];
  for (var d = 1; out.length < blocks.length; d++) {
    if (cur + d < blocks.length) out.push(cur + d);
    if (cur - d >= 0) out.push(cur - d);
  }
  return out.map(function (i) { return blocks[i]; });
}
// 前後 near 分鐘內的區塊，由近到遠（一樣近先找較晚的）
function rdslNear(blocks, want, near) {
  return blocks.filter(function (b) { return Math.abs(b.min - want) <= near; })
    .sort(function (a, b) { return Math.abs(a.min - want) - Math.abs(b.min - want) || b.min - a.min; });
}
// 這一欄在區塊裡的標記（第一個標記格）：{ row, mark } 或 null
function rdslMarkOf(V, blk, c) {
  for (var r = blk.start; r < blk.end; r++) { var m = rdslMarker(V[r][c]); if (m) return { row: r, mark: m }; }
  return null;
}
function rdslInMarked(V, blk, c, m, accept, slot) {
  if (slot === 'cross') {
    var last = m.row;
    for (var r = m.row + 1; r < blk.end; r++) { var s = rdslNorm(V[r][c]); if (s && !rdslIs(s, accept)) last = r; }
    for (var r2 = last + 1; r2 < blk.end; r2++) if (rdslIs(V[r2][c], accept)) return r2;
    return -1;
  }
  for (var r3 = m.row + 1; r3 < blk.end; r3++) if (rdslIs(V[r3][c], accept)) return r3;
  return -1;
}

var RDSL_CAP = 15;
function rdslIsPh(v) { return rdslIs(v, ['純影/', '網新/', 'reels/']); }
// 某欄在標題列 hr 之下的使用狀況：{ full:true }｜{ row }（下一個可寫的列）｜{ row:-1 }（區塊裡沒空間）
function rdslColTarget(V, blk, c, hr) {
  var filled = 0, last = hr, r, s;
  for (r = hr + 1; r < blk.end; r++) { s = rdslNorm(V[r] && V[r][c]); if (s && !rdslIsPh(s)) { filled++; last = r; } }
  if (filled >= RDSL_CAP) return { full: true };
  for (r = last + 1; r < blk.end; r++) { s = rdslNorm(V[r] && V[r][c]); if (!s || rdslIsPh(s)) return { row: r }; }
  return { row: -1 };
}
// 寫的格子貼著下一個時段 → 加 gapAfter（在區塊最後一列後面插一整列）
function rdslFinish(blk, p) { if (p.row === blk.end - 1 && !p.insertRows) p.gapAfter = blk.end - 1; return p; }
// 同一排相鄰的「純影已上傳」欄（超過 RDSL_SPAN 也算在內）
function rdslSameRun(V, blk, c) {
  var a = rdslMarkOf(V, blk, c - 1), b = rdslMarkOf(V, blk, c);
  return !!a && !!b && a.mark === 'video' && b.mark === 'video' && a.row === b.row;
}
// 把該欄起、只在這個區塊列範圍的格子往右推，或直接用空欄
function rdslNewCol(V, blk, col, hr, from, width) {
  var free = (col < width ? rdslNorm(V[hr][col]) : '') === '';
  for (var r = hr + 1; r < blk.end && free; r++) { var s = rdslNorm(col < width ? V[r][col] : ''); if (s && !rdslIsPh(s)) free = false; }
  var plan = { row: hr + 1, col: col, header: { row: hr, col: col, text: rdStr(V[hr][from]), from: from } };
  if (!free) plan.insertCells = { from: blk.start, to: blk.end - 1, col: col };
  return plan;
}
// 「純影已上傳」欄 c 沒有預留格：往右接同標題欄的「純影/」；都沒有才加一欄
function rdslNextVideo(V, blk, c, hr, width) {
  var norm = rdslNorm(V[hr][c]), col, r, last = c;
  for (col = c; col < width && rdslNorm(V[hr][col]) === norm; col++) {
    var empty = true;
    for (r = hr + 1; r < blk.end; r++) {
      if (rdslIs(V[r][col], ['純影/'])) return rdslFinish(blk, { row: r, col: col });
      if (rdslNorm(V[r][col])) empty = false;
    }
    if (empty && hr + 1 < blk.end) return rdslFinish(blk, { row: hr + 1, col: col });   // 只有標題的欄
    last = col;
  }
  var n = 0;
  while (n < RDSL_CAP && hr + 1 + n < blk.end && rdslNorm(V[hr + 1 + n][last])) n++;
  if (!n) return { row: blk.end, col: c, insertRows: { after: blk.end - 1, n: 2 } };   // 區塊只有標題列
  var plan = rdslNewCol(V, blk, col, hr, last, width);
  plan.header.slots = n;
  return rdslFinish(blk, plan);
}
// 標記欄 c（標題在 m.row）沒有可填的預留格時：往下接著寫，滿了換欄（「純影已上傳」走 rdslNextVideo）
function rdslOverflow(V, blk, c, m, width) {
  var hr = m.row, title = rdStr(V[hr][c]), norm = rdslNorm(title), col, t, h, r, free;
  if (m.mark === 'video') return rdslNextVideo(V, blk, c, hr, width);
  function place(cc, tt) { return tt.row >= 0 ? rdslFinish(blk, { row: tt.row, col: cc }) : { row: blk.end, col: cc, insertRows: { after: blk.end - 1, n: 2 } }; }
  t = rdslColTarget(V, blk, c, hr);
  if (!t.full) return place(c, t);
  for (col = c + 1; col < c + 31; col++) {
    h = col < width ? rdslNorm(V[hr][col]) : '';
    if (h === norm) { t = rdslColTarget(V, blk, col, hr); if (!t.full) return place(col, t); continue; }
    free = h === '';
    for (r = hr + 1; r < blk.end && free; r++) { var sv = rdslNorm(col < width ? V[r][col] : ''); if (sv && !rdslIsPh(sv)) free = false; }
    var plan = { row: hr + 1, col: col, header: { row: hr, col: col, text: title, from: c } };
    if (!free) plan.insertCells = { from: blk.start, to: blk.end - 1, col: col };
    return rdslFinish(blk, plan);
  }
  return { error: '右邊找不到可以換欄的位置' };
}

// V：getDisplayValues()；x：今天欄（0 起算）；hhmm：'HH:MM'；slot：'draft'｜'cross'；kind：'video'｜'reel'
// 回 { row, col }（0 起算）或 { error }
function rdSlotPlan(V, x, page, hhmm, slot, kind) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec);
  if (!blocks.length) return { error: '區段裡沒有時段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
  var order = slot === 'draft' ? rdslNear(blocks, want, RDSL_DRAFT_NEAR) : rdslOrder(blocks, want), width = V[0] ? V[0].length : 0, i, c, blk, first = null;
  if (!order.length) return { error: '前後 3 小時內沒有時段' };
  for (i = 0; i < order.length; i++) {
    blk = order[i];
    for (c = x + 1; c < width && (c <= x + RDSL_SPAN || rdslSameRun(V, blk, c)); c++) {
      var m = rdslMarkOf(V, blk, c);
      var accept = m && rdslAccept(m.mark, slot, kind);
      if (!accept) continue;
      if (!first) first = { blk: blk, c: c, m: m };
      var row = rdslInMarked(V, blk, c, m, accept, slot);
      if (row >= 0) return { row: row, col: c };
    }
  }
  if (slot === 'cross') return first ? rdslOverflow(V, first.blk, first.c, first.m, width) : { error: '找不到「多文」欄下面空的「純影/」' };
  if (first) return rdslOverflow(V, first.blk, first.c, first.m, width);   // 有標記欄就照欄滿換欄的規則（不再去找沒標記欄的預留格）
  var base = kind === 'reel' ? ['reels/'] : ['純影/'];
  for (i = 0; i < order.length; i++) {
    blk = order[i];
    for (c = x + 1; c <= x + RDSL_SPAN && c < width; c++) {
      var mk = rdslMarkOf(V, blk, c);
      if (mk && mk.mark === 'cross') continue;
      for (var r = blk.start; r < blk.end; r++) if (rdslIs(V[r][c], base)) return { row: r, col: c };
    }
  }
  var missing = kind === 'reel' ? '找不到空的「reels/」' : '找不到空的「純影/」';
  return { error: slot === 'draft' ? '前後 3 小時內' + missing : missing };
}

// ---- 放待排 2359（slot 'q2359'，影片發布直式「放待排 2359」；臉書排到當天 23:59，值班再從後台重排）----
// 今天欄右邊第 3～10 欄；按送出當下最接近的時段區塊，前後 2 小時內由近到遠（一樣近先找較晚的）；
// 標記＝文字色 #3c78d8＋粗體＋含「2359」（不含 /）；寫到標記下第一個「reels/」空預留格（不分大小寫）
var RDQ_FROM = 3, RDQ_TO = 10, RDQ_NEAR = 120, RDQ_COLOR = '#3c78d8';
function rdqMarker(v, color, weight) {
  var s = rdslNorm(v);
  return !!s && s.indexOf('/') < 0 && s.indexOf('2359') >= 0 && String(color || '').toLowerCase() === RDQ_COLOR && String(weight || '') === 'bold';
}
// F：getFontColors()；W：getFontWeights()（同 V 大小）
function rdQ2359Plan(V, F, W, x, page, hhmm) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
  var blocks = rdBlocks(V, sec).filter(function (b) { return Math.abs(b.min - want) <= RDQ_NEAR; });
  blocks.sort(function (a, b) { var d = Math.abs(a.min - want) - Math.abs(b.min - want); return d || b.min - a.min; });
  var width = V[0] ? V[0].length : 0, first = null;
  for (var i = 0; i < blocks.length; i++) {
    var blk = blocks[i];
    for (var c = x + RDQ_FROM; c <= x + RDQ_TO && c < width; c++) {
      for (var r = blk.start; r < blk.end; r++) {
        if (!rdqMarker(V[r][c], F[r] && F[r][c], W[r] && W[r][c])) continue;
        if (!first) first = { blk: blk, c: c, m: { row: r } };
        for (var r2 = r + 1; r2 < blk.end; r2++) if (rdslIs(V[r2][c], ['reels/'])) return { row: r2, col: c };
        break;   // 這一欄的標記下面沒空位，換下一欄
      }
    }
  }
  if (first) return rdslOverflow(V, first.blk, first.c, first.m, width);
  return { error: '前後 2 小時內找不到藍色粗體「2359」下空的「reels/」' };
}

// ---- 讀「2359／網新 清單」（唯讀；排程發布左欄 RD 狀態下方）----
// 標記欄（今天欄右邊第 1～10 欄）：藍色粗體含「2359」的標記（第 3～10 欄，同放待排 2359）、或「網新已上傳」（不限顏色）。
// 每個時段區塊，由上往下掃每一欄：遇到標記就開始收，遇到別的標記（不含「/」的格子，例如純影已上傳、草稿內）就停；
// 只收「已填 SLUG」的格子（「/」後面有字，例 Reels/颱風假、網新/長片）；預留格（reels/、網新/）不收。沒有已填格子的區塊不列。
// 回 { blocks:[{ t:'HH:MM', items:[{ text }] }] }（區塊依時間由早到晚）或 { error }；要看哪個時段由前端依現在時間挑
function rdqFilled(v) { var s = rdStr(v), i = s.indexOf('/'); return i > 0 && !!s.slice(i + 1).replace(/\s+/g, ''); }
function rdQ2359ListPlan(V, F, W, x, page) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec).slice().sort(function (a, b) { return a.min - b.min; }), width = V[0] ? V[0].length : 0, out = [];
  blocks.forEach(function (blk) {
    var items = [];
    for (var c = x + 1; c <= x + RDQ_TO && c < width; c++) {
      var on = false;
      for (var r = blk.start; r < blk.end; r++) {
        var v = V[r][c], n = rdslNorm(v);
        if (c >= x + RDQ_FROM && rdqMarker(v, F[r] && F[r][c], W[r] && W[r][c])) on = true;
        else if (n === '網新已上傳') on = true;
        else if (n && n.indexOf('/') < 0) on = false;
        else if (on && rdqFilled(v)) items.push({ text: rdStr(v).slice(0, 100) });
      }
    }
    if (items.length) out.push({ t: ('0' + Math.floor(blk.min / 60)).slice(-2) + ':' + ('0' + (blk.min % 60)).slice(-2), items: items.slice(0, 60) });
  });
  return { blocks: out };
}
// body：{ date, page }；doPost 加：if (body.action === 'q2359') return rdJson(rdQ2359List(ss, body));
function rdQ2359List(ss, body) {
  var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(body && body.date));
  if (!dm || !RD_SECTIONS[body.page]) return { ok: false, error: '資料不完整' };
  var y = +dm[1], m = +dm[2], d = +dm[3];
  var name = rdFindSheetName(ss.getSheets().map(function (s) { return s.getName(); }), y, m);
  if (!name) return { ok: false, error: '找不到 ' + y + '/' + rdPad(m) + ' 分頁' };
  var rg = ss.getSheetByName(name).getDataRange(), V = rg.getDisplayValues();
  var x = rdFindDateCol(V, m, d);
  if (x < 0) return { ok: false, error: name + ' 找不到 ' + rdPad(m) + rdPad(d) + ' 欄' };
  var p = rdQ2359ListPlan(V, rg.getFontColors(), rg.getFontWeights(), x, body.page);
  if (p.error) return { ok: false, error: p.error };
  return { ok: true, date: body.date, page: body.page, sheet: name, blocks: p.blocks };
}

// ---- 以下只在 Apps Script 執行（rdAddOne 開頭加：if (en.slot) return rdSlotAdd(ss, names, en);）----
function rdSlotAdd(ss, names, en) {
  var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(en.date)), text = rdStr(en.text);
  if (!dm || !/^\d{2}:\d{2}$/.test(rdStr(en.time)) || !text) return { ok: false, page: en.page, error: '資料不完整' };
  var y = +dm[1], mo = +dm[2], d = +dm[3];
  var name = rdFindSheetName(names, y, mo);
  if (!name) return { ok: false, page: en.page, error: '找不到 ' + y + '/' + rdPad(mo) + ' 分頁' };
  var sh = ss.getSheetByName(name), rg = sh.getDataRange(), V = rg.getDisplayValues();
  var x = rdFindDateCol(V, mo, d);
  if (x < 0) return { ok: false, page: en.page, error: name + ' 找不到 ' + rdPad(mo) + rdPad(d) + ' 欄' };
  var p = en.slot === 'q2359' ? rdQ2359Plan(V, rg.getFontColors(), rg.getFontWeights(), x, en.page, rdStr(en.time))
    : rdSlotPlan(V, x, en.page, rdStr(en.time), en.slot, en.kind === 'reel' ? 'reel' : 'video');
  if (p.error) return { ok: false, page: en.page, error: p.error };
  // 欄滿換欄／往下接寫的版面調整（照 rdslOverflow 的計畫，順序：插整列 → 插儲存格 → 標題 → 內容）
  if (p.gapAfter != null) sh.insertRowsAfter(p.gapAfter + 1, 1);
  if (p.insertRows) sh.insertRowsAfter(p.insertRows.after + 1, p.insertRows.n);
  if (p.col + 1 > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), p.col + 1 - sh.getMaxColumns());
  if (p.insertCells) sh.getRange(p.insertCells.from + 1, p.insertCells.col + 1, p.insertCells.to - p.insertCells.from + 1, 1).insertCells(SpreadsheetApp.Dimension.COLUMNS);
  if (p.header) {
    var hc = sh.getRange(p.header.row + 1, p.header.col + 1);
    sh.getRange(p.header.row + 1, p.header.from + 1).copyTo(hc, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);   // 標題沿用原標記的格式（藍色粗體等）
    hc.setValue(p.header.text).setHorizontalAlignment('center');
    for (var k = 1; k <= (p.header.slots || 0); k++) {   // 新欄鋪預留格：沿用左欄同一列的格式
      var slot = sh.getRange(p.header.row + 1 + k, p.header.col + 1);
      sh.getRange(p.header.row + 1 + k, p.header.from + 1).copyTo(slot, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      slot.setValue('純影/').setHorizontalAlignment('center');
    }
  }
  sh.getRange(p.row + 1, p.col + 1).setValue(text).setHorizontalAlignment('center');   // 換文字並置中，其他格式保留預留格原本的
  return { ok: true, page: en.page, status: 'slot', cell: name + '!' + rdA1(p.row, p.col), time: rdStr(en.time) };
}

if (typeof module !== 'undefined') module.exports = { rdQ2359ListPlan: rdQ2359ListPlan, rdslOverflow: rdslOverflow, rdSlotPlan: rdSlotPlan, rdslMarker: rdslMarker, rdQ2359Plan: rdQ2359Plan };
