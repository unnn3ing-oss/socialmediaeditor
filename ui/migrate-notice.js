// 舊站（GitHub Pages）搬家提醒：進舊站時跳出置中彈窗，請切到新站，並說明外掛要更新到最新版。
//   只在舊站（*.github.io）、最上層頁面顯示；新站、本機、側邊欄／iframe 內都不跳。
//   重新整理、從外面（書籤、網址）進來都會再跳；站內點連結換頁、上一頁下一頁不跳，避免每換一頁就被擋。
//   可關閉（✕、「先繼續使用舊站」、Esc、點背景），不記住。舊站要撐到最後一篇排程貼文送完，所以不強制。
//   純函式 shouldShow、newUrlFor 供 Node 單元測試（module.exports）。
(function () {
  var NEW_ORIGIN = 'https://toolbox-site.19jpz-3.workers.dev';
  var OLD_BASE = '/socialmediaeditor';

  function shouldShow(c) {
    if (!c || !/\.github\.io$/i.test(c.hostname || '')) return false;
    if (!c.top) return false;
    if (c.navType === 'back_forward') return false;
    if (c.navType === 'navigate' && c.referrerOrigin && c.referrerOrigin === c.origin) return false;   // 站內換頁
    return true;
  }
  // 舊站網址換成新站同一頁（/socialmediaeditor/tools/fbpost/ → /tools/fbpost/）；只保留路徑，不帶查詢與 hash
  function newUrlFor(pathname) {
    var p = String(pathname || '/');
    if (p === OLD_BASE) p = '/';
    else if (p.indexOf(OLD_BASE + '/') === 0) p = p.slice(OLD_BASE.length);
    if (p.charAt(0) !== '/') p = '/' + p;
    return NEW_ORIGIN + p;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { shouldShow: shouldShow, newUrlFor: newUrlFor }; return; }
  if (typeof document === 'undefined') return;

  var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  var ref = ''; try { ref = document.referrer ? new URL(document.referrer).origin : ''; } catch (e) { /* 無效 referrer 當作外部進入 */ }
  if (!shouldShow({ hostname: location.hostname, top: window.top === window, navType: nav ? nav.type : 'navigate', referrerOrigin: ref, origin: location.origin })) return;

  var CSS = [
    'dialog.mvn{border:0;padding:0;background:var(--surface,#fff);color:var(--text,#182230);border-radius:var(--radius-dialog,20px);box-shadow:0 24px 64px rgba(16,24,40,.28);inline-size:min(560px,calc(100vw - 32px));max-block-size:calc(100dvh - 32px);overflow:auto;margin:auto;font-family:var(--font,system-ui,sans-serif);font-size:14px;line-height:1.6}',
    'dialog.mvn::backdrop{background:rgba(16,24,40,.55)}',
    '.mvn *{box-sizing:border-box}',
    '.mvn-body{padding:24px;display:flex;flex-direction:column;gap:16px}',
    '.mvn-top{display:flex;gap:12px;align-items:flex-start}',
    '.mvn-ico{flex:none;inline-size:44px;block-size:44px;border-radius:12px;background:var(--accent-soft,#eaf1ff);color:var(--accent,#155eef);display:grid;place-items:center}',
    '.mvn-ico svg{inline-size:24px;block-size:24px}',
    '.mvn h2{margin:0;font-size:18px;line-height:1.4}',
    '.mvn h3{margin:0;font-size:15px}',
    '.mvn p{margin:4px 0 0;color:var(--muted,#526175)}',
    '.mvn-x{margin-inline-start:auto;flex:none;inline-size:36px;block-size:36px;border:0;border-radius:12px;background:transparent;color:var(--muted,#526175);cursor:pointer;display:grid;place-items:center;padding:0}',
    '.mvn-x:hover{background:var(--fill,#eef2f6);color:var(--text,#182230)}',
    '.mvn-x svg{inline-size:16px;block-size:16px}',
    '.mvn-url{display:flex;gap:8px;align-items:center;padding:8px 12px;border:1px solid var(--line,#dce2ea);border-radius:12px;background:var(--stage,#f5f7fa);font-size:13px;color:var(--muted,#526175);word-break:break-all}',
    '.mvn-url b{color:var(--text,#182230);font-weight:600}',
    '.mvn-act{display:flex;flex-wrap:wrap;gap:8px}',
    '.mvn-btn{display:inline-flex;align-items:center;justify-content:center;block-size:44px;padding:0 16px;border-radius:12px;border:1px solid var(--line-strong,#7d8da3);background:var(--surface,#fff);color:var(--btn-text,#182230);font:500 15px/1 var(--font,system-ui,sans-serif);cursor:pointer;text-decoration:none}',
    '.mvn-btn.pri{background:var(--accent,#155eef);border-color:var(--accent,#155eef);color:#fff}',
    '.mvn-btn.pri:hover{background:var(--accent-strong,#004eeb)}',
    '.mvn-btn:not(.pri):hover{border-color:var(--accent,#155eef);color:var(--accent,#155eef)}',
    '.mvn-btn:focus-visible,.mvn-x:focus-visible{outline:2px solid var(--accent,#155eef);outline-offset:2px}',
    '.mvn hr{border:0;border-block-start:1px solid var(--line,#dce2ea);margin:0}',
    '.mvn-ext{display:grid;grid-template-columns:200px 1fr;gap:16px;align-items:center}',
    '.mvn-sp{position:relative;inline-size:200px;block-size:216px;border:1px solid var(--line-strong,#7d8da3);border-radius:14px;background:var(--surface,#fff);overflow:hidden;font-size:12px}',
    '.mvn-tabs{display:flex;border-block-end:1px solid var(--line,#dce2ea);background:var(--stage,#f5f7fa)}',
    '.mvn-tabs span{flex:1;text-align:center;padding:8px 0;color:var(--muted,#526175);white-space:nowrap}',
    '.mvn-tabs span.t3{animation:mvn-tab 12s infinite}',
    '@keyframes mvn-tab{0%,10%{color:var(--muted,#526175);box-shadow:none;background:transparent}14%,100%{color:var(--accent,#155eef);font-weight:700;box-shadow:inset 0 -2px 0 var(--accent,#155eef);background:var(--surface,#fff)}}',
    '.mvn-main{padding:12px;display:flex;flex-direction:column;gap:8px}',
    '.mvn-line{block-size:8px;border-radius:4px;background:var(--fill,#eef2f6);inline-size:70%}',
    '.mvn-stat{padding:8px;border-radius:12px;border:1px solid var(--warn-line,#fedf89);background:var(--warn-bg,#fffaeb);color:var(--warn-text,#93370d);animation:mvn-stat 12s infinite}',
    '.mvn-stat::after{content:"有新版本";animation:mvn-stxt 12s infinite}',
    '@keyframes mvn-stat{0%,60%{background:var(--warn-bg,#fffaeb);color:var(--warn-text,#93370d);border-color:var(--warn-line,#fedf89)}80%,100%{background:var(--ok-bg,#ecfdf3);color:var(--ok-text,#067647);border-color:var(--ok-line,#abefc6)}}',
    '@keyframes mvn-stxt{0%,44%{content:"有新版本"}45%,78%{content:"更新中…"}79%,100%{content:"更新完成，重新載入擴充功能…"}}',
    '.mvn-upd{block-size:32px;border-radius:12px;background:var(--accent,#155eef);color:#fff;display:grid;place-items:center;font-weight:600;animation:mvn-upd 12s infinite}',
    '@keyframes mvn-upd{0%,38%{transform:none;filter:none}41%{transform:scale(.96);filter:brightness(.9)}44%,100%{transform:none;filter:none}}',
    '.mvn-prog{block-size:6px;border-radius:3px;background:var(--fill,#eef2f6);overflow:hidden}',
    '.mvn-prog i{display:block;block-size:100%;background:var(--accent,#155eef);inline-size:0;animation:mvn-prog 12s infinite}',
    '@keyframes mvn-prog{0%,45%{inline-size:0}78%,100%{inline-size:100%}}',
    '.mvn-cur{position:absolute;inset:0 auto auto 0;inline-size:20px;block-size:20px;animation:mvn-cur 12s infinite;z-index:2;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}',
    '@keyframes mvn-cur{0%{transform:translate(150px,170px);opacity:0}6%{opacity:1}12%,18%{transform:translate(150px,14px)}32%,46%{transform:translate(100px,138px)}92%{opacity:1}100%{transform:translate(100px,138px);opacity:0}}',
    '.mvn-ok{position:absolute;inset:auto 10px 10px auto;inline-size:28px;block-size:28px;border-radius:50%;background:var(--ok-text,#067647);color:#fff;display:grid;place-items:center;transform:scale(0);animation:mvn-ok 12s infinite}',
    '.mvn-ok svg{inline-size:16px;block-size:16px}',
    '@keyframes mvn-ok{0%,80%{transform:scale(0)}86%,96%{transform:scale(1)}100%{transform:scale(0)}}',
    '.mvn-steps{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px;counter-reset:s}',
    '.mvn-steps li{counter-increment:s;display:flex;gap:8px;align-items:flex-start;padding:8px 12px;border-radius:12px;border:1px solid transparent;font-size:13px;color:var(--muted,#526175)}',
    '.mvn-steps li::before{content:counter(s);flex:none;inline-size:20px;block-size:20px;border-radius:50%;background:var(--fill,#eef2f6);display:grid;place-items:center;font-size:12px;font-weight:700}',
    '.mvn-steps li:nth-child(1){animation:mvn-s1 12s infinite}.mvn-steps li:nth-child(2){animation:mvn-s2 12s infinite}.mvn-steps li:nth-child(3){animation:mvn-s3 12s infinite}',
    '@keyframes mvn-s1{0%,26%{background:var(--accent-soft,#eaf1ff);color:var(--text,#182230);border-color:var(--accent,#155eef)}27%,100%{background:transparent;color:var(--muted,#526175);border-color:transparent}}',
    '@keyframes mvn-s2{0%,26%{background:transparent;color:var(--muted,#526175);border-color:transparent}27%,50%{background:var(--accent-soft,#eaf1ff);color:var(--text,#182230);border-color:var(--accent,#155eef)}51%,100%{background:transparent;color:var(--muted,#526175);border-color:transparent}}',
    '@keyframes mvn-s3{0%,50%{background:transparent;color:var(--muted,#526175);border-color:transparent}51%,100%{background:var(--accent-soft,#eaf1ff);color:var(--text,#182230);border-color:var(--accent,#155eef)}}',
    '.mvn code{background:var(--fill,#eef2f6);padding:1px 6px;border-radius:6px;font-size:12px}',
    '.mvn-tip{padding:8px 12px;border-radius:12px;border:1px solid var(--warn-line,#fedf89);background:var(--warn-bg,#fffaeb);color:var(--warn-text,#93370d);font-size:13px}',
    '.mvn-tip p{margin:0;color:inherit}',
    '@media (max-width:520px){.mvn-body{padding:16px}.mvn-ext{grid-template-columns:1fr;justify-items:center}.mvn-steps{align-self:stretch}.mvn-btn{flex:1 1 100%}}',
    '@media (prefers-reduced-motion:reduce){.mvn-cur,.mvn-ok,.mvn-prog i,.mvn-upd,.mvn-stat,.mvn-tabs span.t3,.mvn-steps li{animation:none!important}.mvn-stat::after{content:"有新版本";animation:none!important}.mvn-prog i{inline-size:35%}.mvn-steps li{color:var(--text,#182230)}}'
  ].join('\n');

  var HTML = '<div class="mvn-body">' +
    '<div class="mvn-top"><span class="mvn-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>' +
    '<div><h2 id="mvnT">請切換到新站</h2><p id="mvnD">小編工具箱已搬到新網址。舊站只保留到排程貼文送完為止，之後會關閉，請改用新站。</p></div>' +
    '<button type="button" class="mvn-x" aria-label="先繼續使用舊站" data-mvn-close><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg></button></div>' +
    '<div class="mvn-url"><span>新網址</span><b>toolbox-site.19jpz-3.workers.dev</b></div>' +
    '<div class="mvn-act"><a class="mvn-btn pri" data-mvn-go href="' + NEW_ORIGIN + '/">前往新站</a><button type="button" class="mvn-btn" data-mvn-close>先繼續使用舊站</button></div>' +
    '<hr><div><h3>有裝 Chrome 外掛的人，請先把外掛更新到最新版</h3><p>新站要搭配最新版外掛。照下面三步做一次就好（動畫會循環播放）。</p></div>' +
    '<div class="mvn-ext"><div class="mvn-sp" aria-hidden="true">' +
    '<div class="mvn-tabs"><span>發文</span><span>YT 下載</span><span class="t3">狀態與更新</span></div>' +
    '<div class="mvn-main"><div class="mvn-stat"></div><div class="mvn-line"></div><div class="mvn-upd">更新到最新版</div><div class="mvn-prog"><i></i></div></div>' +
    '<svg class="mvn-cur" viewBox="0 0 20 20"><path d="M3 2l12 7-5 1.5L7.5 16z" fill="#fff" stroke="#182230" stroke-width="1.4" stroke-linejoin="round"/></svg>' +
    '<span class="mvn-ok"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3L13 4.5"/></svg></span></div>' +
    '<ol class="mvn-steps">' +
    '<li><span>點開瀏覽器右上角的外掛圖示，打開側邊欄，切到「<b>狀態與更新</b>」分頁。</span></li>' +
    '<li><span>按「<b>更新到最新版</b>」。第一次會請你選外掛資料夾（通常在「文件」的 <code>toolbox-ext</code>），Chrome 問要不要允許編輯檔案時按允許。</span></li>' +
    '<li><span>等進度跑完，外掛會自動重新載入。</span></li></ol></div>' +
    '<div class="mvn-tip" role="note"><p><b>提醒：</b>外掛更新後若被停用，到 <code>chrome://extensions</code> 重新啟用並同意新網站權限。新站要用員工編號與密碼重新登入一次。</p></div>' +
    '</div>';

  function open() {
    var style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    var d = document.createElement('dialog'); d.className = 'mvn'; d.setAttribute('aria-labelledby', 'mvnT'); d.setAttribute('aria-describedby', 'mvnD');
    d.innerHTML = HTML;
    d.querySelector('[data-mvn-go]').href = newUrlFor(location.pathname);
    document.body.appendChild(d);
    var close = function () { if (d.open) d.close(); };
    d.addEventListener('click', function (e) { if (e.target === d || (e.target.closest && e.target.closest('[data-mvn-close]'))) close(); });
    d.addEventListener('close', function () { d.remove(); style.remove(); });
    if (typeof d.showModal === 'function') { d.showModal(); d.querySelector('[data-mvn-go]').focus(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open); else open();
})();
