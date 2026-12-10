const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'
]);

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

// Multer storage configuration
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png';
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_');
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    cb(null, `${base}-${uniqueSuffix}${ext}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'));
    }
  }
});

// GET /api/images - list & filter images
app.get('/api/images', (req, res) => {
  try {
    const { q = '', source = 'all' } = req.query;
    const conditions = [];
    const params = [];

    if (source && source !== 'all') {
      conditions.push('source_type = ?');
      params.push(source);
    }

    if (q && q.trim() !== '') {
      const keyword = `%${q.trim()}%`;
      conditions.push('(title LIKE ? OR tags LIKE ? OR notes LIKE ? OR filename LIKE ?)');
      params.push(keyword, keyword, keyword, keyword);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM images ${whereClause} ORDER BY id DESC`).all(...params);
    res.json({ images: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/images/:id/file - serve image file from disk
app.get('/api/images/:id/file', (req, res) => {
  try {
    const image = db.prepare('SELECT * FROM images WHERE id = ?').get(req.params.id);
    if (!image) {
      return res.status(404).json({ error: 'Image not found' });
    }
    if (!fs.existsSync(image.file_path)) {
      return res.status(404).json({ error: 'File missing on disk' });
    }
    res.type(image.mime_type || 'application/octet-stream');
    res.sendFile(path.resolve(image.file_path));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/images/upload - upload via drag & drop or clipboard paste
app.post('/api/images/upload', upload.array('files', 20), (req, res) => {
  try {
    const sourceType = req.body.sourceType === 'paste' ? 'paste' : 'upload';
    const files = req.files || [];

    if (files.length === 0) {
      return res.status(400).json({ error: 'No image files provided' });
    }

    const insert = db.prepare(`
      INSERT INTO images (filename, title, tags, notes, source_type, file_path, mime_type, size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const inserted = [];
    const insertMany = db.transaction((fileList) => {
      for (const file of fileList) {
        const originalName = file.originalname || file.filename;
        const title = path.basename(originalName, path.extname(originalName));
        const info = insert.run(
          originalName,
          title,
          '',
          '',
          sourceType,
          path.resolve(file.path),
          file.mimetype,
          file.size
        );
        const row = db.prepare('SELECT * FROM images WHERE id = ?').get(info.lastInsertRowid);
        inserted.push(row);
      }
    });

    insertMany(files);
    res.status(201).json({ images: inserted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Recursively scan directory for image files
function scanDirectory(dirPath, results = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      // Skip hidden directories and node_modules
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
        scanDirectory(fullPath, results);
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        const stat = fs.statSync(fullPath);
        results.push({
          filename: entry.name,
          file_path: path.resolve(fullPath),
          mime_type: MIME_MAP[ext] || 'image/png',
          size: stat.size
        });
      }
    }
  }
  return results;
}

// POST /api/images/scan - index local directory without moving files
app.post('/api/images/scan', (req, res) => {
  try {
    const { dirPath } = req.body;
    if (!dirPath || typeof dirPath !== 'string') {
      return res.status(400).json({ error: '请提供有效的本地文件夹路径' });
    }

    const resolvedDir = path.resolve(dirPath.trim());
    if (!fs.existsSync(resolvedDir)) {
      return res.status(400).json({ error: `路径不存在: ${resolvedDir}` });
    }
    const stat = fs.statSync(resolvedDir);
    if (!stat.isDirectory()) {
      return res.status(400).json({ error: `该路径不是文件夹: ${resolvedDir}` });
    }

    const foundFiles = scanDirectory(resolvedDir);
    const insert = db.prepare(`
      INSERT OR IGNORE INTO images (filename, title, tags, notes, source_type, file_path, mime_type, size)
      VALUES (?, ?, '', '', 'local', ?, ?, ?)
    `);

    let addedCount = 0;
    const insertMany = db.transaction((files) => {
      for (const f of files) {
        const title = path.basename(f.filename, path.extname(f.filename));
        const info = insert.run(f.filename, title, f.file_path, f.mime_type, f.size);
        if (info.changes > 0) {
          addedCount++;
        }
      }
    });

    insertMany(foundFiles);
    res.json({
      scanned: foundFiles.length,
      added: addedCount,
      skipped: foundFiles.length - addedCount
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/images/:id - update title, tags, notes
app.patch('/api/images/:id', (req, res) => {
  try {
    const { title = '', tags = '', notes = '' } = req.body;
    const existing = db.prepare('SELECT * FROM images WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Image not found' });
    }

    db.prepare(`
      UPDATE images SET title = ?, tags = ?, notes = ? WHERE id = ?
    `).run(title.trim(), tags.trim(), notes.trim(), req.params.id);

    const updated = db.prepare('SELECT * FROM images WHERE id = ?').get(req.params.id);
    res.json({ image: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/images/:id - delete image record (and uploaded file if not local)
app.delete('/api/images/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM images WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Image not found' });
    }

    db.prepare('DELETE FROM images WHERE id = ?').run(req.params.id);

    if (existing.source_type !== 'local' && fs.existsSync(existing.file_path)) {
      fs.unlinkSync(existing.file_path);
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve built Vue frontend in production
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Local Image Manager server running at http://localhost:${PORT}`);
});
