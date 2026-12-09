// 省 D1 讀寫的小工具（依 D1 綁定記在記憶體；不同執行個體各自一份，重啟就清掉）
//   ensureOnce(db, sql)：建表／建索引這類「跑過一次就好」的 SQL，同一個綁定每個執行個體只跑一次；失敗不記，下次再試
//   cached(db, key, ms, load)：讀設定快取 ms 毫秒；同時多個請求只讀一次；讀失敗不快取
//   forget(db, key)：同一執行個體存檔後清掉（其他執行個體最多慢 ms 生效）

const SETTINGS_SQL = 'CREATE TABLE IF NOT EXISTS fb_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)';

const done = new WeakMap();   // db → Set<sql>
export async function ensureOnce(db, sql) {
  if (!db) return;
  let set = done.get(db);
  if (set && set.has(sql)) return;
  await db.prepare(sql).run();
  if (!set) { set = new Set(); done.set(db, set); }
  set.add(sql);
}
export const ensureSettings = (env) => ensureOnce(env.DB, SETTINGS_SQL);

// 只存「讀到的結果」，不存 Promise：Workers 的 handle_cross_request_promise_resolution（compat date 2026-10-01 起）下，
//   別的請求 await 另一個請求建立的 Promise 會得到 "This promise was created by a request that has since ended"。
//   代價：快取還沒填好時同時進來的請求各讀一次（讀完才共用結果）
const caches = new WeakMap(); // db → Map<key, { at, v }>
const gens = new WeakMap();   // db → Map<key, 世代>；forget 會加 1，讀取途中被 forget 的舊結果不寫回
export async function cached(db, key, ms, load, now = Date.now()) {
  if (!db) return load();
  let m = caches.get(db), g = gens.get(db);
  if (!m) { m = new Map(); caches.set(db, m); }
  if (!g) { g = new Map(); gens.set(db, g); }
  const hit = m.get(key);
  if (hit && now - hit.at < ms) return hit.v;
  const gen = g.get(key) || 0;
  const v = await load();   // 讀失敗直接丟出，不快取
  if ((g.get(key) || 0) === gen) m.set(key, { at: now, v });
  return v;
}
export function forget(db, key) {
  if (!db) return;
  const m = caches.get(db), g = gens.get(db);
  if (m) m.delete(key);
  if (g) g.set(key, (g.get(key) || 0) + 1);
}
