const path = require('node:path');
const sharp = require('sharp');
const run = require('node:util').promisify(require('node:child_process').execFile);
const types = {
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml',
  avif:'image/avif', tif:'image/tiff', tiff:'image/tiff',
  mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', wav:'audio/wav', ogg:'audio/ogg', flac:'audio/flac', opus:'audio/ogg',
  mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime', mkv:'video/x-matroska', avi:'video/x-msvideo', m4v:'video/mp4',
  pdf:'application/pdf', zip:'application/zip', rar:'application/vnd.rar', '7z':'application/x-7z-compressed',
  gz:'application/gzip', tar:'application/x-tar', txt:'text/plain', md:'text/markdown', csv:'text/csv'
};
function safeName(name) {
  let clean = path.win32.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean)) clean = '_'+clean;
  return clean || 'file';
}
function kind(mime) {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime==='application/pdf') return 'pdf';
  if (/zip|rar|tar|7z/.test(mime)) return 'archive';
  return 'file';
}
function mime(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  return Object.hasOwn(types,ext) ? types[ext] : 'application/octet-stream';
}
const options = {windowsHide:true,timeout:15000, maxBuffer:12*1024*1024};
async function inspect(file, name) {
  const type = mime(name);
  const category = kind(type);
  if (category==='image') {
    const m = await sharp(file).metadata().catch(()=>null);
    if (m?.width && m.height) return [type,...(m.orientation>=5 ? [m.height,m.width] : [m.width,m.height]), null];
    return ['application/octet-stream',360,180,null];
  }
  if (category==='video'||category==='audio') {
    try {
      const {stdout} = await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration:stream=codec_type,width,height','-of','json',file],options);
      const info = JSON.parse(stdout);
      const video = category==='video' && info.streams?.find(s=>s.codec_type==='video');
      return [type,video?.width||360,video?.height||180,Number(info.format?.duration)||null];
    } catch { /* 没有 ffprobe 时仍可以导入和播放 */ }
  }
  return [type,360,180,null];
}
function escapeXml(text) {
  return text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
async function cover(asset,size,target) {
  const category = kind(asset.mime_type);
  if (category==='video') {
    try {
      const {stdout} = await run('ffmpeg',['-v','error','-protocol_whitelist','file,pipe','-i',asset.file_path,
        '-frames:v','1','-vf','scale='+size+':-2','-f','image2pipe','-vcodec','mjpeg','-'],{...options,encoding:'buffer'});
      await sharp(stdout).webp().toFile(target);
      return;
    } catch { /* 回退至文件卡片 */ }
  }
  const color = {audio:'#087d74',video:'#354789',pdf:'#bc4337',archive:'#915f16',file:'#5e57a2'}[category];
  const ext = escapeXml(path.extname(asset.file_name).slice(1,10).toUpperCase()||'FILE');
  const chars = Array.from(asset.file_name);
  const title = escapeXml(chars.slice(0,15).join('')+(chars.length>15?'…':''));
  const svg = '<svg width="720" height="360" xmlns="http://www.w3.org/2000/svg"><rect width="720" height="360" rx="22" fill="#fff"/>'+
    '<rect x="1" y="1" width="718" height="358" rx="22" stroke="#dedfec" stroke-width="2" fill="none"/>'+
    '<g font-family="Microsoft YaHei, sans-serif" font-size="36"><text x="44" y="85" font-weight="bold" fill="'+color+'">'+ext+'</text>'+
    '<text x="44" y="188" fill="#262939">'+title+'</text><text x="44" y="284" fill="#70748a" font-size="28">'+
    Math.ceil(asset.file_size/1024)+' KB'+(asset.duration?'    /    '+Math.round(asset.duration)+' s':'')+'</text></g></svg>';
  await sharp(Buffer.from(svg)).resize(Math.min(size,720)).webp().toFile(target);
}
module.exports = {safeName,mime,kind,inspect,cover};
