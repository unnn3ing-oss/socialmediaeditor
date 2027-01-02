// 粉專名稱以管理後台為準：RD 區段代碼（news…）的顯示名稱＝後台把該區段指給哪個粉專／Threads 帳號，就用它的簡稱。
// 工具讀到粉專清單後呼叫 setRdPages／setRdThreads；後台沒指定（或還沒讀到）才用下面的預設名。
const FALLBACK = { news: '主粉', ent: '娛樂粉', shaokang: '少康粉', intl: '國際＋粉', threads: '新聞脆' };
let pages = [], threads = [];
const subs = new Set();
const byOrder = (list) => [...(Array.isArray(list) ? list : [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
const emit = () => { for (const f of subs) f(); };

export function setRdPages(list) { pages = byOrder(list); emit(); }
export function setRdThreads(list) { threads = byOrder(list); emit(); }
export function onRdNames(fn) { subs.add(fn); return () => subs.delete(fn); }

// 分頁、勾選這類選項用的名稱：只有後台簡稱（Threads 帳號也不加「Threads」，和勾選項目一致）；沒指定回空字串
export function rdTab(code) {
  const a = (code === 'threads' ? threads : pages).find((x) => x.rd === code);
  return (a && a.short) || '';
}
// 訊息、紀錄用：Threads 帳號帶「 Threads」才分得出平台
export function rdShort(code) {
  const name = rdTab(code);
  return name && code === 'threads' ? `${name} Threads` : name;
}
export function rdLabel(code) { return rdShort(code) || FALLBACK[code] || code || ''; }
// 「新聞」粉專：看 RD 區段（改名不影響）；後台沒有任何粉專設主粉區段時，才退回比對名稱
export function isNewsPage(page, all = pages) {
  if (!page) return false;
  if ((all || []).some((x) => x.rd === 'news')) return page.rd === 'news';
  return /^(?:TVBS\s*)?新聞$/i.test(String(page.short || ''));
}
