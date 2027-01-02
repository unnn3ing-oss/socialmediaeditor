// 送出紀錄裡還沒發出的 IG 排程：改時間、取消。回一整列（放在該 IG 列下面，窄螢幕不用左右捲就按得到）
import { createDateTime, toLocalInput } from '../../ui/datetime.js';
import { confirmBox, errText, toast, fmt } from './util.js';
import { IG_MIN_LEAD, IG_MAX_LEAD, igRangeText } from './ig.js';

const button = (cls, text) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn btn-sm ' + cls; b.textContent = text;
  return b;
};

export function igSchedControls({ tb, job, name, onDone }) {
  const buttons = document.createElement('span'); buttons.className = 'log-acts';
  const bEdit = button('btn-secondary', '改時間'), bCancel = button('btn-secondary', '取消排程');
  bEdit.setAttribute('aria-expanded', 'false');
  const when = document.createElement('span'); when.className = 'log-when'; when.textContent = fmt(job.at * 1000) + ' 發布';
  buttons.append(when, bEdit, bCancel);

  const row = document.createElement('tr'); row.className = 'log-edit';
  const cell = document.createElement('td'); cell.colSpan = 4;
  const editor = document.createElement('div'); editor.hidden = true;
  const line = document.createElement('div'); line.className = 'log-edit-row'; line.setAttribute('role', 'group'); line.setAttribute('aria-label', name + '改排程時間');
  const dt = createDateTime({ label: name + '新的排程', className: 'pg-dt' });
  const ok = button('btn-primary', '確認改時間');
  const hint = document.createElement('p'); hint.className = 'hint'; hint.setAttribute('role', 'status'); hint.textContent = igRangeText;
  line.append(dt.el, ok); editor.append(line, hint); cell.append(buttons, editor); row.append(cell);

  bEdit.addEventListener('click', () => {
    editor.hidden = !editor.hidden;
    bEdit.setAttribute('aria-expanded', String(!editor.hidden));
    if (!editor.hidden) dt.value = toLocalInput(job.at * 1000);
  });

  async function send(path, body, done) {
    bEdit.disabled = bCancel.disabled = ok.disabled = true;
    try {
      const r = await tb.api.call(path, { method: 'POST', body: { ref: job.uploadId, page: job.igPage, ...body } });
      if (!r?.jobs?.[0]) throw new Error('沒有收到結果，請按「刷新」確認。');
      toast(done, null, 6000);
      onDone(r.jobs[0]);
    } catch (e) {
      const text = '沒有成功：' + errText(e);
      hint.textContent = text; toast(text, null, 6000);
      bEdit.disabled = bCancel.disabled = ok.disabled = false;
    }
  }
  ok.addEventListener('click', () => {
    const ms = dt.value ? Date.parse(dt.value) : NaN;
    if (!Number.isFinite(ms)) { hint.textContent = '請填新的日期和時間'; return; }
    const at = Math.floor(ms / 1000), now = Math.floor(Date.now() / 1000);
    if (at < now + IG_MIN_LEAD || at > now + IG_MAX_LEAD) { hint.textContent = igRangeText; return; }
    ok.textContent = '改時間中';
    send('/fb/ig/reschedule', { at }, `已改到 ${fmt(at * 1000)}。RD 上的舊時間請手動調整。`).finally(() => { ok.textContent = '確認改時間'; });
  });
  dt.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
  bCancel.addEventListener('click', async () => {
    if (!await confirmBox('取消 Instagram 排程？', `${name} 原訂 ${fmt(job.at * 1000)} 發布，取消後不會發出；其他社群不受影響。要再發得重新上傳影片。`, '取消排程', { danger: true })) return;
    send('/fb/ig/unschedule', {}, '已取消 Instagram 排程。RD 上的紀錄請手動調整。');
  });
  return row;
}
