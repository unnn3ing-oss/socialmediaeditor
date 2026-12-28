// 本檔由 docs/rundown-gs/build.js 自動組成（rdcore＋rdslot＋rdread＋rdmove＋rdreserve），請改來源檔再重新組，勿直接改這份。
// 貼法：Apps Script 專案 → rundown.gs 全選刪掉 → 貼上整份 → 存檔 → 部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署。
// 試算表 ID 不在檔案裡：要在「專案設定 → 指令碼屬性」設 SHEET_ID（TOKEN 沿用）。

// FB RUNDOWN 自動排入（Google Apps Script 網頁應用程式）
// 網站送出／排程成功後經圖床 Worker /rundown 轉送 POST { token, action:'add', entries:[{ page, date:'YYYY-MM-DD', time:'HH:mm', text:'4041548/圖文/颱風假' }] }
// 安裝步驟見 README「Rundown 自動排入」。指令碼屬性：TOKEN（必填，與 Worker 的 RUNDOWN_TOKEN 相同）、SHEET_ID（可省略，預設 FB RUNDOWN(2026)）
//
// 試算表版面（2026/10 分頁實測）：
// - 一個月一個分頁（名稱如 2026/10）；第 1～5 列之內有日期列，每個日期一欄，格子顯示 MMDD（1027）
// - A 欄：粉專區段標題（主粉、娛樂粉、少康粉、國際＋粉、新聞脆）與時段（0800、0830…，4 碼）
// - 時段區塊＝某個時段列往下到下一個區塊開頭；緊接在區塊開頭下面的時段列（0810、0820…）算同一區塊
// - 分鐘碼寫在「右邊一欄」（也就是隔天那欄）：0＝:00、-5＝:05、1＝:10、15＝:15 … 5＝:50、55＝:55（個位數×10，兩位數照寫）
//   不在 5 分格上的時間：-3＝:03、13＝:13（負號＝0X 分，兩位數照寫）
// - 時間依據的順序（讀取與寫入同一套，rdRowTimes）：該格備註 HHMM → 右邊一欄（隔天欄）分鐘碼 → A 欄時段（0800）＋日期欄 → 沿用上一列
//   不借用別天欄位的分鐘碼（那些碼對不上這一欄的列；2026-12-15 起）
// - 插入時，隔天那欄的分鐘碼跟著稿子一起往下移（稿子的時間不變），新的那格補上目標時間的分鐘碼（15:13 → 13）
// - 稿子只落在分鐘碼相符的格子：15:55 遇到 5（:50）或沒寫分鐘碼的格子就往下一格，必要時把底下的稿子往下推，並在右邊補上 55
//   （避免預排 :55 的稿子落在 5 那格被看成 15:50）；分鐘碼在別欄或整個區塊都沒有分鐘碼時照舊，不寫分鐘碼
// - 區塊底下沒空格（再推就會碰到下一個時段或粉專）時，在區塊最後一列下面插入一整列再填（AE255 滿了 → 多一列，AE256 可填）

// 填入的稿子一律用和現有「/圖文/」相同的樣式：字級 12、粗體、紫色；所有寫入都文字置中
var RD_STYLE = { size: 12, bold: true, color: '#9900ff' };
var RD_SECTIONS = { news: ['主粉'], ent: ['娛樂粉'], shaokang: ['少康粉'], intl: ['國際＋粉', '國際+粉'], threads: ['新聞脆']};
var RD_VERSION = '2026-12-28';   // 改邏輯就遞增；瀏覽器開網頁應用程式網址（doGet）或 ping 看得到，用來確認「部署的是新版」
var RD_DEFAULT_SHEET = '';   // 試算表 ID 不進 repo：請在 Apps Script「專案設定 → 指令碼屬性」設 SHEET_ID（doPost 優先讀它）

function rdStr(v) { return String(v == null ? '' : v).trim(); }
function rdIsLabel(v) { return /^\d{4}$/.test(rdStr(v)); }
function rdLabelMin(v) { var s = rdStr(v); return +s.slice(0, 2) * 60 + +s.slice(2); }
// 分鐘碼 → 分鐘；不是分鐘碼回 -1
function rdCodeMin(v) {
  var s = rdStr(v);
  if (/^[0-5]$/.test(s)) return +s * 10;
  if (/^-[1-9]$/.test(s)) return -s;
  if (/^[1-5]\d$/.test(s)) return +s;
  return -1;
}
function rdIsCode(v) { return rdCodeMin(v) >= 0; }
// 分鐘 → 分鐘碼（0→0、5→-5、10→1、13→13）
function rdMinCode(min) { return min % 10 === 0 ? String(min / 10) : min < 10 ? '-' + min : String(min); }
// 可以填的格子：空白、前一天留下的分鐘碼、沒有 ID 與 SLUG 的「/文字/」「/圖文/」預留格
function rdIsFree(v) { var s = rdStr(v).replace(/\s+/g, ''); return s === '' || rdIsCode(s) || s === '/文字/' || s === '/圖文/'; }
function rdA1(row, col) {   // 0 起算 → A1
  var s = '', n = col + 1;
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s + (row + 1);
}
function rdPad(n) { return (n < 10 ? '0' : '') + n; }
function rdFmt(min) { return rdPad(Math.floor(min / 60)) + ':' + rdPad(min % 60); }

// 分頁：優先完全符合 2026/10、2026/1，再找名稱裡同時有年與月的
function rdFindSheetName(names, y, m) {
  var exact = [y + '/' + rdPad(m), y + '/' + m, y + '-' + rdPad(m), y + '.' + rdPad(m), String(y) + rdPad(m)];
  for (var i = 0; i < exact.length; i++) if (names.indexOf(exact[i]) >= 0) return exact[i];
  for (var j = 0; j < names.length; j++) {
    var nums = (names[j].match(/\d+/g) || []).map(Number);
    if (nums.indexOf(y) >= 0 && nums.indexOf(m) >= 0) return names[j];
  }
  return null;
}

// 日期欄：前 5 列裡顯示為 MMDD（或 M/D）的格子；回傳 0 起算欄號
function rdFindDateCol(V, m, d) {
  var keys = [rdPad(m) + rdPad(d), m + '/' + d, rdPad(m) + '/' + rdPad(d)];
  for (var r = 0; r < Math.min(5, V.length); r++)
    for (var c = 1; c < V[r].length; c++) if (keys.indexOf(rdStr(V[r][c])) >= 0) return c;
  return -1;
}

// 區段：標題列下一列起，到下一個「A 欄有字但不是時段」的列為止（不含）
function rdFindSection(V, page) {
  var names = RD_SECTIONS[page];
  if (!names) return null;
  for (var r = 0; r < V.length; r++) {
    if (names.indexOf(rdStr(V[r][0])) < 0) continue;
    var end = r + 1;
    while (end < V.length && (rdStr(V[end][0]) === '' || rdIsLabel(V[end][0]))) end++;
    return { start: r + 1, end: end };
  }
  return null;
}

// 區段內的時段區塊：前一列不是時段的時段列才是區塊開頭
function rdBlocks(V, sec) {
  var starts = [];
  for (var r = sec.start; r < sec.end; r++) if (rdIsLabel(V[r][0]) && !(r > sec.start && rdIsLabel(V[r - 1][0]))) starts.push(r);
  return starts.map(function (s, i) { return { start: s, end: i + 1 < starts.length ? starts[i + 1] : sec.end, min: rdLabelMin(V[s][0]) }; });
}

function rdIsCodeCol(V, blk, c) {
  var n = 0;
  for (var r = blk.start; r < blk.end; r++) {
    var v = rdStr(V[r][c]);
    if (v === '') continue;
    if (!rdIsCode(v)) return false;
    n++;
  }
  return n >= 1;   // 整欄只有分鐘碼（至少 1 個）才算；有任何稿子就不是
}

// 分鐘碼欄：只認右側（隔天那欄）；右側不是分鐘碼欄（有別天的稿子）就回 -1，改看備註或 A 欄時段＋日期欄
function rdCodeCol(V, blk, x) {
  return x + 1 < V[blk.start].length && rdIsCodeCol(V, blk, x + 1) ? x + 1 : -1;
}

// 區塊內每一列的時間（分鐘）：該格備註 HHMM（N 可省略；備註在稿子那格）> 右邊分鐘碼 > A 欄時段 > 沿用上一列
// 讀取（rdDayPlan）、搬移（rdMovePlan）、寫入（rdPlan）都用這一個，三邊看到的時間才會一致
function rdRowTimes(V, blk, x, N) {
  var codeCol = rdCodeCol(V, blk, x);
  var hour = Math.floor(blk.min / 60) * 60, t = blk.min, out = [];
  for (var r = blk.start; r < blk.end; r++) {
    var note = N && N[r] && rdStr(V[r][x]) !== '' ? rdrNoteTime(N[r][x]) : -1;
    if (note >= 0) t = note;
    else if (codeCol >= 0 && rdIsCode(V[r][codeCol])) t = hour + rdCodeMin(V[r][codeCol]);
    else if (rdIsLabel(V[r][0])) t = rdLabelMin(V[r][0]);
    out.push(t);
  }
  return out;
}

// 決定要寫哪一格（照時間順序排進去）：
// 目標＝「時間 ≤ 目標時間」的最後一筆稿子的下一格，但不早於最接近目標的那個分鐘格（例：08:07 → :05 那格）
// 隔天那欄是分鐘碼時，目標格的分鐘碼必須等於目標時間的分鐘碼（15:55 → 55）：
//   分鐘碼比目標早（5＝:50）→ 往下一格；分鐘碼空白而且可填 → 填這格並在隔天欄補上分鐘碼；
//   分鐘碼比目標晚、或格子有稿 → 插在這格（空的 :20 格也一起往下推，不蓋掉）
// 區塊裡沒有可填的格子了：addRow＝在區塊結尾（下一個時段／粉專開頭）前插入一整列，那列當作空格使用
// 目標格可填（空白／預留格）就直接填；已有稿子就插在這格，這個日期欄往下推到第一個可填的格子為止
// 插入時隔天那欄若是分鐘碼，同一段分鐘碼也往下推一格（被推的稿子時間不變），新的那格寫 code（目標時間的分鐘碼，15:13 → 13）
// 分鐘碼在別欄（隔天欄已填內容）或整個區塊沒有分鐘碼時照舊只看時間順序，不寫分鐘碼（別天的欄不能動）
// 不檢查重複：同一篇（不論 /文字/、/圖文/）已經在格子裡也照樣排進去，有內容的格子一律往下推、不覆蓋；只有沒 ID 的「/文字/」「/圖文/」預留格會被直接填掉
// 被蓋掉的是別天（左邊一欄）留下的分鐘碼時，回傳 keep：{ row, col, note:'HHMM' }，呼叫端把時間寫成左邊那格稿子的備註，時間才不會跟著碼消失
// N：getNotes()（可省略）；回傳 { status:'write'|'insert', row, shiftTo?, codeCol?, code?, addRow?, keep?, time } 或 { error }
function rdPlan(V, x, page, hhmm, text, N) {
  var p = rdPlanCore(V, x, page, hhmm, N);
  if (p.error) return p;
  var k = rdKeepNote(V, N, x, p, hhmm);
  if (k) p.keep = k;
  return p;
}

function rdPlanCore(V, x, page, hhmm, N) {
  var sec = rdFindSection(V, page);
  if (!sec) return { error: '找不到「' + (RD_SECTIONS[page] || [page])[0] + '」區段' };
  var blocks = rdBlocks(V, sec);
  if (!blocks.length) return { error: '區段裡沒有時段' };
  var want = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5), blk = blocks[0];
  blocks.forEach(function (b) { if (b.min <= want && (blk.min > want || b.min > blk.min)) blk = b; });   // 開始時間 ≤ 目標的區塊裡最晚的（區段尾端可能有 0000）
  var times = rdRowTimes(V, blk, x, N), best = -1, lastBusy = -1;
  times.forEach(function (t, i) {
    if (t > want) return;
    if (t > best) best = t;
    if (!rdIsFree(V[blk.start + i][x])) lastBusy = blk.start + i;
  });
  var target = Math.max(blk.start + Math.max(0, times.indexOf(best)), lastBusy + 1);
  var hour = Math.floor(blk.min / 60) * 60, cc = rdCodeCol(V, blk, x) === x + 1 ? x + 1 : -1;
  var code = cc >= 0 && want >= hour && want < hour + 60 ? rdMinCode(want - hour) : null;
  // 分鐘碼要和目標時間一致（15:55 不能落在 5＝:50 或沒碼的格子，會被看成 15:50）：
  // 比目標早的分鐘碼格往下跳過；沒碼的空格就地補碼；比目標晚的碼或有稿 → 插在這格並補碼
  var mismatch = false;
  if (code != null) {
    while (target < blk.end && rdIsCode(V[target][cc]) && rdCodeMin(V[target][cc]) < want - hour) target++;
    if (target >= blk.end) return { status: 'write', row: blk.end, addRow: blk.end, codeCol: cc, code: code, time: hhmm };
    var tc = rdStr(V[target][cc]);
    if (tc === '' && rdIsFree(V[target][x])) return { status: 'write', row: target, codeCol: cc, code: code, time: hhmm };
    mismatch = tc !== code;
  }
  var free = -1;
  for (var r = mismatch ? target + 1 : target; r < blk.end; r++) if (rdIsFree(V[r][x])) { free = r; break; }
  var addRow = free < 0 ? blk.end : null;
  if (free < 0) free = blk.end;   // 插入的新列
  if (free > target) {
    var plan = { status: 'insert', row: target, shiftTo: free, time: hhmm };
    if (cc >= 0) { plan.codeCol = cc; if (code != null) plan.code = code; }
    if (addRow != null) plan.addRow = addRow;
    return plan;
  }
  var w = { status: 'write', row: free, time: hhmm };
  if (addRow != null) { w.addRow = addRow; if (code != null) { w.codeCol = cc; w.code = code; } }
  return w;
}

// 這次會被蓋掉的 x 欄格子（寫入＝p.row；插入＝往下推到的 p.shiftTo；新增列沒有）是別天留下的分鐘碼、
// 左邊（x-1 欄）同一列有稿子又還沒有時間備註 → 回 { row, col, note }（時間＝該區塊的小時＋碼），否則 null
function rdKeepNote(V, N, x, p, hhmm) {
  var row = p.addRow != null ? -1 : p.status === 'insert' ? p.shiftTo : p.row;
  if (row < 0 || x < 2 || !V[row] || !rdIsCode(V[row][x])) return null;
  var left = rdStr(V[row][x - 1]);
  if (left === '' || rdIsCode(left) || rdIsFree(left)) return null;
  if (N && N[row] && rdrNoteTime(N[row][x - 1]) >= 0) return null;
  var hour = Math.floor(rdPlanBlock(V, row).min / 60) * 60, min = hour + rdCodeMin(V[row][x]);
  return { row: row, col: x - 1, note: rdPad(Math.floor(min / 60)) + rdPad(min % 60) };
}
// 某一列落在哪個時段區塊（往上找最近的區塊開頭時段）
function rdPlanBlock(V, row) {
  for (var r = row; r >= 0; r--) if (rdIsLabel(V[r][0]) && !(r > 0 && rdIsLabel(V[r - 1][0]))) return { min: rdLabelMin(V[r][0]) };
  return { min: 0 };
}

// ---- 以下只在 Apps Script 執行 ----
function rdJson(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet() { return rdJson({ ok: true, app: 'newsnet-rundown', version: RD_VERSION }); }

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (x) { return rdJson({ ok: false, error: '格式錯誤' }); }
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token || token.length < 12) return rdJson({ ok: false, error: 'Apps Script 尚未設定 TOKEN（至少 12 字）' });
  if (body.token !== token) return rdJson({ ok: false, error: '金鑰不對' });
  var sheetId = props.getProperty('SHEET_ID') || RD_DEFAULT_SHEET;
  if (!sheetId) return rdJson({ ok: false, error: 'Apps Script 尚未設定 SHEET_ID（專案設定 → 指令碼屬性）' });
  var ss = SpreadsheetApp.openById(sheetId);
  if (body.action === 'ping') return rdJson({ ok: true, version: RD_VERSION, title: ss.getName(), sheets: ss.getSheets().map(function (s) { return s.getName(); }).slice(0, 6) });
  if (body.action === 'day') return rdJson(rdDay(ss, body));
  if (body.action === 'move') return rdJson({ ok: true, result: rdMove(ss, body) });
  if (body.action === 'q2359') return rdJson(rdQ2359List(ss, body));
  if (body.action === 'reserve') return rdJson(rdReserve(ss, body));
  if (body.action !== 'add' || !Array.isArray(body.entries)) return rdJson({ ok: false, error: '不支援的動作' });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return rdJson({ ok: false, error: 'Rundown 忙碌中，請稍後再試' });
  try {
    var names = ss.getSheets().map(function (s) { return s.getName(); });
    var results = body.entries.map(function (en) {
      try { return rdAddOne(ss, names, en); } catch (x) { return { ok: false, page: en.page, error: String(x && x.message || x) }; }
    });
    SpreadsheetApp.flush();
    return rdJson({ ok: true, results: results });
  } finally { lock.releaseLock(); }
}

function rdAddOne(ss, names, en) {
  if (en.slot) return rdSlotAdd(ss, names, en);   // 影片草稿／多文：填預留格（docs/rundown-gs-draft-slot.md）
  var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdStr(en.date)), text = rdStr(en.text);
  if (!dm || !/^([01]\d|2[0-3]):[0-5]\d$/.test(rdStr(en.time)) || !text) return { ok: false, page: en.page, error: '資料不完整' };
  var y = +dm[1], m = +dm[2], d = +dm[3];
  var name = rdFindSheetName(names, y, m);
  if (!name) return { ok: false, page: en.page, error: '找不到 ' + y + '/' + rdPad(m) + ' 分頁' };
  var sh = ss.getSheetByName(name), rg = sh.getDataRange(), V = rg.getDisplayValues(), N = rg.getNotes();
  var x = rdFindDateCol(V, m, d);
  if (x < 0) return { ok: false, page: en.page, error: name + ' 找不到 ' + rdPad(m) + rdPad(d) + ' 欄' };
  var p = rdPlan(V, x, en.page, en.time, text, N);
  if (p.error) return { ok: false, page: en.page, error: p.error };
  if (p.keep) sh.getRange(p.keep.row + 1, p.keep.col + 1).setNote(p.keep.note);   // 要蓋掉別天的分鐘碼前，先把它的時間記成左邊稿子的備註
  var cell = name + '!' + rdA1(p.row, x);
  if (p.addRow != null) sh.insertRowAfter(p.addRow);   // 在區塊最後一列（1 起算＝p.addRow）下面插一整列，格式沿用上一列
  if (p.status === 'insert') {
    sh.getRange(p.row + 1, x + 1, p.shiftTo - p.row, 1).moveTo(sh.getRange(p.row + 2, x + 1));
    if (p.codeCol != null) {
      var cc = p.codeCol + 1;
      sh.getRange(p.row + 1, cc, p.shiftTo - p.row, 1).moveTo(sh.getRange(p.row + 2, cc));
      if (p.code != null) sh.getRange(p.row + 1, cc).setValue(p.code); else sh.getRange(p.row + 1, cc).clearContent();
    }
  } else if (p.codeCol != null && p.code != null) sh.getRange(p.row + 1, p.codeCol + 1).setValue(p.code);   // 沒碼的空格就地補分鐘碼（那格原本是空的）
  var rdCell = sh.getRange(p.row + 1, x + 1).setValue(text).setFontSize(RD_STYLE.size).setFontWeight(RD_STYLE.bold ? 'bold' : 'normal').setFontColor(RD_STYLE.color);
  rdCell.setHorizontalAlignment('center');   // 所有寫入 RD 的格子都置中（圖文、文字、影片）
  var mark = rdTimeMark(sh, p.row, x, rdStr(en.time));
  // 影片發布（tools/fbvideo）：純影／Reels 另外用綠色 #38761d、粗體
  if (en.style === 'video') rdCell.setFontColor('#38761d').setFontWeight('bold');
  else if (en.style === 'hot') rdCell.setFontColor('#000000').setFontWeight('bold').setFontFamily('Arial');
  else if (en.style === 'ad') rdCell.setFontColor('#ff00ff').setFontWeight('bold').setFontFamily('Arial');
  // 熱文：把文章 ID 寫進該格備註「熱文ID:…」（要在 rdTimeMark 之後，才不會被時間碼備註蓋掉）
  if (en.style === 'hot' && en.aid) rdWriteAidNote(sh, p.row, x, en.aid);
  return { ok: true, page: en.page, status: p.status, cell: cell, time: p.time, addedRow: p.addRow != null, mark: mark };
}

if (typeof module !== 'undefined') module.exports = { rdFindSheetName: rdFindSheetName, rdFindDateCol: rdFindDateCol, rdFindSection: rdFindSection, rdBlocks: rdBlocks, rdRowTimes: rdRowTimes, rdCodeCol: rdCodeCol, rdCodeMin: rdCodeMin, rdMinCode: rdMinCode, RD_STYLE: RD_STYLE, rdPlan: rdPlan, rdA1: rdA1 };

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
