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
CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    markdown TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL,
    z_index INTEGER NOT NULL DEFAULT 0,
    group_id TEXT, collapsed INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notes_canvas ON notes(canvas_id);
CREATE INDEX IF NOT EXISTS idx_assets_size ON assets(file_size);
