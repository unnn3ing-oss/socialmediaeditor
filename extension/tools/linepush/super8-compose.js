// Self-contained for chrome.scripting.executeScript.
// 方案 C（2026-12-07）：在指定組織的群發列表按「新增群發訊息」，從零建立兩則自訂熱區的圖文訊息，
// 填群發名稱、推播通知與快速回覆，核對後只按「儲存草稿」。受眾與發送時間維持 Super8 預設，不點發送或排程。
// DOM 依據：使用者 2026-12-07 提供的 Super8（InsightArk 6.23.0）群發列表、新增頁、圖文訊息視窗、自訂畫框、
// 項目動作選單、訊息類型選單與推播通知 HTML。任何一步核對不符就停止，不儲存。
export async function _composeDraft({ org, orgName, name, cards, notice, quickReplies }) {
  const base = '/broadcast/' + org;
  const origin = 'https://console.no8.io';
  const fail = (message) => ({ saved: false, message });
  const path = () => location.pathname.replace(/\/$/, '');
  const inOrg = () => location.origin === origin && (path() === base || path().startsWith(base + '/'));
  const text = (el) => (el?.textContent || '').trim().replace(/\s+/g, ' ');
  // 元素本身的文字（不含子元素），用來分辨選單觸發點和選項
  const own = (el) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join('').trim();
  const visible = (el) => !!el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest('[hidden], [inert]') && getComputedStyle(el).visibility === 'visible';
  const find = (scope, selector) => [...scope.querySelectorAll(selector)].filter(visible);
  const one = (items) => items.length === 1 ? items[0] : null;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function wait(check, limit = 7500) {
    const deadline = Date.now() + limit;
    do {
      if (!inOrg()) return null;
      const value = check();
      if (value) return value;
      await sleep(150);
    } while (Date.now() < deadline);
    return null;
  }
  const forbidden = /發[送布佈]|排程|刪除|publish|schedule|\bsend\b/i;
  const click = (el) => {
    if (!inOrg() || !visible(el) || el.matches(':disabled,[aria-disabled=true],.Mui-disabled,a,input[type=submit]')
        || el.closest('#send') || (el.form && el.type === 'submit')
        || forbidden.test([own(el) || text(el), el.getAttribute('aria-label'), el.title].join(' '))) return false;
    el.click();
    return true;
  };
  const exact = (scope, label) => one(find(scope, 'button,[role=button],[role=menuitem]').filter((el) => text(el) === label));
  const inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const fill = (input, value) => {
    inputValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // 右上角目前組織（組織選單箭頭前面的文字）；設定了組織名稱就必須一致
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

  if (path() !== base) return fail('請先登入 Super8，並確認有權限開啟指定的群發列表。');
  if (!rightOrg()) return fail(`Super8 目前停在「${orgLabel()}」，不是「${orgName}」，草稿尚未建立。`);

  // 1. 新增群發訊息
  const add = await wait(() => one(find(document, 'button#add')) || exact(document, '新增群發訊息'));
  if (!add || text(add) !== '新增群發訊息' || !click(add)) return fail('找不到 Super8 的「新增群發訊息」按鈕。');
  const titleSelector = 'input[placeholder="請輸入群發訊息名稱"]';
  const composer = await wait(() => rightOrg() && document.querySelector('#send')
    && one(find(document, 'main').filter((el) => el.querySelector(titleSelector))), 12000);
  if (!composer) return fail('無法確認已開啟新的群發訊息編輯頁。');
  const createPath = path();
  const title = one(find(composer, titleSelector));
  if (!title || title.readOnly || title.disabled || title.value) return fail('新群發訊息的名稱欄位不是空白，草稿尚未建立。');
  fill(title, name);

  // 2. 受眾維持預設，只按「計算符合條件的客戶數」
  const count = one(find(composer, 'button#customerNum'));
  if (count && text(count) === '計算符合條件的客戶數' && click(count)) {
    await wait(() => /符合以下設定條件的顧客有\s*[\d,]+\s*人/.test(composer.textContent), 18000);
  }

  // 3. 兩則圖文訊息
  const typeTriggers = () => find(composer, 'div').filter((el) => ['文字', '圖文訊息'].includes(own(el))
    && el.querySelector(':scope > span [data-role="icon"]') && !el.closest('[data-testid^="quick-reply"]'));
  const entrySelector = 'input[placeholder="編輯圖文訊息"]';
  const modal = () => {
    const items = find(document, '[role=dialog]').filter((el) => !el.contains(composer)
      && el.querySelector('#MenuContent-content') && el.querySelector('input[type=file]'));
    return one(items.filter((el) => !items.some((inner) => el !== inner && el.contains(inner))));
  };
  // 連結範圍框：#MenuContent-content 底下有 top/left 的外層，內層寫寬高。
  // 只剩一個框時 Super8 不給「刪除連結範圍」（2026-12-08 實測 HTML），所以不能靠刪除鈕找框
  const boxes = (surface) => [...surface.children].filter((outer) => outer.style.top && outer.style.left
    && outer.firstElementChild?.style.width).map((outer) => {
    const inner = outer.firstElementChild;
    return { outer, inner, del: inner.querySelector('.MenuContentBox-delete'), left: parseFloat(outer.style.left), top: parseFloat(outer.style.top),
      width: parseFloat(inner.style.width), height: parseFloat(inner.style.height) };
  });
  // 刪除框：刪除鈕平常隱藏，直接觸發點擊
  const removeBox = async (surface, box) => {
    if (!box?.del || text(box.del) !== '刪除連結範圍') return false;
    const count = boxes(surface).length;
    box.del.click();
    return !!await wait(() => boxes(surface).length === count - 1, 3000);
  };
  // 預覽區尺寸：Super8 直接寫在 #MenuContent-content 的 style（例：320px × 246px）。
  // clientWidth／clientHeight 會扣掉框線與捲軸（實測 320×320 量成 312×318），不能拿來算比例或座標
  const dims = (surface) => ({ w: parseFloat(surface.style.width) || surface.offsetWidth, h: parseFloat(surface.style.height) || surface.offsetHeight });
  const ratioOk = (surface, card) => { const { w, h } = dims(surface); return w > 0 && Math.abs(h - w * card.height / card.width) <= 2; };
  // 模擬真人拖拉：每一步同時送 pointer 與 mouse 事件，步驟之間等一下，讓 Super8（React）先更新按下時的狀態
  const pointer = async (target, kind, x, y) => {
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y,
      button: 0, buttons: kind === 'up' ? 0 : 1 };
    target.dispatchEvent(new PointerEvent('pointer' + kind, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    target.dispatchEvent(new MouseEvent('mouse' + kind, init));
    await sleep(40);
  };
  const uploaded = [];
  for (const [index, card] of cards.entries()) {
    if (index > 0) {
      const more = one(find(composer, 'div').filter((el) => own(el) === '新增訊息' && el.querySelector('#icon-add-message-type')
        && !el.closest('[data-testid^="quick-reply"]')));
      if (!more || !click(more) || !await wait(() => typeTriggers().length === index + 1)) return fail('無法新增第二則訊息，草稿尚未儲存。');
    }
    if (typeTriggers().length !== index + 1) return fail('群發訊息內容的則數不符，草稿尚未儲存。');
    const trigger = typeTriggers()[index];
    if (own(trigger) !== '圖文訊息') {
      if (!click(trigger)) return fail('無法開啟訊息類型選單。');
      // 選單收合時選項可能仍在 DOM（透明度 0），只認目前這則訊息、看得見的選項
      const shown = (el) => { for (let n = el, d = 0; n && d < 4; n = n.parentElement, d++) if (getComputedStyle(n).opacity === '0') return false; return true; };
      const option = await wait(() => one(find(document, 'div,li,span,p,[role=option],[role=menuitem]')
        .filter((el) => own(el) === '圖文訊息' && el !== trigger && !el.querySelector('[data-role="icon"]') && shown(el)
          && !typeTriggers().some((other) => other !== trigger && other.contains(el)))));
      if (!option || !click(option)) return fail('訊息類型選單找不到「圖文訊息」，草稿尚未儲存。');
    }
    const entry = await wait(() => {
      const list = find(composer, entrySelector);
      return list.length === index + 1 && own(typeTriggers()[index]) === '圖文訊息' && list[index];
    });
    if (!entry || modal() || !click(entry)) return fail('無法開啟圖文訊息編輯視窗，草稿尚未儲存。');
    const dialog = await wait(modal);
    if (!dialog) return fail('無法確認圖文訊息編輯視窗，草稿尚未儲存。');

    // 3a. 版型：1040×1040 平均切四格（娛樂）直接選內建四格版型（第 4 個），其餘選「自訂」自行畫框
    //     （自訂才可上傳 1040 寬、520～2080 高的圖片）
    const quarters = card.width === 1040 && card.height === 1040 && card.areas.length === 4
      && card.areas.every((a, i) => Math.abs(a.x - (i % 2) * 520) <= 1 && Math.abs(a.y - Math.floor(i / 2) * 520) <= 1
        && Math.abs(a.width - 520) <= 1 && Math.abs(a.height - 520) <= 1);
    const custom = one(find(dialog, 'svg').filter((svg) => text(svg) === '自訂'))?.parentElement;
    const tiles = custom ? [...custom.parentElement.children] : [];
    if (tiles.length !== 5 || tiles[4] !== custom) return fail('圖文訊息的版型選項和預期不同，草稿尚未儲存。');
    if (quarters) {
      if (!click(tiles[3]) || !await wait(() => /1040\s*x\s*1040/.test(dialog.textContent)
          && [0, 1, 2, 3].every((i) => dialog.querySelector('#action-setting-' + i)) && !dialog.querySelector('#action-setting-4'))) {
        return fail('無法選擇內建四格版型，草稿尚未儲存。');
      }
    } else if (!click(custom) || !await wait(() => /520\s*~\s*2080/.test(dialog.textContent))) {
      return fail('圖文訊息找不到「自訂」版型，草稿尚未儲存。');
    }
    // 3b. 上傳背景圖片（Super8 檔名只收中文、英文、數字）
    const upload = one([...dialog.querySelectorAll('input[type=file]:not(:disabled)')]);
    const surface = dialog.querySelector('#MenuContent-content');
    const before = surface?.querySelector('img[alt="Background"]')?.src || '';
    if (!upload || !surface) return fail('找不到背景圖片上傳欄位，草稿尚未儲存。');
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(card.image), (c) => c.charCodeAt(0))], 'linepush' + (index + 1) + '.jpg', { type: 'image/jpeg' }));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    const photo = await wait(() => {
      const img = surface.querySelector('img[alt="Background"]');
      return img && img.src !== before && /^https:\/\//.test(img.src) && img.complete && img.naturalWidth > 0
        && ratioOk(surface, card) && img;
    }, 25000);
    if (!photo) {
      const img = surface.querySelector('img[alt="Background"]');
      const { w, h } = dims(surface);
      return fail(img && /^https:\/\//.test(img.src) && img.naturalWidth > 0
        ? `背景圖片已上傳，但預覽比例不符（預覽 ${w}×${h}，圖片 ${img.naturalWidth}×${img.naturalHeight}），草稿尚未儲存。`
        : '背景圖片上傳未完成，草稿尚未儲存。');
    }
    uploaded.push(photo.src);
    // Super8 要先讀到背景圖片比例、調整好預覽區才能畫格：等預覽區寬高連續 0.5 秒不變
    let size = '', steady = 0;
    for (let tries = 0; tries < 40 && steady < 4; tries++) {
      await sleep(150);
      const now = dims(surface).w + 'x' + dims(surface).h;
      steady = now === size ? steady + 1 : 0;
      size = now;
    }
    if (steady < 4 || !ratioOk(surface, card)) {
      return fail(`背景圖片的預覽比例沒有穩定（預覽 ${dims(surface).w}×${dims(surface).h}），草稿尚未儲存。`);
    }
    // 3c. 自訂版型：清掉預設框，依圖卡格子畫框（預覽座標四捨五入，相鄰格共用邊線，不重疊也不留縫）
    //     內建四格版型的框由 Super8 決定（左上、右上、左下、右下），和圖卡四格一致，不用畫
    if (!quarters) {
      surface.scrollIntoView({ block: 'center' });
      await sleep(200);
      const { w: surfaceW, h: surfaceH } = dims(surface);
      const scale = surfaceW / card.width;
      // 格子在預覽上的位置（四捨五入；終點不超過看得到的可畫範圍，扣掉框線與捲軸）
      const cell = (area, inset = 0) => {
        const x1 = Math.round(area.x * scale), y1 = Math.round(area.y * scale);
        const x2 = Math.min(surfaceW, surface.clientWidth, Math.round((area.x + area.width) * scale));
        const y2 = Math.min(surfaceH, surface.clientHeight, Math.round((area.y + area.height) * scale));
        return { x1: x1 + inset, y1: y1 + inset, x2: x2 - inset, y2: y2 - inset };
      };
      const overlaps = (c, b) => c.x1 < b.left + b.width && c.x2 > b.left && c.y1 < b.top + b.height && c.y2 > b.top;
      // 從格子左上角拖到右下角畫一個框，回傳新框或錯誤訊息
      const draw = async (c, label) => {
        const outer = surface.getBoundingClientRect();
        const rect = { left: outer.left + surface.clientLeft, top: outer.top + surface.clientTop };
        const sx = Math.round(rect.left + c.x1), sy = Math.round(rect.top + c.y1), ex = Math.round(rect.left + c.x2), ey = Math.round(rect.top + c.y2);
        // 相鄰框可能因框線或四捨五入重疊 1px，檢查點內縮 3px（格子至少 30px）
        const target = document.elementFromPoint(sx + 3, sy + 3);
        if (!target || !surface.contains(target) || boxes(surface).some((b) => b.outer.contains(target))) return `${label}的位置被既有的框擋住`;
        const count = boxes(surface).length;
        await pointer(target, 'over', sx, sy);
        await pointer(target, 'down', sx, sy);
        const under = (x, y) => { const el = document.elementFromPoint(x - 0.5, y - 0.5); return el && surface.contains(el) ? el : surface; };
        for (let step = 1; step <= 8; step++) {
          const mx = Math.round(sx + (ex - sx) * step / 8), my = Math.round(sy + (ey - sy) * step / 8);
          await pointer(under(mx, my), 'move', mx, my);
        }
        await pointer(under(ex, ey), 'up', ex, ey);
        const drawn = await wait(() => boxes(surface).length === count + 1 && boxes(surface)[count], 3000);
        if (!drawn) return `${label}沒有畫出連結範圍（目前 ${boxes(surface).length} 個框，預期 ${count + 1} 個）`;
        if (Math.abs(drawn.left - c.x1) > 2 || Math.abs(drawn.top - c.y1) > 2
            || Math.abs(drawn.width - (c.x2 - c.x1)) > 2 || Math.abs(drawn.height - (c.y2 - c.y1)) > 2) {
          return `${label}的連結範圍畫得不準（畫出 ${drawn.left},${drawn.top} ${drawn.width}×${drawn.height}，預期 ${c.x1},${c.y1} ${c.x2 - c.x1}×${c.y2 - c.y1}）`;
        }
        return drawn;
      };
      const page = `第 ${index + 1} 頁`;
      const areas = card.areas, last = areas.length - 1;
      // 3c. 自訂版型會留一個預設框（160×160，只剩一個時不能刪）。順序：
      //     先在最後一格內側畫暫用框 → 刪掉預設框 → 畫第 1～n-1 格 → 刪暫用框（編號往前補）→ 畫最後一格。
      //     這樣框的編號（項目 1～n）和圖卡格子順序一致。
      let temp = null;
      if (boxes(surface).length) {
        const spot = cell(areas[last], 4);
        if (boxes(surface).some((b) => overlaps(spot, b))) return fail(`${page}最後一格被預設框蓋住，無法開始畫框，草稿尚未儲存。`);
        temp = await draw(spot, `${page}暫用框`);
        if (typeof temp === 'string') return fail(temp + '，草稿尚未儲存。');
        // 框的節點可能被重新渲染，用位置認暫用框
        const isTemp = (b) => ['left', 'top', 'width', 'height'].every((k) => Math.abs(b[k] - temp[k]) <= 1);
        for (let guard = 0; guard < 10 && boxes(surface).some((b) => !isTemp(b)); guard++) {
          if (!await removeBox(surface, boxes(surface).find((b) => !isTemp(b)))) return fail(`${page}無法刪除預設的連結範圍，草稿尚未儲存。`);
        }
        temp.isTemp = isTemp;
        if (boxes(surface).length !== 1) return fail(`${page}預設的連結範圍沒有清乾淨，草稿尚未儲存。`);
      }
      for (const [i, area] of areas.entries()) {
        if (i === last && temp) {
          if (!await removeBox(surface, boxes(surface).find(temp.isTemp))) return fail(`${page}無法刪除暫用框，草稿尚未儲存。`);
        }
        const drawn = await draw(cell(area), `${page}第 ${i + 1} 格`);
        if (typeof drawn === 'string') return fail(drawn + '，草稿尚未儲存。');
      }
      // 最後核對：框數、順序與位置都和格子一致
      const final = boxes(surface);
      if (final.length !== areas.length || !areas.every((area, i) => {
        const c = cell(area), b = final[i];
        return Math.abs(b.left - c.x1) <= 2 && Math.abs(b.top - c.y1) <= 2 && Math.abs(b.width - (c.x2 - c.x1)) <= 2 && Math.abs(b.height - (c.y2 - c.y1)) <= 2;
      })) return fail(`${page}連結範圍的數量或順序和格子不符，草稿尚未儲存。`);
    }
    // 3d. 每格動作改「輸入 URL」並填網址
    if (!await wait(() => card.areas.every((_, i) => dialog.querySelector('#action-setting-' + i))
        && !dialog.querySelector('#action-setting-' + card.areas.length))) return fail('連結範圍的項目數不符，草稿尚未儲存。');
    for (const [i, area] of card.areas.entries()) {
      const row = dialog.querySelector('#action-setting-' + i);
      const urlField = () => one(find(row, 'input[placeholder="輸入 URL"]'));
      if (!urlField()) {
        const select = one(find(row, 'div').filter((el) => own(el) === '回傳文字'));
        if (!select) return fail(`第 ${index + 1} 頁項目 ${i + 1} 找不到動作選單，草稿尚未儲存。`);
        const optionOf = () => one(find(document, 'li,[role=option],div,span,p').filter((el) => own(el) === '輸入 URL'
          && el !== select && !el.contains(select) && (!el.closest('[id^="action-setting-"]') || el.closest('[id^="action-setting-"]') === row)));
        // 下拉選單可能要點文字、外框或箭頭鈕，也可能在按下滑鼠時就展開：依序試，開了就停
        //（點擊和按下分開試，避免同一個選單被打開又關掉）
        const box = select.closest('[id^="action-setting-"] > div') || select.parentElement;
        let option = null;
        for (const el of [select, box, box?.querySelector('button')].filter(Boolean)) {
          for (const how of ['click', 'press']) {
            if (option || !inOrg() || !visible(el) || forbidden.test(text(el))) continue;
            if (how === 'click') el.click();
            else {
              const r = el.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
              await pointer(el, 'down', x, y);
              await pointer(el, 'up', x, y);
            }
            option = await wait(optionOf, 1200);
          }
          if (option) break;
        }
        if (!option || !click(option) || !await wait(urlField)) return fail(`第 ${index + 1} 頁項目 ${i + 1} 無法改成「輸入 URL」，草稿尚未儲存。`);
      }
      const field = urlField();
      if (field.disabled || field.readOnly) return fail('圖文網址欄位無法填寫，草稿尚未儲存。');
      fill(field, area.url);
    }
    await sleep(200);
    const read = () => card.areas.map((_, i) => dialog.querySelector('#action-setting-' + i + ' input[placeholder="輸入 URL"]')?.value);
    if (JSON.stringify(read()) !== JSON.stringify(card.areas.map((a) => a.url)) || boxes(surface).length !== card.areas.length) {
      return fail('圖文網址或連結範圍核對失敗，草稿尚未儲存。');
    }
    if (!click(exact(dialog, '確認'))) return fail('圖文訊息的「確認」按鈕無法使用，草稿尚未儲存。');
    if (!await wait(() => !visible(dialog))) return fail('圖文訊息視窗沒有關閉，草稿尚未儲存。');
  }

  // 4. 推播通知（Draft.js 編輯器；留空就不動）
  if (notice) {
    const label = one(find(composer, 'div,h6,p,span,label').filter((el) => own(el) === '推播通知'));
    let editor = null;
    for (let box = label?.parentElement, depth = 0; box && depth < 5 && !editor; box = box.parentElement, depth++) {
      const editors = find(box, '.public-DraftEditor-content[contenteditable="true"]');
      if (editors.length > 1) break;
      editor = editors[0] || null;
    }
    if (!editor) return fail('找不到「推播通知」欄位，草稿尚未儲存。');
    // 不可用 execCommand（全選＋插入文字）：瀏覽器會直接改 Draft.js 的 DOM，React 重繪時整頁崩潰
    //（2026-12-08 實測 3.72：removeChild NotFoundError、#root 變空白）。
    // 改成：游標放進空白段落 → 送「貼上」事件，由 Draft.js 自己把文字寫進編輯器狀態
    if (text(editor)) return fail('推播通知欄位不是空白，草稿尚未儲存。');
    const leaf = editor.querySelector('[data-offset-key] [data-offset-key], [data-offset-key]') || editor;
    editor.focus();
    const range = document.createRange();
    range.setStart(leaf, 0);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    await sleep(150);   // 讓 Draft.js 從 selectionchange 更新游標位置
    const clip = new DataTransfer();
    clip.setData('text/plain', notice);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
    if (!await wait(() => editor.innerText.replace(/\n+$/, '') === notice, 3000)) return fail('推播通知無法寫入，草稿尚未儲存。');
    editor.blur();
  }

  // 5. 快速回覆（有填才開；按鈕回傳內容維持「文字回覆」）
  if (quickReplies.length) {
    const box = one(find(composer, '[data-testid="quick-reply-container"]'));
    const toggle = box?.querySelector('input[type=checkbox]');
    if (!toggle) return fail('找不到快速回覆開關，草稿尚未儲存。');
    if (!toggle.checked) toggle.click();
    const labelOf = (i) => box.querySelector(`[data-testid="quick-reply-label-${i}"]`);
    for (const [i, reply] of quickReplies.entries()) {
      if (!labelOf(i)) {
        const more = box.querySelector('[data-testid="quick-reply-add"]');
        if (!more || !click(more)) return fail('無法新增快速回覆按鈕，草稿尚未儲存。');
      }
      const label = await wait(() => labelOf(i) && !labelOf(i).disabled && labelOf(i));
      const answer = box.querySelector(`[data-testid="quick-reply-text-${i}"]`);
      const kind = box.querySelector(`[data-testid="quick-reply-action-select-${i}"] input`)?.value;
      if (!label || !answer || answer.disabled || kind !== 'message') return fail(`快速回覆第 ${i + 1} 個欄位無法填寫，草稿尚未儲存。`);
      fill(label, reply.label);
      fill(answer, reply.text);
    }
    await sleep(200);
    if (!quickReplies.every((reply, i) => labelOf(i)?.value === reply.label
        && box.querySelector(`[data-testid="quick-reply-text-${i}"]`)?.value === reply.text)) {
      return fail('快速回覆核對失敗，草稿尚未儲存。');
    }
  }

  // 6. 核對名稱、兩則圖文訊息與預覽連結後，只按「儲存草稿」
  const links = () => new Set([...document.querySelectorAll('a[href]')].map((el) => el.href));
  const ready = await wait(() => {
    const preview = links();
    return path() === createPath && rightOrg() && one(find(composer, titleSelector))?.value === name
      && find(composer, entrySelector).length === 2 && typeTriggers().length === 2
      && cards.every(({ areas }) => areas.every(({ url }) => preview.has(new URL(url).href)));
  });
  if (!ready || modal()) return fail('無法核對兩則圖文訊息的預覽連結，草稿尚未儲存。');
  const save = exact(document, '儲存草稿');
  if (!save || save.id === 'send' || !click(save)) return fail('找不到可用的「儲存草稿」按鈕，草稿尚未儲存。');
  const saved = await wait(() => {
    if (path() !== createPath && path().startsWith(base + '/') && /\/[A-Za-z0-9_-]{8,}$/.test(path())) return true;
    return path() === base && find(document, 'main').some((main) => [...main.querySelectorAll('*')]
      .some((row) => row.children.length && text(row).includes(name) && text(row).includes('草稿') && text(row).length < 200));
  }, 18000);
  return saved ? { saved: true } : fail('已按「儲存草稿」，結果待確認。請先查看 Super8 草稿，避免重複儲存。');
}
