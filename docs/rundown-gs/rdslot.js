// FB RUNDOWN Apps Script 補丁：影片「草稿」「被多文的粉專」「放待排 2359」填今天欄右邊的預留格（貼法見 docs/rundown-gs-draft-slot.md）
// 這段貼在 rundown.gs 最後面；用到 rundown.gs 原有的 rdStr、rdFindSection、rdBlocks、rdFindSheetName、rdFindDateCol、rdPad。
// 不插新列；只把格子文字換成 純影/SLUG（Reels/SLUG）並置中，其他格式保留預留格原本的（本來就是綠色）。
//
// 規則（今天欄＝x）
// ▍草稿、放待排 2359（2026-12-26.2）：以「標題區」為單位，標題不必切齊 A 欄的時間分段
//   標題：橫式「純影已上傳」（整段沒有才用「草稿內」）；Reels 草稿「2359」；放待排 2359＝藍色粗體「2359」
//   標題區＝標題列往下 12 格（標題不算）；範圍＝現在往前 2 小時到 23:30（2026-12-28）
//   過去 2 小時內（含現在所在）有區就取最靠近現在的；沒有才往後找最靠近的一區（不跑去更遠的區）
//   同一標題列由左欄往右欄、由上往下找第一個佔位或空格；遇到另一個標題就停
//   全滿 → 最右邊那欄的右側開新欄（同標題、鋪佔位）；右邊有東西就只把這一區往右推。不插列、不往上寫
// ▍多文：從「現在」所在的時段區塊開始找「多文／多文內」下面最後一則的下一格「純影/」（沒有就照下面的欄滿規則）
//   欄滿（每欄 15 格）：往下接寫／往右換欄／必要時插列
// 回傳多了：header:{row,col,text}、insertCells:{from,to,col}、insertRows:{after,n}、gapAfter（0 起算＝插在該列後面）
// 標記＝不含「/」的格子（避免「4042359/文字/…」被當成 2359）；比對前去掉空白。

var RDSL_SPAN = 8, RDSL_PAST = 120, RDSL_LAST = 23 * 60 + 30, RDSL_AREA = 12;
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
// 這一欄在區塊裡的標記（第一個標記格）：{ row, mark } 或 null
function rdslMarkOf(V, blk, c) {
  for (var r = blk.start; r < blk.end; r++) { var m = rdslMarker(V[r][c]); if (m) return { row: r, mark: m }; }
  return null;
}
// 多文：標記下最後一則內容之後的第一格「純影/」
function rdslInMarked(V, blk, c, m) {
  var last = m.row;
  for (var r = m.row + 1; r < blk.end; r++) { var s = rdslNorm(V[r][c]); if (s && !rdslIs(s, ['純影/'])) last = r; }
  for (var r2 = last + 1; r2 < blk.end; r2++) if (rdslIs(V[r2][c], ['純影/'])) return r2;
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
// 多文：標記欄 c（標題在 m.row）沒有可填的預留格時：往下接著寫，滿了換欄
function rdslOverflow(V, blk, c, m, width) {
  var hr = m.row, title = rdStr(V[hr][c]), norm = rdslNorm(title), col, t, h, r, free;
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

// ---- 標題區（草稿、放待排 2359）----
// 區段裡「某一列有這種標題」就是一區：{ hr, cols, end（不含）, min, max }；回範圍內的：過去區（由近到遠）在前、未來區（由近到遠）在後
function rdslAreas(V, x, sec, blocks, from, to, isHead, want) {
  var width = V[0] ? V[0].length : 0, areas = [], r, c;
  for (r = sec.start; r < sec.end; r++) {
    var cols = [];
    for (c = x + from; c < width; c++) {
      var head = isHead(r, c);
      if (head && (c <= x + to || cols[cols.length - 1] === c - 1)) cols.push(c);
    }
    if (cols.length) areas.push({ hr: r, cols: cols });
  }
  areas.forEach(function (a, i) {
    a.end = Math.min(a.hr + 1 + RDSL_AREA, sec.end, i + 1 < areas.length ? areas[i + 1].hr : sec.end);
    var mins = [];
    for (var r = a.hr; r < a.end; r++) if (rdIsLabel(V[r][0])) mins.push(rdLabelMin(V[r][0]));
    if (!mins.length) blocks.forEach(function (b) { if (a.hr >= b.start && a.hr < b.end) mins.push(b.min); });
    a.min = mins.length ? Math.min.apply(null, mins) : -9999;
    a.max = mins.length ? Math.max.apply(null, mins) : -9999;
    a.past = a.min <= want;
    a.dist = a.past ? Math.max(0, want - a.max) : a.min - want;
  });
  return areas.filter(function (a) { return a.min >= 0 && (a.past ? a.dist <= RDSL_PAST : a.min <= RDSL_LAST); })
    .sort(function (a, b) { return (b.past - a.past) || a.dist - b.dist || b.min - a.min; });
}
// 在一區裡找要寫的格子：左欄到右欄、由上往下；全滿就在最右欄的右側開新欄
function rdslInArea(V, sec, area, accept, ph) {
  for (var i = 0; i < area.cols.length; i++) {
    var c = area.cols[i];
    for (var r = area.hr + 1; r < area.end; r++) {
      var s = rdslNorm(V[r][c]);
      if (!s || rdslIs(s, accept)) return { row: r, col: c };
      if (s.indexOf('/') < 0) break;   // 另一個標題
    }
  }
  var last = area.cols[area.cols.length - 1], col = last + 1, width = V[0].length, n = area.end - area.hr - 1;
  if (n < 1) return { error: '標題下面沒有可寫的列' };
  var free = col >= width || !rdslNorm(V[area.hr][col]);
  for (var k = area.hr + 1; k < area.end && free; k++) { var v = rdslNorm(col < width ? V[k][col] : ''); if (v && !rdslIsPh(v)) free = false; }
  var plan = { row: area.hr + 1, col: col, header: { row: area.hr, col: col, text: rdStr(V[area.hr][last]), from: last, slots: n, ph: ph } };
  if (!free) {
    var until = area.end - 1;
    while (until + 1 < sec.end && rdslNorm(V[until + 1][col])) until++;   // 右邊那欄更長就整欄一起搬，不拆開
    plan.insertCells = { from: area.hr, to: until, col: col };
  }
  return plan;
}

// V：getDisplayValues()；x：今天欄（0 起算）；hhmm：'HH:MM'；slot：'draft'｜'cross'；kind：'video'｜'reel'
// 回 { row, col }（0 起算）或 { error }
function rdSlotPlan(V, x, page, hhmm, slot, kind) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec);
  if (!blocks.length) return { error: '區段裡沒有時段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
  if (slot !== 'cross') {
    var find = function (mark) { return rdslAreas(V, x, sec, blocks, 1, RDSL_SPAN, function (r, c) { return rdslMarker(V[r][c]) === mark; }, want); };
    if (kind === 'reel') {
      var reel = find('reel')[0];
      return reel ? rdslInArea(V, sec, reel, ['reels/'], 'reels/') : { error: '過去 2 小時到 23:30 內找不到「2359」欄' };
    }
    var video = find('video')[0];
    if (video) return rdslInArea(V, sec, video, ['純影/'], '純影/');
    var draft = find('draft')[0];
    return draft ? rdslInArea(V, sec, draft, ['純影/', '網新/'], '純影/') : { error: '過去 2 小時到 23:30 內找不到「純影已上傳」欄' };
  }
  var order = rdslOrder(blocks, want), width = V[0] ? V[0].length : 0, i, c, blk, first = null;
  for (i = 0; i < order.length; i++) {
    blk = order[i];
    for (c = x + 1; c < width && c <= x + RDSL_SPAN; c++) {
      var m = rdslMarkOf(V, blk, c);
      if (!m || m.mark !== 'cross') continue;
      if (!first) first = { blk: blk, c: c, m: m };
      var row = rdslInMarked(V, blk, c, m);
      if (row >= 0) return { row: row, col: c };
    }
  }
  return first ? rdslOverflow(V, first.blk, first.c, first.m, width) : { error: '找不到「多文」欄下面空的「純影/」' };
}

// ---- 放待排 2359（slot 'q2359'，影片發布直式「放待排 2359」；臉書排到當天 23:59，值班再從後台重排）----
// 今天欄右邊第 3～10 欄；標記＝文字色 #3c78d8＋粗體＋含「2359」（不含 /）；讀法同草稿的標題區（過去 2 小時到 23:30）
var RDQ_FROM = 3, RDQ_TO = 10, RDQ_COLOR = '#3c78d8';
function rdqMarker(v, color, weight) {
  var s = rdslNorm(v);
  return !!s && s.indexOf('/') < 0 && s.indexOf('2359') >= 0 && String(color || '').toLowerCase() === RDQ_COLOR && String(weight || '') === 'bold';
}
// F：getFontColors()；W：getFontWeights()（同 V 大小）
function rdQ2359Plan(V, F, W, x, page, hhmm) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
  var area = rdslAreas(V, x, sec, rdBlocks(V, sec), RDQ_FROM, RDQ_TO, function (r, c) { return rdqMarker(V[r][c], F[r] && F[r][c], W[r] && W[r][c]); }, want)[0];
  return area ? rdslInArea(V, sec, area, ['reels/'], 'reels/') : { error: '過去 2 小時到 23:30 內找不到藍色粗體「2359」欄' };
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

// 影片寫進預留格的字樣：12pt Arial 粗體綠（同 rdAddOne 的 style 'video'）
function rdslFont(cell) { cell.setFontSize(12).setFontFamily('Arial').setFontWeight('bold').setFontColor('#38761d'); }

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
      rdslFont(slot.setValue(p.header.ph || '純影/').setHorizontalAlignment('center'));
    }
  }
  rdslFont(sh.getRange(p.row + 1, p.col + 1).setValue(text).setHorizontalAlignment('center'));   // 寫到沒上過格式的空格也要是影片的字樣
  return { ok: true, page: en.page, status: 'slot', cell: name + '!' + rdA1(p.row, p.col), time: rdStr(en.time) };
}

if (typeof module !== 'undefined') module.exports = { rdQ2359ListPlan: rdQ2359ListPlan, rdslOverflow: rdslOverflow, rdSlotPlan: rdSlotPlan, rdslMarker: rdslMarker, rdQ2359Plan: rdQ2359Plan };
