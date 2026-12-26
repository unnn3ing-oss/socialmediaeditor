// FB RUNDOWN Apps Script：值班粉專 RD 預留佔位（action 'reserve'）
// 用到 rdcore.js 的 rdFindSection／rdBlocks／rdRowTimes／rdCodeMin／rdMinCode。
// 今天欄每 5 分鐘填一格「/文字/」＋右邊一欄分鐘碼。前一天留下的分鐘碼直接蓋掉；已排的稿子依時間往下移（不插列、不超出區塊）；
// 該時間已有稿子或佔位就跳過（重按不會重複）。右邊一欄在區塊裡有別天稿子 → 寫不了分鐘碼，整個區塊不填。

var RDRS_TEXT = '/文字/', RDRS_CODE_COLOR = '#3c78d8';   // 分鐘碼＝藍色粗體

// from／to：'HH:MM'（含頭尾，對齊 5 分）。N：getNotes()（可省略）
// 回 { cells:[{ row, col, code }] 新佔位, moves:[{ from, to, col }] 要搬的稿子／佔位, codes:[{ row, col, code }] 搬完的分鐘碼（''＝清掉）,
//      notes:[{ row, col, note }] 左邊稿子的時間備註, exists, full, blocked } 或 { error }
function rdReservePlan(V, x, page, from, to, N) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec), out = { cells: [], moves: [], codes: [], notes: [], exists: 0, full: 0, blocked: 0 };
  var toMin = function (s) { return +s.slice(0, 2) * 60 + +s.slice(3, 5); };
  var wants = {};   // 區塊開頭列 → { blk, list:[要有的時間] }
  for (var t = Math.ceil(toMin(from) / 5) * 5; t <= toMin(to); t += 5) {
    var blk = null;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].min <= t && (!blk || blocks[i].min > blk.min)) blk = blocks[i];
    if (!blk || t - Math.floor(blk.min / 60) * 60 >= 60) { out.full++; continue; }
    (wants[blk.start] || (wants[blk.start] = { blk: blk, list: [] })).list.push(t);
  }
  Object.keys(wants).forEach(function (k) { rdrsBlock(V, x, wants[k].blk, wants[k].list, N, out); });
  return out;
}
// 一個區塊：稿子與既有佔位照時間排好，缺的時間補佔位。前一天留下的分鐘碼當空格蓋掉（時間記到左邊稿子的備註）
function rdrsBlock(V, x, blk, wants, N, out) {
  var times = rdRowTimes(V, blk, x, N), hour = Math.floor(blk.min / 60) * 60;
  var items = [], taken = {}, blocked = false;
  for (var r = blk.start; r < blk.end; r++) {
    var v = rdStr(V[r][x]), next = rdStr(V[r][x + 1]);
    if (next !== '' && !rdIsCode(next)) blocked = true;
    var slot = v !== '' && !rdIsCode(v) && rdIsFree(v) && rdIsCode(next);   // 已經填好的佔位
    if (!slot && rdIsFree(v)) continue;   // 空白、前一天的分鐘碼、沒有時間的佔位
    var at = slot ? hour + rdCodeMin(next) : times[r - blk.start];
    items.push({ row: r, t: at, code: rdIsCode(next) });
    taken[at] = true;
  }
  var need = [];
  wants.forEach(function (w) { if (taken[w]) out.exists++; else need.push(w); });
  if (!need.length) return;
  if (blocked) { out.blocked += need.length; return; }
  // 比第一個缺的時間早的原地不動，其餘從它們下面開始依時間重排
  var next0 = blk.start, rest = [];
  items.forEach(function (it) { if (it.t < need[0]) next0 = Math.max(next0, it.row + 1); else rest.push(it); });
  var room = blk.end - next0 - rest.length;
  if (need.length > room) { out.full += need.length - Math.max(0, room); need = need.slice(0, Math.max(0, room)); }
  if (!need.length) return;
  var list = rest.map(function (it) { return { t: it.t, it: it }; }).concat(need.map(function (w) { return { t: w, it: null }; }));
  list.sort(function (a, b) { return a.t - b.t || (a.it && b.it ? a.it.row - b.it.row : 0); });
  var used = {}, moved = [];
  list.forEach(function (e, i) {
    var row = next0 + i;
    used[row] = true;
    if (!e.it) out.cells.push({ row: row, col: x, code: rdMinCode(e.t - hour) });
    else if (e.it.row !== row) {
      moved.push(e.it);
      out.moves.push({ from: e.it.row, to: row, col: x });
      out.codes.push({ row: row, col: x + 1, code: rdMinCode(e.t - hour) });
    }
    // 這格原本是前一天的分鐘碼 → 時間記成左邊稿子的備註
    var old = rdStr(V[row][x]);
    if (rdIsCode(old) && x >= 2 && (!e.it || e.it.row !== row)) {
      var left = rdStr(V[row][x - 1]);
      if (left !== '' && !rdIsCode(left) && !rdIsFree(left) && !(N && N[row] && rdrNoteTime(N[row][x - 1]) >= 0)) {
        var min = hour + rdCodeMin(old);
        out.notes.push({ row: row, col: x - 1, note: rdPad(Math.floor(min / 60)) + rdPad(min % 60) });
      }
    }
  });
  // 搬走後沒人補位的列：原本的分鐘碼清掉，免得看起來像還排著
  moved.forEach(function (it) { if (!used[it.row] && it.code) out.codes.push({ row: it.row, col: x + 1, code: '' }); });
}

// ---- 以下只在 Apps Script 執行 ----
// 寫入順序：備註 → 搬稿子（連格式與備註；往下搬的從下面開始）→ 佔位 → 分鐘碼
function rdReserveApply(sh, p) {
  p.notes.forEach(function (n) { sh.getRange(n.row + 1, n.col + 1).setNote(n.note); });
  var down = p.moves.filter(function (m) { return m.to > m.from; }).sort(function (a, b) { return b.from - a.from; });
  var up = p.moves.filter(function (m) { return m.to < m.from; }).sort(function (a, b) { return a.from - b.from; });
  down.concat(up).forEach(function (m) { sh.getRange(m.from + 1, m.col + 1).moveTo(sh.getRange(m.to + 1, m.col + 1)); });
  var code = function (row, col, v) {
    var c = sh.getRange(row + 1, col + 1);
    if (v === '') { c.clearContent(); return; }
    c.setValue(v).setFontSize(RD_STYLE.size).setFontWeight('bold').setFontColor(RDRS_CODE_COLOR).setHorizontalAlignment('center');
  };
  p.cells.forEach(function (c) {
    sh.getRange(c.row + 1, c.col + 1).setValue(RDRS_TEXT).setFontSize(RD_STYLE.size).setFontWeight('bold').setFontColor(RD_STYLE.color).setHorizontalAlignment('center');
    code(c.row, c.col + 1, c.code);
  });
  p.codes.forEach(function (c) { code(c.row, c.col, c.code); });
}

// body：{ date:'YYYY-MM-DD', pages:['news',…], from:'HH:MM', to:'HH:MM' }
function rdReserve(ss, body) {
  var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(body.date)), re = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!dm || !re.test(rdStr(body.from)) || !re.test(rdStr(body.to)) || !Array.isArray(body.pages)) return { ok: false, error: '資料不完整' };
  var y = +dm[1], m = +dm[2], d = +dm[3];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'Rundown 忙碌中，請稍後再試' };
  try {
    var name = rdFindSheetName(ss.getSheets().map(function (s) { return s.getName(); }), y, m);
    if (!name) return { ok: false, error: '找不到 ' + y + '/' + rdPad(m) + ' 分頁' };
    var sh = ss.getSheetByName(name);
    var results = body.pages.map(function (page) {
      try {
        var rg = sh.getDataRange(), V = rg.getDisplayValues();
        var x = rdFindDateCol(V, m, d);
        if (x < 0) return { page: page, ok: false, error: name + ' 找不到 ' + rdPad(m) + rdPad(d) + ' 欄' };
        if (x + 1 >= V[0].length) return { page: page, ok: false, error: '今天欄右邊沒有欄位可寫分鐘碼' };
        var p = rdReservePlan(V, x, page, body.from, body.to, rg.getNotes());
        if (p.error) return { page: page, ok: false, error: p.error };
        rdReserveApply(sh, p);
        return { page: page, ok: true, filled: p.cells.length, moved: p.moves.length, exists: p.exists, full: p.full, blocked: p.blocked };
      } catch (x2) { return { page: page, ok: false, error: String(x2 && x2.message || x2) }; }
    });
    SpreadsheetApp.flush();
    return { ok: true, results: results };
  } finally { lock.releaseLock(); }
}

if (typeof module !== 'undefined') module.exports = { rdReservePlan: rdReservePlan };
