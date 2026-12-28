-- 工作手冊教學截圖（2026-12-28）：只新增一張表，檔案放 R2 的 handbook/。程式執行時也會建表（server/core/handbook-images.js）。
-- 回復：DROP TABLE hb_images;（R2 的 handbook/ 檔案要另外刪；引用這些圖的教學會顯示載入失敗）
CREATE TABLE IF NOT EXISTS hb_images (id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, at INTEGER NOT NULL);
