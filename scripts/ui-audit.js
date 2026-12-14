#!/usr/bin/env node
// UI／UX 靜態稽核（依 Web UI/UX Design Standard 與 Admin UX & Operations Standard）
//   只用 Node 內建模組；只讀檔、不改檔。靜態掃描只能抓到「寫在 HTML／CSS 裡」的問題，
//   JS 動態產生的畫面要靠瀏覽器實測（Playwright）與人工審查，這支程式不假裝涵蓋。
//   用法：node scripts/ui-audit.js [--json] [--out 檔案] [--area admin,tools/fbpost]
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SKIP = new Set(['node_modules', '.git', '.claude', 'test', 'test-results', 'docs', 'server', 'dist', '.wrangler', 'assets-public']);
const SKIP_PATH = [/^extension\/tools\//, /^extension\/manifest/, /^tools\/_template\//, /^tools\/sample\//, /\/fixtures\//];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name), rel = path.relative(ROOT, p).split(path.sep).join('/');
    if (SKIP_PATH.some((r) => r.test(rel))) continue;
    if (e.isDirectory()) walk(p, out); else if (/\.(html|css)$/.test(e.name)) out.push(rel);
  }
  return out;
}
// 區域：給子代理分工用
function areaOf(rel) {
  if (rel.startsWith('admin/')) return 'admin';
  if (rel.startsWith('tools/')) return rel.split('/').slice(0, 2).join('/');
  if (rel.startsWith('ui/')) return 'ui';
  if (rel.startsWith('shell/') || rel.startsWith('extension/')) return 'shell+extension';
  return 'site-pages';   // 根目錄頁面、privacy、data-deletion、legal.css
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

const findings = [];
function add(rel, line, sev, rule, std, msg) { findings.push({ file: rel, line, sev, rule, std, msg, area: areaOf(rel) }); }

// ---- HTML ----
function auditHtml(rel, raw) {
  const t = strip(raw);
  const isDoc = /<html[\s>]/i.test(t);
  if (isDoc) {
    if (!/<html[^>]*\blang=/i.test(t)) add(rel, 1, 'error', 'a11y.lang', 'web.accessibility', '<html> 缺 lang');
    if (!/<meta[^>]*name=["']viewport["']/i.test(t)) add(rel, 1, 'error', 'resp.viewport', 'web.responsive', '缺 viewport meta');
    if (!/<title>[^<]+<\/title>/i.test(t)) add(rel, 1, 'warn', 'seo.title', 'web.readability', '缺 <title> 或為空');
    const h1 = (t.match(/<h1[\s>]/gi) || []).length;
    if (h1 === 0) add(rel, 1, 'info', 'a11y.h1', 'web.readability', '頁面沒有 <h1>（可能由 JS 產生）');
    if (h1 > 1) add(rel, 1, 'info', 'a11y.h1', 'web.readability', '有 ' + h1 + ' 個 <h1>');
  }
  // 標題層級跳級
  let prev = 0;
  for (const m of t.matchAll(/<h([1-6])[\s>]/gi)) { const n = +m[1]; if (prev && n > prev + 1) add(rel, lineOf(t, m.index), 'info', 'a11y.heading-skip', 'web.readability', 'h' + prev + ' 後直接 h' + n); prev = n; }
  // img alt
  for (const m of t.matchAll(/<img\b[^>]*>/gi)) if (!/\balt=/i.test(m[0])) add(rel, lineOf(t, m.index), 'error', 'a11y.img-alt', 'web.accessibility', '<img> 缺 alt');
  // 表單控制項標籤
  const labelFor = new Set([...t.matchAll(/<label\b[^>]*\bfor=["']([^"']+)["']/gi)].map((m) => m[1]));
  const labelWrap = [...t.matchAll(/<label\b[\s\S]*?<\/label>/gi)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of t.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const tag = m[0], type = (/\btype=["']?([a-z-]+)/i.exec(tag) || [, 'text'])[1].toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) continue;
    const id = (/\bid=["']([^"']+)["']/i.exec(tag) || [])[1];
    const named = /\baria-label(ledby)?=/i.test(tag) || /\btitle=/i.test(tag) || (id && labelFor.has(id)) || labelWrap.some(([a, b]) => m.index > a && m.index < b);
    if (!named) add(rel, lineOf(t, m.index), /placeholder=/i.test(tag) ? 'error' : 'warn', 'form.label', 'web.forms', '<' + m[1] + (type !== 'text' ? ' type=' + type : '') + '> 沒有可辨識的標籤' + (/placeholder=/i.test(tag) ? '（只靠 placeholder）' : ''));
    if (m[1].toLowerCase() === 'input' && ['text', 'email', 'password', 'tel', 'search', 'url'].includes(type) && !/\bautocomplete=/i.test(tag)) add(rel, lineOf(t, m.index), 'info', 'form.autocomplete', 'web.forms', '文字輸入缺 autocomplete（要留空白用 off，要記憶用對應 token）');
  }
  // 按鈕名稱
  for (const m of t.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const inner = m[2].replace(/<svg[\s\S]*?<\/svg>/gi, '[svg]').replace(/<[^>]+>/g, '').trim();
    if (!inner.replace(/\[svg\]/g, '').trim() && !/\baria-label(ledby)?=|\btitle=/i.test(m[1])) add(rel, lineOf(t, m.index), 'error', 'a11y.button-name', 'web.accessibility', '<button> 沒有文字也沒有 aria-label（純圖示）');
    if (!/\btype=/i.test(m[1]) && /<form\b/i.test(t)) add(rel, lineOf(t, m.index), 'info', 'form.button-type', 'web.forms', '<button> 缺 type（在 form 內預設為 submit）');
  }
  for (const m of t.matchAll(/<a\b([^>]*)>/gi)) {
    if (!/\bhref=/i.test(m[1]) && /\bonclick=|role=["']button/i.test(m[1])) add(rel, lineOf(t, m.index), 'warn', 'a11y.native', 'web.accessibility', '<a> 沒 href 當按鈕用，改用 <button>');
    if (/\bhref=["']#["']/i.test(m[1])) add(rel, lineOf(t, m.index), 'warn', 'interaction.dead-link', 'web.interaction', 'href="#" 連結（確認是否有真實功能）');
    if (/\btarget=["']_blank["']/i.test(m[1]) && !/\brel=["'][^"']*noopener/i.test(m[1])) add(rel, lineOf(t, m.index), 'info', 'security.noopener', 'admin.security', 'target=_blank 缺 rel=noopener');
  }
  for (const m of t.matchAll(/<(div|span|li|td|tr)\b[^>]*\bonclick=/gi)) add(rel, lineOf(t, m.index), 'warn', 'a11y.native', 'web.accessibility', '<' + m[1] + '> 用 onclick，鍵盤無法操作（改 button 或加 role／tabindex／keydown）');
  for (const m of t.matchAll(/\btabindex=["']?([1-9]\d*)/gi)) add(rel, lineOf(t, m.index), 'warn', 'a11y.tabindex', 'web.accessibility', 'tabindex 為正值，會打亂焦點順序');
  for (const m of t.matchAll(/<table\b[\s\S]*?<\/table>/gi)) if (!/<th[\s>]/i.test(m[0]) && !/<tbody[^>]*id=/i.test(m[0])) add(rel, lineOf(t, m.index), 'info', 'a11y.table-th', 'web.readability', '<table> 沒有 <th>');
  for (const m of t.matchAll(/style=["'][^"']*font-size:\s*(\d+(?:\.\d+)?)px/gi)) if (+m[1] < 12) add(rel, lineOf(t, m.index), 'warn', 'read.font-size', 'web.readability', 'inline 字級 ' + m[1] + 'px 小於 12px');
  const inl = (t.match(/\sstyle="/g) || []).length;
  if (inl > 25) add(rel, 1, 'info', 'maintain.inline-style', 'web.visual_design', '有 ' + inl + ' 處 inline style，建議收進 CSS／Token');
  // 多個 type=submit 之外的 alert/confirm 原生對話框（交由 JS 掃描，此處略）
}

// ---- CSS ----
function auditCss(rel, raw) {
  const t = stripCss(raw);
  const isTokens = /tokens\.css$/.test(rel);
  // outline:none 且同一規則沒有替代
  for (const m of t.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim(), body = m[2];
    if (/outline\s*:\s*(none|0)\b/i.test(body) && !/box-shadow|border/i.test(body)) {
      add(rel, lineOf(t, m.index), /:focus-visible/.test(sel) ? 'info' : 'warn', 'a11y.focus', 'web.accessibility', '`' + sel.replace(/\s+/g, ' ').slice(0, 60) + '` 移除 outline 且沒有替代的焦點樣式');
    }
    for (const d of body.matchAll(/(?:transition|animation)(?:-duration)?\s*:\s*([^;]+)/gi)) {
      for (const x of d[1].matchAll(/(\d*\.?\d+)(ms|s)\b/g)) { const ms = x[2] === 's' ? +x[1] * 1000 : +x[1]; if (ms > 400 && !/infinite/.test(d[1])) add(rel, lineOf(t, m.index), 'info', 'motion.duration', 'web.motion', '動畫／過渡 ' + x[0] + ' 超過建議上限 400ms'); }
    }
    for (const f of body.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)) if (+f[1] < 12) add(rel, lineOf(t, m.index), 'warn', 'read.font-size', 'web.readability', '`' + sel.replace(/\s+/g, ' ').slice(0, 50) + '` 字級 ' + f[1] + 'px 小於 12px');
    // 按鈕／可點元件高度過小
    if (/(^|[\s,.])(button|\.btn|\[role=button\]|\.chip|\.tag-btn)\b/.test(sel)) for (const h of body.matchAll(/(?:^|;|\s)(?:min-)?height\s*:\s*(\d+)px/gi)) if (+h[1] < 24) add(rel, lineOf(t, m.index), 'info', 'touch.target', 'web.responsive', '`' + sel.replace(/\s+/g, ' ').slice(0, 50) + '` 高度 ' + h[1] + 'px 小於 WCAG 2.2 最小目標 24px');
  }
  const motion = /@keyframes|animation\s*:|transition\s*:/.test(t), rm = /prefers-reduced-motion/.test(t);
  if (motion && !rm) add(rel, 1, 'info', 'motion.reduced', 'web.motion', '有動畫／過渡但沒有 prefers-reduced-motion 處理（可能由 tokens.css 全域處理，需確認）');
  const fv = (t.match(/:focus-visible/g) || []).length, fx = (t.match(/:focus\b(?!-)/g) || []).length;
  if (!isTokens && fx && !fv) add(rel, 1, 'info', 'a11y.focus-visible', 'web.interaction', '只有 :focus、沒有 :focus-visible');
  // 硬編碼色 vs token
  const hex = (t.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length, vars = (t.match(/var\(--/g) || []).length;
  if (!isTokens && hex > 25 && hex > vars) add(rel, 1, 'info', 'token.color', 'web.visual_design', '硬編碼色碼 ' + hex + ' 處，var(--) 只有 ' + vars + ' 處');
  const z = [...t.matchAll(/z-index\s*:\s*(-?\d+)/g)].map((m) => +m[1]);
  if (z.some((n) => n > 2000)) add(rel, 1, 'info', 'layer.z-index', 'web.interaction', 'z-index 出現 ' + Math.max(...z) + '（層級需統一）');
  const imp = (t.match(/!important/g) || []).length;
  if (imp > 15) add(rel, 1, 'info', 'maintain.important', 'web.visual_design', '!important ' + imp + ' 處');
  if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1\b/.test(raw)) add(rel, 1, 'error', 'a11y.zoom', 'web.accessibility', '禁止縮放');
}

// ---- JS（只抓 UI 反模式，不分析邏輯）----
function auditJs(rel, raw) {
  for (const m of raw.matchAll(/\b(?:window\.)?(alert|confirm|prompt)\(/g)) {
    const before = raw[m.index - 1];
    if (before && /[\w.$]/.test(before)) continue;
    add(rel, lineOf(raw, m.index), 'warn', 'interaction.native-dialog', 'web.interaction', '使用原生 ' + m[1] + '()（確認框請用 ui/confirm.js；提示用頁內訊息）');
  }
}
function walkJs(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name === 'dist') continue;
    const p = path.join(dir, e.name), rel = path.relative(ROOT, p).split(path.sep).join('/');
    if (SKIP_PATH.some((r) => r.test(rel))) continue;
    if (e.isDirectory()) walkJs(p, out); else if (/\.m?js$/.test(e.name) && /^(admin|ui|shell|tools|extension\/core)\//.test(rel) && !/\.min\.js$|\/vendor\//.test(rel)) out.push(rel);
  }
  return out;
}

const args = process.argv.slice(2);
const only = args.includes('--area') ? (args[args.indexOf('--area') + 1] || '').split(',').filter(Boolean) : [];
const files = walk(ROOT).filter((r) => !only.length || only.some((a) => areaOf(r) === a));
for (const rel of files) { const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8'); if (rel.endsWith('.html')) auditHtml(rel, raw); else auditCss(rel, raw); }
const jsFiles = walkJs(ROOT).filter((r) => !only.length || only.some((a) => areaOf(r) === a));
for (const rel of jsFiles) auditJs(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const order = { error: 0, warn: 1, info: 2 };
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.file.localeCompare(b.file) || a.line - b.line);
const summary = {};
for (const f of findings) { const a = (summary[f.area] ||= { error: 0, warn: 0, info: 0, files: new Set() }); a[f.sev]++; a.files.add(f.file); }
const sumOut = Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { error: v.error, warn: v.warn, info: v.info, files: v.files.size }]));
const result = { generatedAt: new Date().toISOString(), scanned: { html_css: files.length, js: jsFiles.length }, summary: sumOut, findings };
const out = args[args.indexOf('--out') + 1];
if (args.includes('--out') && out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
if (args.includes('--json')) console.log(JSON.stringify(result, null, 1));
else {
  console.log('掃描 ' + files.length + ' 個 HTML／CSS、' + jsFiles.length + ' 個 JS（靜態，僅抓寫在檔案裡的問題）');
  console.table(sumOut);
  const byRule = {};
  for (const f of findings) { const k = f.sev + ' ' + f.rule; byRule[k] = (byRule[k] || 0) + 1; }
  console.table(byRule);
}
