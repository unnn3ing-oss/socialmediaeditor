// 預留 RD：把值班粉專今天欄的時段先填「/文字/」佔位（POST /rundown/reserve；規則在 docs/rundown-gs/rdreserve.js）
import { $, errText, say } from './util.js';
import { dateStr } from './time.js';

const LABEL = { news: '主粉', ent: '娛樂粉', shaokang: '少康粉', intl: '國際＋粉' };
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// 起＝下一個整點／半點（超過訖就退到下一個 5 分格），訖＝早班 16:25、晚班 23:55
export function reserveDefaults(ms, shiftKey) {
  const d = new Date(ms), now = d.getHours() * 60 + d.getMinutes();
  const to = /-am$/.test(String(shiftKey || '')) ? 16 * 60 + 25 : 23 * 60 + 55;
  let from = Math.ceil(now / 30) * 30;
  if (from > to) from = Math.min(Math.ceil(now / 5) * 5, to);
  return { from: hhmm(from), to: hhmm(to) };
}

function lineOf(x) {
  const label = LABEL[x.page] || x.page;
  if (!x.ok) return `${label}：失敗（${x.error || '未知原因'}）`;
  const extra = [x.moved && `${x.moved} 則稿子往下移`, x.exists && `${x.exists} 格原本就有`, x.full && `${x.full} 格沒有空位`, x.blocked && `${x.blocked} 格因右欄已有稿子沒填`].filter(Boolean);
  return `${label}：填了 ${x.filled} 格${extra.length ? `（${extra.join('、')}）` : ''}`;
}

// sections()：值班粉專的 RD 區段（去重）；shiftKey()：值班班段
export function createReserve({ tb, sections, shiftKey }) {
  const dlg = $('rsvDlg');
  let busy = false;
  $('rsvBtn').addEventListener('click', () => {
    if (dlg.open) return;
    const list = sections(), { from, to } = reserveDefaults(Date.now(), shiftKey());
    $('rsvPages').textContent = list.length ? list.map((p) => LABEL[p] || p).join('、') : '值班粉專沒有設定 RD 區段（先選值班粉專）';
    $('rsvFrom').value = from; $('rsvTo').value = to;
    $('rsvOk').disabled = busy || !list.length;
    say('rsvMsg', '', false);
    dlg.showModal();
  });
  $('rsvCancel').addEventListener('click', () => dlg.close());
  $('rsvOk').addEventListener('click', async () => {
    const pages = sections(), from = $('rsvFrom').value, to = $('rsvTo').value;
    if (!pages.length) return;
    if (!from || !to || from > to || Number(from.slice(3)) % 5 || Number(to.slice(3)) % 5) return say('rsvMsg', '時間要以 5 分為單位，而且開始不能晚於結束。', true);
    busy = true; $('rsvOk').disabled = true;
    say('rsvMsg', '寫入中…', false);
    try {
      const d = await tb.api.call('/rundown/reserve', { method: 'POST', body: { date: dateStr(Date.now()), pages, from, to } });
      const rs = (d && d.results) || [];
      say('rsvMsg', rs.length ? rs.map(lineOf).join('\n') : '沒有收到結果，請到 RD 確認。', !rs.length || rs.some((x) => !x.ok));
      document.dispatchEvent(new CustomEvent('fbpost:rd-written'));
    } catch (e) { say('rsvMsg', '預留失敗：' + errText(e), true); }
    busy = false; $('rsvOk').disabled = false;
  });
}
