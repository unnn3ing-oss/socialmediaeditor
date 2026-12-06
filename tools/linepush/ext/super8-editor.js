// Injected into the selected Super8 tab. Only the exact draft action can persist a broadcast.
export async function _saveDraft({ image, width, height, areas }) {
  const error = (message, editor = true) => ({ saved: false, editor, message });
  if (location.origin !== 'https://console.no8.io') return error('請開啟 Super8 群發分頁。', false);
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const label = (el) => (el.textContent || '').trim().replace(/\s+/g, ' ');
  const leaves = (root, matches) => [...root.querySelectorAll('h1,h2,h3,h4,div,span,label,button,p')]
    .filter((el) => visible(el) && matches(label(el)) && ![...el.children].some((child) => matches(label(child))));
  const exact = (root, title) => leaves(root, (value) => value === title);
  const pathname = location.pathname;
  const broadcastPath = /^\/broadcast\/([A-Za-z0-9_-]+)\/create(?:\/([A-Za-z0-9_-]{8,}))?\/?$/;
  const broadcast = broadcastPath.exec(pathname);
  const nameSelector = 'input[placeholder="請輸入群發訊息名稱"]';
  const [composer, extraComposer] = [...document.querySelectorAll('main')]
    .filter((main) => visible(main) && main.querySelector(nameSelector));
  if (!broadcast || !composer || extraComposer) return error('請開啟 Super8 的群發草稿編輯頁。', false);
  const title = composer.querySelector(nameSelector).value.trim();
  if (!title) return error('請先填寫 Super8 群發訊息名稱，再開啟空白圖文訊息。');
  const links = () => new Set([...composer.querySelectorAll('a[href]')].map((a) => a.href));
  const beforeLinks = links();

  const prohibited = /發[送佈布]|發文|排程|刪除|publish|schedul|\bsend\b/i;
  function safeClick(el, scope) {
    if (!el || location.pathname !== pathname || !scope.contains(el) || !visible(el)) return false;
    const control = el.closest('button,[role="button"],a,input');
    if (control && (!scope.contains(control) || control.matches('a,input,:disabled,[aria-disabled="true"],[inert]')
        || (control.form && control.type === 'submit'))) return false;
    if (prohibited.test([label(control || el), (control || el).getAttribute('aria-label'), (control || el).title].join(' '))) return false;
    el.click();
    return true;
  }
  function exactButton(scope, text) {
    const [button, other] = [...scope.querySelectorAll('button,[role="button"]')]
      .filter((el) => visible(el) && label(el) === text);
    return other ? null : button;
  }
  if (!exactButton(composer, '儲存草稿')) return error('請在可儲存草稿的 Super8 群發編輯頁操作。');
  const candidates = [...document.querySelectorAll('[role="dialog"], dialog, .MuiDialog-container, .ant-modal, .el-dialog')]
    .filter((root) => visible(root) && !root.contains(composer) && !root.querySelector(nameSelector)
      && exact(root, '圖文訊息').length === 1 && exact(root, '上傳背景圖片').length === 1);
  const dialogs = candidates.filter((root) => !candidates.some((other) => root !== other && root.contains(other)));
  if (dialogs.length !== 1) return error('請先開啟 Super8 群發中的空白「圖文訊息」編輯器。', false);
  const [root] = dialogs;
  const bounded = (test, limit = 3000) => new Promise((resolve) => {
    const deadline = Date.now() + limit;
    function check() {
      const result = root.isConnected && test();
      if (result || Date.now() >= deadline || !root.isConnected) resolve(result || null);
      else setTimeout(check, 100);
    }
    check();
  });
  const ratio = width / height;
  const targetSize = (el) => {
    const box = el.getBoundingClientRect();
    return box.width >= 110 && box.height >= 65 && Math.abs(box.width / box.height / ratio - 1) < 0.075;
  };
  const photoUrl = (el) => el.tagName === 'IMG' ? el.currentSrc || el.getAttribute('src') || '' : getComputedStyle(el).backgroundImage;
  function mediaSurfaces() {
    return [...root.querySelectorAll('img,canvas,div,[style]')].filter((el) => {
      const rect = el.getBoundingClientRect();
      if (!visible(el) || rect.width < 110 || rect.height < 65) return false;
      const photo = photoUrl(el);
      return el.tagName === 'IMG' ? !!photo : el.tagName === 'CANVAS' || photo.includes('url(');
    });
  }
  const itemName = /^項目\s*(\d{1,2})$/;
  const items = () => {
    const list = leaves(root, (value) => itemName.test(value))
      .map((el) => ({ el, index: Number(itemName.exec(label(el))[1]) }))
      .sort((a, b) => a.index - b.index);
    return list.every((item, index) => item.index === index + 1) ? list : [];
  };
  function itemFields(item, count) {
    for (let row = item.el.parentElement; row && row !== root; row = row.parentElement) {
      if (leaves(row, (value) => itemName.test(value)).length !== 1) break;
      const fields = [...row.querySelectorAll('input:not([type="hidden"]):not([readonly]):not([disabled])')]
        .filter((el) => visible(el) && /^(url|text|)$/.test(el.getAttribute('type') || '') && !/標籤/.test(el.placeholder));
      const selector = row.querySelector('[role="combobox"],select');
      const urlMode = exact(row, '輸入 URL').length > 0 || label(selector?.selectedOptions?.[0] || { textContent: '' }) === '輸入 URL'
        || fields.some((el) => /網址|URL/i.test(el.placeholder));
      if (fields.length === 1 && urlMode) return { field: fields[0] };
      if (fields.length || selector) return { selector };
    }
    return count === 1 ? null : {};
  }
  function screenRects(surface) {
    const box = surface.getBoundingClientRect();
    return areas.map((area) => ({
      left: box.left + area.x * box.width / width,
      top: box.top + area.y * box.height / height,
      right: box.left + (area.x + area.width) * box.width / width,
      bottom: box.top + (area.y + area.height) * box.height / height,
    }));
  }
  function matchesRect(index, expected) {
    const tolerance = 5;
    return exact(root, String(index)).some((el) => {
      // The numbered marker sits inside the drag rectangle. Match its container, not just its center.
      for (let box = el; box && box !== root; box = box.parentElement) {
        const rect = box.getBoundingClientRect();
        if (['left', 'top', 'right', 'bottom'].every((side) => Math.abs(rect[side] - expected[side]) <= tolerance)) return true;
        if (rect.width > expected.right - expected.left + tolerance * 2 || rect.height > expected.bottom - expected.top + tolerance * 2) break;
      }
      return false;
    });
  }
  function drag(rect, pointer = false) {
    const start = [Math.round(rect.left + 2), Math.round(rect.top + 2)];
    const end = [Math.round(rect.right - 2), Math.round(rect.bottom - 2)];
    const first = document.elementFromPoint(...start), last = document.elementFromPoint(...end);
    const control = 'input,button,a,select,[role="button"],[role="combobox"]';
    if (location.pathname !== pathname || !first || !last || !root.contains(first) || !root.contains(last)
        || first.closest(control) || last.closest(control)) return false;
    const fire = (target, event, point, buttons) => {
      const init = { bubbles: true, cancelable: true, composed: true, button: 0, buttons, clientX: point[0], clientY: point[1] };
      target.dispatchEvent(pointer
        ? new PointerEvent('pointer' + event, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true })
        : new MouseEvent('mouse' + event, init));
    };
    fire(first, 'down', start, 1);
    for (let step = 1; step <= 4; step++) {
      const point = start.map((value, i) => Math.round(value + (end[i] - value) * step / 4));
      fire(document.elementFromPoint(...point) || first, 'move', point, 1);
    }
    fire(last, 'up', end, 0);
    return true;
  }

  const uri = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', uri))].slice(0, 12).map((n) => n.toString(16).padStart(2, '0')).join('');
  if (!root.isConnected || !visible(root)) return error('Super8 編輯器已關閉，請開啟空白圖文訊息後重試。', false);
  const previous = root.dataset.tbxSuper8Image;
  const media = mediaSurfaces();
  if ((!previous && media.length) || media.length > 1 || (previous && previous !== digest) ||
      (root.dataset.tbxSuper8Photo && (media.length !== 1 || root.dataset.tbxSuper8Photo !== photoUrl(media[0])))) {
    return error('這則 Super8 圖文訊息已有其他背景圖片，請改用空白編輯器。');
  }
  if (!previous) {
    const filled = items().some((item, _, list) => itemFields(item, list.length)?.field?.value.trim());
    if (filled) return error('這則 Super8 圖文訊息已有網址，請改用空白編輯器。');
    const custom = exact(root, '自訂');
    if (custom.length !== 1 || !safeClick(custom[0], root)) return error('未能辨識 Super8 的「自訂」版型，請在圖文訊息內選取自訂後再試。');
    const upload = await bounded(() => {
      const fileInputs = [...root.querySelectorAll('input[type="file"]:not(:disabled)')].filter((el) => !el.accept || /image|jpg|jpeg|png/i.test(el.accept));
      return fileInputs.length === 1 && fileInputs[0];
    });
    if (!upload || location.pathname !== pathname) return error('找不到唯一的「上傳背景圖片」欄位，請確認 Super8 編輯器。');
    if (upload.files?.length || mediaSurfaces().length) return error('這則 Super8 圖文訊息已有圖片，請改用空白編輯器。');
    const transfer = new DataTransfer();
    transfer.items.add(new File([uri], 'line-push.jpg', { type: 'image/jpeg' }));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    upload.dispatchEvent(new Event('input', { bubbles: true }));
    root.dataset.tbxSuper8Image = digest;
  }
  const surface = await bounded(() => {
    const [candidate, other] = mediaSurfaces();
    if (!candidate || other || candidate.tagName !== 'IMG' || !targetSize(candidate)) return null;
    if (!/^https:\/\//i.test(photoUrl(candidate)) || !candidate.complete || !candidate.naturalWidth) return null;
    return candidate;
  }, 25000);
  if (!surface) return error('還無法確認 Super8 已上傳背景圖片，請檢查上傳結果。');
  const uploadedPhoto = photoUrl(surface);
  root.dataset.tbxSuper8Photo = uploadedPhoto;
  surface.scrollIntoView({ block: 'center', inline: 'nearest' });
  const expected = screenRects(surface);
  let existing = items();
  if (existing.length > areas.length || existing.some((item) => !matchesRect(item.index, expected[item.index - 1]))) {
    return error('背景圖片已交給 Super8。現有畫框與推播格子對不齊，請調整自訂畫框再重試。');
  }
  for (let index = existing.length; index < areas.length; index++) {
    if (!drag(expected[index])) break;
    let added = await bounded(() => items().length === index + 1, 900);
    if (!added && drag(expected[index], true)) added = await bounded(() => items().length === index + 1, 900);
    if (!added || !matchesRect(index + 1, expected[index])) {
      return error('背景圖片已交給 Super8，但無法確認自訂畫框。請依畫面由上到下、由左到右畫框後重試。');
    }
  }
  existing = items();
  if (existing.length !== areas.length || existing.some((item) => !matchesRect(item.index, expected[item.index - 1]))) {
    return error('背景圖片已交給 Super8，請完成對應的自訂畫框後重試。');
  }

  // Identify each URL field before editing. Tags and delivery settings stay with the draft.
  for (const item of existing) {
    let controls = itemFields(item, existing.length);
    if (!controls?.field && controls?.selector) {
      const selector = controls.selector;
      if (selector instanceof HTMLSelectElement) {
        const option = [...selector.options].find((entry) => label(entry) === '輸入 URL');
        if (option && !option.disabled) {
          selector.value = option.value;
          selector.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else {
        if (!safeClick(selector, root)) return error('無法安全選取「輸入 URL」。');
        const choices = await bounded(() => {
          const options = exact(root, '輸入 URL').filter((el) => el.closest('[role="option"],[role="listbox"],[class*="dropdown"]'));
          return options.length === 1 && options;
        }, 1200);
        if (choices) safeClick(choices[0], root);
      }
      controls = await bounded(() => {
        const fresh = items()[item.index - 1];
        const next = fresh && itemFields(fresh, existing.length);
        return next?.field && next;
      }, 1200);
    }
    const field = controls?.field;
    if (!field) return error('畫框已對齊。請把每個項目的類型設為「輸入 URL」，再重試填入網址。');
    const url = areas[item.index - 1].url;
    if (field.value.trim() && field.value.trim() !== url) return error('已有不同的網址。請確認這是要代填的空白圖文訊息。');
  }
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const readFields = () => {
    const current = items();
    return current.length === areas.length ? current.map((item) => itemFields(item, current.length)?.field) : [];
  };
  let verified = false;
  for (let attempt = 0; attempt < 2 && !verified; attempt++) {
    for (const [i, { url }] of areas.entries()) {
      const field = readFields()[i];
      if (!field || location.pathname !== pathname || (field.value.trim() && field.value.trim() !== url)) {
        return error('網址欄位已變更，請確認仍是要代填的空白圖文訊息。');
      }
      if (field.value === url) continue;
      setValue.call(field, url);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    const current = readFields();
    verified = current.length === areas.length && current.every((field, i) => field?.value === areas[i].url);
  }
  if (!verified || !mediaSurfaces().some((el) => photoUrl(el) === uploadedPhoto)) return error('無法確認 Super8 已保留圖片及所有網址。');

  const waitPage = async (check, limit) => {
    const end = Date.now() + limit;
    do {
      if (check()) return true;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < end);
    return false;
  };
  const verifyPreview = () => {
    if (location.pathname !== pathname || !composer.isConnected || visible(root)) return false;
    const after = links();
    return areas.every(({ url }) => after.has(url)) && areas.some(({ url }) => !beforeLinks.has(url));
  };
  if (!safeClick(exactButton(root, '確認'), root)) return error('找不到圖文訊息的「確認」按鈕，草稿尚未儲存。');
  if (!await waitPage(verifyPreview, 6000)) return error('無法在群發預覽中核對連結，草稿尚未儲存。');
  if (composer.querySelector(nameSelector)?.value.trim() !== title) return error('群發訊息名稱已變更，草稿尚未儲存。');

  const savedNotice = () => [...document.querySelectorAll('[role="alert"],[role="status"]')]
    .filter((el) => visible(el) && /^(?:草稿儲存成功|儲存草稿成功|已儲存草稿|草稿已儲存)[！!。]?$/.test(label(el)));
  const noticesBefore = new Map(savedNotice().map((node) => [node, label(node)]));
  if (!safeClick(exactButton(composer, '儲存草稿'), composer)) {
    return error('找不到可用的「儲存草稿」按鈕。已暫停，請檢查 Super8 的群發設定。');
  }
  const saved = await waitPage(() => {
    const current = broadcastPath.exec(location.pathname);
    if (current?.[1] !== broadcast[1]) return false;
    return (!broadcast[2] && Boolean(current[2])) || savedNotice().some((node) => noticesBefore.get(node) !== label(node));
  }, 16000);
  return saved ? { saved: true } : error('已按「儲存草稿」，但無法確認結果。請先查看 Super8 草稿，再決定是否重試。');
}
