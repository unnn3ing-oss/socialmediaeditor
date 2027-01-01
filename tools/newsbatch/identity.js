// 社群頭像：粉專／帳號頭貼＋右下角平台 icon
import { platformSvg } from '../../ui/platformicon.js';

const NAMES = { fb: 'Facebook', th: 'Threads' };
const el = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };

// badge＝false：只要頭貼（留言預覽）
export function avatar(account, badge = true) {
  const platform = account.platform === 'th' ? 'th' : 'fb';
  const box = el('span', 'avatar');
  box.textContent = [...account.short][0] || '社';
  if (account.pic) {
    const img = el('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();   // 網址過期或被擋：露出首字
    img.src = account.pic;
    box.append(img);
  }
  if (badge) {
    const mark = el('span', 'platform ' + platform);
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', NAMES[platform]);
    mark.append(platformSvg(platform));
    box.append(mark);
  }
  return box;
}

export function labelled(account, text) {
  const s = el('span', 'labelled');
  s.append(avatar(account), text);
  return s;
}
