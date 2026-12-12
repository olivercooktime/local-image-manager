const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const sharp = require('sharp');
const { randomUUID } = require('crypto');
const { kind, safeName } = require('./media');
const win = process.env.SystemRoot || 'C:\\Windows';
const native = path.join(__dirname,'native');
const bridge = path.join(native,'Clipboard.exe');

async function compile() {
  const compiler = path.join(win,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  await run(compiler,['/nologo','/target:exe','/out:'+bridge, path.join(native,'Clipboard.cs')], {windowsHide:true});
}

async function copy(rows, root, pixels=true) {
  const cache = path.join(root,'data','clipboard');
  await fs.mkdir(cache, {recursive:true});
  const files = [];
  for (const row of rows) {
    const name = safeName(row.file_name);
    const file = row.file_path;
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw Error('文件不存在');
    if (path.basename(file) === name) files.push(file);
    else {
      // 历史 UUID 文件保留原位，复制时按资源名提供只用于粘贴的副本。
      const dir = path.join(cache, row.id);
      const alias = path.join(dir, name);
      await fs.mkdir(dir, {recursive:true});
      const old = await fs.stat(alias).catch(()=>null);
      if (!old || old.size !== stat.size || old.mtimeMs < stat.mtimeMs) await fs.copyFile(file, alias);
      files.push(alias);
    }
  }
  await fs.access(bridge).catch(compile);
  const png = path.join(cache, randomUUID()+'.png');
  const args = [];
  try {
    if (pixels && rows.length===1 && kind(rows[0].mime_type)==='image') {
      await sharp(files[0]).rotate().png().toFile(png);
      args.push(png);
    }
    const task = run(bridge,args,{windowsHide:true,timeout:30000});
    task.child.stdin.on('error',()=>{});
    task.child.stdin.end(files.join('\n'),'utf8');
    const {stdout} = await task;
    return stdout.trim();
  } finally {
    await fs.rm(png,{force:true});
  }
}

async function open(row, reveal) {
  const file = row.file_path;
  await fs.access(file);
  const ext = path.extname(file).toLowerCase();
  if (!reveal && !/^\.(png|jpg|jpeg|gif|webp|bmp|avif|pdf|txt|mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm|mkv|avi|docx|xlsx|pptx)$/.test(ext))
    throw Error('该格式请在所在文件夹中打开');
  const child = execFile(path.join(win,'explorer.exe'),reveal ? ['/select,',file] : [file], {windowsHide:true});
  await new Promise((resolve,reject)=>child.once('spawn',resolve).once('error',reject));
}
module.exports = {copy,open,compile};
if (require.main === module) compile().catch(e=>{console.error(e.stdout || e.message);process.exitCode=1});
