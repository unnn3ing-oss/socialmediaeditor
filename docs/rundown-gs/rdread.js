// FB RUNDOWN Apps Script 補丁：讀取某天某區段的稿子（給排程發布左欄檢查時段）＋寫稿後補時間碼（貼法見 docs/rundown-gs-read.md）
// 這段貼在 rundown.gs 最後面；只用 rundown.gs 原有的 rdStr、rdIsCode、rdMinCode、rdFindSheetName、rdFindDateCol、rdFindSection、rdBlocks、rdRowTimes、rdFmt。
//
// 讀取規則：每列的時間＝x 欄（今天欄）那格的註記（HHMM 或 HH:MM，備註內夾其他文字也可）→ 沒有註記就用 rdRowTimes（分鐘碼 → A 欄時段 → 沿用上一列）。
// 寫入規則：稿子寫完後，右邊一格（隔天欄）是空白或分鐘碼 → 寫上這則的分鐘碼（#3c78d8、12 級、粗體、Arial、置中）；
//   右邊已是別天的稿子 → 不動右邊，改在稿子那格加註記 HHMM（例 0811）。

function rdrNoteTime(note) {
  var s = rdStr(note);
  // HH:MM（也收全形冒號）或獨立的 4 碼 HHMM，可夾在其他備註文字裡；取第一個合法的
  var re = /(?:^|[^\d])([01]?\d|2[0-3])(?:[:：]([0-5]\d)|([0-5]\d))(?!\d)/g, m;
  while ((m = re.exec(s))) {
    if (m[3] !== undefined && m[1].length < 2) continue;   // 沒冒號時一定要 4 碼
    return +m[1] * 60 + +(m[2] !== undefined ? m[2] : m[3]);
  }
  return -1;
}

// 熱文文章 ID 備註：格子備註裡的「熱文ID:4042359」（可和 HHMM 時間碼並存，各佔一行）
function rdrNoteAid(note) {
  var m = /熱文ID[:：]\s*(\d{6,9})/.exec(rdStr(note));
  return m ? m[1] : '';
}
// 純函式：原備註 + 文章 ID → 新備註（已有同一個 ID 就不重複；原本的 HHMM 等內容保留）
function rdAidNoteText(existing, aid) {
  var s = rdStr(existing);
  if (rdrNoteAid(s) === aid) return s;
  return s ? s + '\n熱文ID:' + aid : '熱文ID:' + aid;
}
// 寫完稿子與時間碼之後呼叫（row、x 0 起算＝稿子那格）；en.style 'hot' 且帶 aid 才寫
function rdWriteAidNote(sh, row, x, aid) {
  var c = sh.getRange(row + 1, x + 1);
  c.setNote(rdAidNoteText(c.getNote(), rdStr(aid)));
}

// V：getDisplayValues()；N：getNotes()（同大小，可為 undefined）；x：日期欄（0 起算）；page：news｜ent｜shaokang｜intl｜threads
// 回 { rows: [{ t:'HH:MM', text }] }（x 欄有字的列，依列順序）或 { error }
function rdDayPlan(V, N, x, page) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec), rows = [];
  blocks.forEach(function (blk) {
    var times = rdRowTimes(V, blk, x, N);
    for (var r = blk.start; r < blk.end; r++) {
      var text = rdStr(V[r][x]);
      if (!text) continue;
      var mark = N && N[r] ? rdrNoteTime(N[r][x]) : -1;
      var aid = N && N[r] ? rdrNoteAid(N[r][x]) : '';
      var item = { t: rdFmt(mark >= 0 ? mark : times[r - blk.start]), text: text };
      if (aid) item.aid = aid;
      rows.push(item);
    }
  });
  return { rows: rows };
}

// body：{ date:'YYYY-MM-DD', page }；回 { ok:true, date, page, sheet, rows } 或 { ok:false, error }
function rdDay(ss, body) {
  var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(body && body.date));
  if (!dm || !RD_SECTIONS[body.page]) return { ok: false, error: '資料不完整' };
  var y = +dm[1], m = +dm[2], d = +dm[3];
  var names = ss.getSheets().map(function (s) { return s.getName(); });
  var name = rdFindSheetName(names, y, m);
  if (!name) return { ok: false, error: '找不到 ' + y + '/' + rdPad(m) + ' 分頁' };
  var rg = ss.getSheetByName(name).getDataRange();
  var V = rg.getDisplayValues(), N = rg.getNotes();
  var x = rdFindDateCol(V, m, d);
  if (x < 0) return { ok: false, error: name + ' 找不到 ' + rdPad(m) + rdPad(d) + ' 欄' };
  var p = rdDayPlan(V, N, x, body.page);
  if (p.error) return { ok: false, error: p.error };
  return { ok: true, date: body.date, page: body.page, sheet: name, rows: p.rows };
}

// 純函式：右邊那格目前的值 + 'HH:MM' → { kind:'code', code } 或 { kind:'note', note:'HHMM' }
function rdTimeMarkPlan(rightValue, hhmm) {
  var min = +hhmm.slice(3, 5);
  if (rdStr(rightValue) === '' || rdIsCode(rightValue)) return { kind: 'code', code: rdMinCode(min) };
  return { kind: 'note', note: hhmm.slice(0, 2) + hhmm.slice(3, 5) };
}

// 寫完稿子之後呼叫（row、x 0 起算＝稿子那格）；回 'code'｜'note'
function rdTimeMark(sh, row, x, hhmm) {
  var right = x + 1 < sh.getMaxColumns() ? sh.getRange(row + 1, x + 2) : null;
  var plan = rdTimeMarkPlan(right ? right.getDisplayValue() : 'x', hhmm);   // 沒有右邊欄當作被佔用 → 改寫註記
  if (plan.kind === 'code') {
    right.setValue(plan.code).setFontColor('#3c78d8').setFontWeight('bold').setFontSize(12).setFontFamily('Arial').setHorizontalAlignment('center');
    return 'code';
  }
  sh.getRange(row + 1, x + 1).setNote(plan.note);
  return 'note';
}

if (typeof module !== 'undefined') module.exports = { rdrNoteAid: rdrNoteAid, rdAidNoteText: rdAidNoteText, rdWriteAidNote: rdWriteAidNote, rdrNoteTime: rdrNoteTime, rdDayPlan: rdDayPlan, rdDay: rdDay, rdTimeMarkPlan: rdTimeMarkPlan, rdTimeMark: rdTimeMark };
