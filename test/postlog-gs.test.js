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

// ---- search：只讀區間涵蓋的月分頁，不建立缺的分頁 ----
const TP = (s) => Date.parse(s + '+08:00') / 1000;   // 台北時間字串 → epoch 秒
const search = (ctx, o = {}) => JSON.parse(JSON.stringify(ctx.postlogHandle_({ token: 'tk', action: 'search', dayFrom: '2026-12-01', dayTo: '2026-12-31', limit: 200, ...o })));

test('search：兩種時間格式與 Date 物件都換成 epoch 秒，依時間由新到舊', () => {
  const sheet = [HEAD,
    ['工具箱-0001', '1', '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0002', '2', '少康', '2026/12/17 下午 1:40:00', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0003', '3', '少康', new Date(Date.parse('2026-12-11T14:00:00+08:00')), 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0004', '4', '少康', '2026/12/12 上午 12:05:00', 'a', 'm', 'l', 'p', '', 'x'],
  ];
  const { ctx } = load({ '2026.12': sheet, '空白表單': [HEAD] });
  const r = search(ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => x.t), [TP('2026-12-17 13:40'), TP('2026-12-12 00:05'), TP('2026-12-11 14:00'), TP('2026-12-11 13:30')]);
  assert.equal(r.rows[0].sn, '工具箱-0002');
  assert.equal(r.rows[0].by, 'x');
  assert.equal(r.truncated, false);
});

test('search：依日期與時間窗篩選（台北時間，含端點）', () => {
  const { ctx } = load({ '2026.12': [HEAD,
    ['工具箱-0001', '1', '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0002', '2', '少康', '2026/12/11 14:00', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0003', '3', '少康', '2026/12/12 13:45', 'a', 'm', 'l', 'p', '', 'x'],
  ], '空白表單': [HEAD] });
  const r = search(ctx, { dayFrom: '2026-12-11', dayTo: '2026-12-11', timeFrom: '13:00', timeTo: '13:59' });
  assert.deepEqual(r.rows.map((x) => x.sn), ['工具箱-0001']);
  const r2 = search(ctx, { dayFrom: '2026-12-11', dayTo: '2026-12-11', timeFrom: '13:30', timeTo: '14:00' });
  assert.deepEqual(r2.rows.map((x) => x.sn), ['工具箱-0002', '工具箱-0001']);
});

test('search：跨月只讀區間涵蓋的分頁，且不建立缺的分頁', () => {
  const { ctx, book } = load({ '2026.12': [HEAD, ['工具箱-0001', '1', '少康', '2026/12/01 09:00', 'a', 'm', 'l', 'p', '', 'x']], '空白表單': [HEAD] });
  const before = book.order.length;
  const r = search(ctx, { dayFrom: '2026-11-30', dayTo: '2026-12-02' });
  assert.deepEqual(r.rows.map((x) => x.sn), ['工具箱-0001']);
  assert.equal(book.order.length, before, '不建立缺的分頁');
  assert.equal(book.order.some((s) => s.name === '2026.11'), false);
  assert.equal(search(ctx, { dayFrom: '2026-12-03', dayTo: '2026-12-01' }).ok, false, '起訖顛倒回錯誤');
});

test('search：發文者 codes 精確（不分大小寫）、poster 子字串；兩者皆空不篩選', () => {
  const { ctx } = load({ '2026.12': [HEAD,
    ['工具箱-0001', '1', '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'az38837'],
    ['工具箱-0002', '2', '少康', '2026/12/11 13:31', 'a', 'm', 'l', 'p', '', 'other9'],
  ], '空白表單': [HEAD] });
  assert.deepEqual(search(ctx, { codes: ['AZ38837'] }).rows.map((x) => x.sn), ['工具箱-0001']);
  assert.deepEqual(search(ctx, { codes: [], poster: 'ZZ' }).rows, [], '找不到對應時不會退化成全部');
  assert.deepEqual(search(ctx, { codes: [], poster: 'other' }).rows.map((x) => x.sn), ['工具箱-0002']);
  assert.equal(search(ctx, { codes: [], poster: '   ' }).rows.length, 2, '空白視同未提供');
  assert.equal(search(ctx, { codes: [] }).rows.length, 2);
});

test('search：文章ID、網址（去 ?/# 與結尾斜線；尾數比對文章ID）、關鍵字（標題或小編文）', () => {
  const { ctx } = load({ '2026.12': [HEAD,
    ['工具箱-0001', '4061147', '少康', '2026/12/11 13:30', '颱風來襲', '小編文', 'https://news.tvbs.com.tw/local/4061147', 'p', '', 'x'],
    ['工具箱-0002', '4062000', '少康', '2026/12/11 13:31', '別的新聞', '含颱風字樣', 'https://news.tvbs.com.tw/a/4062000?utm=1', 'p', '', 'x'],
    ['工具箱-0003', '', '少康', '2026/12/11 13:32', '手填', '', '', 'p', '', 'x'],
  ], '空白表單': [HEAD] });
  assert.deepEqual(search(ctx, { articleId: '4062000' }).rows.map((x) => x.sn), ['工具箱-0002']);
  assert.deepEqual(search(ctx, { url: 'https://news.tvbs.com.tw/a/4062000/' }).rows.map((x) => x.sn), ['工具箱-0002']);
  assert.deepEqual(search(ctx, { url: 'https://other.example/x/4061147' }).rows.map((x) => x.sn), ['工具箱-0001'], '尾數比對文章ID');
  assert.deepEqual(search(ctx, { kw: '颱風' }).rows.map((x) => x.sn), ['工具箱-0002', '工具箱-0001']);
  assert.equal(search(ctx, { kw: '  ' }).rows.length, 3, '空白關鍵字不篩選');
  assert.equal(search(ctx, { kw: '%' }).rows.length, 0, '% 是字面字元，不是萬用字元');
});

test('search：超過 limit 回 truncated:true，只回 limit 列且保留最新的', () => {
  const { ctx } = load({ '2026.12': [HEAD,
    ['工具箱-0001', '1', '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0002', '2', '少康', '2026/12/11 13:31', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0003', '3', '少康', '2026/12/11 13:32', 'a', 'm', 'l', 'p', '', 'x'],
  ], '空白表單': [HEAD] });
  const r = search(ctx, { limit: 2 });
  assert.equal(r.truncated, true);
  assert.deepEqual(r.rows.map((x) => x.sn), ['工具箱-0003', '工具箱-0002']);
});

test('search：limit 上限 201（Worker 送 201 以判斷是否超過 200）；更大的值被壓成 201', () => {
  const rows = Array.from({ length: 205 }, (_, i) => ['工具箱-' + String(i + 1).padStart(4, '0'), String(i), '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'x']);
  const { ctx } = load({ '2026.12': [HEAD, ...rows], '空白表單': [HEAD] });
  const a = search(ctx, { limit: 201 });
  assert.equal(a.rows.length, 201); assert.equal(a.truncated, true);
  const b = search(ctx, { limit: 999 });
  assert.equal(b.rows.length, 201); assert.equal(b.truncated, true);
});

test('search：金鑰不符回 ok:false；時間壞掉的列略過不丟錯', () => {
  const { ctx } = load({ '2026.12': [HEAD,
    ['工具箱-0001', '1', '少康', '不是時間', 'a', 'm', 'l', 'p', '', 'x'],
    ['工具箱-0002', '2', '少康', '2026/12/11 13:30', 'a', 'm', 'l', 'p', '', 'x'],
  ], '空白表單': [HEAD] });
  assert.equal(ctx.postlogHandle_({ token: 'x', action: 'search', dayFrom: '2026-12-01', dayTo: '2026-12-31' }).ok, false);
  assert.deepEqual(search(ctx).rows.map((x) => x.sn), ['工具箱-0002']);
});
