// 小 Claude 的節慶／季節裝扮：資料與「今天穿什麼」的判斷（純函式，Node 可載入測試）。畫法在 ui/buddy.js。
// 預覽：docs/design/previews/2026-12-21-buddy-seasonal.html（使用者 2026-12-21 確認）。
// 優先順序：節慶 → 季節。日期一律用台灣時間。
//
// 農曆節日查表（國曆「月-日」：初一、五月初五、七月初七、八月十五）。瀏覽器內建農曆（Intl 的 chinese 曆）
// 在 2027、2030 春節會差一天，不能單用；表外年份才退回 Intl（可能差一天）。
// 2026、2027 已對過人事總處「政府行政機關辦公日曆表」；2028–2030 為推算，人事總處公告後再核對、續補下一年。
export const LUNAR = {
  2026: { cny: '02-17', dragon: '06-19', qixi: '08-19', moon: '09-25' },
  2027: { cny: '02-06', dragon: '06-09', qixi: '08-08', moon: '09-15' },
  2028: { cny: '01-26', dragon: '05-28', qixi: '08-26', moon: '10-03' },
  2029: { cny: '02-13', dragon: '06-16', qixi: '08-16', moon: '09-22' },
  2030: { cny: '02-03', dragon: '06-05', qixi: '08-05', moon: '09-12' },
};

// ---- 造型：16×12 像素格（和 ui/buddy.js 同座標，身體在 x2–14、y1–9；y 為負＝頭頂上方）[x, y, w, h, 顏色] ----
// 顏色是吉祥物裝飾用寫死色（同 --buddy，非 Token，見 docs/design/README.md 的例外）。
const C = { red: '#d92d20', white: '#ffffff', gold: '#f5b700', green: '#3f8f3a', dgreen: '#24622a', pink: '#f7a8c4', black: '#1d2939', purple: '#6941c6', orange: '#f79009', blue: '#2e90fa', brown: '#8a5a2b', yellow: '#fdd34d', teal: '#0e9384' };
export const WEARS = {
  party: [[6, -1, 4, 2, C.blue], [7, -3, 2, 2, C.yellow], [7, -4, 1, 1, C.red], [6, -1, 1, 1, C.yellow], [9, -2, 1, 1, C.red]],
  guapi: [[4, -1, 8, 2, C.red], [3, 0, 10, 1, C.black], [7, -2, 2, 1, C.gold]],                                  // 瓜皮帽
  headband: [[2, 2, 12, 1, C.red], [0, 2, 2, 1, C.red], [0, 3, 1, 1, C.red]],                                     // 端午頭巾
  pomelo: [[4, -1, 8, 2, '#c5dc62'], [5, -2, 6, 1, '#c5dc62'], [7, -3, 2, 1, C.dgreen], [9, -4, 2, 1, C.green]],   // 柚子帽
  witch: [[1, 0, 14, 1, C.black], [5, -1, 6, 1, C.purple], [6, -2, 4, 1, C.purple], [7, -3, 3, 1, C.purple], [9, -4, 2, 1, C.purple], [5, 0, 6, 1, C.orange]],
  santa: [[2, 0, 12, 1, C.white], [4, -1, 8, 1, C.red], [5, -2, 6, 1, C.red], [8, -3, 4, 1, C.red], [12, -3, 2, 2, C.white]],
  flower: [[7, 0, 1, 1, C.green], [6, -2, 1, 1, C.pink], [8, -2, 1, 1, C.pink], [7, -3, 1, 1, C.pink], [7, -1, 1, 1, C.pink], [7, -2, 1, 1, C.yellow]],
  shades: [[4, 3, 3, 2, C.black], [9, 3, 3, 2, C.black], [7, 3, 2, 1, C.black], [5, 3, 1, 1, '#667085']],
  beanie: [[3, -1, 10, 2, C.teal], [3, 0, 10, 1, '#5fd0c2'], [7, -2, 2, 1, C.white]],
  scarfR: [[2, 7, 12, 1, C.red], [11, 8, 2, 2, C.red]],
  scarfO: [[2, 7, 12, 1, C.orange], [11, 8, 2, 2, C.orange]],
  blush: [[3, 6, 2, 1, '#f97a9c'], [11, 6, 2, 1, '#f97a9c']],
};
// 手上道具（跟著小 Claude 走；打字、打瞌睡時收起來）
export const HOLDS = {
  hongbao: { vb: '0 0 5 7', r: [[0, 1, 5, 6, C.red], [1, 3, 3, 1, C.gold], [2, 2, 1, 3, C.gold]] },
  lantern: { vb: '0 0 5 7', swing: true, r: [[2, 0, 1, 1, C.black], [1, 1, 3, 1, C.gold], [0, 2, 5, 3, C.red], [1, 5, 3, 1, C.gold], [2, 6, 1, 1, C.gold]] },
  zongzi: { vb: '0 0 5 7', r: [[2, 2, 1, 1, C.green], [1, 3, 3, 1, C.green], [0, 4, 5, 2, C.green], [0, 5, 5, 1, C.yellow], [2, 1, 1, 1, C.brown]] },
};
// 跑道右端的杯子（喝水動作走過去的那一杯）換成當期飲料／點心
export const CUPS = {
  boba: { vb: '0 0 6 10', r: [[3, 0, 1, 3, C.black], [0, 2, 6, 8, '#e7d3b5'], [1, 3, 4, 6, '#c29a6b'], [1, 7, 1, 1, C.black], [3, 8, 1, 1, C.black], [4, 7, 1, 1, C.black], [2, 8, 1, 1, C.black]] },
  cocoa: { vb: '0 0 7 8', r: [[0, 2, 5, 6, C.red], [1, 2, 3, 1, C.brown], [5, 3, 2, 1, C.red], [6, 4, 1, 2, C.red], [5, 5, 2, 1, C.red], [1, 4, 1, 1, C.white], [2, 0, 1, 1, '#98a2b3'], [3, 1, 1, 1, '#98a2b3']] },
  pumpkin: { vb: '0 0 8 8', r: [[3, 0, 2, 1, C.green], [1, 1, 6, 1, C.orange], [0, 2, 8, 5, C.orange], [1, 7, 6, 1, C.orange], [2, 3, 1, 1, C.black], [5, 3, 1, 1, C.black], [2, 5, 4, 1, C.black]] },
  mooncake: { vb: '0 0 8 6', r: [[1, 1, 6, 5, '#c98b3c'], [0, 2, 8, 3, '#c98b3c'], [2, 2, 4, 2, '#e8b66a'], [3, 3, 2, 1, '#c98b3c']] },
};

// wear：身上配件；hold：手上道具；cup：喝水換成；fall：飄落物（n 個，up＝往上飄）；sky：月亮；sip：喝的時候說；lines：點牠說
export const THEMES = {
  newyear:   { name: '跨年／元旦', wear: ['party'], fall: 'confetti', lines: ['新年快樂！', '今年也一起加油', '倒數 10、9、8…'] },
  cny:       { name: '春節', wear: ['guapi'], hold: 'hongbao', fall: 'confetti', lines: ['新年快樂！', '恭喜發財，紅包拿來', '初五開工囉', '年菜吃太多了…'] },
  lantern:   { name: '元宵', hold: 'lantern', lines: ['元宵節快樂', '提燈籠囉～', '湯圓吃了嗎？'] },
  valentine: { name: '情人節／七夕', wear: ['blush'], fall: 'heart', up: true, lines: ['情人節快樂 ♥', '今天也愛你的讀者', '七夕快樂～'] },
  dragon:    { name: '端午', wear: ['headband'], hold: 'zongzi', lines: ['端午節快樂', '吃粽子了嗎？', '南部粽還是北部粽？'] },
  moon:      { name: '中秋', wear: ['pomelo'], cup: 'mooncake', sky: true, sip: '月餅好好吃～', lines: ['中秋節快樂', '柚子帽戴好了', '烤肉要記得顧火'] },
  halloween: { name: '萬聖節', wear: ['witch'], cup: 'pumpkin', fall: 'bat', n: 2, sip: '糖果拿到了！', lines: ['Trick or Treat！', '不給糖就搗蛋', '今晚要加班嗎…'] },
  xmas:      { name: '聖誕節', wear: ['santa'], fall: 'snow', lines: ['聖誕快樂！', '今天也準時下班吧', '禮物是一則爆文'] },
  spring:    { name: '春', wear: ['flower'], fall: 'petal', n: 3, lines: ['春天來了～', '換季記得帶外套'] },
  summer:    { name: '夏', wear: ['shades'], cup: 'boba', sip: '珍奶讚啦～', lines: ['好熱～來杯珍奶', '冷氣開好開滿'] },
  autumn:    { name: '秋', wear: ['scarfO'], fall: 'leaf', n: 3, lines: ['秋天了，喝杯熱的', '落葉好多'] },
  winter:    { name: '冬', wear: ['beanie', 'scarfR'], cup: 'cocoa', sip: '好暖～', lines: ['好冷…熱可可來一杯', '寒流來了多穿點'] },
};

const DAY = 864e5;
let ymdFmt = null, lunarFmt = null;
// 台灣時間的 YYYY-MM-DD
export function taipeiDay(date) {
  ymdFmt = ymdFmt || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' });
  return ymdFmt.format(date);
}
const dayNo = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const guessed = {};
// 表外年份：用 Intl 找這一年的正月初一、五月初五、七月初七、八月十五（閏月不算）
function guessLunar(year) {
  if (guessed[year]) return guessed[year];
  const out = {}, want = { cny: [1, 1], dragon: [5, 5], qixi: [7, 7], moon: [8, 15] };
  try {
    lunarFmt = lunarFmt || new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Taipei' });
    for (let n = dayNo(`${year}-01-15`); n < dayNo(`${year}-10-20`); n++) {
      const p = Object.fromEntries(lunarFmt.formatToParts(new Date(n * DAY + 12 * 3600e3)).map((x) => [x.type, x.value]));
      if (/\D/.test(p.month)) continue;
      for (const [k, [m, d]] of Object.entries(want)) if (!out[k] && +p.month === m && +p.day === d) out[k] = new Date(n * DAY).toISOString().slice(5, 10);
    }
  } catch { /* 沒有農曆：只剩國曆節日與季節 */ }
  return (guessed[year] = out);
}

// 回傳 { key, why }：key 是 THEMES 的鍵，why 是人看的原因（測試、預覽用）
export function themeFor(date = new Date()) {
  const today = taipeiDay(date), y = +today.slice(0, 4), m = +today.slice(5, 7), md = m * 100 + +today.slice(8, 10), n = dayNo(today);
  const L = LUNAR[y] || guessLunar(y);
  const off = (k) => (L[k] ? n - dayNo(`${y}-${L[k]}`) : NaN);   // 0＝當天，負＝之前
  if (md === 1231 || md === 101) return { key: 'newyear', why: '國曆跨年' };
  const cny = off('cny');
  if (cny >= -1 && cny <= 4) return { key: 'cny', why: cny === -1 ? '農曆除夕' : `正月初${'一二三四五'[cny]}` };
  if (cny === 13 || cny === 14) return { key: 'lantern', why: cny === 14 ? '正月十五（元宵）' : '正月十四' };
  if (md === 214) return { key: 'valentine', why: '西洋情人節' };
  const dr = off('dragon');
  if (dr >= -2 && dr <= 0) return { key: 'dragon', why: `五月初${'三四五'[dr + 2]}` };
  if (off('qixi') === 0) return { key: 'valentine', why: '農曆七夕' };
  const mo = off('moon');
  if (mo >= -2 && mo <= 0) return { key: 'moon', why: `八月${['十三', '十四', '十五'][mo + 2]}` };
  if (md >= 1025 && md <= 1031) return { key: 'halloween', why: '萬聖節前一週' };
  if (md >= 1218 && md <= 1225) return { key: 'xmas', why: '聖誕節前一週' };
  const key = m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
  return { key, why: '沒有節慶，用季節' };
}
