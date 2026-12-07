// Self-contained for chrome.scripting.executeScript.
// 第一步：確認 Super8 停在指定組織的群發列表。組織不對就用右上角組織選單切換，路徑不對就點左側「群發訊息」。
// 回傳 { ready:true }、{ ready:false, retry:true }（換頁中，背景稍後再跑一次）或 { ready:false, message }。
export async function _openTemplateList({ org, orgName }) {
  const base = '/broadcast/' + org;
  const origin = 'https://console.no8.io';
  const path = () => location.pathname.replace(/\/$/, '');
  const text = (el) => (el?.textContent || '').trim().replace(/\s+/g, ' ');
  const visible = (el) => !!el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest('[hidden], [inert]') && getComputedStyle(el).visibility === 'visible';
  const find = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const login = () => location.origin !== origin || /\/login(?:\/|$)/.test(path());
  async function wait(check, limit) {
    const deadline = Date.now() + limit;
    do {
      if (login()) return null;
      const value = check();
      if (value) return value;
      await sleep(150);
    } while (Date.now() < deadline);
    return null;
  }
  const fail = (message) => ({ ready: false, message });
  const blocked = (el) => /發[送布佈]|排程|刪除|新增|publish|schedule|\bsend\b|delete/i.test([text(el), el.getAttribute('aria-label'), el.title].join(' '));
  const press = (el) => {
    if (!visible(el) || el.matches(':disabled,[aria-disabled=true]') || blocked(el)) return false;
    el.click();
    return true;
  };
  const menuWords = /新增組織|組織基本資訊|組織成員管理/;
  const outsideMain = (el) => !el.closest('main');
  const banner = () => find(document, 'header,[role=banner]')[0] || null;
  // 右上角目前組織：組織選單箭頭（img[alt=chevron]）前面的文字
  const orgTrigger = () => {
    const head = banner();
    const chevron = head && find(head, 'img[alt="chevron"]')[0];
    if (!chevron) return null;
    for (let box = chevron.parentElement, depth = 0; box && depth < 3 && box !== head.parentElement; box = box.parentElement, depth++) {
      if (menuWords.test(text(box))) break;
      const label = find(box, 'span,p,div,button,a').find((el) => !el.children.length
        && (el.compareDocumentPosition(chevron) & Node.DOCUMENT_POSITION_FOLLOWING)
        && text(el).length >= 2 && text(el).length <= 40 && text(el) !== 'Copilot');
      if (label) return label;
    }
    return null;
  };
  const menuOpen = () => find(document, 'span,div,li,button,a,p').some((el) => !el.children.length && outsideMain(el) && menuWords.test(text(el)) && text(el).length <= 8);
  const orgOption = (trigger) => {
    const items = find(document, 'span,div,li,button,a,p,[role=menuitem],[role=option]').filter((el) => outsideMain(el)
      && (!el.children.length || el.matches('[role=menuitem],[role=option]')) && text(el) === orgName
      && el !== trigger && !el.contains(trigger) && !trigger?.contains(el));
    const inMenu = (el) => {
      if (el.closest('[role=menu],[role=listbox],.MuiPopover-root,.MuiMenu-root')) return true;
      for (let box = el.parentElement, depth = 0; box && box !== document.body && depth < 7; box = box.parentElement, depth++) {
        if (menuWords.test(text(box))) return true;
        if (box.contains(trigger)) return false;
      }
      return false;
    };
    const found = items.filter(inMenu);
    if (found.length !== 1) return null;
    const clickable = found[0].closest('button,[role=menuitem],[role=option],a');
    return clickable && text(clickable) === orgName ? clickable : found[0];
  };
  const navButton = () => find(document, '.MuiListItem-button,[role=button],button,a').find((el) => outsideMain(el)
    && !el.closest('header,[role=banner]') && text(el) === '群發訊息') || null;
  const listRow = () => path() === base && find(document, '.linglong-actions-button').length > 0;

  if (login()) return fail('請先登入 Super8，再回 LINE 推播重新建立草稿。');
  if (!await wait(() => orgTrigger() || navButton() || listRow(), 20000)) {
    return login() ? fail('請先登入 Super8，再回 LINE 推播重新建立草稿。') : fail('Super8 介面載入逾時，請確認已登入後再試。');
  }
  await sleep(500);   // 讓 Super8 載入後的自動導頁先跑完
  for (let pass = 0; pass < 4; pass++) {
    if (login()) return fail('請先登入 Super8，再回 LINE 推播重新建立草稿。');
    const trigger = orgTrigger();
    const current = text(trigger);
    if (orgName && current && current !== orgName) {
      if (!menuOpen() && !press(trigger)) return fail('找不到 Super8 右上角的組織切換選單。');
      const option = await wait(() => orgOption(trigger), 6000);
      if (!option || !press(option)) return fail(`Super8 組織選單裡找不到「${orgName}」，請確認帳號有這個組織的權限，或請管理員核對組織名稱。`);
      const switched = await wait(() => text(orgTrigger()) === orgName && !menuOpen(), 15000);
      if (!switched) return login() ? fail('請先登入 Super8，再回 LINE 推播重新建立草稿。') : { ready: false, retry: true };
      await sleep(500);
      continue;
    }
    if (path() !== base) {
      if (!orgName && current) return fail(`Super8 目前停在「${current}」，沒有自動切換組織。請管理員在「LINE 推播設定」填寫組織名稱，或先在 Super8 手動切換。`);
      const nav = navButton();
      if (nav && press(nav) && await wait(() => path() === base, 12000)) { await sleep(400); continue; }
      if (path() === base) continue;
      location.assign(origin + base);
      return { ready: false, retry: true };
    }
    const all = find(document, '[role=tab]').find((el) => text(el) === '全部');
    if (all && all.getAttribute('aria-selected') !== 'true') { all.click(); await sleep(300); }
    if (orgName && current && text(orgTrigger()) !== orgName) continue;
    return { ready: true };
  }
  return fail(`無法把 Super8 停在${orgName ? '「' + orgName + '」的' : '指定的'}群發列表，請手動確認後再試。`);
}

// 第二步：複製最近一則已發送的多則群發，換兩張圖卡和網址，只按「儲存草稿」。
export async function _createDraft({ org, orgName, name, cards }) {
  const base = '/broadcast/' + org;
  const create = base + '/create';
  const origin = 'https://console.no8.io';
  const fail = (message) => ({ saved: false, message });
  const path = () => location.pathname.replace(/\/$/, '');
  const at = (target) => location.origin === origin && path() === target;
  const text = (el) => (el?.textContent || '').trim().replace(/\s+/g, ' ');
  const visible = (el) => !!el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest('[hidden], [inert]') && getComputedStyle(el).visibility === 'visible';
  const find = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
  const one = (items) => items.length === 1 ? items[0] : null;
  const exact = (scope, label) => one(find(scope, 'button,[role=button],[role=menuitem]').filter((el) => text(el) === label));
  const click = (el, target) => {
    if (!at(target) || !visible(el) || el.matches(':disabled,[aria-disabled=true],a,input[type=submit]')
        || (el.form && el.type === 'submit')
        || /發[送布佈]|排程|刪除|publish|schedule|\bsend\b/i.test([text(el), el.getAttribute('aria-label'), el.title].join(' '))) return false;
    el.click();
    return true;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function wait(check, limit = 7500) {
    const deadline = Date.now() + limit;
    do {
      if (location.origin !== origin || /\/login(?:\/|$)/.test(path())) return null;
      const value = check();
      if (value) return value;
      await sleep(150);
    } while (Date.now() < deadline);
    return null;
  }
  const inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const fill = (input, value) => {
    inputValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // 組織選單箭頭前的文字＝目前組織；設定了組織名稱就要一致，避免 Super8 載入後又跳到別的組織
  const orgLabel = () => {
    const head = find(document, 'header,[role=banner]')[0];
    const chevron = head && find(head, 'img[alt="chevron"]')[0];
    for (let box = chevron?.parentElement, depth = 0; box && depth < 3; box = box.parentElement, depth++) {
      const label = find(box, 'span,p,div,button,a').find((el) => !el.children.length
        && (el.compareDocumentPosition(chevron) & Node.DOCUMENT_POSITION_FOLLOWING) && text(el).length >= 2 && text(el).length <= 40 && text(el) !== 'Copilot');
      if (label) return text(label);
    }
    return '';
  };
  const rightOrg = () => !orgName || !orgLabel() || orgLabel() === orgName;
  const latestRow = () => {
    if (!at(base) || !rightOrg()) return null;
    return find(document, '.linglong-actions-button').find((action) => {
      for (let row = action.parentElement, depth = 0; row && depth < 8; row = row.parentElement, depth++) {
        if (row.querySelectorAll('.linglong-actions-button').length !== 1) break;
        if (text(row).includes('已發送') && text(row).includes('多則訊息')) return true;
      }
      return false;
    });
  };
  if (!at(base)) return fail('請先登入 Super8，並確認有權限開啟指定的群發列表。');
  if (!rightOrg()) return fail(`Super8 目前停在「${orgLabel()}」，不是「${orgName}」，草稿尚未建立。`);
  const action = await wait(latestRow);
  if (!click(action, base)) return fail('找不到可複製的已發送多則群發範本。');
  if (!click(await wait(() => exact(document, '複製群發訊息')), base)) return fail('無法確認「複製群發訊息」選項。');
  const titleSelector = 'input[placeholder="請輸入群發訊息名稱"]';
  const cardSelector = 'input[placeholder="編輯圖文訊息"]';
  const composer = await wait(() => at(create) && one(find(document, 'main').filter((el) => el.querySelector(titleSelector))));
  if (!composer) return fail('無法確認已開啟新的群發草稿編輯頁。');
  const title = one(find(composer, titleSelector));
  if (!title || title.readOnly || title.disabled || find(composer, cardSelector).length !== 2 || !exact(composer, '儲存草稿')) {
    return fail('群發範本需有兩張圖文訊息，以及明確的「儲存草稿」按鈕。');
  }
  fill(title, name);

  const urlSelector = 'input[placeholder="輸入 URL"]';
  const modal = () => {
    const candidates = find(document, '[role=dialog],.MuiDialog-container').filter((el) => !el.contains(composer)
      && el.querySelector('input[type=file]') && el.querySelector(urlSelector));
    return one(candidates.filter((el) => !candidates.some((inner) => el !== inner && el.contains(inner))));
  };
  const fix = (value) => new URL(value).href;
  const mediaSources = () => [...composer.querySelectorAll('img[src]')].map((img) => img.src);
  const uploadedImages = [];
  const originalImages = mediaSources();
  for (const [index, card] of cards.entries()) {
    const entries = find(composer, cardSelector);
    if (entries.length !== 2 || modal() || !click(entries[index], create)) return fail('無法開啟正確的圖文編輯器。');
    const dialog = await wait(modal);
    if (!dialog || find(dialog, urlSelector).length !== card.urls.length) return fail('範本的熱區格數不符，草稿尚未儲存。');
    const upload = one([...dialog.querySelectorAll('input[type=file]:not(:disabled)')]);
    const photo = () => one(find(dialog, 'img[alt="Background"]'));
    const before = photo()?.src;
    if (!upload || !before || !at(create)) return fail('找不到範本的背景圖片欄位。');
    const transfer = new DataTransfer();
    // Super8 檔名只收中文、英文、數字（含 - 或 _ 會顯示「上傳失敗，檔名有特殊字元」）
    transfer.items.add(new File([Uint8Array.from(atob(card.image), (c) => c.charCodeAt(0))], 'linepush' + (index + 1) + '.jpg', { type: 'image/jpeg' }));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    const ready = await wait(() => {
      const img = photo();
      return at(create) && img?.src !== before && /^https:\/\//.test(img?.src || '') && img.complete && img.naturalWidth > 0 && img;
    }, 25000);
    if (!ready) return fail('背景圖片上傳未完成，草稿尚未儲存。');
    await sleep(400);
    for (const [i, url] of card.urls.entries()) {
      const fields = find(dialog, urlSelector);
      if (!at(create) || fields.length !== card.urls.length || fields[i].disabled || fields[i].readOnly) {
        return fail('圖文網址欄位已變更，草稿尚未儲存。');
      }
      fill(fields[i], url);
    }
    const read = () => find(dialog, urlSelector).map((field) => field.value);
    await sleep(200);
    if (JSON.stringify(read()) !== JSON.stringify(card.urls) || !click(exact(dialog, '確認'), create)) {
      return fail('圖文網址或確認按鈕核對失敗，草稿尚未儲存。');
    }
    uploadedImages.push(ready.src);
    if (!await wait(() => !visible(dialog))) return fail('圖文編輯器尚未關閉，草稿尚未儲存。');
  }

  const links = () => new Set([...composer.querySelectorAll('a[href]')].map((el) => el.href));
  const matches = await wait(() => {
    const preview = links(), images = mediaSources();
    return at(create) && one(find(composer, titleSelector))?.value === name
      && cards.every(({ urls }) => urls.every((url) => preview.has(fix(url))))
      && uploadedImages.every((url) => !originalImages.includes(url)
        && images.filter((src) => src === url).length >= uploadedImages.filter((src) => src === url).length);
  });
  if (!matches || modal() || !click(exact(composer, '儲存草稿'), create)) {
    return fail('無法核對兩張圖卡的預覽或唯一的「儲存草稿」按鈕。');
  }
  const saved = await wait(() => location.origin === origin && path().startsWith(create + '/')
    && /^[A-Za-z0-9_-]{8,}$/.test(path().slice(create.length + 1)), 18000);
  return saved ? { saved: true } : fail('已按「儲存草稿」，結果待確認。請先查看 Super8 草稿，避免重複儲存。');
}
