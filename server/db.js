const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const dataDir = path.join(process.env.LIM_HOME || path.resolve(__dirname,'..'), 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'library.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 数据分三层：assets（本地文件资源）、items（画布元素）、canvases（画布与视口）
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

if (!db.pragma('table_info(items)').some(c => c.name === 'collapsed')) {
  db.exec('ALTER TABLE items ADD COLUMN collapsed INTEGER NOT NULL DEFAULT 0');
}
if (!db.pragma('table_info(items)').some(c => c.name === 'added_at')) {
  db.transaction(() => {
    db.exec('ALTER TABLE items ADD COLUMN added_at INTEGER');
    db.exec('UPDATE items SET added_at = (SELECT imported_at FROM assets WHERE assets.id = items.asset_id)');
  })();
}
db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    markdown TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL,
    z_index INTEGER NOT NULL DEFAULT 0,
    group_id TEXT, collapsed INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notes_canvas ON notes(canvas_id);
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_assets_size ON assets(file_size)');
db.transaction(() => {
  for (const [table,column,type] of [['assets','duration','REAL'],['items','decoration','TEXT'],['notes','decoration','TEXT']]) {
    if (!db.pragma('table_info('+table+')').some(c => c.name === column))
      db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+type);
  }
})();
module.exports = db;
