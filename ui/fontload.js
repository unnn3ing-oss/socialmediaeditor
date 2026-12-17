// 延後載入字型樣式表（只在發布包用，見 build-dist.js 的 deferFonts）。
// <head> 裡的 <link rel="stylesheet" href="https://fonts.googleapis.com/…"> 是擋 script 執行、也擋首次繪製的資源，
// 慢網路下第一個 API 請求要多等它約 0.5 秒。改由這支 defer 腳本動態插入：動態插入的樣式表不擋 script，
// 字型網址放在 <script data-href> 上（不用行內腳本，CSP 不必放寬）。字型靠 display=swap，載入後換字。
(function () {
  var s = document.currentScript, href = s && s.getAttribute('data-href');
  if (!href) return;
  var l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  document.head.appendChild(l);
})();
