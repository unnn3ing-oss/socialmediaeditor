const test = require('node:test');
const assert = require('node:assert/strict');
let N;
const load = async () => (N = N || (await import('../tools/fbvideo/nas.js')));

test('午間／晚間預設：16:00 前午間，16:00 起晚間', async () => {
  const { defaultPeriod } = await load();
  assert.equal(defaultPeriod(new Date(2026, 11, 19, 0, 0)), '午間');
  assert.equal(defaultPeriod(new Date(2026, 11, 19, 15, 59)), '午間');
  assert.equal(defaultPeriod(new Date(2026, 11, 19, 16, 0)), '晚間');
  assert.equal(defaultPeriod(new Date(2026, 11, 19, 23, 59)), '晚間');
});

test('日期欄：YYYY-MM-DD 且必須是真的日期', async () => {
  const { parseDay, dayText } = await load();
  assert.deepEqual(parseDay('2026-12-19'), { month: 12, day: 19 });
  assert.deepEqual(parseDay(' 2026-01-05 '), { month: 1, day: 5 });
  for (const bad of ['', '2026-13-01', '2026-02-30', '2026/12/19', '20261219', '12-19']) assert.equal(parseDay(bad), null, bad);
  assert.equal(dayText(new Date(2026, 0, 5)), '2026-01-05');
});

test('顯示用資料夾路徑：月份資料夾不補零、日期碼補零，分隔符號跟著根目錄', async () => {
  const { folderText } = await load();
  assert.equal(folderText('\\\\nas\\共用', 12, 19, '午間'), '\\\\nas\\共用\\12月\\1219午間\\網新自製純影\\TO社群');
  assert.equal(folderText('\\\\nas\\共用\\', 1, 5, '晚間'), '\\\\nas\\共用\\1月\\0105晚間\\網新自製純影\\TO社群');
  assert.equal(folderText('Z:\\新聞', 3, 4, '午間'), 'Z:\\新聞\\3月\\0304午間\\網新自製純影\\TO社群');
  assert.equal(folderText('/Volumes/共用', 12, 19, '午間'), '/Volumes/共用/12月/1219午間/網新自製純影/TO社群');
});

test('根目錄檢查：只收 UNC、磁碟機代號或絕對路徑，不收 .. 與控制字元', async () => {
  const { rootProblem } = await load();
  for (const ok of ['\\\\nas\\共用', '\\\\nas\\共用\\新聞組', 'Z:\\', 'Z:\\新聞', '/Volumes/共用']) assert.equal(rootProblem(ok), '', ok);
  for (const bad of ['', '   ', '共用\\新聞', '\\\\nas', '\\\\nas\\共用\\..\\x', 'Z:\\a\\..\\b', '/a/../b', 'Z:\\a\u0000', 'x'.repeat(401)]) assert.notEqual(rootProblem(bad), '', bad);
});

test('根目錄存在瀏覽器：讀不到儲存空間時不拋例外', async () => {
  const { loadRoot, saveRoot } = await load();
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(loadRoot(store), '');
  saveRoot(store, ' \\\\nas\\共用 ');
  assert.equal(loadRoot(store), '\\\\nas\\共用');
  saveRoot(store, '');
  assert.equal(loadRoot(store), '');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(loadRoot(broken), '');
  assert.doesNotThrow(() => saveRoot(broken, 'x'));
});

test('每支影片的授權狀態文字', async () => {
  const { licenseState } = await load();
  assert.deepEqual(licenseState({ license: '影音授權：甲', licenseFile: '備註_甲.txt', licenseNote: null }), { kind: 'ok', text: '影音授權：甲' });
  assert.equal(licenseState({ license: null, licenseNote: null }).kind, 'none');
  assert.match(licenseState({ license: null, licenseNote: 'name_conflict' }).text, /名稱太像/);
  assert.match(licenseState({ license: null, licenseNote: 'many_notes' }).text, /多個/);
  assert.match(licenseState({ license: null, licenseNote: 'unreadable' }).text, /讀不到|無法讀取/);
  assert.equal(licenseState({ license: null, licenseNote: 'many_notes' }).kind, 'warn');
});

test('助手與資料夾錯誤的說明', async () => {
  const { nasMessage } = await load();
  assert.match(nasMessage({ code: 'nas_folder_missing' }), /找不到這一天的資料夾/);
  assert.match(nasMessage({ code: 'nas_no_access' }), /權限/);
  assert.match(nasMessage({ code: 'nas_unreachable' }), /連不到/);
  assert.match(nasMessage({ code: 'host_outdated' }), /更新下載助手/);
  assert.match(nasMessage({ code: 'no_extension' }), /外掛/);
  assert.match(nasMessage({ code: 'unknown_op' }), /外掛/);
  assert.match(nasMessage({ code: 'host_disconnected' }), /下載助手/);
  assert.equal(nasMessage({ message: '其他錯誤' }), '其他錯誤');
  assert.match(nasMessage(null), /失敗/);
});

test('已加入判斷用路徑＋大小＋修改時間，不靠檔名', async () => {
  const { itemKey } = await load();
  const a = { name: '甲.mp4', size: 5, mtime: 100 };
  assert.equal(itemKey('資料夾甲', a), itemKey('資料夾甲', { ...a }));
  assert.notEqual(itemKey('資料夾甲', a), itemKey('資料夾乙', a));
  assert.notEqual(itemKey('資料夾甲', a), itemKey('資料夾甲', { ...a, size: 6 }));
  assert.notEqual(itemKey('資料夾甲', a), itemKey('資料夾甲', { ...a, mtime: 101 }));
});

test('自動搬到已傳：預設開、可關；只在確定上傳完成才搬', async () => {
  const { loadArchive, saveArchive, uploadConfirmed } = await load();
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  assert.equal(loadArchive(store), true);
  saveArchive(store, false);
  assert.equal(loadArchive(store), false);
  saveArchive(store, true);
  assert.equal(loadArchive(store), true);
  assert.equal(loadArchive({ getItem() { throw new Error('blocked'); } }), true);

  const fb = (...states) => ({ sent: true, jobs: states.map((state) => ({ state })) });
  assert.equal(uploadConfirmed(fb('scheduled', 'processing', 'published')), true);
  assert.equal(uploadConfirmed({ sent: true, jobs: [{ state: 'uploaded', sent: true }] }), true);
  assert.equal(uploadConfirmed({ ...fb('scheduled'), sent: false }), false, '還沒送出');
  for (const bad of ['uploading', 'finishing', 'uploaded', 'failed', 'unknown', 'stopped', 'canceled']) {
    assert.equal(uploadConfirmed(fb('scheduled', bad)), false, bad);
  }
  assert.equal(uploadConfirmed(fb('scheduled'), [{ state: 'uploading' }]), false, 'IG 還在傳');
  assert.equal(uploadConfirmed(fb('scheduled'), [{ state: 'failed' }]), false, 'IG 失敗不搬');
  assert.equal(uploadConfirmed(fb('scheduled'), [{ state: 'published' }]), true);
  assert.equal(uploadConfirmed({ sent: true, jobs: [] }, [{ state: 'published' }]), true, '只發 IG');
  assert.equal(uploadConfirmed({ sent: true, jobs: [] }, []), false);
  // 勾了 FB＋IG：IG 的工作還沒建起來（或沒建成功）時，臉書成功也不能搬／清
  const both = { ...fb('scheduled'), expectPages: ['111', 'ig:9001'] };
  both.jobs[0].page = '111';
  assert.equal(uploadConfirmed(both, []), false, 'IG 沒有工作');
  assert.equal(uploadConfirmed(both, [{ page: 'ig:9001', state: 'uploading' }]), false);
  assert.equal(uploadConfirmed(both, [{ page: 'ig:9001', state: 'processing' }]), true);
  assert.equal(uploadConfirmed({ ...both, jobs: [] }, [{ page: 'ig:9001', state: 'published' }]), false, '臉書沒有工作');
});

test('搬檔錯誤的說明', async () => {
  const { nasMessage } = await load();
  assert.match(nasMessage({ code: 'nas_dest_exists' }), /同名檔案/);
  assert.match(nasMessage({ code: 'nas_changed' }), /沒有移動/);
  assert.match(nasMessage({ code: 'nas_partial' }), /文字檔沒有移動/);
  assert.match(nasMessage({ code: 'nas_move_failed' }), /無法移動/);
});

test('卡片標題：去掉副檔名與 Reels_／Shorts_ 前綴，全是前綴時退回原檔名', async () => {
  const { cardTitle } = await load();
  assert.equal(cardTitle('Reels_北捷無差別攻擊滿1年！.mp4'), '北捷無差別攻擊滿1年！');
  assert.equal(cardTitle('shorts_片名.MOV'), '片名');
  assert.equal(cardTitle('一般影片.mp4'), '一般影片');
  assert.equal(cardTitle('Reels_.mp4'), 'Reels_.mp4');
});

test('YouTube 上傳時間：一天內顯示約幾小時前，其餘顯示月／日，沒有就空白', async () => {
  const { uploadedText } = await import('../tools/fbvideo/util.js');
  const now = Date.parse('2026-12-19T12:00:00+08:00');
  const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
  assert.equal(uploadedText(sec('2026-12-19T11:30:00+08:00'), now), '約 1 小時內');
  assert.equal(uploadedText(sec('2026-12-19T07:00:00+08:00'), now), '約 5 小時前');
  assert.match(uploadedText(sec('2026-12-15T07:00:00+08:00'), now), /^12\/1[45] 上傳$/);
  assert.match(uploadedText(sec('2025-03-02T12:00:00+08:00'), now), /^2025\/3\/[12] 上傳$/);
  assert.equal(uploadedText(undefined, now), '');
  assert.equal(uploadedText(sec('2027-01-01T00:00:00+08:00'), now), '');
});

test('觀看次數：整數、萬、億與缺值', async () => {
  const { viewsText } = await import('../tools/fbvideo/util.js');
  assert.equal(viewsText(0), '觀看 0 次');
  assert.equal(viewsText(9999), '觀看 9,999 次');
  assert.equal(viewsText(12345), '觀看 1.2 萬次');
  assert.equal(viewsText(230000000), '觀看 2.3 億次');
  assert.equal(viewsText(null), '');
  assert.equal(viewsText(undefined), '');
});
