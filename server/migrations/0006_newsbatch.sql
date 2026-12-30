-- 新聞批次排程的去重紀錄（2026-12-30）：只新增一張表，程式執行時也會建表（server/fb/newsbatch.js）。
-- 回復：DROP TABLE autopost_items;（只刪本功能的紀錄，臉書貼文不受影響；刪掉後同一篇可能被重複排）
CREATE TABLE IF NOT EXISTS autopost_items (aid TEXT NOT NULL, page TEXT NOT NULL, status TEXT NOT NULL, gen INTEGER NOT NULL DEFAULT 1, post_id TEXT NOT NULL DEFAULT '', at INTEGER, by TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL, PRIMARY KEY (aid, page));
CREATE INDEX IF NOT EXISTS autopost_items_post ON autopost_items(post_id);
