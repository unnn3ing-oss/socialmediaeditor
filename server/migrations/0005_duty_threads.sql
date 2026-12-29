-- Threads 流量紀錄（2026-12-29）：只新增一張表，程式執行時也會建表（server/fb/duty.js）。
-- 回復：DROP TABLE duty_threads;（只刪 Threads 的紀錄，臉書流量不受影響；試算表「Threads流量」工作表要另外刪）
CREATE TABLE IF NOT EXISTS duty_threads (day TEXT NOT NULL, slot TEXT NOT NULL, at INTEGER NOT NULL, views INTEGER, error TEXT NOT NULL DEFAULT '', sheet TEXT NOT NULL DEFAULT '', PRIMARY KEY (day, slot));
