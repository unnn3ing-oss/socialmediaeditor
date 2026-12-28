-- 工作手冊後台草稿（2026-12-28）：只新增一張表。程式執行時也會建表（server/core/handbook-admin.js）。
-- 回復：DROP TABLE hb_drafts;（會失去未發布的草稿）
CREATE TABLE IF NOT EXISTS hb_drafts (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL);
