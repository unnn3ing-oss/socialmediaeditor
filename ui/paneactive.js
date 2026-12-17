// 這個工具現在有沒有在畫面上（給輪詢用）。
// 外殼（shell/panes.js）切走工具時只是把外層 .pane 設成 hidden，iframe 內的 document.hidden／visibilityState
// 仍然是「可見」，所以輪詢要另外看窗格，否則開過的工具會一直在背景打 API。
// 不在外殼裡（直接開工具頁、外掛側邊欄、跨網域嵌入）＝只看分頁可見性。

export const PANE_EVENT = 'tbx:pane';   // 外殼切換窗格後送進 iframe，通知「顯示／隱藏狀態變了」

export function inShownPane(win = window) {
  try {
    const pane = win.frameElement && win.frameElement.closest('.pane');
    return !(pane && pane.hidden);
  } catch { return true; }   // 跨網域讀不到 frameElement 的外層：當作可見
}

export function isShown(win = window) {
  return win.document.visibilityState === 'visible' && inShownPane(win);
}

// 分頁可見性或窗格顯示狀態改變時呼叫 fn（呼叫端自己再用 isShown() 判斷是要補抓還是停止）
export function onShownChange(fn, win = window) {
  win.document.addEventListener('visibilitychange', fn);
  win.addEventListener(PANE_EVENT, fn);
}
