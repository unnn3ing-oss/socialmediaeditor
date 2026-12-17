// 小編工具箱：發文紀錄試算表的 Apps Script（2026-12-07）
// 兩種放法（設定步驟見 docs/postlog-gs/README.md）：
//   建議：另一個帳號在 script.google.com 建「獨立專案」，指令碼屬性設 SHEET_ID＝試算表 ID（網址 /d/ 與 /edit 之間）。
//   或：綁在「發文紀錄」試算表（擴充功能 → Apps Script），不設 SHEET_ID。共用試算表的編輯者都看得到程式與 TOKEN。
// 都要設指令碼屬性 TOKEN、部署成網頁應用程式（執行身分：我；誰可以存取：所有人）。
// 後端 toolbox-api 的 POST /fb/postlog 補 token 後轉來：{ token, action:'log', rows:[{ page, at, articleId, title, message, link, postUrl, rd, by }] }
// 回傳 { ok:true, results:[{ ok, serial, cell }] }
// Threads 發布完成補連結：{ token, action:'link', rows:[{ cell:'2026.12!A5', serial:'工具箱-0005', postUrl }] }
//   該列 A 欄還是同一個序號才寫 H 欄（貼文連結）；列被刪掉或移動回 { ok:false, gone:true }
//
// 規則
// - 分頁：依發文時間（台北）的「yyyy.MM」，沒有就複製「空白表單」並改名，放最前面。
// - 序號：「工具箱-0001」起跨月累加；9999 之後前面換英文字母：工具箱-A0001…A9999、B0001…（Z9999 為上限）。
//   計數存在指令碼屬性 POSTLOG_SEQ；第一次使用或屬性被刪時，掃全部分頁 A 欄現有的「工具箱-」序號接著編。
// - 欄位：序號｜文章ID｜粉專｜發文時間｜標題｜小編文｜原文連結｜貼文連結｜RD位置｜發文者（與「空白表單」第一列相同）
// - 文字欄一律設成純文字，內容開頭是 = 或 + 也不會被當成公式。

var POSTLOG = { prefix: '工具箱-', template: '空白表單', tz: 'Asia/Taipei', seqKey: 'POSTLOG_SEQ', block: 9999 };

function doPost(e) {
  var out;
  try { out = postlogHandle_(JSON.parse(e && e.postData ? e.postData.contents : '{}')); }
  catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function postlogHandle_(body) {
  var token = String(PropertiesService.getScriptProperties().getProperty('TOKEN') || '').trim();
  if (!token || body.token !== token) return { ok: false, error: '金鑰不符' };
  if (body.action === 'link') return postlogLink_(body.rows);
  if (body.action === 'search') return postlogSearch_(body);
  if (body.action !== 'log') return { ok: false, error: '不支援的動作' };
  var rows = body.rows;
  if (!rows || !rows.length || rows.length > 20) return { ok: false, error: '沒有要寫的資料' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: '試算表忙碌中，請稍後再試' };
  try {
    var ss = postlogBook_();
    var props = PropertiesService.getScriptProperties();
    var seq = postlogSeq_(props.getProperty(POSTLOG.seqKey));
    if (seq === null) seq = postlogScanMax_(ss);
    var results = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      try {
        var when = new Date(Number(r.at) * 1000);
        var sh = postlogSheet_(ss, Utilities.formatDate(when, POSTLOG.tz, 'yyyy.MM'));
        var serial = postlogSerial_(seq + 1);
        var n = sh.getLastRow() + 1;
        var range = sh.getRange(n, 1, 1, 10);
        range.setNumberFormats([['@', '@', '@', 'yyyy/M/d AM/PM h:mm:ss', '@', '@', '@', '@', '@', '@']]);
        range.setValues([[serial, String(r.articleId || ''), String(r.page || ''), when, String(r.title || ''), String(r.message || ''),
          String(r.link || ''), String(r.postUrl || ''), String(r.rd || ''), String(r.by || '')]]);
        seq++;
        props.setProperty(POSTLOG.seqKey, String(seq));   // 每寫一列就存，中途失敗也不會重號
        results.push({ ok: true, serial: serial, cell: sh.getName() + '!A' + n });
      } catch (err) {
        results.push({ ok: false, error: String(err && err.message || err) });
      }
    }
    SpreadsheetApp.flush();
    return { ok: true, results: results };
  } finally {
    lock.releaseLock();
  }
}

function postlogLink_(rows) {
  if (!rows || !rows.length || rows.length > 20) return { ok: false, error: '沒有要寫的資料' };
  var ss = postlogBook_(), results = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var m = /^(.+)!A(\d+)$/.exec(String(r.cell || ''));
    var sh = m && ss.getSheetByName(m[1]);
    if (!sh || Number(m[2]) > sh.getLastRow() || String(sh.getRange(Number(m[2]), 1).getValue()) !== String(r.serial || '')) {
      results.push({ ok: false, gone: true, error: '找不到這一列（序號不符）' });
      continue;
    }
    var cell = sh.getRange(Number(m[2]), 8);
    cell.setNumberFormat('@');
    cell.setValue(String(r.postUrl || ''));
    results.push({ ok: true });
  }
  return { ok: true, results: results };
}

// 搜尋（唯讀）：只讀日期區間涵蓋的月分頁；缺的分頁略過，不建立。
// 欄位：A 序號、B 文章ID、C 粉專、D 發文時間、E 標題、F 小編文、G 原文連結、H 貼文連結、I RD位置、J 發文者
// 回 { ok, rows:[{ sn,id,page,t,title,msg,link,post,rd,by }], truncated }；t 為 epoch 秒，列依 t 由新到舊。
function postlogSearch_(body) {
  var dayFrom = postlogDay_(body.dayFrom), dayTo = postlogDay_(body.dayTo);
  if (!dayFrom || !dayTo || dayFrom > dayTo) return { ok: false, error: '日期區間不正確' };
  var tFrom = postlogHm_(body.timeFrom), tTo = postlogHm_(body.timeTo);
  var codes = Array.isArray(body.codes) ? body.codes.map(function (c) { return String(c || '').trim().toLowerCase(); }).filter(Boolean) : [];
  var poster = String(body.poster || '').trim().toLowerCase();
  var artId = String(body.articleId || '').trim();
  var url = postlogNormUrl_(body.url);
  var urlId = url ? ((/(\d+)$/.exec(url) || [])[1] || '') : '';
  var kw = String(body.kw || '').trim().toLowerCase();
  var limit = Math.min(201, Math.max(1, Math.floor(Number(body.limit)) || 200));
  var ss = postlogBook_(), months = postlogMonths_(dayFrom, dayTo), hits = [];
  for (var m = 0; m < months.length; m++) {
    var sh = ss.getSheetByName(months[m]);   // 只讀，缺的分頁不建立
    if (!sh) continue;
    var last = sh.getLastRow();
    if (last < 2) continue;
    var vals = sh.getRange(2, 1, last - 1, 10).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      var t = postlogTime_(v[3]);
      if (t === null) continue;                       // 時間解析失敗的列略過
      var iso = new Date(t * 1000 + 8 * 3600 * 1000).toISOString();   // 台北時間
      var day = iso.slice(0, 10), hm = iso.slice(11, 16);
      if (day < dayFrom || day > dayTo) continue;
      if (tFrom && hm < tFrom) continue;
      if (tTo && hm > tTo) continue;
      var by = String(v[9] || '').trim().toLowerCase();
      if (codes.length || poster) {
        // 發文者：代碼精確比對；另以原值子字串比對（找不到代碼時仍可查）。沒有任何條件才不篩
        if (codes.indexOf(by) < 0 && !(poster && by.indexOf(poster) >= 0)) continue;
      }
      if (artId && String(v[1] || '').trim() !== artId) continue;
      if (url) {
        var g = postlogNormUrl_(v[6]);
        if (g !== url && !(urlId && String(v[1] || '').trim() === urlId)) continue;
      }
      if (kw && (String(v[4] || '') + String(v[5] || '')).toLowerCase().indexOf(kw) < 0) continue;
      hits.push({ sn: String(v[0] || ''), id: String(v[1] || ''), page: String(v[2] || ''), t: t,
        title: String(v[4] || ''), msg: String(v[5] || ''), link: String(v[6] || ''), post: String(v[7] || ''),
        rd: String(v[8] || ''), by: String(v[9] || '') });
    }
  }
  hits.sort(function (a, b) { return b.t - a.t; });
  return { ok: true, rows: hits.slice(0, limit), truncated: hits.length > limit };
}

// 只接受 yyyy-MM-dd 且是真實日期，其餘回 ''
function postlogDay_(v) {
  var s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  return new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s ? s : '';
}
// 'HH:MM'（補零）；不合法回 ''
function postlogHm_(v) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '';
  return ('0' + m[1]).slice(-2) + ':' + m[2];
}
// 區間涵蓋的月分頁名稱（yyyy.MM），由舊到新
function postlogMonths_(dayFrom, dayTo) {
  var a = dayFrom.split('-'), b = dayTo.split('-');
  var end = Number(b[0]) * 12 + Number(b[1]) - 1, out = [];
  for (var k = Number(a[0]) * 12 + Number(a[1]) - 1; k <= end; k++) {
    out.push(Math.floor(k / 12) + '.' + ('0' + ((k % 12) + 1)).slice(-2));
  }
  return out;
}
// 發文時間 → epoch 秒（台北時間）。支援 Date 物件、「yyyy/M/d H:mm[:ss]」、「yyyy/M/d 上午|下午 h:mm[:ss]」；解析失敗回 null
function postlogTime_(v) {
  if (v && typeof v.getTime === 'function') return isNaN(v.getTime()) ? null : Math.floor(v.getTime() / 1000);   // Date 物件（不用 instanceof，避免跨執行環境判斷失準）
  var s = String(v == null ? '' : v).trim(), m, h, mi, sec;
  if ((m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s))) {
    h = Number(m[4]); mi = Number(m[5]); sec = Number(m[6] || 0);
  } else if ((m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(上午|下午)\s*(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s))) {
    h = Number(m[5]) % 12 + (m[4] === '下午' ? 12 : 0); mi = Number(m[6]); sec = Number(m[7] || 0);
    m = [m[0], m[1], m[2], m[3]];
  } else {
    return null;
  }
  if (h > 23 || mi > 59 || sec > 59) return null;
  var ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi, sec) - 8 * 3600 * 1000;
  return isNaN(ms) ? null : Math.floor(ms / 1000);
}
// 原文網址比對用：去掉 ? 與 # 之後的部分與結尾斜線
function postlogNormUrl_(s) {
  return String(s || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
}

// 要寫的試算表：有 SHEET_ID 就用 ID 開（獨立專案），否則用綁定的試算表
function postlogBook_() {
  var id = String(PropertiesService.getScriptProperties().getProperty('SHEET_ID') || '').trim();
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('獨立專案要在指令碼屬性設定 SHEET_ID');
  return ss;
}

// 指令碼屬性的計數：沒設定或不是整數回 null（Number(null) 會變 0，不能直接用）
function postlogSeq_(v) {
  return /^\d+$/.test(String(v == null ? '' : v).trim()) ? Number(v) : null;
}
// 序號：1～9999 → 0001～9999；之後每 9999 個換一個字母（10000 → A0001）
function postlogSerial_(n) {
  var k = Math.floor((n - 1) / POSTLOG.block), d = n - k * POSTLOG.block;
  if (k > 26) throw new Error('序號已用完（超過 Z9999）');
  var digits = ('0000' + d).slice(-4);
  return POSTLOG.prefix + (k ? String.fromCharCode(64 + k) : '') + digits;
}
// 「工具箱-A0001」→ 10000；不是工具箱序號回 0
function postlogParse_(s) {
  var m = /^工具箱-([A-Z]?)(\d{4})$/.exec(String(s || '').trim());
  if (!m) return 0;
  return (m[1] ? m[1].charCodeAt(0) - 64 : 0) * POSTLOG.block + Number(m[2]);
}
function postlogScanMax_(ss) {
  var max = 0, sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var last = sheets[i].getLastRow();
    if (last < 2) continue;
    var vals = sheets[i].getRange(2, 1, last - 1, 1).getValues();
    for (var j = 0; j < vals.length; j++) max = Math.max(max, postlogParse_(vals[j][0]));
  }
  return max;
}
function postlogSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (sh) return sh;
  var tpl = ss.getSheetByName(POSTLOG.template);
  if (!tpl) throw new Error('找不到「' + POSTLOG.template + '」分頁');
  sh = tpl.copyTo(ss).setName(name);
  ss.setActiveSheet(sh);
  ss.moveActiveSheet(1);
  return sh;
}

// 在編輯器手動執行一次：授權並檢查序號（不寫入）
function postlogCheck() {
  var ss = postlogBook_();
  var seq = postlogSeq_(PropertiesService.getScriptProperties().getProperty(POSTLOG.seqKey));
  var cur = seq === null ? postlogScanMax_(ss) : seq;
  Logger.log('目前序號：' + cur + (seq === null ? '（未設定，依現有分頁掃描）' : '') + '；下一號：' + postlogSerial_(cur + 1));
}
