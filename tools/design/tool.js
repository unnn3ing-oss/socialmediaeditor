// 設計：自由排版（文字、圖片、貼圖、形狀、馬賽克）。畫面與邏輯照舊工具搬入（design-*.js），這裡只接素材與下載。
// - 貼圖：tb.assets.get('sticker.<id>')，有密碼是 T 寶、沒密碼是通用貼紙。
// - 字型：有密碼且取得 font.title 就載入成 WHZ-Heavy；沒密碼預設 Noto Sans TC 900，選單不出現 WHZ-Heavy。
import { tb } from '../../sdk/toolbox.js';

tb.init('design');
tb.log.use('open');   // 使用紀錄：進入工具頁（後端同一人 30 分鐘只記一次）

// 畫面沒建起來（某支腳本壞掉）時拿掉 index.html 的載入骨架，不要讓它一直閃
const dropSkeleton = () => document.querySelectorAll('#designApp > .dz-sk').forEach((e) => e.remove());
window.addEventListener('error', dropSkeleton);

const Q = window.QPTDesign;
const stickerIds = Q.core.STICKERS;

const [title, ...stickers] = await Promise.all([
  tb.assets.get('font.title').catch(() => null),
  ...stickerIds.map((s) => tb.assets.get('sticker.' + s).catch(() => null)),
]);

const stickerUrls = {};
stickerIds.forEach((s, i) => { stickerUrls[s] = stickers[i] && stickers[i].url ? stickers[i].url : ''; });
// 通用版（-p）一律取得（公開檔，不打後端）：舊稿有用到就畫得出來；只有管理員登入才列在貼圖列
const admin = Boolean(tb.assets.admin?.());
const publics = await Promise.all(stickerIds.map((s) => tb.assets.getPublic('sticker.' + s).catch(() => null)));
const extraIds = [];
stickerIds.forEach((s, i) => {
  const u = publics[i] && publics[i].url ? publics[i].url : '';
  stickerUrls[s + '-p'] = u;
  if (admin && u && u !== stickerUrls[s]) extraIds.push(s + '-p');
});

Q.fonts.configure({ titleUrl: title && title.url ? title.url : null });
Q.core.setDefaultFont(Q.fonts.defaultId());
Q.host = {
  stickerUrl: (s) => stickerUrls[s] || '',
  shownStickers: () => [...stickerIds, ...extraIds],
  download: (blob, name) => tb.download(blob, name),
  used: (n) => tb.log.use('download', { n }),   // 匯出下載完成（複製、存檔不算）
};

await new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = new URL('design-ui.js', import.meta.url).href;   // 相對 tool.js 的網址：dist 下自然落在 /_v/<雜湊>/ 副本（immutable）
  s.onload = resolve;
  s.onerror = () => { dropSkeleton(); tb.log.error('design-ui-load-failed'); reject(new Error('design-ui')); };
  document.body.appendChild(s);
});
document.documentElement.dataset.designReady = '1';
