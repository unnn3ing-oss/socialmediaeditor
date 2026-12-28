// 工作手冊匯出的文件模型與 DOCX／ZIP 寫入（瀏覽器與 Node 共用的純函式）
const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({ ...(await import('../admin/handbook-doc.js')), ...(await import('../admin/handbook-zip.js')) });
const dec = new TextDecoder();

const data = {
  version: 3, at: Date.UTC(2026, 11, 1, 4), cats: [], rules: { r1: { name: '示例規則', text: '標題加前綴' } },
  articles: [{ id: 'a1', cat: '工作流程', title: '示例 <教學> & "引號"', work: '現行', done: '已驗證', blocks: [
    { id: 'b1', type: 'steps', title: '步驟', items: ['第一', '第二'] },
    { id: 'b2', type: 'anim', title: '動畫', steps: [{ id: 's1', title: '選粉專', note: '畫面說明', still: '靜態說明', image: 'demo:post-a', box: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 } }, { id: 's2', title: '下一步', note: '按下一步' }] },
    { id: 'b3', type: 'table', title: '表', rows: [['欄', '值'], ['班別', 'AM']] },
    { id: 'b4', type: 'rule', title: '規則', rule: 'r1' },
    { id: 'b5', type: 'drill', title: '檢查', fields: ['事件'], hand: [{ label: '封面', who: '小編' }] },
    { id: 'b6', type: 'link', title: '工具', tool: 'fbpost', text: '排程發布' },
    { id: 'b7', type: 'text', title: '舊做法', text: '舊內容', off: { reason: '原因甲', date: '2026-11-01', replace: '新做法' } },
  ] }],
};

test('文件模型：動畫變編號步驟＋關鍵圖；停用放章末並標明；圖片關閉留文字', async () => {
  const { buildDoc, shotsOf } = await load();
  const doc = buildDoc(data, { img: true, meta: true, toc: true });
  const json = JSON.stringify(doc);
  assert.match(doc[0].text, /v3/);
  assert.equal(doc[1].t, 'toc');
  assert.match(json, /靜態說明/);
  assert.doesNotMatch(json, /畫面說明/, '有靜態說明就用它');
  assert.match(json, /按下一步/);
  assert.deepEqual(shotsOf(doc).map((s) => [s.ref, s.n, !!s.box]), [['demo:post-a', 1, true]], '沿用上一張圖、又沒框的步驟不重複貼圖');
  assert.ok(doc.some((n) => n.t === 'list' && n.kind === 'check'), '互動檢查表轉靜態清單');
  const old = doc.findIndex((n) => n.t === 'h2' && n.text === '本章已停用的做法');
  assert.ok(old > 0);
  assert.match(JSON.stringify(doc.slice(old)), /［已停用］舊做法.*原因甲.*2026-11-01.*新做法.*舊內容/s);
  const plain = buildDoc({ ...data, articles: [{ ...data.articles[0], blocks: data.articles[0].blocks.slice(0, 6) }] }, { img: false });
  assert.equal(shotsOf(plain).length, 0);
  assert.match(JSON.stringify(plain), /靜態說明/);
  assert.ok(!plain.some((n) => n.t === 'toc' || n.t === 'meta' || /已停用/.test(n.text || '')));
});

test('ZIP 寫入可讀回；壓縮過或壞掉的檔案拒收', async () => {
  const { buildZip, readZip } = await load();
  const zip = buildZip([{ name: '中文.txt', bytes: new TextEncoder().encode('內容') }, { name: 'a/b.bin', bytes: new Uint8Array([1, 2, 3]) }]);
  const back = readZip(zip);
  assert.deepEqual(back.map((e) => e.name), ['中文.txt', 'a/b.bin']);
  assert.equal(dec.decode(back[0].bytes), '內容');
  const broken = zip.slice(); broken[30 + 10] ^= 1;
  assert.throws(() => readZip(broken));
  assert.throws(() => readZip(new TextEncoder().encode('不是 zip')));
});

test('DOCX：必要部件齊全、文字有跳脫、有目錄、頁碼、表頭重複與圖片', async () => {
  const { buildDoc, buildDocx, shotsOf, readZip } = await load();
  const doc = buildDoc(data, { img: true, meta: true, toc: true });
  const shot = shotsOf(doc)[0];
  const images = new Map([[shot.key, { bytes: new Uint8Array([137, 80, 78, 71]), w: 1280, h: 720 }]]);
  const parts = new Map(readZip(buildDocx(doc, images, { num: true })).map((e) => [e.name, e.bytes]));
  for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'word/footer1.xml', 'word/media/image1.png']) assert.ok(parts.has(p), p);
  const xml = dec.decode(parts.get('word/document.xml'));
  assert.match(xml, /示例 &lt;教學&gt; &amp; &quot;引號&quot;/);
  assert.match(xml, /TOC \\o/);
  assert.match(xml, /<w:tblHeader\/>/);
  assert.match(xml, /cx="5760000" cy="3240000"/);
  assert.match(dec.decode(parts.get('word/footer1.xml')), /PAGE/);
  const bare = readZip(buildDocx(doc, images, { num: false })).map((e) => e.name);
  assert.ok(!bare.includes('word/footer1.xml'));
});
