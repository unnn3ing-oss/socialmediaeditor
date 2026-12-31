// 抓文章、主圖，套版（主圖抓不到改出文字圖；和排程發布同一個 renderer、同樣的字級與標題位置，輸出一致）
import { parseArticle, mainCaption } from '../../sdk/news-article.js';
import { autoLines } from '../../sdk/news-rules.js';
import { frameForUrl } from '../fbpost/rules.js';
import { loadImg, newView, loadTitleGlyphs, SIZE } from '../../ui/compose/render.js';

export const TITLE_PX = 66;                  // 同 tools/fbpost/compose.js TITLE_PX.image
export const TEXT_PX = 76;                   // 同 TITLE_PX.color（純文字圖）
const TEXT_BG = { news: '#004aad', entertainment: '#D13885' };   // 文字圖底色：和框同色系（ui/compose PRESET_COLORS）
const MAX_UPLOAD = 8 * 1024 * 1024;   // 同 server/fb/post.js MAX_IMAGE

export async function loadArticle(tb, url) {
  const d = await tb.api.call('/fetch/article?url=' + encodeURIComponent(url));
  const a = parseArticle((d && d.html) || '', (d && d.url) || url);
  if (!a.title) throw new Error('文章裡找不到標題');
  // 只用主圖（第 1 張）：第 2 張起常是站方的宣傳按鈕圖，寧可擋下也不要靜默換圖
  let image = null;
  const main = a.images[0];
  if (main && main.url && !/\/outreaches\//.test(main.url)) {
    try {
      const blob = await (await tb.api.call('/fetch/image?url=' + encodeURIComponent(main.url), { raw: true })).blob();
      const u = URL.createObjectURL(blob);
      try { image = await loadImg(u); } finally { URL.revokeObjectURL(u); }
    } catch { /* 下面統一報錯 */ }
  }
  await loadTitleGlyphs(a.title);
  return { title: autoLines(a.title).join('\n'), caption: mainCaption(a), tags: a.tags, image, view: newView(), textCard: !image, frame: frameForUrl(url) };   // 主圖抓不到：改出文字圖
}

export function compose(renderer, ctx, art, title) {
  if (art.textCard) renderer.renderComposite(ctx, { type: 'color', color: TEXT_BG[art.frame] }, title, TEXT_PX, art.frame);   // 和排程發布「純文字圖」同畫法
  else renderer.renderComposite(ctx, { type: 'image', image: art.image, view: art.view }, title, TITLE_PX, art.frame, null, undefined, { titleAnchor: 'bottom' });
}

export async function composeFile(renderer, art, title) {
  await loadTitleGlyphs(title);   // 改過的標題可能有新字
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  compose(renderer, c.getContext('2d'), art, title);
  const blob = (type, q) => new Promise((r) => c.toBlob(r, type, q));
  const png = await blob('image/png');
  if (png && png.size <= MAX_UPLOAD) return new File([png], 'news.png', { type: 'image/png' });
  const jpg = await blob('image/jpeg', 0.92);
  if (jpg && jpg.size <= MAX_UPLOAD) return new File([jpg], 'news.jpg', { type: 'image/jpeg' });
  throw new Error('套版圖太大');
}
