// 探測：已發佈／已排程的影片能不能事後設「僅限台灣觀看」（2026-12-05，只給系統管理者）
// Meta 文件只寫 LiveVideo 可 POST targeting；一般影片／Reels 沒寫 → 實際打一次看臉書怎麼回。
// 步驟：0 從貼文讀影片 ID（不信任前端）→ 1 讀 targeting → 2 POST targeting（TW）→ 3 再讀 targeting
import { ok, fail } from '../core/http.js';
import { audit } from '../core/staff.js';
import { graph, GraphError } from './graph.js';
import { pageToken, videoIdOf } from './manage.js';

const POST_RE = /^\d{1,30}(?:_\d{1,30})?$/;
export const TW = { geo_locations: { countries: ['TW'] } };

const errOf = (e) => ({ code: e.code ?? null, subcode: e.subcode ?? null, message: String(e.message || '').slice(0, 300), raw: String(e.raw || '').slice(0, 500) });
async function step(fn) {
  try { return { ok: true, data: await fn() }; }
  catch (e) { if (!(e instanceof GraphError)) throw e; return { ok: false, error: errOf(e) }; }
}

export async function geoProbe(env, page, postId, token) {
  const find = await step(() => graph(env, 'GET', '/' + postId, { fields: 'attachments{media_type,type,target{id}}' }, token));
  const videoId = find.ok ? videoIdOf(find.data) : null;
  if (!videoId) return { videoId: null, steps: { find } };
  const before = await step(() => graph(env, 'GET', '/' + videoId, { fields: 'targeting' }, token));
  const set = await step(() => graph(env, 'POST', '/' + videoId, { targeting: TW }, token));
  const after = await step(() => graph(env, 'GET', '/' + videoId, { fields: 'targeting' }, token));
  return { videoId, steps: { find, before, set, after } };
}

export function registerGeoProbe(route, readJsonBody) {
  route('POST', /^\/fb\/video\/geo-probe$/, async (request, env, ctx, m, me) => {
    if (!me.admin) return fail(request, env, 'fb_no_perm');
    const b = await readJsonBody(request, 4096);
    const page = b && String(b.page || ''), postId = b && String(b.postId || '');
    if (!POST_RE.test(postId) || !/^\d{1,30}$/.test(page)) return fail(request, env, 'bad_request');
    const token = await pageToken(env, page);
    if (!token) return fail(request, env, 'bad_request');
    const r = await geoProbe(env, page, postId, token);
    const s = r.steps;
    await audit(env, me.who, 'geo_probe', page, postId, [
      r.videoId ? 'video=' + r.videoId : 'no_video',
      s.set ? 'set=' + (s.set.ok ? 'ok' : 'err' + (s.set.error.code ?? '')) : ''
    ].filter(Boolean).join(' '));
    return ok(request, env, r);
  });
}
