// 社群頭像：粉專／帳號頭貼＋右下角平台 icon。平台 icon 路徑取自 Simple Icons（CC0）
const PATHS = {
  fb: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
  th: 'M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z'
};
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
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', PATHS[platform]);
    svg.append(path);
    mark.append(svg);
    box.append(mark);
  }
  return box;
}

export function labelled(account, text) {
  const s = el('span', 'labelled');
  s.append(avatar(account), text);
  return s;
}
