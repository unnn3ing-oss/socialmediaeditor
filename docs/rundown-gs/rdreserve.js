// FB RUNDOWN Apps Script：值班粉專 RD 預留佔位（action 'reserve'）
// 用到 rdcore.js 的 rdFindSection／rdBlocks／rdRowTimes／rdCodeMin／rdMinCode。
// 今天欄每 5 分鐘填一格「/文字/」＋右邊一欄分鐘碼。只填完全空白的格子：不覆蓋、不下推、不插列；
// 該時間已有稿子或佔位就跳過（重按不會重複）。右邊一欄在區塊裡有別天稿子 → 寫不了分鐘碼，整個區塊不填。

var RDRS_TEXT = '/文字/';

// from／to：'HH:MM'（含頭尾，對齊 5 分）。回 { cells:[{ row, col, code }], exists, full, blocked } 或 { error }
function rdReservePlan(V, x, page, from, to, N) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec), out = { cells: [], exists: 0, full: 0, blocked: 0 };
  var toMin = function (s) { return +s.slice(0, 2) * 60 + +s.slice(3, 5); };
  var states = {};
  for (var t = Math.ceil(toMin(from) / 5) * 5; t <= toMin(to); t += 5) {
    var blk = null;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].min <= t && (!blk || blocks[i].min > blk.min)) blk = blocks[i];
    var hour = blk ? Math.floor(blk.min / 60) * 60 : 0;
    if (!blk || t - hour >= 60) { out.full++; continue; }
    var s = states[blk.start] || (states[blk.start] = rdrsState(V, x, blk, N));
    if (s.taken[t]) { out.exists++; continue; }
    if (s.blocked) { out.blocked++; continue; }
    var lo = 0, hi = s.at.length;
    for (var a = 0; a < s.at.length; a++) if (s.at[a] >= 0 && s.at[a] < t) lo = a + 1;
    for (var b = lo; b < s.at.length; b++) if (s.at[b] > t) { hi = b; break; }
    var pick = -1;
    for (var k = lo; k < hi && pick < 0; k++) {
      if (s.used[k]) continue;
      var code = rdStr(V[blk.start + k][x + 1]);
      if (code === '' || rdCodeMin(code) === t - hour) pick = k;
    }
    if (pick < 0) { out.full++; continue; }
    s.used[pick] = true;
    s.at[pick] = t;
    out.cells.push({ row: blk.start + pick, col: x, code: rdMinCode(t - hour) });
  }
  return out;
}
// 區塊現況：at＝每列已知時間（稿子或既有分鐘碼；沒有＝-1）、used＝今天欄不是空白、taken＝已有稿子的時間
function rdrsState(V, x, blk, N) {
  var times = rdRowTimes(V, blk, x, N), hour = Math.floor(blk.min / 60) * 60;
  var s = { at: [], used: [], taken: {}, blocked: false };
  for (var r = blk.start; r < blk.end; r++) {
    var v = rdStr(V[r][x]), next = rdStr(V[r][x + 1]);
    if (next !== '' && !rdIsCode(next)) s.blocked = true;
    var content = v !== '' && !rdIsCode(v);
    s.used.push(v !== '');
    if (content) { s.taken[times[r - blk.start]] = true; s.at.push(times[r - blk.start]); }
    else s.at.push(rdIsCode(next) ? hour + rdCodeMin(next) : -1);
  }
  return s;
}

// ---- 以下只在 Apps Script 執行 ----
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
        p.cells.forEach(function (c) {
          sh.getRange(c.row + 1, c.col + 1).setValue(RDRS_TEXT).setFontSize(RD_STYLE.size).setFontWeight('bold').setFontColor(RD_STYLE.color).setHorizontalAlignment('center');
          sh.getRange(c.row + 1, c.col + 2).setValue(c.code).setHorizontalAlignment('center');
        });
        return { page: page, ok: true, filled: p.cells.length, exists: p.exists, full: p.full, blocked: p.blocked };
      } catch (x2) { return { page: page, ok: false, error: String(x2 && x2.message || x2) }; }
    });
    SpreadsheetApp.flush();
    return { ok: true, results: results };
  } finally { lock.releaseLock(); }
}

if (typeof module !== 'undefined') module.exports = { rdReservePlan: rdReservePlan };
