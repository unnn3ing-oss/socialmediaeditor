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

test('Super8 雙頁草稿：先切到目標組織的群發列表，再建立草稿；登入頁不注入', async () => {
  const { _templatePayload, super8_create_draft } = await import('../tools/linepush/ext/index.js');
  const areas = Array.from({ length: 4 }, (_, i) => ({ ...line.areas[0], x: i * 250, width: 250 }));
  const target = 'https://console.no8.io/broadcast/mock-org';
  const input = { target, orgName: ' 測試  娛樂 ', name: '群發草稿', mode: 'ent', cards: [{ ...line, areas }, { ...line, areas }] };
  assert.equal(_templatePayload(input).cards.length, 2);
  assert.equal(_templatePayload(input).orgName, '測試 娛樂');
  assert.equal(_templatePayload({ ...input, orgName: undefined }).orgName, '');
  for (const orgName of ['名'.repeat(41), 'a<b', 'a\nb', 3]) assert.equal(_templatePayload({ ...input, orgName }), null, String(orgName));
  assert.equal(_templatePayload({ ...input, cards: input.cards.slice(1) }), null);
  assert.equal(_templatePayload({ ...input, target: target + '/create' }), null);
  let current = 'https://console.no8.io/login', calls = [], openResults = [];
  globalThis.chrome = {
    permissions: { contains: async () => true },
    tabs: {
      create: async (options) => { assert.deepEqual(options, { url: target, windowId: 3 }); return { id: 11 }; },
      get: async () => ({ status: 'complete', url: current }),
    },
    scripting: { executeScript: async ({ target: tab, func, args }) => {
      assert.equal(tab.tabId, 11);
      assert.equal(args[0].org, 'mock-org');
      assert.equal(args[0].orgName, '測試 娛樂');
      calls.push(func.name);
      if (func.name === '_openTemplateList') {
        const next = openResults.shift();
        if (next instanceof Error) throw next;
        return [{ result: next }];
      }
      return [{ result: { saved: true } }];
    } },
  };
  try {
    assert.equal((await super8_create_draft(input, source)).code, 'super8_login');
    assert.deepEqual(calls, []);
    current = target;
    // 第一次切組織時頁面重新載入（腳本中斷），第二次回報換頁中，第三次才確認在正確的群發列表
    openResults = [new Error('Frame was removed'), { ready: false, retry: true }, { ready: true }];
    assert.deepEqual(await super8_create_draft(input, source), { ok:true, data:{ saved:true } });
    assert.deepEqual(calls, ['_openTemplateList', '_openTemplateList', '_openTemplateList', '_createDraft']);
    calls = [];
    openResults = [{ ready: false, message: '組織選單裡找不到' }];
    const failed = await super8_create_draft(input, source);
    assert.equal(failed.code, 'super8_tab');
    assert.match(failed.error, /組織選單裡找不到/);
    assert.deepEqual(calls, ['_openTemplateList'], '組織不對就不複製範本');
  } finally { delete globalThis.chrome; }
});

test('Super8 新增群發：保留每格座標、推播通知與快速回覆，交給 _composeDraft', async () => {
  const { _templatePayload, super8_create_draft } = await import('../tools/linepush/ext/index.js');
  const areas = Array.from({ length: 4 }, (_, i) => ({ ...line.areas[0], x: i * 250, width: 250 }));
  const target = 'https://console.no8.io/broadcast/mock-org';
  const input = { method: 'new', target, name: '261207早', mode: 'ent', cards: [{ ...line, areas }, { ...line, areas }],
    notice: '今晚熱門新聞', quickReplies: [{ label: '更多', text: '更多新聞' }] };
  const payload = _templatePayload(input);
  assert.equal(payload.method, 'new');
  assert.deepEqual(payload.cards[0].areas.map(({ x, width }) => [x, width]), areas.map(({ x, width }) => [x, width]));
  assert.equal(payload.cards[0].height, line.height);
  assert.deepEqual([payload.notice, payload.quickReplies], ['今晚熱門新聞', [{ label: '更多', text: '更多新聞' }]]);
  assert.equal(_templatePayload({ ...input, notice: undefined, quickReplies: undefined }).notice, '');
  for (const bad of [{ method: 'send' }, { notice: 'x'.repeat(101) }, { notice: 'a\nb' }, { quickReplies: Array(6).fill({ label: 'a', text: 'a' }) },
    { quickReplies: [{ label: '', text: 'a' }] }, { quickReplies: [{ label: 'a'.repeat(21), text: 'a' }] }]) {
    assert.equal(_templatePayload({ ...input, ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(_templatePayload({ ...input, method: undefined }).method, 'copy', '舊版網頁沒帶 method 時沿用複製');
  const calls = [];
  globalThis.chrome = {
    permissions: { contains: async () => true },
    tabs: { create: async () => ({ id: 11 }), get: async () => ({ status: 'complete', url: target }) },
    scripting: { executeScript: async ({ func, args }) => {
      calls.push(func.name);
      if (func.name === '_openTemplateList') return [{ result: { ready: true } }];
      assert.equal(args[0].notice, '今晚熱門新聞');
      return [{ result: { saved: true } }];
    } },
  };
  try {
    assert.deepEqual(await super8_create_draft(input, source), { ok: true, data: { saved: true } });
    assert.deepEqual(calls, ['_openTemplateList', '_composeDraft']);
  } finally { delete globalThis.chrome; }
});
