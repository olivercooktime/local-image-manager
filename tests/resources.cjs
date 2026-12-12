const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');
const platform = require('../server/platform');

test('资源导入、跨画布复用、剪贴板数据、画框与连线', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'lim-check-'));
  const child = fork(require.resolve('../server/index.js'),[],{
    env:{...process.env,LIM_HOME:root,PORT:'0',LIM_CLIPBOARD_TEST:'1'}
  });
  t.after(async()=>{
    if (child.connected) {
      child.disconnect();
      await once(child,'exit');
    }
    fs.rmSync(root,{recursive:true,force:true});
  });
  const [{port}] = await once(child,'message');
  const url = 'http://127.0.0.1:'+port+'/api/';
  const req = async (endpoint,body,method='POST')=>{
    const params = body ? {method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}} : {};
    const r = await fetch(url+endpoint,params);
    const text = await r.text();
    assert.ok(r.ok,text);
    return JSON.parse(text);
  };
  const form = new FormData();
  const add = (name,buf)=>form.append('files',new Blob([buf]),name);
  const png = await sharp({create:{width:412,height:109,channels:3,background:'#9252bc'}}).png().toBuffer();
  add('照片 01.png',png);
  add('文档.pdf','%PDF-1.4\n%%EOF');
  add('同名.txt','a');add('同名.txt','b');add('重复.png',png);
  add('压缩包.zip',Buffer.from('504b0506'+'00'.repeat(18),'hex'));
  for (const [file,src] of [['示例.mp4','color=c=blue:size=320x180'],['声音.wav','sine=frequency=220']]) {
    const loc = path.join(root,file);
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i',src,'-t','1',loc],{windowsHide:true});
    add(file,fs.readFileSync(loc));
  }
  const res = await fetch(url+'assets/upload',{method:'POST',body:form});
  const {assets} = await res.json();
  assert.deepEqual(assets.map(a=>a.kind),['image','pdf','file','file','image','archive','video','audio']);
  assert.equal(assets[4].id,assets[0].id);
  assert.notEqual(assets[2].filePath,assets[3].filePath);
  assert.equal(assets[0].fileName,'照片 01.png');
  for (const a of assets) {
    assert.equal(path.basename(a.filePath),a.fileName);
    const r = await fetch(url+'assets/'+a.id+'/thumb');
    assert.equal(r.status,200);
    assert.ok((await r.arrayBuffer()).byteLength>0);
    if (['video','audio'].includes(a.kind)) {
      assert.ok(a.duration>=0.9);
      const clip = await fetch(url+'assets/'+a.id+'/file',{headers:{Range:'bytes=0-9'}});
      assert.equal(clip.status,206);
      assert.equal((await clip.arrayBuffer()).byteLength,10);
    }
  }
  if (process.platform==='win32') {
    process.env.LIM_CLIPBOARD_TEST='1';
    const rows = assets.map(a=>({id:a.id,file_name:a.fileName,file_path:a.filePath,mime_type:a.mimeType}));
    assert.equal(await platform.copy([rows[0]],root),'1:True');
    assert.equal(await platform.copy(rows.slice(1,4),root),'3:False');
    await req('platform',{action:'copy',ids:assets.map(a=>a.id)});
  }
  const {canvas} = await req('canvases',{name:'资料'});
  const base = {groupId:'g',x:0,y:0,width:150,height:75,zIndex:1,frame:'整理',addedAt:10};
  const items = [{...base,id:'a',assetId:assets[0].id,links:['b']},{...base,id:'b',x:200,markdown:'## 标题'}];
  await req('items/bulk',{canvasId:canvas.id,items},'PUT');
  const layout = await req('canvases/'+canvas.id+'/export');
  const imported = await req('canvases/import',layout);
  const again = await req('canvases/'+imported.canvas.id+'/items');
  assert.equal(again.items.length,2);
  assert.ok(again.items.every(i=>i.frame==='整理'));
  assert.equal(again.items.find(i=>i.links).links[0],again.items.find(i=>i.markdown).id);
  assert.equal((await req('assets/locations')).locations.length,2);
  assert.equal((await req('assets')).assets.length,7);
});
