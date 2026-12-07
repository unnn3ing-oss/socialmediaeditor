const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('../helpers/browser.js');

const ORIGIN = 'https://console.no8.io';
const editor = `<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8">
  <style>
    #surface { position:relative;width:312px;height:240px;background:#eee; }
    img { width:100%;height:100%;object-fit:fill; }
    .rectangle { position:absolute;border:1px solid blue;box-sizing:border-box; }
    label { display:block;margin:8px; }
  </style>
  <main>
    <input placeholder="請輸入群發訊息名稱" value="測試推播">
    <div id="preview"></div>
    <button type="button" id="save">儲存草稿</button>
    <button type="button" id="send">立即發送</button>
    <button type="button" id="schedule">排程</button>
  </main>
  <section role="dialog">
    <h2>圖文訊息</h2><button id="custom">自訂</button>
    <p>背景圖片</p><div id="surface"></div>
    <label>上傳背景圖片<input type="file" accept="image/jpeg"></label>
    <div id="rows"></div>
    <button type="button">取消</button><button type="button" id="confirm">確認</button>
  </section>
  <script>
    const surface = document.querySelector('#surface');
    const rows = document.querySelector('#rows');
    const params = new URLSearchParams(location.search);
    const clicks = window.actions = { confirm: 0, save: 0, send: 0, schedule: 0 };
    const save = document.querySelector('#save');
    let custom = false;
    let start;
    if (params.has('noDraft')) save.remove();
    document.querySelector('#send').onclick = () => { clicks.send++; };
    document.querySelector('#schedule').onclick = () => { clicks.schedule++; };
    save.onclick = () => {
      clicks.save++;
      if (params.has('unconfirmed')) return;
      history.replaceState(null, '', location.pathname + '/FAKE1234');
    };
    document.querySelector('#custom').onclick = () => { custom = true; };
    document.querySelector('#confirm').onclick = () => {
      clicks.confirm++;
      for (const input of rows.querySelectorAll('input[type=url]')) {
        const link = document.createElement('a');
        link.href = params.has('wrongPreview') ? 'https://example.test/wrong' : input.value;
        link.textContent = '預覽';
        document.querySelector('#preview').append(link);
      }
      if (params.has('replaceSave')) {
        save.textContent = '排程發送';
        save.onclick = () => { clicks.schedule++; };
      }
      if (params.has('misleadingSave')) {
        save.setAttribute('aria-label', '立即發送');
        save.onclick = () => { clicks.send++; };
      }
      if (params.has('duplicateSave')) save.after(save.cloneNode(true));
      document.querySelector('[role=dialog]').hidden = true;
    };
    document.querySelector('input[type=file]').onchange = ({target}) => {
      if (!custom) return;
      const image = document.createElement('img');
      image.alt = 'Background';
      image.src = URL.createObjectURL(target.files[0]);
      surface.replaceChildren(image);
      window.finishUpload = () => { image.src = '/assets/background.jpg'; };
      if (!params.has('manualUpload')) setTimeout(window.finishUpload, 250);
    };
    surface.onmousedown = ({clientX, clientY}) => {
      start = {x:clientX, y:clientY};
    };
    surface.onmouseup = ({clientX, clientY}) => {
      if (!start) return;
      const rect = surface.getBoundingClientRect();
      const marks = document.createElement('div');
      const marker = document.createElement('span');
      const n = rows.children.length + 1;
      marks.className = 'rectangle';
      Object.assign(marks.style, {left:(start.x-rect.left)+'px', top:(start.y-rect.top)+'px',width:(clientX-start.x)+'px',height:(clientY-start.y)+'px'});
      marker.textContent = n;
      marks.append(marker);
      surface.append(marks);
      const row = document.createElement('article');
      row.innerHTML = '<h3>項目'+n+'</h3><select><option>輸入 URL</option></select><input type="url" placeholder="輸入 URL"><input placeholder="輸入標籤">';
      rows.append(row);
      start = null;
    };
  </script></html>`;

async function withEditor(options, check) {
  const { _saveDraft } = await import('../../tools/linepush/ext/super8-editor.js');
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route(ORIGIN + '/**', (route) => route.fulfill({ contentType: 'text/html', body: editor }));
    await page.goto(ORIGIN + '/broadcast/mock-org/create' + (options ? '?' + options : ''));
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1040;
      canvas.height = 800;
      canvas.getContext('2d').fillRect(0, 0, 1040, 800);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await page.route('**/assets/background.jpg', (route) => route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(image, 'base64') }));
    const areas = [0, 1].flatMap((row) => [[0, 347], [347, 347], [694, 346]].map(([x, width], column) => ({
      x, y: row * 400, width, height: 400, url: 'https://news.example.com/' + (row * 3 + column + 1) + '?utm_medium=line',
    })));
    await check(page, () => page.evaluate(_saveDraft, { image, width: 1040, height: 800, areas }), { image, areas });
  } finally { await browser.close(); }
}

test('Super8 等待伺服器圖片，畫好六格並核對連結後只儲存草稿', () =>
  withEditor('manualUpload', async (page, saveDraft, { areas }) => {
    const result = saveDraft();
    await page.waitForSelector('#surface img[src^="blob:"]');
    assert.equal(await page.locator('.rectangle').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.actions), { confirm: 0, save: 0, send: 0, schedule: 0 });
    await page.evaluate(() => window.finishUpload());
    assert.deepEqual(await result, { saved: true });
    assert.equal(await page.locator('.rectangle').count(), 6);
    assert.deepEqual(await page.locator('#preview a').evaluateAll((links) => links.map((a) => a.href)), areas.map((area) => area.url));
    assert.deepEqual(await page.evaluate(() => window.actions), { confirm: 1, save: 1, send: 0, schedule: 0 });
    assert.match(page.url(), /\/create\/FAKE1234$/);
    assert.equal((await saveDraft()).saved, false);
    assert.equal(await page.evaluate(() => window.actions.save), 1);
  }));

test('Super8 代填保留既有圖片和網址', () =>
  withEditor('', async (page, saveDraft, { image }) => {
    await page.locator('#surface').evaluate((surface, source) => {
      for (let i = 0; i < 2; i++) {
        const existing = document.createElement('img');
        existing.src = 'data:image/jpeg;base64,' + source;
        surface.append(existing);
      }
    }, image);
    const occupied = await saveDraft();
    assert.equal(occupied.saved, false);
    assert.match(occupied.message, /已有其他背景圖片/);
    assert.equal(await page.locator('#surface img').count(), 2);
    await page.locator('#surface').evaluate((surface) => surface.replaceChildren());
    await page.locator('#rows').evaluate((rows) => {
      rows.innerHTML = '<article><h3>項目1</h3><input placeholder="輸入 URL" value="https://elsewhere.test/"></article>';
    });
    assert.match((await saveDraft()).message, /已有網址/);
    assert.equal(await page.locator('input[placeholder="輸入 URL"]').inputValue(), 'https://elsewhere.test/');
    assert.deepEqual(await page.evaluate(() => window.actions), { confirm: 0, save: 0, send: 0, schedule: 0 });
  }));

test('Super8 圖片只有本機預覽時不填網址或存檔', () =>
  withEditor('manualUpload', async (page, saveDraft) => {
    await page.clock.install();
    const result = saveDraft();
    await page.waitForSelector('#surface img[src^="blob:"]');
    await page.clock.fastForward(26000);
    assert.match((await result).message, /還無法確認 Super8 已上傳背景圖片/);
    assert.equal(await page.locator('input[placeholder="輸入 URL"]').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.actions), { confirm: 0, save: 0, send: 0, schedule: 0 });
  }));

test('Super8 未回報存檔完成時只嘗試儲存一次', () =>
  withEditor('unconfirmed', async (page, saveDraft) => {
    await page.clock.install();
    const result = saveDraft();
    await page.waitForFunction(() => window.actions.save === 1);
    await page.clock.fastForward(17000);
    const outcome = await result;
    assert.equal(outcome.saved, false);
    assert.match(outcome.message, /已按「儲存草稿」，但無法確認結果/);
    assert.deepEqual(await page.evaluate(() => window.actions), { confirm: 1, save: 1, send: 0, schedule: 0 });
  }));

for (const [scenario, message, confirmed] of [
  ['noDraft', /請在可儲存草稿/, 0],
  ['replaceSave', /找不到可用的「儲存草稿」/, 1],
  ['misleadingSave', /找不到可用的「儲存草稿」/, 1],
  ['duplicateSave', /找不到可用的「儲存草稿」/, 1],
  ['wrongPreview', /無法在群發預覽中核對連結/, 1],
]) {
  test('Super8 有不安全或未確認的狀態時停止：' + scenario, () =>
    withEditor(scenario, async (page, saveDraft) => {
      const result = await saveDraft();
      assert.equal(result.saved, false);
      assert.match(result.message, message);
      assert.deepEqual(await page.evaluate(() => window.actions), { confirm: confirmed, save: 0, send: 0, schedule: 0 });
    }));
}

test('Super8 新分頁範本：兩張圖依序帶入，格數不符時不儲存，也不發送', async () => {
  const { _createDraft } = await import('../../tools/linepush/ext/super8-template.js');
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const jpeg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
    await page.route(ORIGIN + '/**', (route) => route.fulfill({ contentType: 'text/html', body: `
      <meta charset="utf-8">
      <main><article>已發送 多則訊息<button class="linglong-actions-button">操作</button></article></main>
      <script>
        window.actions = { draft:0, send:0, schedule:0 };
        const main = document.querySelector('main');
        const wrong = location.search.includes('wrong');
        main.querySelector('button').onclick = () => {
          const menu = document.createElement('button');
          menu.setAttribute('role','menuitem');
          menu.textContent = '複製群發訊息';
          main.append(menu);
          menu.onclick = () => {
            history.replaceState(null,'','/broadcast/mock-org/create');
            main.innerHTML = '<input placeholder="請輸入群發訊息名稱"><input placeholder="編輯圖文訊息"><input placeholder="編輯圖文訊息"><button>儲存草稿</button><button>立即發送</button><button>排程</button>';
            const buttons = main.querySelectorAll('button');
            buttons[0].onclick = () => { actions.draft++; history.replaceState(null,'','/broadcast/mock-org/create/MOCK1234'); };
            buttons[1].onclick = () => actions.send++;
            buttons[2].onclick = () => actions.schedule++;
            [...main.querySelectorAll('input')].slice(1).forEach((el,index) => el.onclick = () => {
              const dlg = document.createElement('section');
              dlg.setAttribute('role','dialog');
              dlg.innerHTML = '<img alt="Background" src="/before.jpg"><input type="file">' + '<input placeholder="輸入 URL">'.repeat(wrong && index === 1 ? 3 : 4) + '<button>確認</button>';
              document.body.append(dlg);
              const pic = dlg.querySelector('img');
              dlg.querySelector('input[type=file]').onchange = ({ target }) => {
                (window.fileNames ||= []).push(target.files[0].name);
                pic.src = '/after-' + index + '.jpg';
              };
              dlg.querySelector('button').onclick = () => {
                main.append(pic);
                dlg.querySelectorAll('input[placeholder="輸入 URL"]').forEach(input => {
                  const a = document.createElement('a'); a.href=input.value; a.textContent='預覽'; main.append(a);
                });
                dlg.remove();
              };
            });
          };
        };
      </script>` }));
    await page.route('**/*.jpg', (route) => route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg,'base64') }));
    const cards = [0, 1].map((page) => ({
      image: jpeg, urls: Array.from({ length: 4 }, (_, i) => 'https://example.test/' + page + '/' + i)
    }));
    for (const wrong of [false, true]) {
      await page.goto(ORIGIN + '/broadcast/mock-org' + (wrong ? '?wrong' : ''));
      const result = await page.evaluate(_createDraft, { org:'mock-org', name:'測試草稿', cards });
      assert.equal(result.saved, !wrong, result.message);
      if (wrong) assert.match(result.message, /熱區格數不符/);
      assert.deepEqual(await page.evaluate(() => window.actions), { draft: wrong ? 0 : 1, send:0, schedule:0 });
      // Super8 檔名只收中文、英文、數字，不能有 - 或 _
      for (const fileName of await page.evaluate(() => window.fileNames)) assert.match(fileName, /^[A-Za-z0-9\u4e00-\u9fff]+\.jpg$/);
    }
  } finally { await browser.close(); }
});

// 模擬 Super8 外殼：右上角組織選單、左側「群發訊息」；網址組織和目前組織不同時，Super8 會導回目前組織
const shell = `<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8">
  <header><div class="org"><span id="org"></span><img alt="chevron" width="10" height="10" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
    <div id="menu" hidden><p>新增組織</p><p>組織基本資訊</p><ul><li><button type="button" data-id="news-org">測試新聞</button></li><li><button type="button" data-id="ent-org">測試娛樂</button></li></ul></div></header>
  <nav><div class="MuiListItem-button" role="button" id="nav">群發訊息</div></nav>
  <main></main>
  <script>
    const names = { 'news-org': '測試新聞', 'ent-org': '測試娛樂' };
    const active = () => localStorage.org || 'ent-org';
    const main = document.querySelector('main');
    const render = () => {
      document.querySelector('#org').textContent = names[active()];
      const onList = location.pathname === '/broadcast/' + active();
      main.innerHTML = onList ? '<div role="tab" aria-selected="false">全部</div><article>已發送 多則訊息<button class="linglong-actions-button">操作</button></article>' : '<p>總覽</p>';
      const tab = main.querySelector('[role=tab]');
      if (tab) tab.onclick = () => tab.setAttribute('aria-selected', 'true');
    };
    const go = (path) => { history.pushState(null, '', path); render(); };
    const m = /^\\/broadcast\\/([^/]+)/.exec(location.pathname);
    if (m && m[1] !== active()) history.replaceState(null, '', '/broadcast/' + active());
    render();
    document.querySelector('#org').onclick = () => { document.querySelector('#menu').hidden = false; };
    document.querySelectorAll('#menu button').forEach((b) => b.onclick = () => {
      localStorage.org = b.dataset.id;
      document.querySelector('#menu').hidden = true;
      setTimeout(() => go('/overview/' + b.dataset.id), 200);
    });
    document.querySelector('#nav').onclick = () => setTimeout(() => go('/broadcast/' + active()), 200);
  </script></html>`;

test('Super8 停在娛樂組織時，先用右上角選單切到新聞，再從左側回到新聞群發列表', async () => {
  const { _openTemplateList } = await import('../../tools/linepush/ext/super8-template.js');
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route(ORIGIN + '/**', (route) => route.fulfill({ contentType: 'text/html', body: shell }));
    const open = async (orgName) => {
      await page.goto(ORIGIN + '/');
      await page.evaluate(() => localStorage.clear());
      await page.goto(ORIGIN + '/broadcast/news-org');
      assert.equal(new URL(page.url()).pathname, '/broadcast/ent-org', '模擬 Super8 導回上次的娛樂組織');
      return page.evaluate(_openTemplateList, { org: 'news-org', orgName });
    };
    assert.deepEqual(await open('測試新聞'), { ready: true });
    assert.equal(new URL(page.url()).pathname, '/broadcast/news-org');
    assert.equal(await page.textContent('#org'), '測試新聞');
    assert.equal(await page.getAttribute('[role=tab]', 'aria-selected'), 'true');

    const unnamed = await open('');
    assert.equal(unnamed.ready, false);
    assert.match(unnamed.message, /停在「測試娛樂」.*組織名稱/);
    assert.equal(new URL(page.url()).pathname, '/broadcast/ent-org', '沒有組織名稱就不亂切');

    const missing = await open('不存在的組織');
    assert.equal(missing.ready, false);
    assert.match(missing.message, /找不到「不存在的組織」/);
    assert.equal(await page.textContent('#org'), '測試娛樂');
  } finally { await browser.close(); }
});

// 模擬 Super8「新增群發訊息」：依使用者 2026-12-07 提供的 HTML 結構（#add、#customerNum、#send、訊息類型選單、
// 自訂畫框 #MenuContent-content、項目 #action-setting-N、推播通知 Draft 編輯器、快速回覆 data-testid）
const composePage = `<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8">
  <style>
    body { margin:0; font:14px sans-serif; }
    [role=dialog] { position:fixed; inset:0; background:#fff; overflow:auto; z-index:5; }
    #MenuContent-content { position:relative; box-sizing:border-box; border:1px solid #39f; overflow-y:auto; background:#9cf; }
    #MenuContent-content img { position:absolute; inset:0; width:100%; height:100%; }
    .box { position:absolute; z-index:2; }
    .box > div { border:1px solid blue; box-sizing:border-box; }
    .opts { opacity:0; }
  </style>
  <main id="list"><button type="button" id="add"><span><div><span>新增群發訊息</span></div></span></button></main>
  <script>
    const params = new URLSearchParams(location.search);
    window.actions = { save:0, send:0, boxes:[] };
    const list = document.querySelector('#list');
    list.querySelector('#add').onclick = () => {
      history.pushState(null, '', location.pathname + '/create');
      list.innerHTML = \`
        <button type="button"><span><div><span>儲存草稿</span></div></span></button>
        <button type="button" id="send"><span>發送</span></button>
        <input placeholder="請輸入群發訊息名稱" value="">
        <p id="who">請計算符合條件的人數</p>
        <button type="button" id="customerNum"><span><div><span>計算符合條件的客戶數</span></div></span></button>
        <div id="messages"></div>
        <div id="more">新增訊息<span><div data-role="icon" id="icon-add-message-type"></div></span></div>
        <div><div>推播通知</div><p>建議將文案控制在 35 字元內</p><div><div class="public-DraftEditor-content" contenteditable="true"><div data-contents="true"><div data-offset-key="n-0-0"><span data-offset-key="n-0-0"><br data-text="true"></span></div></div></div></div><span id="noticeCount">0/100</span></div>
        <div data-testid="quick-reply-container"><input type="checkbox" id="qrOn"><div id="qrRows"></div>
          <div data-testid="quick-reply-add">新增快速回覆按鈕<span><div data-role="icon" id="icon-add-message-type"></div></span></div></div>
        <div id="preview"></div>\`;
      const [save, send] = list.querySelectorAll('button');
      save.onclick = () => { actions.save++; history.replaceState(null, '', location.pathname + '/MOCK123456'); };
      send.onclick = () => actions.send++;
      list.querySelector('#customerNum').onclick = () => setTimeout(() => { list.querySelector('#who').textContent = '符合以下設定條件的顧客有 1,234 人'; }, 100);
      const editor = list.querySelector('.public-DraftEditor-content');
      // 像 Draft.js：只接受自己處理的貼上；瀏覽器直接改 DOM（execCommand、原生輸入）在真的 Super8 會讓整頁崩潰
      editor.addEventListener('beforeinput', () => { actions.crash = 'beforeinput'; });
      editor.addEventListener('input', () => { actions.crash = 'input'; });
      editor.addEventListener('paste', (e) => {
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        editor.querySelector('[data-contents]').innerHTML = '<div data-offset-key="n-0-0"><span data-offset-key="n-0-0"><span data-text="true"></span></span></div>';
        editor.querySelector('[data-text]').textContent = text;
        list.querySelector('#noticeCount').textContent = text.length + '/100';
      });
      const qrRows = list.querySelector('#qrRows');
      const qrRow = (i) => { const row = document.createElement('div'); row.dataset.testid = 'quick-reply-row-' + i;
        row.innerHTML = '<input disabled data-testid="quick-reply-label-' + i + '" placeholder="請輸入按鈕名稱"><div data-testid="quick-reply-action-select-' + i + '"><div role="button">文字回覆</div><input aria-hidden="true" value="message"></div><input disabled data-testid="quick-reply-text-' + i + '" placeholder="請輸入回傳內容">';
        if (list.querySelector('#qrOn').checked) row.querySelectorAll('input').forEach((x) => { x.disabled = false; });
        qrRows.append(row); };
      qrRow(0);
      list.querySelector('#qrOn').onchange = ({ target }) => qrRows.querySelectorAll('input').forEach((x) => { x.disabled = !target.checked; });
      list.querySelector('[data-testid="quick-reply-add"]').onclick = () => qrRow(qrRows.children.length);
      const messages = list.querySelector('#messages');
      const addMessage = () => {
        const block = document.createElement('div');
        block.innerHTML = '<div class="type">文字<span><span><div data-role="icon"></div></span></span><div class="opts"><div class="opt"><svg></svg>文字</div><div class="opt"><svg></svg>圖文訊息</div></div></div><div class="body"><div class="public-DraftEditor-content" contenteditable="true"></div></div>';
        const type = block.querySelector('.type'), opts = block.querySelector('.opts');
        type.onclick = () => { opts.style.opacity = opts.style.opacity === '1' ? '0' : '1'; };
        opts.lastChild.onclick = (event) => {
          event.stopPropagation();
          if (opts.style.opacity !== '1') return;
          opts.style.opacity = '0';
          type.firstChild.nodeValue = '圖文訊息';
          const body = block.querySelector('.body');
          body.innerHTML = '<input placeholder="編輯圖文訊息" readonly>';
          body.firstChild.onclick = () => openDialog(body.firstChild);
        };
        messages.append(block);
      };
      addMessage();
      list.querySelector('#more').onclick = addMessage;
    };
    function openDialog(entry) {
      const dlg = document.createElement('div');
      dlg.setAttribute('role', 'dialog');
      dlg.innerHTML = '<h2>圖文訊息</h2><div class="layouts">' + '<div><svg><rect></rect></svg></div>'.repeat(4) + '<div><svg><rect></rect><text><tspan>自訂</tspan></text></svg></div></div>'
        + '<p class="hint">請上傳尺寸為 1040 x 1040 的 jpeg/png 圖片</p><div id="MenuContent-content" style="width: 320px; height: 320px;"></div><input type="file" hidden accept=".jpg,.jpeg,.png">'
        + '<div class="rows"></div><button type="button">取消</button><button type="button" class="ok" disabled>確認</button>';
      document.body.append(dlg);
      const surface = dlg.querySelector('#MenuContent-content'), rows = dlg.querySelector('.rows');
      const boxes = [];
      const render = () => {
        surface.querySelectorAll('.box').forEach((el) => el.remove());
        rows.innerHTML = '';
        boxes.forEach((b, i) => {
          const outer = document.createElement('div');
          outer.className = 'box';
          Object.assign(outer.style, { top: b.top + 'px', left: b.left + 'px' });
          // 只剩一個框時 Super8 不給刪除鈕（2026-12-08 實測）
          outer.innerHTML = '<div style="position:relative;width:' + b.width + 'px;height:' + b.height + 'px"><div><div>' + (i + 1) + '</div></div>'
            + (boxes.length > 1 ? '<div class="MenuContentBox-delete" style="display:none">刪除連結範圍</div>' : '') + '<div></div></div>';
          if (boxes.length > 1) outer.querySelector('.MenuContentBox-delete').onclick = () => { boxes.splice(i, 1); render(); };
          surface.append(outer);
          const row = document.createElement('div');
          row.innerHTML = '<label for="action-setting-' + i + '">項目' + (i + 1) + '</label><div id="action-setting-' + i + '"><div class="sel"><div class="cur">回傳文字</div><button type="button"></button></div><input placeholder="輸入文字"></div>';
          const cur = row.querySelector('.cur');
          // 像下拉選單：在外框按下滑鼠才展開，單純 click 不會開
          row.querySelector('.sel').onmousedown = () => {
            if (document.querySelector('ul.menu')) return;
            const menu = document.createElement('ul');
            menu.className = 'menu';
            menu.innerHTML = '<li>回傳文字</li>' + (params.has('noUrl') ? '' : '<li>輸入 URL</li>');
            document.body.append(menu);
            if (menu.children[1]) menu.children[1].onclick = () => {
              cur.textContent = '輸入 URL';
              row.querySelector('input').placeholder = '輸入 URL';
              menu.remove();
            };
          };
          rows.append(row);
        });
        dlg.querySelector('.ok').disabled = !boxes.length;
      };
      boxes.push({ top: 0, left: 0, width: 160, height: 160 });   // 預設框
      render();
      dlg.querySelector('.layouts').lastChild.onclick = () => { dlg.querySelector('.hint').textContent = '請上傳寬度為 1040，高度為 520~2080 內的 jpeg/png 圖片'; };
      // 內建四格版型：Super8 自己放好左上、右上、左下、右下四個框（沒有「刪除連結範圍」）
      dlg.querySelector('.layouts').children[3].onclick = () => {
        window.actions.layouts = (window.actions.layouts || 0) + 1;
        boxes.splice(0, boxes.length, ...[0, 1, 2, 3].map((i) => ({ left: (i % 2) * 160, top: Math.floor(i / 2) * 160, width: 160, height: 160 })));
        render();
      };
      dlg.querySelector('input[type=file]').onchange = ({ target }) => {
        (window.fileNames ||= []).push(target.files[0].name);
        const img = document.createElement('img');
        img.alt = 'Background';
        img.onload = () => { surface.style.height = Math.round(320 * img.naturalHeight / img.naturalWidth) + 'px'; };
        img.src = '/uploaded-' + window.fileNames.length + '.jpg';
        surface.prepend(img);
      };
      let start = null;
      // 像 React 一樣：按下時的起點要等下一輪才生效，同一瞬間連發的放開事件會被忽略
      surface.addEventListener('mousedown', (e) => { if (e.target.closest('.box')) return;   // 在框上按下是拖動該框，不畫新框
        const r = surface.getBoundingClientRect(); const p = { x: e.clientX - r.left, y: e.clientY - r.top }; setTimeout(() => { start = p; }, 16); });
      surface.addEventListener('mouseup', (e) => {
        if (!start) return;
        const r = surface.getBoundingClientRect();
        const box = { left: Math.round(start.x), top: Math.round(start.y), width: Math.round(e.clientX - r.left - start.x), height: Math.round(e.clientY - r.top - start.y) };
        start = null;
        if (box.width < 30 || box.height < 30) return;
        boxes.push(box);
        actions.boxes.push(box);
        render();
      });
      dlg.querySelector('.ok').onclick = () => {
        (window.actions.final ||= []).push(...boxes.map((b) => ({ ...b })));
        rows.querySelectorAll('input').forEach((input) => {
          const a = document.createElement('a'); a.href = input.value; a.textContent = '預覽';
          document.querySelector('#preview').append(a);
        });
        entry.value = '已設定';
        dlg.remove();
      };
    }
  </script></html>`;

test('Super8 新增群發：兩則自訂圖文訊息畫好熱區、填網址、推播通知與快速回覆後只儲存草稿', async () => {
  const { _composeDraft } = await import('../../tools/linepush/ext/super8-compose.js');
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1040; canvas.height = 800;
      canvas.getContext('2d').fillRect(0, 0, 1040, 800);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await page.route(ORIGIN + '/**', (route) => /\.jpg$/.test(route.request().url())
      ? route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg, 'base64') })
      : route.fulfill({ contentType: 'text/html', body: composePage }));
    // 新聞六格：下排從黑底下緣開始（和上排之間留空），各格寬 347／347／346
    const areas = [0, 1].flatMap((row) => [[0, 347], [347, 347], [694, 346]].map(([x, width], column) => ({
      x, y: row ? 420 : 0, width, height: row ? 380 : 400, url: 'https://news.example.com/' + (row * 3 + column + 1) + '?utm_medium=push',
    })));
    const cards = [0, 1].map((p) => ({ image: jpeg, width: 1040, height: 800, areas: areas.map((a) => ({ ...a, url: a.url + '&p=' + p })) }));
    const input = { org: 'mock-org', orgName: '', name: '261207早', cards, notice: '今晚熱門新聞', quickReplies: [{ label: '更多新聞', text: '更多新聞' }, { label: '天氣', text: '今天天氣' }] };

    await page.goto(ORIGIN + '/broadcast/mock-org');
    const result = await page.evaluate(_composeDraft, input);
    assert.deepEqual(result, { saved: true }, result.message);
    assert.match(page.url(), /\/broadcast\/mock-org\/create\/MOCK123456$/);
    const state = await page.evaluate(() => ({
      actions: window.actions, files: window.fileNames,
      name: document.querySelector('input[placeholder="請輸入群發訊息名稱"]').value,
      who: document.querySelector('#who').textContent,
      notice: document.querySelectorAll('.public-DraftEditor-content')[0].innerText.trim(),
      qr: [...document.querySelectorAll('[data-testid^="quick-reply-label-"],[data-testid^="quick-reply-text-"]')].map((x) => x.value),
      links: [...document.querySelectorAll('#preview a')].map((a) => a.href),
      types: [...document.querySelectorAll('.type')].map((t) => t.firstChild.nodeValue),
    }));
    assert.equal(state.name, '261207早');
    assert.match(state.who, /1,234 人/, '有按計算符合條件的客戶數');
    assert.equal(state.notice, '今晚熱門新聞');
    assert.equal(state.actions.crash, undefined, '推播通知用貼上寫入，瀏覽器沒有直接改 Draft.js 的 DOM');
    assert.deepEqual(state.qr, ['更多新聞', '更多新聞', '天氣', '今天天氣']);
    assert.deepEqual(state.types, ['圖文訊息', '圖文訊息']);
    assert.deepEqual(state.links, cards.flatMap((c) => c.areas.map((a) => a.url)));
    assert.deepEqual(state.files, ['linepush1.jpg', 'linepush2.jpg']);
    assert.equal(state.actions.save, 1);
    assert.equal(state.actions.send, 0, '絕不按發送');
    // 預覽 320px＝實際 1040px：每格四捨五入，相鄰格共用邊線，不重疊
    const scale = 320 / 1040;
    // 預覽區 320×246 有 1px 框線：可畫範圍是框線內 318×244，最右欄、最下排畫到邊界為止
    const [innerW, innerH] = [318, Math.round(320 * 800 / 1040) - 2];
    const expected = areas.map((a) => {
      const left = Math.round(a.x * scale), top = Math.round(a.y * scale);
      return { left, top, width: Math.min(innerW, Math.round((a.x + a.width) * scale)) - left, height: Math.min(innerH, Math.round((a.y + a.height) * scale)) - top };
    });
    assert.equal(state.actions.boxes.length, 14, '每頁 6 格加 1 個暫用框');
    assert.equal(state.actions.final.length, 12);
    state.actions.final.forEach((box, i) => {
      const want = expected[i % 6];
      for (const key of ['left', 'top', 'width', 'height']) assert.ok(Math.abs(box[key] - want[key]) <= 1, `第 ${i + 1} 框 ${key}：${box[key]} vs ${want[key]}`);
    });
    for (const box of expected.slice(0, 2)) assert.ok(Math.abs(box.width / scale - 347) <= 4, '每格誤差在 4px 內');

    // 項目動作沒有「輸入 URL」時停止，不儲存
    await page.goto(ORIGIN + '/broadcast/mock-org?noUrl');
    const stopped = await page.evaluate(_composeDraft, input);
    assert.equal(stopped.saved, false);
    assert.match(stopped.message, /無法改成「輸入 URL」/);
    assert.deepEqual(await page.evaluate(() => [actions.save, actions.send]), [0, 0]);
  } finally { await browser.close(); }
});

test('Super8 新增群發：娛樂 1040×1040 四格直接選內建四格版型，不畫框，填四格網址後儲存草稿', async () => {
  const { _composeDraft } = await import('../../tools/linepush/ext/super8-compose.js');
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1040; canvas.height = 1040;
      canvas.getContext('2d').fillRect(0, 0, 1040, 1040);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await page.route(ORIGIN + '/**', (route) => /\.jpg$/.test(route.request().url())
      ? route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg, 'base64') })
      : route.fulfill({ contentType: 'text/html', body: composePage }));
    const cards = [0, 1].map((p) => ({ image: jpeg, width: 1040, height: 1040, areas: [0, 1, 2, 3].map((i) => ({
      x: (i % 2) * 520, y: Math.floor(i / 2) * 520, width: 520, height: 520, url: 'https://ent.example.com/' + (p * 4 + i + 1),
    })) }));
    await page.goto(ORIGIN + '/broadcast/mock-org');
    const result = await page.evaluate(_composeDraft, { org: 'mock-org', orgName: '', name: '261207晚', cards, notice: '', quickReplies: [] });
    assert.deepEqual(result, { saved: true }, result.message);
    const state = await page.evaluate(() => ({ actions: window.actions, links: [...document.querySelectorAll('#preview a')].map((a) => a.href),
      qrOn: document.querySelector('#qrOn').checked, notice: document.querySelectorAll('.public-DraftEditor-content')[0].innerText.trim() }));
    assert.equal(state.actions.layouts, 2, '兩則都選內建四格版型');
    assert.deepEqual(state.actions.boxes, [], '沒有自己畫框');
    assert.deepEqual(state.links, cards.flatMap((c) => c.areas.map((a) => a.url)));
    assert.deepEqual([state.actions.save, state.actions.send], [1, 0]);
    assert.equal(state.qrOn, false, '沒填快速回覆就不開');
    assert.equal(state.notice, '', '推播通知留空不填');
  } finally { await browser.close(); }
});
