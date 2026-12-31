import { buildGrid } from '../fbpost/rdgrid.js';

const $ = id => document.getElementById(id);
export function button(parent, label, action, active) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mini';
  b.textContent = label;
  b.onclick = action;
  if (active !== undefined) b.setAttribute('aria-pressed', String(active));
  parent.append(b);
  return b;
}

function fold(value) {
  $('board').classList.toggle('folded', value);
  $('fold').setAttribute('aria-expanded', String(!value));
  $('fold').textContent = (value ? '›' : '‹') + ' RD 狀態';
}
fold(matchMedia('(max-width:820px)').matches);
$('fold').onclick = () => fold(!$('board').classList.contains('folded'));

// 只用 RD 原始資料統計，另疊上未送出的計畫。
let lastKey, lastData;
export function renderBoard({ page, days, date, times, open, setStart, shift, reload, disabled }) {
  const data = days.get(date);
  const key = JSON.stringify([page?.id, date, disabled, Math.floor(Date.now()/60000),
    [...times].map(([it,t]) => [it.aid,t.at])]);
  if (lastKey === key && lastData === data) return;
  const head = $('rdHead'), slots = $('slots');
  const scroll = lastData === data ? slots.scrollTop : null;
  lastKey = key;
  lastData = data;
  head.replaceChildren();
  slots.replaceChildren();
  if (!page) return;
  const name = document.createElement('b');
  name.textContent = page.short + ' ・ ' + date;
  head.append(name);
  if (!page.rd) { head.append(document.createElement('br'), '未設定 RD 區段'); return; }
  const meta = document.createElement('div');
  meta.className = 'hint';
  head.append(meta);
  const nav = document.createElement('div');
  nav.className = 'stats';
  head.append(nav);
  for (const [label, step] of [['前一天',-1],['重讀',0],['後一天',1]]) {
    button(nav, label, step ? () => shift(step) : reload).disabled = disabled;
  }
  if (!data) { meta.textContent = disabled ? '讀取中…' : 'RD 未讀取，無法確認空檔'; return; }
  const grid = buildGrid(data.rows, { date, range: {
    from: data.range?.from || page.cfg.open, to: data.range?.to || page.cfg.close,
  } });
  const stats = document.createElement('div');
  stats.className = 'stats';
  for (const [label, value] of [['已排', grid.total], ['未排程', grid.gapsAhead], ['最近空檔', grid.nextGap || '—']]) {
    const cell = document.createElement('div'), number = document.createElement('b');
    number.textContent = value;
    cell.append(label, number);
    stats.append(cell);
  }
  meta.append(stats, '讀取於 ' + data.read + ' ・ 藍色預排尚未寫入');
  const drafts = new Map([...times].map(([it,t]) => [t.at,it]));
  let first;
  for (const h of grid.hours) {
    const title = document.createElement('b');
    title.textContent = String(h.h).padStart(2,'0') + ':00　已排 ' + h.count + ' 則';
    slots.append(title);
    for (const s of h.slots) {
      const at = Date.parse(date + 'T' + s.m), it = drafts.get(at);
      if (!s.inRange && !s.filled && !it) continue;
      const old = s.items.filter(x=>x.filled).map(x=>x.text).join('、');
      const text = it ? (old ? '衝突 ' + old + ' ／ ' : '預排 ') + it.title : old ? '已排 ' + old : s.past ? '已過' : '空檔';
      const b = button(slots, s.m + '　' + text, () => it ? open(it) : setStart(at));
      b.title = text;
      b.disabled = disabled || (!it && (s.filled || at < Date.now()+10*60000 || s.m < page.cfg.open || s.m > page.cfg.close));
      b.classList.add(it ? old ? 'conflict' : 'draft' : old ? 'taken' : 'empty');
      if (!s.past && !first) first = b;
    }
  }
  slots.scrollTop = scroll ?? (first ? first.offsetTop - slots.offsetTop - 36 : 0);
}
