-- 基準遷移（階段 1）：把「程式內執行時建表／補欄位」後的最終形態寫成 migration。
--   全部 IF NOT EXISTS：已有資料的 D1 套用＝空操作（不改既有表、不動資料）；全新 D1 套用＝直接建出最終形態。
--   程式內的執行時建表仍保留（階段 2 才會評估移除）；兩邊的一致性由 test/server/migrations-baseline.test.js 守住。
--   改 D1 結構時：新增 0002_*.sql，不要改這個檔；同時維持程式內建表與本檔一致。

-- ---- server/schema.sql 起始表 ----
CREATE TABLE IF NOT EXISTS assets (key TEXT PRIMARY KEY, tier TEXT NOT NULL CHECK (tier IN ('public','company')), type TEXT NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, tool TEXT NOT NULL, code TEXT NOT NULL, ver TEXT, ua TEXT, page TEXT, detail TEXT, post TEXT, title TEXT, ptype TEXT, pub_at INTEGER, page_name TEXT, st TEXT, st_by TEXT, st_name TEXT, st_at INTEGER);
CREATE INDEX IF NOT EXISTS logs_at ON logs(at);
CREATE TABLE IF NOT EXISTS fb_pages (id TEXT PRIMARY KEY, short TEXT NOT NULL, utm TEXT NOT NULL DEFAULT '', utm_text TEXT NOT NULL DEFAULT '', rd TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL DEFAULT 999, show INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fb_presets (ord INTEGER PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fb_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL);

-- ---- 員工／權限／稽核（core/staff.js，含執行時補的 level、PW_COLS） ----
CREATE TABLE IF NOT EXISTS staff_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, perms TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT NOT NULL, grp INTEGER NOT NULL, contact TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'user', enabled INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL, last_login INTEGER, pw_hash TEXT, pw_salt TEXT, pw_ver INTEGER NOT NULL DEFAULT 1, setup_hash TEXT, setup_exp INTEGER, fails INTEGER NOT NULL DEFAULT 0, lock_until INTEGER, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS fb_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, action TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', post TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS fb_audit_at ON fb_audit(at);

-- ---- 站內訊息（core/msgs.js，含執行時補的 skey） ----
CREATE TABLE IF NOT EXISTS staff_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, from_uid TEXT NOT NULL, from_name TEXT NOT NULL, body TEXT NOT NULL, recall INTEGER NOT NULL DEFAULT 0, skey TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS staff_msg_to (msg_id INTEGER NOT NULL, uid TEXT NOT NULL, read_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (msg_id, uid));
CREATE INDEX IF NOT EXISTS staff_msg_to_uid ON staff_msg_to(uid);

-- ---- 值班（fb/duty.js） ----
CREATE TABLE IF NOT EXISTS duty_traffic (day TEXT NOT NULL, slot TEXT NOT NULL, at INTEGER NOT NULL, fb_views INTEGER, active INTEGER, fb_active INTEGER, error TEXT NOT NULL DEFAULT '', sheet TEXT NOT NULL DEFAULT '', PRIMARY KEY (day, slot));
CREATE TABLE IF NOT EXISTS duty_rank (day TEXT NOT NULL, shift TEXT NOT NULL, title TEXT NOT NULL, best INTEGER NOT NULL, first_at INTEGER NOT NULL, PRIMARY KEY (day, shift, title));
CREATE TABLE IF NOT EXISTS duty_shift (day TEXT NOT NULL, shift TEXT NOT NULL, at INTEGER NOT NULL, sheet TEXT NOT NULL DEFAULT '', PRIMARY KEY (day, shift));

-- ---- 貼文列表快取（fb/listcache.js） ----
CREATE TABLE IF NOT EXISTS fb_list_cache (page TEXT NOT NULL, tab TEXT NOT NULL, cursor TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, lock_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (page, tab, cursor));
CREATE TABLE IF NOT EXISTS fb_post_kind (id TEXT PRIMARY KEY, media TEXT NOT NULL DEFAULT '', atype TEXT NOT NULL DEFAULT '', video_id TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL);

-- ---- 背景（fb/bgstore.js，含執行時補的 rnd） ----
CREATE TABLE IF NOT EXISTS fb_backgrounds (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, bg TEXT NOT NULL, text TEXT NOT NULL, grad TEXT, dir TEXT, url TEXT, img INTEGER NOT NULL DEFAULT 0, err TEXT, tried INTEGER, show INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL, updated INTEGER NOT NULL, rnd INTEGER);

-- ---- 影片上傳工作（fb/video.js，含執行時補的 draft、xpost、taiwan_only、reel_*、failed_at） ----
CREATE TABLE IF NOT EXISTS fb_video_jobs (upload_id TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, state TEXT NOT NULL, session_id TEXT NOT NULL DEFAULT '', video_id TEXT NOT NULL DEFAULT '', upload_url TEXT NOT NULL DEFAULT '', next_start INTEGER NOT NULL DEFAULT 0, next_end INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', at INTEGER, comments TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', cover_tries INTEGER NOT NULL DEFAULT 0, cover_error TEXT NOT NULL DEFAULT '', cover_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, draft INTEGER NOT NULL DEFAULT 0, xpost TEXT NOT NULL DEFAULT '[]', taiwan_only INTEGER NOT NULL DEFAULT 0, reel_rewinds INTEGER NOT NULL DEFAULT 0, reel_rewind_at INTEGER NOT NULL DEFAULT 0, reel_rewinds_at INTEGER NOT NULL DEFAULT 0, failed_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (upload_id, page));
CREATE INDEX IF NOT EXISTS fb_video_jobs_updated ON fb_video_jobs(updated);

-- ---- IG 上傳工作（fb/ig.js，含執行時補的 collab、via、url_error、failed_at、draft） ----
CREATE TABLE IF NOT EXISTS fb_ig_jobs (ref TEXT NOT NULL, page TEXT NOT NULL, ig_id TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', container TEXT NOT NULL DEFAULT '', upload_url TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, next_start INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, at INTEGER, error TEXT NOT NULL DEFAULT '', permalink TEXT NOT NULL DEFAULT '', media_id TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', cover_name TEXT NOT NULL DEFAULT '', cover_error TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL, collab TEXT NOT NULL DEFAULT '[]', via TEXT NOT NULL DEFAULT '', url_error TEXT NOT NULL DEFAULT '', failed_at INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ref, page));
CREATE INDEX IF NOT EXISTS fb_ig_jobs_updated ON fb_ig_jobs(updated);

-- ---- 留言失敗通知（fb/notices.js，含執行時補的 by、title、state、how、hby、hname、hat） ----
CREATE TABLE IF NOT EXISTS fb_notices (post_id TEXT PRIMARY KEY, page TEXT NOT NULL, kind TEXT NOT NULL, seq INTEGER NOT NULL, error TEXT NOT NULL, failed INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', how TEXT NOT NULL DEFAULT '', hby TEXT NOT NULL DEFAULT '', hname TEXT NOT NULL DEFAULT '', hat INTEGER NOT NULL DEFAULT 0);

-- ---- 其他快取／紀錄 ----
CREATE TABLE IF NOT EXISTS ga4_cache (k TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fb_guard_log (cid TEXT PRIMARY KEY, page TEXT NOT NULL, post TEXT, uid TEXT, uname TEXT, msg TEXT, tags TEXT, rule TEXT, action TEXT NOT NULL, edited INTEGER NOT NULL DEFAULT 0, exempt INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, link TEXT);
CREATE TABLE IF NOT EXISTS fb_trend_snap (page TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fb_sends (send_id TEXT NOT NULL, page TEXT NOT NULL, status TEXT NOT NULL, post_id TEXT NOT NULL DEFAULT '', scheduled INTEGER NOT NULL DEFAULT 0, at INTEGER, updated INTEGER NOT NULL, PRIMARY KEY (send_id, page));
CREATE INDEX IF NOT EXISTS fb_sends_updated ON fb_sends(updated);

-- ---- Threads 帳號（fb/threads.js，含執行時補的 rd） ----
CREATE TABLE IF NOT EXISTS threads_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '', token TEXT NOT NULL, expires INTEGER NOT NULL DEFAULT 0, refreshed INTEGER NOT NULL DEFAULT 0, short TEXT NOT NULL DEFAULT '', utm TEXT NOT NULL DEFAULT '', show INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL DEFAULT 999, broken INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, rd TEXT NOT NULL DEFAULT '');

-- ---- Instagram 登入連線帳號（fb/iglogin.js） ----
CREATE TABLE IF NOT EXISTS igl_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '', token TEXT NOT NULL, expires INTEGER NOT NULL DEFAULT 0, refreshed INTEGER NOT NULL DEFAULT 0, short TEXT NOT NULL DEFAULT '', show INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL DEFAULT 0, broken INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, via TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS login_fails (k TEXT PRIMARY KEY, n INTEGER NOT NULL, start INTEGER NOT NULL, until INTEGER NOT NULL DEFAULT 0);
