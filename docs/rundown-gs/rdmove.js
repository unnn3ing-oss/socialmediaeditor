// FB RUNDOWN Apps Script 補丁：排程發布「改時間」後把 RD 的稿子搬到新時間（貼法見 docs/rundown-gs-move.md）
// 這段貼在 rundown.gs 最後面；要先貼好 rdread.js（用到 rdrNoteTime）。另外用到 rundown.gs 原有的
//   rdStr、rdFindSheetName、rdFindDateCol、rdFindSection、rdBlocks、rdRowTimes、rdPad、rdA1、RD_SECTIONS、rdAddOne。
//
// 規則：
//   1. 舊日期欄、該粉專區段裡，找文字以「文章ID/」開頭的格子；有好幾格時取時間＝舊時間的那格（時間算法同 rdDay），
//      沒有時間相符的就失敗（不亂搬）；一格都沒有回 notFound（多半是當初沒排入 RD）。
//   1b. 熱文（文字「熱文/SLUG」、備註有「熱文ID:文章ID」）也認得；搬過去仍是黑色粗體 Arial，備註 ID 一併帶走。
//   2. 清掉那格的文字與註記（HHMM）；格式、右邊的分鐘碼（時間格線）都不動。
//   3. 用原文字照一般排入（rdAddOne）寫到新日期、新時間；寫入失敗就把舊格子的文字與註記還原。

// V：getDisplayValues()；N：getNotes()；x：舊日期欄（0 起算）；aid：文章 ID；hhmm：舊時間 'HH:MM'
// 回 { row, text }（0 起算）或 { error, notFound? }
function rdMovePlan(V, N, x, page, aid, hhmm) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5), hits = [];
  rdBlocks(V, sec).forEach(function (blk) {
    var times = rdRowTimes(V, blk, x, N);
    for (var r = blk.start; r < blk.end; r++) {
      var text = rdStr(V[r][x]);
      // 一般稿：文字以「文章ID/」開頭；熱文：文字是「熱文/SLUG」，靠備註「熱文ID:文章ID」認（需要 rdread.js 的 rdrNoteAid）
      var hot = text.indexOf('熱文/') === 0 && N && N[r] && rdrNoteAid(N[r][x]) === aid;
      if (text.indexOf(aid + '/') !== 0 && !hot) continue;
      var mark = N && N[r] ? rdrNoteTime(N[r][x]) : -1;
      hits.push({ row: r, text: text, hot: hot, min: mark >= 0 ? mark : times[r - blk.start] });
    }
  });
  if (!hits.length) return { error: 'RD 這天沒有這篇', notFound: true };
  var same = hits.filter(function (h) { return h.min === want; });
  var pick = same.length ? same[0] : hits.length === 1 ? hits[0] : null;
  if (pick) return pick.hot ? { row: pick.row, text: pick.text, hot: true } : { row: pick.row, text: pick.text };
  return { error: 'RD 這天有 ' + hits.length + ' 格這篇，時間都對不上 ' + hhmm + '，請手動搬' };
}

// ---- 以下只在 Apps Script 執行（doPost 加：if (body.action === 'move') return rdJson({ ok: true, result: rdMove(ss, body) });）----
//   外層固定 ok:true（連線正常），搬移結果放 result；後端看 result.ok／notFound
// body：{ page, aid, from:{ date, time }, to:{ date, time } }
// 回 { ok:true, page, from, cell, time, status, addedRow } 或 { ok:false, page, error, notFound? }
function rdMove(ss, body) {
  var b = body || {}, f = b.from || {}, t = b.to || {};
  var fm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(f.date));
  if (!RD_SECTIONS[b.page] || !/^\d{6,9}$/.test(rdStr(b.aid)) || !fm || !/^\d{2}:\d{2}$/.test(rdStr(f.time))
    || !/^\d{4}-\d{2}-\d{2}$/.test(rdStr(t.date)) || !/^\d{2}:\d{2}$/.test(rdStr(t.time))) return { ok: false, page: b.page, error: '資料不完整' };
  var names = ss.getSheets().map(function (s) { return s.getName(); });
  var y = +fm[1], mo = +fm[2], d = +fm[3];
  var name = rdFindSheetName(names, y, mo);
  if (!name) return { ok: false, page: b.page, error: '找不到 ' + y + '/' + rdPad(mo) + ' 分頁' };
  var sh = ss.getSheetByName(name), rg = sh.getDataRange();
  var V = rg.getDisplayValues(), N = rg.getNotes();
  var x = rdFindDateCol(V, mo, d);
  if (x < 0) return { ok: false, page: b.page, error: name + ' 找不到 ' + rdPad(mo) + rdPad(d) + ' 欄' };
  var p = rdMovePlan(V, N, x, b.page, rdStr(b.aid), rdStr(f.time));
  if (p.error) return { ok: false, page: b.page, error: p.error, notFound: !!p.notFound };
  var cell = sh.getRange(p.row + 1, x + 1), note = N[p.row] ? N[p.row][x] : '';
  cell.clearContent(); cell.clearNote();
  var res;
  try { var en = { page: b.page, date: rdStr(t.date), time: rdStr(t.time), text: p.text };
    if (p.hot) { en.style = 'hot'; en.aid = rdStr(b.aid); }   // 熱文：保留黑色粗體與備註裡的文章 ID（清舊格時備註一起清掉，由 rdAddOne 重寫）
    res = rdAddOne(ss, names, en); }
  catch (e) { res = { ok: false, error: String(e && e.message || e) }; }
  if (!res || !res.ok) {
    cell.setValue(p.text); if (note) cell.setNote(note);   // 還原舊格子
    return { ok: false, page: b.page, error: '寫入新時間失敗，已還原：' + ((res && res.error) || '未知原因') };
  }
  return { ok: true, page: b.page, from: name + '!' + rdA1(p.row, x), cell: res.cell, time: res.time || rdStr(t.time), status: res.status, addedRow: !!res.addedRow };
}

if (typeof module !== 'undefined') module.exports = { rdMovePlan: rdMovePlan, rdMove: rdMove };
