// 發布包的模組預載（build-dist.js addModulePreloads）與窗格顯示判斷（ui/paneactive.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const bd = require('../build-dist.js');

const V = 'abc123def456';
const tree = {
  'tools/x/app.js': "import { a } from './a.js';\nimport * as b from '../../ui/b.js';\nimport('./lazy.js');\nexport { c } from './c.js';\n",
  'tools/x/a.js': "import { shared } from '../../ui/shared.js';\nexport const a = 1;\n",
  'ui/b.js': "import { shared } from './shared.js';\nimport q from './q.js?v=1';\nexport const b = 1;\n",
  'ui/shared.js': "export const shared = 1;\n",
  'tools/x/c.js': "export const c = 1;\n",
  'tools/x/lazy.js': "export const lazy = 1;\n",
  'ui/q.js': "export default 1;\n"
};
const set = new Set(Object.keys(tree));
const read = (f) => tree[f] ?? null;
const src = '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="app.js"></script></body></html>';

test('模組預載：沿著靜態 import 找整張圖，不含入口、動態 import、帶查詢的指定', () => {
  assert.deepEqual(bd.moduleGraph('tools/x/app.js', read, set).sort(), ['tools/x/a.js', 'tools/x/c.js', 'ui/b.js', 'ui/shared.js']);
});

test('模組預載：只加進 <head>，路徑指向長快取副本；沒有 module 入口的頁面不動', () => {
  const out = bd.addModulePreloads(src, src, 'tools/x/index.html', V, set, read);
  const links = [...out.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]).sort();
  assert.deepEqual(links, ['../../_v/' + V + '/tools/x/a.js', '../../_v/' + V + '/tools/x/c.js', '../../_v/' + V + '/ui/b.js', '../../_v/' + V + '/ui/shared.js']);
  assert.ok(out.indexOf('modulepreload') < out.indexOf('</head>'), '預載連結要在 </head> 之前');
  const plain = '<html><head></head><body><script src="app.js"></script></body></html>';
  assert.equal(bd.addModulePreloads(plain, plain, 'tools/x/index.html', V, set, read), plain);
});

test('模組預載：實際發布包的數據報表頁預載了它的模組，且都在副本裡', () => {
  const r = bd.build();
  assert.deepEqual(r.problems, []);
  const mirror = new Set(r.mirrorFiles);
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'tools/fbreports/index.html'), 'utf8');
  const out = bd.addModulePreloads(bd.rewriteHtml(html, 'tools/fbreports/index.html', r.mirrorVersion, mirror), html, 'tools/fbreports/index.html', r.mirrorVersion, mirror,
    (f) => { try { return require('node:fs').readFileSync(require('node:path').join(__dirname, '..', f), 'utf8'); } catch { return null; } });
  const hrefs = [...out.matchAll(/rel="modulepreload" href="\.\.\/\.\.\/_v\/[0-9a-f]+\/([^"]+)"/g)].map((m) => m[1]);
  for (const f of ['tools/fbreports/trends.js', 'sdk/api.js', 'ui/paneactive.js', 'tools/fbreports/analytics-live.js']) assert.ok(hrefs.includes(f), '沒預載：' + f);
  for (const f of hrefs) assert.ok(mirror.has(f), '預載的檔案不在副本：' + f);
});

test('窗格顯示判斷：外層 .pane 被藏起來＝不顯示，即使 iframe 內分頁可見', async () => {
  const { isShown, inShownPane, onShownChange, PANE_EVENT } = await import('../ui/paneactive.js');
  const mk = (pane, vis = 'visible') => {
    const doc = new EventTarget(), win = new EventTarget();
    doc.visibilityState = vis; win.document = doc;
    win.frameElement = pane === undefined ? null : { closest: (sel) => (sel === '.pane' ? pane : null) };
    return win;
  };
  assert.equal(isShown(mk(undefined)), true, '不在外殼：只看分頁可見性');
  assert.equal(isShown(mk({ hidden: false })), true);
  assert.equal(isShown(mk({ hidden: true })), false, '窗格被藏起來');
  assert.equal(isShown(mk({ hidden: false }, 'hidden')), false, '分頁在背景');
  assert.equal(isShown(mk(null)), true, '沒有 .pane 的外層（例如外掛側邊欄）');
  const crossOrigin = { document: { visibilityState: 'visible' }, get frameElement() { throw new Error('SecurityError'); } };
  assert.equal(inShownPane(crossOrigin), true, '讀不到外層時當作可見');
  const w = mk({ hidden: false });
  let n = 0;
  onShownChange(() => n++, w);
  w.dispatchEvent(new Event(PANE_EVENT)); w.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(n, 2);
});
