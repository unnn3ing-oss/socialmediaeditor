const test = require('node:test');
const assert = require('node:assert/strict');

const line = { image: '/9j/AA==', width: 1040, height: 800,
  areas: [{ x: 0, y: 0, width: 350, height: 400, url: 'https://news.example.com/article?utm_medium=line' }] };
const source = { url: 'https://unnn3ing-oss.github.io/socialmediaeditor/tools/linepush/index.html?v=1', tab: { id: 10, windowId: 3 } };

test('Super8 傳輸驗證圖片尺寸、HTTPS 連結和畫框邊界', async () => {
  const { _validatePayload } = await import('../tools/linepush/ext/index.js');
  assert.deepEqual(_validatePayload(line), line);
  assert.equal(_validatePayload({ ...line, height: 519 }), null);
  assert.equal(_validatePayload({ ...line, image: 'not-image' }), null);
  for (const patch of [{ width: 1041 }, { y: -1 }, { url: 'javascript:alert(1)' }, { url: 'https://user@news.example.com' }]) {
    assert.equal(_validatePayload({ ...line, areas: [{ ...line.areas[0], ...patch }] }), null);
  }
  assert.equal(_validatePayload({ ...line, areas: [...line.areas, ...line.areas] }), null);
});

test('Super8 只接受 LINE 推播、選用網站權限及同視窗唯一目標', async () => {
  const { super8_save_draft } = await import('../tools/linepush/ext/index.js');
  const seen = [];
  let grant = false, targets = [], reply = {};
  globalThis.chrome = {
    permissions: { contains: async (request) => { seen.push(request); return grant; } },
    tabs: {
      query: async (query) => { seen.push(query); return targets; },
      create: async (request) => seen.push(request),
      update: async (id, options) => seen.push({ id, ...options }),
    },
    runtime: { getURL: (file) => 'chrome-extension://mock/' + file },
    scripting: { executeScript: async (request) => { seen.push(request); return [{ result: reply }]; } },
  };
  try {
    assert.equal((await super8_save_draft(line, { ...source, url: 'https://elsewhere.test/' })).code, 'forbidden');
    assert.equal(seen.length, 0);
    assert.equal((await super8_save_draft(line, source)).code, 'super8_permission');
    assert.equal(seen[1].url, 'chrome-extension://mock/tools/linepush/super8-access.html');
    grant = true;
    assert.equal((await super8_save_draft(line, source)).code, 'super8_no_tab');
    assert.equal(seen.at(-1).windowId, 3);
    targets = [{ id: 11 }, { id: 12 }];
    assert.equal((await super8_save_draft(line, source)).code, 'super8_many_tabs');
    targets = [{ id: 12 }];
    reply = { saved: false, editor: true, message: '請先設定畫框' };
    assert.equal((await super8_save_draft(line, source)).error, '請先設定畫框');
    reply = { filled: true };
    assert.equal((await super8_save_draft(line, source)).code, 'super8_editor');
    reply = { saved: true };
    assert.deepEqual(await super8_save_draft(line, source), { ok: true, data: { saved: true } });
    assert.ok(seen.some((entry) => entry.target?.tabId === 12 && entry.args[0].areas[0].url === line.areas[0].url));
  } finally { delete globalThis.chrome; }
});
