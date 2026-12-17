import test from 'node:test';
import assert from 'node:assert/strict';
import { textOf, mergeSnap } from '../../server/fb/trendcalc.js';

test('textOf：保留換行、收掉連續空行、超過 200 字加「…」', () => {
  assert.equal(textOf('新／\n\n\n\n標題  \n內文'), '新／\n\n標題\n內文');
  assert.equal(textOf(null), '');
  const long = textOf('字'.repeat(250));
  assert.equal([...long].length, 201);
  assert.ok(long.endsWith('…'));
});

test('mergeSnap 存完整內文 text，標題仍是第一行', () => {
  const now = Date.now();
  const [p] = mergeSnap([], [{ id: '1_1', created_time: new Date(now - 60000).toISOString(), message: '新／\n新竹男遭槍殺棄屍海邊' }], null, now);
  assert.equal(p.title, '新／');
  assert.equal(p.text, '新／\n新竹男遭槍殺棄屍海邊');
});
