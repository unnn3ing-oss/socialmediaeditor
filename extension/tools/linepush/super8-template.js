// Self-contained for chrome.scripting.executeScript. All actions stay in the selected organization.
export async function _createDraft({ org, name, cards }) {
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
  const latestRow = () => {
    if (!at(base)) return null;
    return find(document, '.linglong-actions-button').find((action) => {
      for (let row = action.parentElement, depth = 0; row && depth < 8; row = row.parentElement, depth++) {
        if (row.querySelectorAll('.linglong-actions-button').length !== 1) break;
        if (text(row).includes('已發送') && text(row).includes('多則訊息')) return true;
      }
      return false;
    });
  };
  if (!at(base)) return fail('請先登入 Super8，並確認有權限開啟指定的群發列表。');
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
    transfer.items.add(new File([Uint8Array.from(atob(card.image), (c) => c.charCodeAt(0))], 'line-push-' + (index + 1) + '.jpg', { type: 'image/jpeg' }));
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
