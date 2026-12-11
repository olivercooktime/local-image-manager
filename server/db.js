const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'library.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 数据分三层：assets（原始图片资源）、items（画布图片对象）、canvases（画布与视口）
db.exec(`
  CREATE TABLE IF NOT EXISTS canvases (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    view_x REAL NOT NULL DEFAULT 0,
    view_y REAL NOT NULL DEFAULT 0,
    view_scale REAL NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    original_width INTEGER NOT NULL,
    original_height INTEGER NOT NULL,
    source TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    remark TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    modified_at INTEGER NOT NULL,
    imported_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    x REAL NOT NULL,
    y REAL NOT NULL,
    width REAL NOT NULL,
    height REAL NOT NULL,
    z_index INTEGER NOT NULL DEFAULT 0,
    group_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_items_canvas ON items(canvas_id);
  CREATE INDEX IF NOT EXISTS idx_items_asset ON items(asset_id);
`);

// 首次运行时创建默认画布
if (!db.prepare('SELECT 1 FROM canvases LIMIT 1').get()) {
  db.prepare('INSERT INTO canvases (id, name, created_at) VALUES (?, ?, ?)').run(
    crypto.randomUUID(),
    '画布 1',
    Date.now()
  );
}

module.exports = db;
