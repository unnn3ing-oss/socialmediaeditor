// 基準遷移（server/migrations/0001_baseline.sql）與程式內執行時建表的一致性檢查（用 node:sqlite，不新增依賴）
//   程式內「最終形態」＝ schema.sql ＋ server/**/*.js 內所有 CREATE TABLE／INDEX ＋ 執行時 ALTER TABLE ADD COLUMN
//   要求：baseline 的每張表、每個欄位（型別／NOT NULL／預設值／主鍵）與每個索引都涵蓋程式內的定義
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '../../server');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// 全部遷移依檔名順序接起來（0001 是基準，之後的結構變更另開新檔，不改舊檔）
const baselineSql = fs.readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort().map((f) => read('migrations/' + f)).join('\n');

function listJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'node_modules' || d.name === 'migrations' ? [] : listJs(p);
    return d.name.endsWith('.js') && !d.name.endsWith('.gen.js') ? [p] : [];
  });
}
// 取出檔案內所有字串字面值（'…'、"…"、`…`），略過註解
function literals(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2 || src.length; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      const raw = src.slice(i, j + 1);
      if (c === '`' && raw.includes('${')) { i = j + 1; continue; }   // 含 ${} 的樣板由下方動態規則處理
      try { out.push(c === '`' ? raw.slice(1, -1) : new Function('return ' + raw)()); } catch { /* 無法求值略過 */ }
      i = j + 1; continue;
    }
    i++;
  }
  return out;
}
const strs = (text) => literals(text);

const files = listJs(root);
const stmts = [];       // { sql, file }
const alters = [];
let pwCols = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const rel = path.relative(root, f).replaceAll('\\', '/');
  const m = src.match(/const PW_COLS = \[([\s\S]*?)\];/);
  if (m) pwCols = [...m[1].matchAll(/\[('(?:[^'\\]|\\.)*'),\s*('(?:[^'\\]|\\.)*')\]/g)].map((x) => `${x[1].slice(1, -1)} ${x[2].slice(1, -1)}`);
  for (const s of literals(src)) {
    if (/^\s*CREATE (TABLE|INDEX) IF NOT EXISTS /i.test(s)) stmts.push({ sql: s, file: rel });
    else if (/^ALTER TABLE \w+ ADD COLUMN \S/.test(s)) alters.push({ sql: s, file: rel });
  }
  // 動態補欄位：登記每個含 "ADD COLUMN" 的檔案，新增檔案卻沒處理會在下面的測試失敗
  if (/ADD COLUMN/.test(src)) {
    const dyn = (re, table, fn) => { const mm = src.match(re); if (mm) for (const d of fn(mm[1])) alters.push({ sql: `ALTER TABLE ${table} ADD COLUMN ${d}`, file: rel }); };
    if (rel === 'core/logs.js') dyn(/const COLS = \[([\s\S]*?)\]\s*\n?\s*\.map/, 'logs', strs);
    if (rel === 'fb/video.js') {
      const loops = [...src.matchAll(/for \(const col of \[([\s\S]*?)\]\) \{/g)];
      for (const d of strs(loops[0][1])) alters.push({ sql: `ALTER TABLE fb_video_jobs ADD COLUMN ${d}`, file: rel });
      for (const d of strs(loops[1][1])) alters.push({ sql: `ALTER TABLE fb_video_jobs ADD COLUMN ${d} INTEGER NOT NULL DEFAULT 0`, file: rel });
    }
    if (rel === 'fb/ig.js') dyn(/for \(const col of \[([\s\S]*?)\]\) \{/, 'fb_ig_jobs', strs);
    if (rel === 'core/staff.js') for (const d of pwCols) alters.push({ sql: `ALTER TABLE staff ADD COLUMN ${d}`, file: rel });
  }
}
// staff 的 CREATE 以「字串 + PW_COLS」組成，字面值本身不完整，補上欄位後再用
for (const s of stmts) if (/CREATE TABLE IF NOT EXISTS staff \(/.test(s.sql) && !s.sql.trimEnd().endsWith(')')) s.sql = s.sql + pwCols.join(', ') + ')';

function open(sqls) {
  const db = new DatabaseSync(':memory:');
  for (const q of sqls) {
    try { db.exec(q); } catch (e) { if (!/duplicate column/i.test(e.message)) throw new Error(`${e.message}\n${q}`); }
  }
  return db;
}
const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => ({ name: c.name, type: c.type, notnull: c.notnull, dflt: c.dflt_value, pk: c.pk }));
const tables = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
const indexes = (db) => db.prepare("SELECT name, tbl_name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all().map((r) => `${r.name}@${r.tbl_name}`);

test('動態補欄位的檔案都已登記（新增 ADD COLUMN 必須讓本測試認得）', () => {
  const known = new Set(['core/logs.js', 'core/staff.js', 'core/msgs.js', 'fb/video.js', 'fb/ig.js', 'fb/bgstore.js', 'fb/notices.js', 'fb/pages.js', 'fb/threads.js', 'fb/iglogin.js']);
  const withAlter = files.filter((f) => /ADD COLUMN/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f).replaceAll('\\', '/'));
  for (const f of withAlter) assert.ok(known.has(f), `${f} 有 ADD COLUMN，請更新 baseline 與本測試`);
  assert.ok(stmts.length >= 25 && alters.length >= 30, `擷取數量異常：CREATE ${stmts.length}、ALTER ${alters.length}`);
});

test('baseline 每張表、每個欄位、每個索引都涵蓋程式內最終形態', () => {
  const code = open([read('schema.sql'), ...stmts.map((s) => s.sql), ...alters.map((a) => a.sql)]);
  const base = open([baselineSql]);
  const bt = new Set(tables(base));
  for (const t of tables(code)) {
    assert.ok(bt.has(t), `baseline 缺資料表 ${t}`);
    const bcols = new Map(cols(base, t).map((c) => [c.name, c]));
    for (const c of cols(code, t)) {
      assert.ok(bcols.has(c.name), `baseline 的 ${t} 缺欄位 ${c.name}`);
      assert.deepEqual(bcols.get(c.name), c, `${t}.${c.name} 定義與程式內不一致`);
    }
  }
  const bi = new Set(indexes(base));
  for (const i of indexes(code)) assert.ok(bi.has(i), `baseline 缺索引 ${i}`);
});

test('baseline 沒有程式內不存在的多餘資料表或欄位（防反向漂移）', () => {
  const code = open([read('schema.sql'), ...stmts.map((s) => s.sql), ...alters.map((a) => a.sql)]);
  const base = open([baselineSql]);
  const ct = new Set(tables(code));
  for (const t of tables(base)) {
    assert.ok(ct.has(t), `baseline 多出資料表 ${t}`);
    const names = new Set(cols(code, t).map((c) => c.name));
    for (const c of cols(base, t)) assert.ok(names.has(c.name), `baseline 的 ${t} 多出欄位 ${c.name}`);
  }
});

test('baseline 全部使用 IF NOT EXISTS', () => {
  const sts = baselineSql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  assert.ok(sts.length > 20);
  for (const s of sts) assert.match(s, /^CREATE (TABLE|INDEX) IF NOT EXISTS /, s.slice(0, 60));
});

test('對已有資料與較舊結構的資料庫套用 baseline 是空操作', () => {
  const db = open([read('schema.sql')]);   // 舊表：staff 沒有 level、fb_notices 尚未存在
  db.exec("INSERT INTO staff_groups (name, perms, ord, updated) VALUES ('g', '[]', 0, 1)");
  db.exec("INSERT INTO staff (id, name, grp, created, updated) VALUES ('u1', 'n', 1, 1, 1)");
  const before = JSON.stringify(db.prepare("SELECT sql FROM sqlite_master WHERE name IN ('staff','logs','fb_pages') ORDER BY name").all());
  db.exec(baselineSql);
  db.exec(baselineSql);   // 重複套用也不出錯
  assert.equal(JSON.stringify(db.prepare("SELECT sql FROM sqlite_master WHERE name IN ('staff','logs','fb_pages') ORDER BY name").all()), before, '既有表結構不應被改動');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM staff').get().n, 1);
  assert.equal(db.prepare('SELECT name FROM staff WHERE id = ?').get('u1').name, 'n');
  assert.ok(tables(db).includes('fb_notices'), '缺的表會被建立');
});
