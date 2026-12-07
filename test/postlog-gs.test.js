// Apps Script docs/postlog-gs/postlog.gs：用假的 SpreadsheetApp 驗序號、分頁、純文字格式（真的試算表待使用者部署實測）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeBook(sheets) {
  const book = { order: [], active: null };
  const mk = (name, rows) => {
    const sh = {
      name, rows: rows.map((r) => [...r]), formats: {},
      getName: () => sh.name, setName: (n) => { sh.name = n; return sh; },
      getLastRow: () => sh.rows.length,
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValue: () => (sh.rows[r - 1] || [])[c - 1],
        setValue: (v) => { sh.rows[r - 1][c - 1] = v; },
        setNumberFormat: (f) => { sh.formats[r + ':' + c] = f; },
        getValues: () => sh.rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
        setNumberFormats: (f) => { sh.formats[r] = f[0]; },
        setValues: (v) => { sh.rows[r - 1] = v[0]; },
      }),
      copyTo: () => { const copy = mk(name + ' 的副本', sh.rows); book.order.push(copy); return copy; },
    };
    return sh;
  };
  for (const [name, rows] of Object.entries(sheets)) book.order.push(mk(name, rows));
  const ss = {
    getSheets: () => book.order,
    getSheetByName: (n) => book.order.find((s) => s.name === n) || null,
    setActiveSheet: (s) => { book.active = s; },
    moveActiveSheet: (pos) => { book.order.splice(book.order.indexOf(book.active), 1); book.order.splice(pos - 1, 0, book.active); },
  };
  return { ss, book };
}

function load(sheets, props = {}) {
  const store = { TOKEN: 'tk', ...props };
  const { ss, book } = fakeBook(sheets);
  const opened = [];
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => (props.SHEET_ID ? null : ss), openById: (id) => { opened.push(id); return ss; }, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in store ? store[k] : null), setProperty: (k, v) => { store[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: { formatDate: (d, tz, f) => { const t = new Date(d.getTime() + 8 * 3600e3); return f === 'yyyy.MM' ? `${t.getUTCFullYear()}.${String(t.getUTCMonth() + 1).padStart(2, '0')}` : ''; } },
    ContentService: { createTextOutput: (s) => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Logger: { log() {} },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/postlog-gs/postlog.gs'), 'utf8'), ctx);
  return { ctx, store, book, opened };
}
const HEAD = ['序號', '文章ID', '粉專', '發文時間', '標題', '小編文', '原文連結', '貼文連結', 'RD位置', '發文者'];
const row = (o = {}) => ({ page: '少康', at: Date.parse('2026-12-07T09:10:00Z') / 1000, articleId: '4061147', title: '標題', message: '=1+1', link: 'https://news.tvbs.com.tw/local/4061147', postUrl: 'https://www.facebook.com/1_2', rd: '2026.12!F10', by: 'az38837', ...o });

test('序號：0001～9999，之後換字母 A0001；解析互逆', () => {
  const { ctx } = load({});
  assert.equal(ctx.postlogSerial_(1), '工具箱-0001');
  assert.equal(ctx.postlogSerial_(9999), '工具箱-9999');
  assert.equal(ctx.postlogSerial_(10000), '工具箱-A0001');
  assert.equal(ctx.postlogSerial_(19998), '工具箱-A9999');
  assert.equal(ctx.postlogSerial_(19999), '工具箱-B0001');
  for (const n of [1, 9999, 10000, 19999, 123456]) assert.equal(ctx.postlogParse_(ctx.postlogSerial_(n)), n);
  assert.equal(ctx.postlogParse_('辛酸人-12'), 0);
  assert.throws(() => ctx.postlogSerial_(27 * 9999 + 1));
});

test('寫入：接著現有最大序號、跨月累加、沒有分頁就複製空白表單；文字欄設純文字', () => {
  const { ctx, store, book } = load({ '2026.11': [HEAD, ['工具箱-0041'], ['辛酸人-3']], '2026.12': [HEAD, ['辛酸人-1']], '空白表單': [HEAD] });
  const r = ctx.postlogHandle_({ token: 'tk', action: 'log', rows: [row(), row({ at: Date.parse('2027-01-01T00:30:00Z') / 1000 })] });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(r.results.map((x) => [x.serial, x.cell]))), [['工具箱-0042', '2026.12!A3'], ['工具箱-0043', '2027.01!A2']]);
  assert.equal(store.POSTLOG_SEQ, '43');
  assert.equal(book.order[0].name, '2027.01', '新月份放最前面');
  const dec = book.order.find((s) => s.name === '2026.12');
  assert.deepEqual(JSON.parse(JSON.stringify(dec.rows[2].filter((_, i) => i !== 3))), ['工具箱-0042', '4061147', '少康', '標題', '=1+1', 'https://news.tvbs.com.tw/local/4061147', 'https://www.facebook.com/1_2', '2026.12!F10', 'az38837']);
  assert.equal(dec.formats[3][5], '@', '小編文是純文字，=1+1 不會變公式');
  assert.equal(dec.formats[3][3], 'yyyy/M/d AM/PM h:mm:ss');
  // 之後用指令碼屬性的計數
  const r2 = ctx.postlogHandle_({ token: 'tk', action: 'log', rows: [row()] });
  assert.equal(r2.results[0].serial, '工具箱-0044');
});

test('金鑰不符、不支援的動作、太多列都拒絕', () => {
  const { ctx } = load({ '空白表單': [HEAD] });
  assert.equal(ctx.postlogHandle_({ token: 'x', action: 'log', rows: [row()] }).ok, false);
  assert.match(ctx.postlogHandle_({ token: 'tk', action: 'add', rows: [row()] }).error, /不支援/);
  assert.equal(ctx.postlogHandle_({ token: 'tk', action: 'log', rows: Array(21).fill(row()) }).ok, false);
});

test('補連結：序號相符才寫貼文連結（H 欄）；列被刪或換掉回 gone', () => {
  const { ctx, book } = load({ '2026.12': [HEAD, ['工具箱-0001', '', '新聞 Threads', '', '', '', '', '', '', '']], '空白表單': [HEAD] });
  const r = ctx.postlogHandle_({ token: 'tk', action: 'link', rows: [{ cell: '2026.12!A2', serial: '工具箱-0001', postUrl: 'https://www.threads.com/@a/post/X' }, { cell: '2026.12!A2', serial: '工具箱-0002', postUrl: 'u' }, { cell: '2026.11!A2', serial: '工具箱-0001', postUrl: 'u' }] });
  assert.deepEqual(JSON.parse(JSON.stringify(r.results.map((x) => [x.ok, !!x.gone]))), [[true, false], [false, true], [false, true]]);
  const sh = book.order.find((s) => s.name === '2026.12');
  assert.equal(sh.rows[1][7], 'https://www.threads.com/@a/post/X');
  assert.equal(sh.formats['2:8'], '@');
});

test('獨立專案：有 SHEET_ID 就用 openById 開；沒有也沒綁定就回錯誤', () => {
  const { ctx, opened } = load({ '2026.12': [HEAD], '空白表單': [HEAD] }, { SHEET_ID: ' abc123 ' });
  const r = ctx.postlogHandle_({ token: 'tk', action: 'log', rows: [row()] });
  assert.equal(r.results[0].serial, '工具箱-0001');
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), ['abc123']);
  const bound = load({ '空白表單': [HEAD] });
  assert.equal(bound.ctx.postlogBook_() !== null, true, '綁定的試算表不用 SHEET_ID');
});
