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
  <section role="dialog">
    <h2>圖文訊息</h2><button id="custom">自訂</button>
    <p>背景圖片</p><div id="surface"></div>
    <label>上傳背景圖片<input type="file" accept="image/jpeg"></label>
    <div id="rows"></div>
    <button>取消</button><button id="confirm">確認</button>
  </section>
  <script>
    const surface = document.querySelector('#surface');
    const rows = document.querySelector('#rows');
    let custom = false;
    let start;
    window.confirmed = 0;
    document.querySelector('#custom').onclick = () => { custom = true; };
    document.querySelector('#confirm').onclick = () => { window.confirmed++; };
    document.querySelector('input[type=file]').onchange = ({target}) => {
      if (!custom) return;
      const image = document.createElement('img');
      image.src = URL.createObjectURL(target.files[0]);
      surface.replaceChildren(image);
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
      row.innerHTML = '<h3>項目'+n+'</h3><select><option>輸入 URL</option></select><input type="url"><input placeholder="輸入標籤">';
      rows.append(row);
      start = null;
    };
  </script></html>`;

test('Super8 開啟的自訂圖文訊息可接收圖片、六個畫框和各自的 UTM，保留確認操作', async () => {
  const { _fillEditor } = await import('../../tools/linepush/ext/super8-editor.js');
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route(ORIGIN + '/**', (route) => route.fulfill({ contentType: 'text/html', body: editor }));
    await page.goto(ORIGIN + '/demo');
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1040;
      canvas.height = 800;
      canvas.getContext('2d').fillRect(0, 0, 1040, 800);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    const areas = [0, 1].flatMap((row) => [[0, 347], [347, 347], [694, 346]].map(([x, width], column) => ({
      x, y: row * 400, width, height: 400, url: 'https://news.example.com/' + (row * 3 + column + 1) + '?utm_medium=line',
    })));
    const payload = { image, width: 1040, height: 800, areas };
    await page.locator('#surface').evaluate((surface, source) => {
      for (let i = 0; i < 2; i++) {
        const existing = document.createElement('img');
        existing.src = 'data:image/jpeg;base64,' + source;
        surface.append(existing);
      }
    }, image);
    const occupied = await page.evaluate(_fillEditor, payload);
    assert.equal(occupied.filled, false);
    assert.match(occupied.message, /已有其他背景圖片/);
    assert.equal(await page.locator('#surface img').count(), 2);
    await page.locator('#surface').evaluate((surface) => surface.replaceChildren());
    assert.deepEqual(await page.evaluate(_fillEditor, payload), { filled: true });
    assert.equal(await page.locator('.rectangle').count(), 6);
    assert.deepEqual(await page.locator('input[type=url]').evaluateAll((inputs) => inputs.map((input) => input.value)), areas.map((area) => area.url));
    assert.equal(await page.evaluate(() => window.confirmed), 0);
    assert.deepEqual(await page.evaluate(_fillEditor, payload), { filled: true });
    await page.locator('input[type=url]').first().fill('https://elsewhere.test/');
    const result = await page.evaluate(_fillEditor, payload);
    assert.equal(result.filled, false);
    assert.equal(await page.locator('input[type=url]').first().inputValue(), 'https://elsewhere.test/');
  } finally { await browser.close(); }
});
