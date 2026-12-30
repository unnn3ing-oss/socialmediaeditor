// 小 Claude 節慶／季節裝扮：日期判斷（台灣時間）與造型資料完整
const test = require('node:test');
const assert = require('node:assert/strict');

const at = (d, hm = '12:00') => new Date(`${d}T${hm}:00+08:00`);

test('節慶優先、沒有節慶用季節；農曆節日照日期表（2027 春節是 2/6，不是 Intl 算的 2/7）', async () => {
  const { themeFor } = await import('../ui/buddy-theme.js');
  const cases = {
    '2026-12-17': 'winter', '2026-12-18': 'xmas', '2026-12-25': 'xmas', '2026-12-26': 'winter',
    '2026-12-31': 'newyear', '2027-01-01': 'newyear', '2027-01-02': 'winter',
    '2027-02-04': 'winter', '2027-02-05': 'cny', '2027-02-06': 'cny', '2027-02-10': 'cny', '2027-02-11': 'winter',
    '2027-02-19': 'lantern', '2027-02-20': 'lantern', '2027-02-14': 'valentine',
    '2027-04-10': 'spring', '2027-06-06': 'summer', '2027-06-07': 'dragon', '2027-06-09': 'dragon', '2027-06-10': 'summer',
    '2027-08-08': 'valentine', '2027-09-12': 'autumn', '2027-09-13': 'moon', '2027-09-15': 'moon', '2027-09-16': 'autumn',
    '2027-10-24': 'autumn', '2027-10-25': 'halloween', '2027-10-31': 'halloween', '2027-11-01': 'autumn',
    '2026-02-16': 'cny', '2026-03-03': 'lantern', '2026-06-19': 'dragon', '2026-09-25': 'moon',
    '2030-02-02': 'cny', '2030-02-03': 'cny',
  };
  for (const [d, key] of Object.entries(cases)) assert.equal(themeFor(at(d)).key, key, d);
});

test('用台灣時間判斷：UTC 還在 12/17 但台灣已經 12/18', async () => {
  const { themeFor } = await import('../ui/buddy-theme.js');
  assert.equal(themeFor(new Date('2026-12-17T16:30:00Z')).key, 'xmas');
  assert.equal(themeFor(at('2026-12-17', '23:59')).key, 'winter');
});

test('表外年份退回 Intl 農曆：2031 春節（1/23）照樣認得', async () => {
  const { themeFor, LUNAR } = await import('../ui/buddy-theme.js');
  assert.equal(LUNAR[2031], undefined);
  assert.equal(themeFor(at('2031-01-23')).key, 'cny');
});

test('每個裝扮用到的配件、道具、飲料都有資料，台詞不空', async () => {
  const { THEMES, WEARS, HOLDS, CUPS, SCENES } = await import('../ui/buddy-theme.js');
  for (const [k, t] of Object.entries(THEMES)) {
    (t.wear || []).forEach((w) => assert.ok(WEARS[w], `${k}.wear ${w}`));
    if (t.hold) assert.ok(HOLDS[t.hold], `${k}.hold`);
    if (t.cup) assert.ok(CUPS[t.cup], `${k}.cup`);
    assert.ok(t.lines.length > 0 && t.name, k);
    const sc = SCENES[k];
    assert.ok(sc && sc.w > 0 && sc.h > 0 && sc.h * (sc.px || 2) <= 32 && sc.r.length > 0, `${k} 場景小物（高度不超過 32px，側邊欄放得下）`);
    if (sc.tall) assert.ok(sc.tall.h * (sc.tall.px || 2) <= 56, `${k} 高版不超出 64px 頂欄跑道（離底 8px）`);
    [...sc.r, ...(sc.tall ? sc.tall.r : [])].forEach((r) => assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= sc.w && r[1] + r[3] <= (sc.tall || sc).h, `${k} 小物像素在框內：${r}`));
  }
});
