const {app, BrowserWindow, dialog, Menu, shell} = require('electron');
const { fork } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

let win, server, exiting = false;
const smoke = process.argv.includes('--smoke');
const base = path.resolve(__dirname,'runtime');
const project = path.resolve(__dirname,'../../../..');
const home = process.env.LIM_HOME || (fs.existsSync(path.join(project,'data','library.db')) ? project : app.getPath('userData'));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',()=>{ if (win) { win.restore(); win.focus(); } });
  app.on('before-quit',()=>{ exiting = true; if (server?.connected) server.disconnect(); });
  app.on('window-all-closed',()=>app.quit());
  app.whenReady().then(()=>{
    Menu.setApplicationMenu(null);
    server = fork(path.join(base,'server','index.js'),[],{
      execPath:path.join(base,'node.exe'), cwd:base, windowsHide:true,
      stdio:['ignore','ignore','pipe','ipc'],
      env:{...process.env,LIM_HOME:home,PORT:smoke?'0':'39816'}
    });
    let errors = '';
    server.stderr.on('data',chunk=>errors=(errors+chunk).slice(-2048));
    server.on('exit',()=>{
      if (exiting) return;
      if (!smoke) dialog.showErrorBox('本地服务未启动',errors || '请检查端口和文件夹权限');
      app.exit(1);
    });
    server.once('message',async ({port})=>{
      const url = 'http://127.0.0.1:'+port;
      win = new BrowserWindow({
        title:'LocalCanvas · 素材画布', width:1360, height:880,minWidth:360,minHeight:440,show:false,
        backgroundColor:'#f6f7fa',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}
      });
      win.webContents.setWindowOpenHandler(({url})=>{
        if (/^https?:/.test(url)) shell.openExternal(url);
        return {action:'deny'};
      });
      win.webContents.on('will-navigate',(event,target)=>{
        if (new URL(target).origin !== url) event.preventDefault();
      });
      let closing = false;
      win.on('close',async event=>{
        if (exiting || smoke) return;
        event.preventDefault();
        if (closing) return;
        closing = true;
        try {
          const ready = await win.webContents.executeJavaScript('window.saveBeforeClose?.() ?? true');
          if (!ready) {
            await dialog.showMessageBox(win,{message:'请先完成文件导入或保存、取消文本编辑。'});
            return;
          }
          win.destroy();
        } catch {
          const answer = await dialog.showMessageBox(win,{message:'工作台保存失败',buttons:['返回画布','放弃未保存内容并退出'],cancelId:0});
          if (answer.response===1) win.destroy();
        } finally {
          closing = false;
        }
      });
      await win.loadURL(url);
      if (smoke) {
        const ok = await win.webContents.executeJavaScript("fetch('/api/canvases').then(r=>r.json()).then(r=>!!document.querySelector('.topbar') && r.canvases.length>0)");
        fs.writeFileSync(path.join(home,'desktop-smoke.txt'),String(ok));
        app.quit();
      } else win.show();
    });
  });
}
