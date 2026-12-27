-- 工作手冊（2026-12-28）：只新增兩張表，不改既有資料。程式執行時也會建表（server/core/handbook.js）。
-- 回復：DROP TABLE hb_versions; DROP TABLE hb_prefs;（會失去手冊版本與個人偏好，先匯出）
CREATE TABLE IF NOT EXISTS hb_versions (v INTEGER PRIMARY KEY, base INTEGER NOT NULL, author TEXT NOT NULL, reviewer TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hb_prefs (uid TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
