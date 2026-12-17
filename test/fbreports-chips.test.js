// 管道膠囊與文章卡的粉專貼文展開（純函式）
import test from 'node:test';
import assert from 'node:assert/strict';
import { chipList, chipsHtml, focusHtml, liveRanking, pageShare } from '../tools/fbreports/analytics-live.js';

const post = { id: '111_1', title: '驗票結果出爐', type: 'image', created: Date.UTC(2026, 11, 17, 2, 5), views: 511, eng: 40, comments: 4, speed: 12.5, href: 'https://www.facebook.com/111/posts/1' };
const item = (id, o = {}) => ({ id, title: '文章' + id, href: 'https://news.tvbs.com.tw/politics/' + id, views: 300, recent: 100, previous: 80, todo: [], planned: [], posts: {}, shares: { social: 0.6, line: 0.1 }, ...o });
const live = {
  pages: [{ id: '111', name: '主粉', pic: '' }, { id: '222', name: '少康', pic: '' }],
  items: [
    item('1', { pages: [{ name: '主粉', page: '111', share: 0.4 }, { name: '少康', page: '222', share: 0.1 }], posts: { 111: [post] }, planned: [{ id: '222', t: '19:30' }] }),
    item('2', { pages: [{ name: '主粉', page: '111', share: 0.2 }] }),
    item('3', { pages: [{ name: '未標示粉專', page: '', share: 0.3 }] })
  ]
};
const rt = { kpi: { pv: 1000 }, groups: [
  { key: 'social', share: 0.7, subs: [{ key: 'fb', name: 'Facebook', share: 0.6 }, { key: 'threads', name: '脆', share: 0.03 }, { key: 'ig', name: 'Instagram', share: 0 }] },
  { key: 'line', share: 0.1, subs: [{ key: 'line_news', name: '新聞', share: 0.07 }, { key: 'line_ent', name: '娛樂', share: 0.01 }] }
] };

test('pageShare：沒有這個粉專回 null', () => {
  assert.equal(pageShare(live.items[0], '111'), 0.4);
  assert.equal(pageShare(live.items[2], '111'), null);
});

test('chipList 社群：粉專依估計 PV／分排序，再接 Threads；沒占比的 IG 不列、未標示粉專不列', () => {
  const list = chipList('social', live, rt);
  assert.deepEqual(list.map((c) => c.key), ['111', '222', 'threads']);
  assert.equal(list[0].perMin, 100 / 5 * 0.4 + 100 / 5 * 0.2);
  assert.equal(list[0].share, list[0].perMin / 1000);
  assert.equal(list[2].kind, 'src');
  assert.equal(list[2].perMin, 30);
});

test('chipList LINE／其他類別', () => {
  assert.deepEqual(chipList('line', live, rt).map((c) => c.key), ['line_news', 'line_ent']);
  assert.deepEqual(chipList('search', live, rt), []);
  assert.deepEqual(chipList('social', { items: [], pages: [] }, null).map((c) => c.key), []);
});

test('chipsHtml：選中的標 aria-pressed，沒清單回空字串，名稱跳脫', () => {
  const html = chipsHtml('social', chipList('social', live, rt), '222');
  assert.match(html, /data-chip="" aria-pressed="false">全部社群/);
  assert.match(html, /data-chip="222" aria-pressed="true"/);
  assert.equal(chipsHtml('social', [], ''), '');
  assert.match(chipsHtml('social', [{ key: '9', kind: 'page', name: '<b>x', pic: '', perMin: 1, share: 0.5 }], ''), /&lt;b&gt;x/);
  assert.match(focusHtml(chipList('social', live, rt)[0]), /估/);
  assert.equal(focusHtml(null), '');
});

test('liveRanking 選粉專：只留該粉專有導流的文章，依該粉專估計 PV 排序並預設展開貼文', () => {
  const html = liveRanking(live.items, { source: 'social', page: '111', sort: 'speed', query: '', pages: live.pages });
  assert.match(html, /data-id="1"/);
  assert.match(html, /data-id="2"/);
  assert.doesNotMatch(html, /data-id="3"/);
  assert.ok(html.indexOf('data-id="1"') < html.indexOf('data-id="2"'), '主粉占比高的排前面');
  assert.match(html, /約 8 PV／分/);
  assert.match(html, /class="al-posts"/, '選了粉專，該粉專貼文預設展開');
  assert.match(html, /圖片/);
  assert.match(html, /瀏覽 511/);
  assert.match(html, /查看貼文/);
});

test('文章卡：有貼文的粉專膠囊可按；沒貼文不能按；使用者收合／展開覆蓋預設', () => {
  const base = { source: 'all', sort: 'speed', query: '', pages: live.pages };
  const closed = liveRanking([live.items[0]], base);
  assert.match(closed, /data-posts="1\|111" aria-expanded="false"/);
  assert.match(closed, /data-posts="1\|222" aria-expanded="false"/, 'RD 已排也算有可看的內容');
  assert.doesNotMatch(closed, /class="al-posts"/);
  const opened = liveRanking([live.items[0]], { ...base, open: new Map([['1|111', true]]) });
  assert.match(opened, /aria-expanded="true"/);
  assert.match(opened, /data-posts-close="1\|111"/);
  assert.equal(liveRanking([live.items[1]], base).includes('data-posts='), false);
  const collapsed = liveRanking([live.items[0]], { source: 'social', page: '111', ...{ sort: 'speed', query: '', pages: live.pages }, open: new Map([['1|111', false]]) });
  assert.doesNotMatch(collapsed, /class="al-posts"/);
});

test('排程待發：RD 已排的粉專展開後列出時間；沒貼文的粉專也看得到', () => {
  const html = liveRanking([live.items[0]], { source: 'all', sort: 'speed', query: '', pages: live.pages, open: new Map([['1|222', true]]) });
  assert.match(html, /排程待發/);
  assert.match(html, /19:30/);
});

test('已發但 GA4 還沒有導流的粉專也出膠囊（標「已發」），貼文文字跳脫', () => {
  const o = item('5', { pages: [], posts: { 222: [{ ...post, id: '222_1', title: '<script>x</script>' }] } });
  const html = liveRanking([o], { source: 'all', sort: 'speed', query: '', pages: live.pages, open: new Map([['5|222', true]]) });
  assert.match(html, /少康 <b>已發<\/b>/);
  assert.doesNotMatch(html, /<script>/);
});

test('貼文展開優先顯示完整內文（保留換行），沒有才退回標題', () => {
  const o = item('6', { pages: [{ name: '新聞', page: '111', share: 0.2 }], posts: { 111: [{ ...post, title: '新／', text: '新／\n新竹男遭槍殺棄屍海邊' }] } });
  const open = new Map([['6|111', true]]);
  const html = liveRanking([o], { source: 'all', sort: 'speed', query: '', pages: live.pages, open });
  assert.match(html, /<p>新／\n新竹男遭槍殺棄屍海邊<\/p>/);
  const old = item('7', { pages: [{ name: '新聞', page: '111', share: 0.2 }], posts: { 111: [{ ...post, title: '舊快照標題' }] } });
  assert.match(liveRanking([old], { source: 'all', sort: 'speed', query: '', pages: live.pages, open: new Map([['7|111', true]]) }), /<p>舊快照標題<\/p>/);
});

test('RD 排的時間已過仍沒偵測到貼文：不寫「排程待發」，改標時間已過；時間還沒到才是待發', () => {
  const o = (t) => item('8', { pages: [{ name: '少康', page: '222', share: 0.1 }], planned: [{ id: '222', t }] });
  const run = (t) => liveRanking([o(t)], { source: 'all', sort: 'speed', query: '', pages: live.pages, open: new Map([['8|222', true]]) });
  assert.match(run('00:01'), /時間已過・未偵測到/);
  assert.doesNotMatch(run('00:01'), /排程待發/);
  assert.match(run('23:59'), /排程待發/);
});
