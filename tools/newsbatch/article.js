// 抓文章、主圖，套版（和排程發布同一個 renderer、同樣的字級與標題位置，輸出一致）
import { parseArticle, mainCaption } from '../../sdk/news-article.js';
import { autoLines } from '../../sdk/news-rules.js';
import { loadImg, newView, loadTitleGlyphs, SIZE } from '../../ui/compose/render.js';

const TITLE_PX = 66;                  // 同 tools/fbpost/compose.js TITLE_PX.image
const MAX_UPLOAD = 8 * 1024 * 1024;   // 同 server/fb/post.js MAX_IMAGE

export async function loadArticle(tb, url) {
  const d = await tb.api.call('/fetch/article?url=' + encodeURIComponent(url));
  const a = parseArticle((d && d.html) || '', (d && d.url) || url);
  if (!a.title) throw new Error('文章裡找不到標題');
  let image = null;
  for (const im of a.images.slice(0, 3)) {
    if (!im || !im.url) continue;
    try {
      const blob = await (await tb.api.call('/fetch/image?url=' + encodeURIComponent(im.url), { raw: true })).blob();
      const u = URL.createObjectURL(blob);
      try { image = await loadImg(u); } finally { URL.revokeObjectURL(u); }
      if (image) break;
    } catch { /* 換下一張 */ }
  }
  if (!image) throw new Error('主圖讀取失敗');
  await loadTitleGlyphs(a.title);
  return { title: autoLines(a.title).join('\n'), caption: mainCaption(a), tags: a.tags, image, view: newView() };
}

export function compose(renderer, ctx, art, title) {
  renderer.renderComposite(ctx, { type: 'image', image: art.image, view: art.view }, title, TITLE_PX, 'news', null, undefined, { titleAnchor: 'bottom' });
}

export async function composeFile(renderer, art, title) {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  compose(renderer, c.getContext('2d'), art, title);
  const blob = (type, q) => new Promise((r) => c.toBlob(r, type, q));
  const png = await blob('image/png');
  if (png && png.size <= MAX_UPLOAD) return new File([png], 'news.png', { type: 'image/png' });
  const jpg = await blob('image/jpeg', 0.92);
  if (jpg && jpg.size <= MAX_UPLOAD) return new File([jpg], 'news.jpg', { type: 'image/jpeg' });
  throw new Error('套版圖太大');
}
