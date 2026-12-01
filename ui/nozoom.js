// iPhone／iPad：點輸入框（或程式自動聚焦）時，字小於 16px 會把整個畫面放大。只在 iOS 加 maximum-scale=1 擋掉自動放大
//   iOS 10 起仍可兩指縮放（無障礙不受影響）；Android 不加（Android 會連手動縮放一起擋）
(function () {
  try {
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const m = ios && document.querySelector('meta[name="viewport"]');
    if (m && !/maximum-scale/.test(m.content)) m.content += ', maximum-scale=1';
  } catch { /* 不影響頁面 */ }
})();
