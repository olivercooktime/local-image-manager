const express = require('express');
const media = require('./media');
const platform = require('./platform');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const localEnv = path.join(__dirname, '..', '.env.local');
if (fs.existsSync(localEnv)) process.loadEnvFile(localEnv);
const PORT = process.env.PORT || process.env.LIM_API_PORT || 3001;

// 仅供本机工作台使用，文件操作只接受来自本机页面的请求。
app.use((req,res,next) => {
  const origin = req.get('origin');
  if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    return res.sendStatus(403);
  next();
});
app.use(express.json({ limit: '50mb' }));

const root = process.env.LIM_HOME || path.resolve(__dirname, '..');
const uploadsDir = path.join(root, 'uploads');
const thumbsDir = path.join(root, 'data', 'thumbs');
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(thumbsDir, { recursive: true });

// sharp 能解码的格式；缩略图只提供这两档，由客户端按缩放比例选择
const THUMB_SIZES = [320, 1600];
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      // multer 以 latin1 解析文件名，这里还原为 UTF-8
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      file.originalname = media.safeName(file.originalname);
      const ext = '.part';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
});

const uid = () => crypto.randomUUID();

/** 数据库行 -> 前端 Asset */
function toAsset(r) {
  return {
    id: r.id,
    fileName: r.file_name,
    filePath: r.file_path,
    mimeType: r.mime_type,
    kind: media.kind(r.mime_type),
    duration: r.duration,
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

/** 数据库行 -> 前端 CanvasItem */
function toItem(r) {
  return {
    id: r.id,
    assetId: r.asset_id ?? '',
    markdown: r.markdown,
    ...JSON.parse(r.decoration || '{}'),
    addedAt: r.added_at,
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
    zIndex: r.z_index,
    groupId: r.group_id || null,
    collapsed: !!r.collapsed,
  };
}

function toCanvas(r) {
  return { id: r.id, name: r.name, viewport: { x: r.view_x, y: r.view_y, scale: r.view_scale } };
}

/** 获取缩略图缓存路径，不存在则生成 */
async function ensureThumb(asset, size) {
  const target = path.join(thumbsDir, `${asset.id}_${size}.webp`);
  if (!fs.existsSync(target)) {
    if (media.kind(asset.mime_type) !== 'image') {
      await media.cover(asset,size,target);
      return target;
    }
    await sharp(asset.file_path, { animated: false })
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(target);
  }
  return target;
}

// 同一大小的文件串行比对，避免并发上传同时通过查重。缓存仅在文件未变化时有效。
const sizeLocks = new Map();
const hashes = new Map();
async function digest(file, stat) {
  const key = stat.size + ':' + stat.mtimeMs + ':' + stat.ctimeMs;
  const cached = hashes.get(file);
  if (cached?.key === key) return cached.hash;
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const value = hash.digest('hex');
  hashes.set(file, { key, hash: value });
  return value;
}

async function importUnique(file, name, source) {
  const stat = await fsp.stat(file);
  const previous = sizeLocks.get(stat.size);
  const task = (async () => {
    await previous?.catch(() => {});
    const candidates = db.prepare('SELECT * FROM assets WHERE file_size = ?').all(stat.size);
    for (const row of candidates) {
      const other = await fsp.stat(row.file_path).catch(() => null);
      if (!other || other.size !== stat.size) continue;
      const existing = await digest(row.file_path, other).catch(() => null);
      if (existing && existing === await digest(file, stat)) {
        // 仅清理 multer 刚写入的副本。
        if (row.file_path !== file) {
          await fsp.unlink(file);
          hashes.delete(file);
        }
        return { asset: toAsset(row), added: false };
      }
    }
    const asset = await registerAsset(file, name, source);
    return asset && { asset, added: true };
  })();
  sizeLocks.set(stat.size, task);
  try {
    return await task;
  } finally {
    if (sizeLocks.get(stat.size) === task) sizeLocks.delete(stat.size);
  }
}

async function registerAsset(filePath, fileName, source) {
    const stat = await fsp.stat(filePath);
    const [mimeType,width,height,duration] = await media.inspect(filePath,fileName);
    const id = uid();
    const dir = path.join(root,'library',media.kind(mimeType),id);
    const destination = path.join(dir,fileName);
    await fsp.mkdir(dir,{recursive:true});
    await fsp.rename(filePath,destination);
    hashes.delete(filePath);
    const row = {
      id, duration,
      file_name: fileName,
      file_path: destination,
      mime_type: mimeType,
      file_size: stat.size,
      original_width: width,
      original_height: height,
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
        source, title, tags, remark, created_at, modified_at, imported_at, duration)
       VALUES (@id, @file_name, @file_path, @mime_type, @file_size, @original_width, @original_height,
        @source, @title, @tags, @remark, @created_at, @modified_at, @imported_at, @duration)`
    ).run(row);
    return toAsset(row);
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

function withNotes(rows, id) {
  const notes = db.prepare('SELECT * FROM notes WHERE canvas_id = ?').all(id);
  return rows.concat(notes).sort((a, b) => a.z_index - b.z_index);
}

const saveNote = db.prepare(`
  INSERT INTO notes (id, canvas_id, markdown, x, y, width, height, z_index, group_id, collapsed, added_at, decoration)
  VALUES (@id, @canvasId, @markdown, @x, @y, @width, @height, @zIndex, @groupId, @collapsed, @addedAt, @decoration)
  ON CONFLICT(id) DO UPDATE SET markdown = @markdown, x = @x, y = @y, width = @width,
    height = @height, z_index = @zIndex, group_id = @groupId, collapsed = @collapsed, decoration = @decoration
`);

function decoration(it) {
  return JSON.stringify({frame: typeof it.frame === 'string' ? it.frame.slice(0,80) : undefined,
    links: Array.isArray(it.links) ? it.links.filter(id=>typeof id==='string') : undefined});
}

function bindings(it, canvasId) {
  return { ...it, canvasId, decoration: decoration(it), zIndex: it.zIndex || 0, collapsed: Number(!!it.collapsed),
    groupId: it.groupId || null, addedAt: Number(it.addedAt) || Date.now() };
}

app.get('/api/canvases/:id/items', (req, res) => {
  const rows = db.prepare('SELECT * FROM items WHERE canvas_id = ? ORDER BY z_index').all(req.params.id);
  res.json({ items: withNotes(rows, req.params.id).map(toItem) });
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
    version: 2,
    name: canvas.name,
    viewport: toCanvas(canvas).viewport,
    items: withNotes(rows, req.params.id).map((r) => ({ ...toItem(r), assetId: undefined, filePath: r.file_path })),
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
      `INSERT INTO items (id, canvas_id, asset_id, x, y, width, height, z_index, group_id, collapsed, added_at, decoration)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const mapping = new Map(items.map(it=>[it.id,uid()]));
    for (const it of items) {
      const id = mapping.get(it.id) || uid();
      if (Array.isArray(it.links)) it.links = it.links.map(target=>mapping.get(target)).filter(Boolean);
      if (typeof it.markdown === 'string') {
        saveNote.run(bindings({ ...it, id }, canvasId));
        continue;
      }
      const asset = find.get(it.filePath);
      if (!asset) {
        missing++;
        continue;
      }
      insert.run(id, canvasId, asset.id, it.x, it.y, it.width, it.height, it.zIndex || 0, it.groupId || null, Number(!!it.collapsed), Number(it.addedAt) || Date.now(), decoration(it));
    }
  })();
  res.status(201).json({
    canvas: toCanvas(db.prepare('SELECT * FROM canvases WHERE id = ?').get(canvasId)),
    missing,
  });
});

// ---------- 画布元素 ----------

/** 批量新增或更新画布对象（拖拽结束后一次性提交） */
app.put('/api/items/bulk', (req, res) => {
  const { canvasId, items } = req.body;
  const upsert = db.prepare(
    `INSERT INTO items (id, canvas_id, asset_id, x, y, width, height, z_index, group_id, collapsed, added_at, decoration)
     VALUES (@id, @canvasId, @assetId, @x, @y, @width, @height, @zIndex, @groupId, @collapsed, @addedAt, @decoration)
     ON CONFLICT(id) DO UPDATE SET x = @x, y = @y, width = @width, height = @height,
       z_index = @zIndex, group_id = @groupId, collapsed = @collapsed, decoration = @decoration`
  );
  db.transaction(() => {
    for (const it of items) {
      const stmt = typeof it.markdown === 'string' ? saveNote : upsert;
      stmt.run(bindings(it, canvasId));
    }
  })();
  res.json({ success: true });
});

app.post('/api/items/delete', (req, res) => {
  const del = db.prepare('DELETE FROM items WHERE id = ?');
  const delNote = db.prepare('DELETE FROM notes WHERE id = ?');
  db.transaction(() => req.body.ids.forEach((id) => {
    del.run(id);
    delNote.run(id);
  }))();
  res.json({ success: true });
});

// ---------- 文件资源 ----------

app.post('/api/platform', wrap(async (req,res) => {
  const {ids,action} = req.body;
  if (!Array.isArray(ids) || !ids.length || process.platform !== 'win32') return res.sendStatus(400);
  const lookup = db.prepare('SELECT * FROM assets WHERE id = ?');
  const rows = [...new Set(ids)].map(id=>lookup.get(id));
  if (rows.some(row=>!row)) return res.status(404).json({error:'资源不存在'});
  if (action==='copy' || action==='files') await platform.copy(rows, root, action==='copy');
  else if (action==='open' || action==='reveal') await platform.open(rows[0],action==='reveal');
  else return res.sendStatus(400);
  res.json({success:true});
}));

app.get('/api/assets/locations', (_req,res) => {
  res.json({locations:db.prepare('SELECT asset_id assetId,canvas_id canvasId,id FROM items').all()});
});

app.get('/api/assets', (_req, res) => {
  res.json({ assets: db.prepare('SELECT * FROM assets ORDER BY imported_at').all().map(toAsset) });
});

app.post(
  '/api/assets/upload',
  upload.array('files', 200),
  wrap(async (req, res) => {
    const source = req.body.source === 'clipboard' ? 'clipboard' : 'upload';
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: '没有可导入的文件' });
    const results = await mapPool(files, 6, (f) =>
      importUnique(path.resolve(f.path), f.originalname || f.filename, source)
    );
    res.status(201).json({ assets: results.filter(Boolean).map(r => r.asset) });
  })
);

app.patch('/api/assets/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: '资源不存在' });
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
    if (!row) return res.status(404).json({ error: '资源不存在' });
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
  res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
  if (media.kind(row.mime_type)==='file' || media.kind(row.mime_type)==='archive') res.attachment(row.file_name);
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
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

if (process.send) process.once('disconnect', () => process.exit(0));
app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(500).json({error:'请求处理失败，请检查文件及剩余空间'});
});
const server = app.listen(Number(PORT), '127.0.0.1', () => {
  const port = server.address().port;
  process.send?.({port});
  console.log(`Local Image Manager server running at http://localhost:${port}`);
});
// 大型视频以流式上传，不受默认五分钟请求时限影响。
server.requestTimeout = 0;
