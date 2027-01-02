// 留言狀態自動更新：列表上「還在等」的列定時問後端（只問計時器、不打臉書）
//   剛開始每 5 秒看一次，約 3 分鐘後改 60 秒（例如第 2、3 則設了很久以後、或一直失敗重試的）
export const TICK_MS = 5000, FAST_TIMES = 36, SLOW_MS = 60000, MAX_IDS = 25;
export const RETRY_TIMES = 12;   // 重新留言後最多約 1 分鐘維持「重新留言中」（後面還有延後的留言時）

// 要不要追：等待中／留言中，或剛按了重新留言
export const waiting = (it) => {
  const c = it && it.comment, s = typeof c === 'string' ? c : c && c.status;
  return !!it && (!!it.retrying || s === 'pending' || s === 'posting');
};

// items()：目前畫面上的列（看不到回 []）；paint(it)：it.comment 變了，更新那一列
export function createCommentWatch({ api, items, paint, now = () => Date.now(), timer = setInterval }) {
  const asked = new Map();   // 貼文 id → { n: 問過幾次, at: 上次時間 }
  let busy = false;
  async function tick() {
    if (busy) return;
    const t = now();
    const due = items().filter(waiting).filter((it) => {
      const a = asked.get(it.id);
      return !a || a.n < FAST_TIMES || t - a.at >= SLOW_MS;
    }).slice(0, MAX_IDS);
    if (!due.length) return;
    busy = true;
    try {
      const d = await api.call('/fb/comment/states?ids=' + due.map((it) => encodeURIComponent(it.id)).join(','));
      for (const it of due) {
        const next = d && d.states && d.states[it.id];
        if (next === undefined) continue;
        if (it.retrying) {
          // 重新留言：有結果前保留原本的失敗資訊（要靠 seq 判斷重試的是第幾則）
          const done = !waiting({ comment: next }) || !!next.alert
            || (next.first && it.comment && it.comment.seq === 1)
            || ((asked.get(it.id) || {}).n || 0) >= RETRY_TIMES;
          if (!done) continue;
          it.retrying = false; it.comment = next; paint(it);
          continue;
        }
        const changed = JSON.stringify(next) !== JSON.stringify(it.comment);
        it.comment = next;
        if (changed) paint(it);
      }
    } catch { /* 讀不到（含舊後端沒有這個路徑）：下次再問 */ }
    finally {
      for (const it of due) asked.set(it.id, { n: ((asked.get(it.id) || {}).n || 0) + 1, at: t });
      busy = false;
    }
  }
  timer(tick, TICK_MS);
  // reset(id)：按了重新留言，重新從每 5 秒追起
  return { tick, reset: (id) => asked.delete(id) };
}
