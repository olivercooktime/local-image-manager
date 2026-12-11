const express = require('express');
const cors = require('cors');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

const root = path.join(__dirname, '..');
const uploadsDir = path.join(root, 'uploads');
const thumbsDir = path.join(root, 'data', 'thumbs');
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(thumbsDir, { recursive: true });

// sharp 能解码的格式；缩略图只提供这两档，由客户端按缩放比例选择
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif']);
const THUMB_SIZES = [320, 1600];
const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      // multer 以 latin1 解析文件名，这里还原为 UTF-8
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const ext = path.extname(file.originalname) || '.png';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith('image/')),
});

const uid = () => crypto.randomUUID();

/** 数据库行 -> 前端 ImageAsset */
function toAsset(r) {
  return {
    id: r.id,
    fileName: r.file_name,
    filePath: r.file_path,
    mimeType: r.mime_type,
    fileSize: r.file_size,
    originalWidth: r.original_width,
    originalHeight: r.original_height,
    source: r.source,
    title: r.title,
    tags: JSON.parse(r.tags),
    remark: r.remark,
    createdAt: r.created_at,
    modifiedAt: r.modified_at,
    importedAt: r.imported_at,
  };
}

/** 数据库行 -> 前端 CanvasImage */
function toItem(r) {
  return {
    id: r.id,
    assetId: r.asset_id,
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
    zIndex: r.z_index,
    groupId: r.group_id || null,
  };
}

function toCanvas(r) {
  return { id: r.id, name: r.name, viewport: { x: r.view_x, y: r.view_y, scale: r.view_scale } };
}

/** 获取缩略图缓存路径，不存在则生成 */
async function ensureThumb(asset, size) {
  const target = path.join(thumbsDir, `${asset.id}_${size}.webp`);
  if (!fs.existsSync(target)) {
    await sharp(asset.file_path, { animated: false })
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(target);
  }
  return target;
}

/** 读取图片文件并写入 assets 表；无法解码的文件返回 null */
async function registerAsset(filePath, fileName, source) {
  try {
    const stat = await fsp.stat(filePath);
    const meta = await sharp(filePath).metadata();
    if (!meta.width || !meta.height) return null;
    // EXIF 方向 5-8 表示图片旋转了 90 度，宽高需要对调
    const swap = meta.orientation && meta.orientation >= 5;
    const ext = path.extname(fileName).toLowerCase();
    const row = {
      id: uid(),
      file_name: fileName,
      file_path: filePath,
      mime_type: MIME_MAP[ext] || 'image/png',
      file_size: stat.size,
      original_width: swap ? meta.height : meta.width,
      original_height: swap ? meta.width : meta.height,
      source,
      title: path.basename(fileName, path.extname(fileName)),
      tags: '[]',
      remark: '',
      created_at: Math.round(stat.birthtimeMs),
      modified_at: Math.round(stat.mtimeMs),
      imported_at: Date.now(),
    };
    db.prepare(
      `INSERT INTO assets (id, file_name, file_path, mime_type, file_size, original_width, original_height,
        source, title, tags, remark, created_at, modified_at, imported_at)
       VALUES (@id, @file_name, @file_path, @mime_type, @file_size, @original_width, @original_height,
        @source, @title, @tags, @remark, @created_at, @modified_at, @imported_at)`
    ).run(row);
    await ensureThumb(row, THUMB_SIZES[0]);
    return toAsset(row);
  } catch {
    return null;
  }
}

/** 限制并发数的批量处理 */
async function mapPool(list, limit, fn) {
  const results = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await fn(list[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** 递归扫描目录下的图片文件 */
async function scanDirectory(dir, out = []) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules') await scanDirectory(full, out);
    } else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((err) => res.status(500).json({ error: err.message }));

// ---------- 画布 ----------

app.get('/api/canvases', (_req, res) => {
  res.json({ canvases: db.prepare('SELECT * FROM canvases ORDER BY created_at').all().map(toCanvas) });
});

app.post('/api/canvases', (req, res) => {
  const id = uid();
  const name = String(req.body.name || '').trim() || '未命名画布';
  db.prepare('INSERT INTO canvases (id, name, created_at) VALUES (?, ?, ?)').run(id, name, Date.now());
  res.status(201).json({ canvas: toCanvas(db.prepare('SELECT * FROM canvases WHERE id = ?').get(id)) });
});

app.patch('/api/canvases/:id', (req, res) => {
  db.prepare('UPDATE canvases SET name = ? WHERE id = ?').run(String(req.body.name || '').trim(), req.params.id);
  res.json({ success: true });
});

app.delete('/api/canvases/:id', (req, res) => {
  const count = db.prepare('SELECT COUNT(*) AS n FROM canvases').get().n;
  if (count <= 1) return res.status(400).json({ error: '至少保留一个画布' });
  db.prepare('DELETE FROM canvases WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

app.put('/api/canvases/:id/viewport', (req, res) => {
  const { x, y, scale } = req.body;
  db.prepare('UPDATE canvases SET view_x = ?, view_y = ?, view_scale = ? WHERE id = ?').run(x, y, scale, req.params.id);
  res.json({ success: true });
});

app.get('/api/canvases/:id/items', (req, res) => {
  const rows = db.prepare('SELECT * FROM items WHERE canvas_id = ? ORDER BY z_index').all(req.params.id);
  res.json({ items: rows.map(toItem) });
});

/** 导出画布布局：图片以文件路径标识，便于在另一台机器上按路径重新关联 */
app.get('/api/canvases/:id/export', (req, res) => {
  const canvas = db.prepare('SELECT * FROM canvases WHERE id = ?').get(req.params.id);
  if (!canvas) return res.status(404).json({ error: '画布不存在' });
  const rows = db
    .prepare(
      `SELECT i.*, a.file_path FROM items i JOIN assets a ON a.id = i.asset_id
       WHERE i.canvas_id = ? ORDER BY i.z_index`
    )
    .all(req.params.id);
  res.json({
    version: 1,
    name: canvas.name,
    viewport: toCanvas(canvas).viewport,
    items: rows.map((r) => ({ ...toItem(r), assetId: undefined, filePath: r.file_path })),
  });
});

app.post('/api/canvases/import', (req, res) => {
  const { name, viewport, items } = req.body;
  if (!Array.isArray(items)) return res.status(400).json({ error: '布局文件格式不正确' });
  const canvasId = uid();
  let missing = 0;
  db.transaction(() => {
    db.prepare('INSERT INTO canvases (id, name, view_x, view_y, view_scale, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      canvasId,
      `${name || '导入的画布'}`,
      viewport?.x || 0,
      viewport?.y || 0,
      viewport?.scale || 1,
      Date.now()
    );
    const find = db.prepare('SELECT id FROM assets WHERE file_path = ?');
    const insert = db.prepare(
      `INSERT INTO items (id, canvas_id, asset_id, x, y, width, height, z_index, group_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      const asset = find.get(it.filePath);
      if (!asset) {
        missing++;
        continue;
      }
      insert.run(uid(), canvasId, asset.id, it.x, it.y, it.width, it.height, it.zIndex || 0, it.groupId || null);
    }
  })();
  res.status(201).json({
    canvas: toCanvas(db.prepare('SELECT * FROM canvases WHERE id = ?').get(canvasId)),
    missing,
  });
});

// ---------- 画布图片对象 ----------

/** 批量新增或更新画布对象（拖拽结束后一次性提交） */
app.put('/api/items/bulk', (req, res) => {
  const { canvasId, items } = req.body;
  const upsert = db.prepare(
    `INSERT INTO items (id, canvas_id, asset_id, x, y, width, height, z_index, group_id)
     VALUES (@id, @canvasId, @assetId, @x, @y, @width, @height, @zIndex, @groupId)
     ON CONFLICT(id) DO UPDATE SET x = @x, y = @y, width = @width, height = @height,
       z_index = @zIndex, group_id = @groupId`
  );
  db.transaction(() => {
    for (const it of items) upsert.run({ ...it, canvasId, groupId: it.groupId || null });
  })();
  res.json({ success: true });
});

app.post('/api/items/delete', (req, res) => {
  const del = db.prepare('DELETE FROM items WHERE id = ?');
  db.transaction(() => req.body.ids.forEach((id) => del.run(id)))();
  res.json({ success: true });
});

// ---------- 图片资源 ----------

app.get('/api/assets', (_req, res) => {
  res.json({ assets: db.prepare('SELECT * FROM assets ORDER BY imported_at').all().map(toAsset) });
});

app.post(
  '/api/assets/upload',
  upload.array('files', 200),
  wrap(async (req, res) => {
    const source = req.body.source === 'clipboard' ? 'clipboard' : 'upload';
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: '没有可导入的图片' });
    const results = await mapPool(files, 6, (f) =>
      registerAsset(path.resolve(f.path), f.originalname || f.filename, source)
    );
    res.status(201).json({ assets: results.filter(Boolean) });
  })
);

app.post(
  '/api/assets/scan',
  wrap(async (req, res) => {
    const dirPath = String(req.body.dirPath || '').trim();
    if (!dirPath) return res.status(400).json({ error: '请提供本地文件夹路径' });
    const dir = path.resolve(dirPath);
    let stat;
    try {
      stat = await fsp.stat(dir);
    } catch {
      return res.status(400).json({ error: `路径不存在: ${dir}` });
    }
    if (!stat.isDirectory()) return res.status(400).json({ error: `该路径不是文件夹: ${dir}` });

    const files = await scanDirectory(dir);
    const existing = db.prepare('SELECT * FROM assets WHERE file_path = ?');
    const known = files.map((f) => existing.get(f)).filter(Boolean).map(toAsset);
    const fresh = files.filter((f) => !existing.get(f));
    const results = await mapPool(fresh, 6, (f) => registerAsset(f, path.basename(f), 'directory'));
    const added = results.filter(Boolean);
    // 返回目录下全部可用图片（含之前已索引的），由前端决定哪些需要放回画布
    res.json({
      scanned: files.length,
      added: added.length,
      skipped: fresh.length - added.length,
      assets: [...known, ...added],
    });
  })
);

app.patch('/api/assets/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: '图片不存在' });
  const title = req.body.title ?? row.title;
  const remark = req.body.remark ?? row.remark;
  const tags = Array.isArray(req.body.tags) ? JSON.stringify(req.body.tags) : row.tags;
  db.prepare('UPDATE assets SET title = ?, remark = ?, tags = ? WHERE id = ?').run(title, remark, tags, row.id);
  res.json({ asset: toAsset(db.prepare('SELECT * FROM assets WHERE id = ?').get(row.id)) });
});

/** 删除资源及其所有画布实例；deleteFile=true 时同时删除磁盘上的原始文件 */
app.delete(
  '/api/assets/:id',
  wrap(async (req, res) => {
    const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: '图片不存在' });
    if (req.query.deleteFile === 'true') {
      try {
        await fsp.access(row.file_path, fs.constants.W_OK);
        await fsp.unlink(row.file_path);
      } catch (err) {
        if (err.code !== 'ENOENT') return res.status(403).json({ error: `没有权限删除原始文件: ${err.message}` });
      }
    }
    db.prepare('DELETE FROM assets WHERE id = ?').run(row.id);
    for (const size of THUMB_SIZES) fs.rmSync(path.join(thumbsDir, `${row.id}_${size}.webp`), { force: true });
    res.json({ success: true });
  })
);

app.get('/api/assets/:id/file', (req, res) => {
  const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id);
  if (!row || !fs.existsSync(row.file_path)) return res.status(404).json({ error: '文件不存在' });
  res.type(row.mime_type);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(row.file_path);
});

app.get(
  '/api/assets/:id/thumb',
  wrap(async (req, res) => {
    const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id);
    if (!row || !fs.existsSync(row.file_path)) return res.status(404).json({ error: '文件不存在' });
    const size = THUMB_SIZES.includes(Number(req.query.size)) ? Number(req.query.size) : THUMB_SIZES[0];
    const file = await ensureThumb(row, size);
    res.set('Cache-Control', 'private, max-age=86400');
    res.sendFile(file);
  })
);

// 生产环境托管前端构建产物
const clientDist = path.join(root, 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`Local Image Manager server running at http://localhost:${PORT}`);
});
