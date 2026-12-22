// 影片發布的設定（管理頁「檔名與標籤」）：標題要去掉的前綴／後綴、Reels 自動 hashtag、hashtag 按鈕
// 存在 D1 fb_settings 一列（k='video'，v＝JSON）；讀不到或壞掉用預設
import { ensureSettings } from '../core/once.js';
const KEY = 'video';
export const DEFAULT_REELS_TAG = '#焦點新聞影音都在TVBS';
export const LIMITS = { affixes: 20, affixLen: 30, tags: 20, tagLen: 50, reelsTagLen: 100 };
const DEFAULTS = () => ({ prefixes: [], suffixes: [], reelsTag: DEFAULT_REELS_TAG, tags: [] });

const oneLine = (v, max) => typeof v === 'string' && !/[\r\n]/.test(v) && [...v.trim()].length <= max;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

export function normalizeYouTubeSource(value) {
  if (!oneLine(value, 2048)) return null;
  const input = value.trim();
  if (!input) return '';
  if (/[\s\u0000-\u001f\u007f\\]/.test(input) || !URL.canParse(input)) return null;
  const url = new URL(input);
  if (!['https:', 'http:'].includes(url.protocol) || !YOUTUBE_HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/+$/, '');
  const channel = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)(\/(?:videos|shorts|streams))?$/.exec(path);
  if (channel) {
    const canonical = 'https://www.youtube.com' + path + (channel[1] ? '' : '/videos');
    return canonical.length <= 2048 ? canonical : null;
  }
  const playlists = url.searchParams.getAll('list');
  if (path === '/playlist' && playlists.length === 1 && /^[A-Za-z0-9_-]{1,128}$/.test(playlists[0])) {
    return 'https://www.youtube.com/playlist?list=' + playlists[0];
  }
  return null;
}

export function normalizeYouTubeSources(value) {
  if (!Array.isArray(value) || value.length > 8) return null;
  const result = [];
  const seen = new Set();
  for (const item of value) {
    if (!oneLine(item?.name, 60) || !item.name.trim() || typeof item.enabled !== 'boolean') return null;
    const url = normalizeYouTubeSource(item.url);
    if (!url || seen.has(url)) return null;
    seen.add(url);
    result.push({ name: item.name.trim(), url, enabled: item.enabled });
  }
  return result;
}

// 驗證；不合法回 null。清單去頭尾空白、去空白項、去重複
export function validVideoSettings(body) {
  if (!body || typeof body !== 'object') return null;
  const list = (arr, n, len) => {
    if (arr === undefined) return [];
    if (!Array.isArray(arr) || arr.length > n) return null;
    const out = [];
    for (const x of arr) {
      if (!oneLine(x, len)) return null;
      const t = x.trim();
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  };
  const prefixes = list(body.prefixes, LIMITS.affixes, LIMITS.affixLen);
  const suffixes = list(body.suffixes, LIMITS.affixes, LIMITS.affixLen);
  const tags = list(body.tags, LIMITS.tags, LIMITS.tagLen);
  if (!prefixes || !suffixes || !tags) return null;
  if (body.reelsTag !== undefined && !oneLine(body.reelsTag, LIMITS.reelsTagLen)) return null;
  const reelsTag = body.reelsTag === undefined ? DEFAULT_REELS_TAG : body.reelsTag.trim();
  const result = { prefixes, suffixes, reelsTag, tags };
  if (body.youtubeSource !== undefined) {
    const youtubeSource = normalizeYouTubeSource(body.youtubeSource);
    if (youtubeSource === null) return null;
    result.youtubeSource = youtubeSource;
  }
  if (body.youtubeSources !== undefined) {
    const youtubeSources = normalizeYouTubeSources(body.youtubeSources);
    if (youtubeSources === null) return null;
    result.youtubeSources = youtubeSources;
  }
  return result;
}

export async function getVideoSettings(env) {
  let v;
  try { v = (await env.DB.prepare('SELECT v FROM fb_settings WHERE k = ?').bind(KEY).first() || {}).v; } catch { v = null; }
  if (!v) return DEFAULTS();
  try {
    const { youtubeSource, youtubeSources, ...stored } = JSON.parse(v);
    const settings = validVideoSettings(stored) || DEFAULTS();
    const source = normalizeYouTubeSource(youtubeSource);
    const sources = normalizeYouTubeSources(youtubeSources);
    if (sources) {
      settings.youtubeSources = sources;
      settings.youtubeSource = sources.find((item) => item.enabled)?.url || '';
    } else if (source !== null) settings.youtubeSource = source;
    return settings;
  } catch { return DEFAULTS(); }
}

export async function saveVideoSettings(env, s) {
  await ensureSettings(env);
  // 舊管理頁送出的設定沒有 youtubeSource，合併時保留公司來源。
  await env.DB.prepare(`INSERT INTO fb_settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET
    v = CASE WHEN json_valid(fb_settings.v) THEN json_patch(fb_settings.v, excluded.v) ELSE excluded.v END,
    updated = excluded.updated`)
    .bind(KEY, JSON.stringify(s), Date.now()).run();
}
