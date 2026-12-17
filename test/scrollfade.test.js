import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollState, arrived, update, FADE, HOLD } from '../ui/scrollfade.js';

const el = (o) => ({ scrollHeight: 100, clientHeight: 100, scrollTop: 0, scrollWidth: 100, clientWidth: 100, scrollLeft: 0, ...o });

test('scrollState：內容放得下＝不可捲、四個方向都沒有更多', () => {
  assert.deepEqual(scrollState(el({})), { up: false, down: false, left: false, right: false, vertical: false, horizontal: false, scrollable: false });
});
test('scrollState：直向在頂端＝下面還有；中間＝上下都有；到底＝只有上面', () => {
  const top = scrollState(el({ scrollHeight: 300 }));
  assert.deepEqual([top.up, top.down], [false, true]);
  const mid = scrollState(el({ scrollHeight: 300, scrollTop: 80 }));
  assert.deepEqual([mid.up, mid.down], [true, true]);
  const end = scrollState(el({ scrollHeight: 300, scrollTop: 200 }));
  assert.deepEqual([end.up, end.down], [true, false]);
});
test('scrollState：橫向與小數誤差（差 1px 以內不算還有內容）', () => {
  const h = scrollState(el({ scrollWidth: 400 }));
  assert.deepEqual([h.left, h.right, h.horizontal], [false, true, true]);
  assert.equal(scrollState(el({ scrollHeight: 300, scrollTop: 199.4 })).down, false);
  assert.equal(scrollState(el({ scrollHeight: 100.8 })).scrollable, false);
});
test('arrived：只有「從還有內容變成沒有」才算滑到盡頭；一開始就在盡頭或放得下都不算', () => {
  const S = (o) => scrollState(el(o));
  assert.deepEqual(arrived(S({ scrollHeight: 300, scrollTop: 100 }), S({ scrollHeight: 300, scrollTop: 200 })), { b: true, l: false, r: false });
  assert.deepEqual(arrived(null, S({ scrollHeight: 300, scrollTop: 200 })), { b: false, l: false, r: false }, '第一次量就在底部：不顯示');
  assert.deepEqual(arrived(S({ scrollHeight: 300, scrollTop: 200 }), S({ scrollHeight: 300, scrollTop: 200 })), { b: false, l: false, r: false }, '一直停在底部：不重複觸發');
  assert.deepEqual(arrived(S({ scrollHeight: 300 }), S({})), { b: false, l: false, r: false }, '內容變少到放得下：不顯示');
  assert.deepEqual(arrived(S({ scrollWidth: 400, scrollLeft: 100 }), S({ scrollWidth: 400, scrollLeft: 300 })), { b: false, l: false, r: true });
  assert.deepEqual(arrived(S({ scrollWidth: 400, scrollLeft: 100 }), S({ scrollWidth: 400, scrollLeft: 0 })), { b: false, l: true, r: false });
});

function fake(o) {
  const props = {}, attrs = new Set();
  return Object.assign({ ...el(o), dataset: {}, tabIndex: -1, props, attrs,
    style: { setProperty: (k, v) => { props[k] = v; } },
    setAttribute: (k) => attrs.add(k), removeAttribute: (k) => attrs.delete(k), hasAttribute: (k) => attrs.has(k), querySelector: () => null }, {});
}
test('update：寫淡出變數；滑到底顯示 HOLD 毫秒後收起；捲離底部立刻收起', () => {
  const timers = [];
  const opt = (fromScroll) => ({ fromScroll, setT: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, clearT: () => {} });
  const e = fake({ scrollHeight: 300 });
  update(e, opt(false));
  assert.equal(e.props['--sf-b'], FADE + 'px');
  assert.equal(e.attrs.has('data-sf-b'), false, '還沒到底：不顯示');
  e.scrollTop = 200; update(e, opt(true));
  assert.equal(e.props['--sf-b'], '0px');
  assert.equal(e.attrs.has('data-sf-b'), true, '滑到底：顯示內陰影');
  assert.equal(timers.at(-1)[1], HOLD);
  assert.equal(HOLD, 3000);
  timers.at(-1)[0]();
  assert.equal(e.attrs.has('data-sf-b'), false, '3 秒後收起');
  e.scrollTop = 200; update(e, opt(true));
  assert.equal(e.attrs.has('data-sf-b'), false, '停在底部不會再冒出來');
  e.scrollTop = 100; update(e, opt(true));
  e.scrollTop = 200; update(e, opt(true));
  assert.equal(e.attrs.has('data-sf-b'), true);
  e.scrollTop = 50; update(e, opt(true));
  assert.equal(e.attrs.has('data-sf-b'), false, '捲離底部立刻收起');
});
test('update：內容放得下一律不顯示、也不補 tabindex', () => {
  const e = fake({});
  update(e, { fromScroll: true });
  assert.deepEqual([...e.attrs], []);
  assert.equal(e.tabIndex, -1);
});
