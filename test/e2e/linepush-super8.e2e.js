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
