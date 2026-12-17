import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollState, update, FADE } from '../ui/scrollfade.js';

const el = (o) => ({ scrollHeight: 100, clientHeight: 100, scrollTop: 0, scrollWidth: 100, clientWidth: 100, scrollLeft: 0, ...o });

test('scrollState：內容放得下＝沒有更多、不可捲', () => {
  assert.deepEqual(scrollState(el({})), { up: false, down: false, left: false, right: false, end: true, scrollable: false, noLeft: true, noRight: true });
});
test('scrollState：直向在頂端＝下面還有；在中間＝上下都有；到底＝只有上面', () => {
  assert.deepEqual([scrollState(el({ scrollHeight: 300 })).up, scrollState(el({ scrollHeight: 300 })).down], [false, true]);
  const mid = scrollState(el({ scrollHeight: 300, scrollTop: 80 }));
  assert.deepEqual([mid.up, mid.down, mid.end], [true, true, false]);
  const end = scrollState(el({ scrollHeight: 300, scrollTop: 200 }));
  assert.deepEqual([end.up, end.down, end.end], [true, false, true]);
});
test('scrollState：橫向與小數誤差（差 1px 以內不算還有內容）', () => {
  const h = scrollState(el({ scrollWidth: 400, scrollLeft: 0 }));
  assert.deepEqual([h.left, h.right, h.end], [false, true, false]);
  assert.deepEqual([h.noLeft, h.noRight], [true, false], '橫向在最左：只有左側沒有更多');
  const m = scrollState(el({ scrollWidth: 400, scrollLeft: 100 }));
  assert.deepEqual([m.noLeft, m.noRight], [false, false]);
  const r = scrollState(el({ scrollWidth: 400, scrollLeft: 300 }));
  assert.deepEqual([r.noLeft, r.noRight], [false, true]);
  assert.equal(scrollState(el({ scrollHeight: 300, scrollTop: 199.4 })).down, false);
  assert.equal(scrollState(el({ scrollHeight: 100.8 })).scrollable, false);
});
test('update：寫淡出變數與 data-sf-end；可捲且裡面沒有可聚焦物才補 tabindex', () => {
  const props = {}, attrs = new Set();
  const e = { ...el({ scrollHeight: 300 }), dataset: {}, style: { setProperty: (k, v) => { props[k] = v; } },
    toggleAttribute: (k, on) => { if (on) attrs.add(k); else attrs.delete(k); }, hasAttribute: () => false, querySelector: () => null, removeAttribute() {}, tabIndex: -1 };
  update(e);
  assert.equal(props['--sf-b'], FADE + 'px');
  assert.equal(props['--sf-t'], '0px');
  assert.equal(attrs.has('data-sf-end'), false);
  assert.equal(e.tabIndex, 0);
  e.scrollTop = 200; update(e);
  assert.equal(props['--sf-b'], '0px');
  assert.equal(attrs.has('data-sf-end'), true);
});
