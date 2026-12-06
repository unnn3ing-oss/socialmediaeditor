// Injected into the selected Super8 tab. Only touch the visible LINE image-map dialog.
export async function _fillEditor({ image, width, height, areas }) {
  const error = (message, editor = true) => ({ filled: false, editor, message });
  if (location.origin !== 'https://console.no8.io') return error('請開啟 Super8 群發分頁。', false);
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const label = (el) => (el.textContent || '').trim().replace(/\s+/g, ' ');
  const leaves = (root, matches) => [...root.querySelectorAll('h1,h2,h3,h4,div,span,label,button,p')]
    .filter((el) => visible(el) && matches(label(el)) && ![...el.children].some((child) => matches(label(child))));
  const exact = (root, title) => leaves(root, (value) => value === title);
  const found = new Set();
  for (const heading of exact(document, '圖文訊息')) {
    for (let root = heading.parentElement; root && root !== document.body; root = root.parentElement) {
      if (exact(root, '上傳背景圖片').length !== 1) continue;
      if (exact(root, '背景圖片').length && exact(root, '取消').length && exact(root, '確認').length) {
        found.add(root);
        break;
      }
    }
  }
  // Modal headers and controls may be rendered in sibling wrappers.
  if (!found.size) {
    for (const root of document.querySelectorAll('[role="dialog"], dialog, .ant-modal, .el-dialog')) {
      if (visible(root) && exact(root, '圖文訊息').length === 1 && exact(root, '上傳背景圖片').length === 1) found.add(root);
    }
  }
  const dialogs = [...found].filter((root) => ![...found].some((other) => root !== other && root.contains(other)));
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
    if (!first || !last || !root.contains(first) || !root.contains(last) || first.closest('input,button,a,select,[role="combobox"]')) return false;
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
    if (custom.length !== 1) return error('未能辨識 Super8 的「自訂」版型，請在圖文訊息內選取自訂後再試。');
    custom[0].click();
    const upload = await bounded(() => {
      const fileInputs = [...root.querySelectorAll('input[type="file"]:not(:disabled)')].filter((el) => !el.accept || /image|jpg|jpeg|png/i.test(el.accept));
      return fileInputs.length === 1 && fileInputs[0];
    });
    if (!upload) return error('找不到唯一的「上傳背景圖片」欄位，請確認 Super8 編輯器。');
    if (upload.files?.length || mediaSurfaces().length) return error('這則 Super8 圖文訊息已有圖片，請改用空白編輯器。');
    const transfer = new DataTransfer();
    transfer.items.add(new File([uri], 'line-push.jpg', { type: 'image/jpeg' }));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('input', { bubbles: true }));
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    root.dataset.tbxSuper8Image = digest;
  }
  const surface = await bounded(() => {
    const [candidate, other] = mediaSurfaces();
    if (!candidate || other || candidate.tagName === 'CANVAS' || !targetSize(candidate)) return null;
    if (candidate.tagName === 'IMG' && (!candidate.complete || !candidate.naturalWidth)) return null;
    return candidate;
  }, 12000);
  if (!surface) return error('還無法確認 Super8 已接受背景圖片，請檢查上傳結果。');
  root.dataset.tbxSuper8Photo = photoUrl(surface);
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

  // Confirm all URL fields match before changing any of them. Labels/tags, delivery time and confirmation buttons are out of scope.
  const fields = [];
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
        selector.click();
        const choices = await bounded(() => {
          const options = exact(root, '輸入 URL').filter((el) => el.closest('[role="option"],[role="listbox"],[class*="dropdown"]'));
          return options.length === 1 && options;
        }, 1200);
        if (choices) choices[0].click();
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
    fields.push({ field, url });
  }
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const { field, url } of fields) {
    if (field.value === url) continue;
    setValue.call(field, url);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const verified = await bounded(() => {
    const current = items();
    return current.length === areas.length && current.every((item, i) => itemFields(item, current.length)?.field?.value === areas[i].url);
  }, 2000);
  return verified ? { filled: true } : error('Super8 沒有保留所有網址，請檢查已填入的欄位。');
}
