const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'localcanvas-test-'));
const release = path.resolve(__dirname, 'src-tauri/target/release');
const bin = process.platform === 'win32' ? path.join(release, 'localcanvas.exe')
  : path.join(release, 'bundle/macos/LocalCanvas.app/Contents/MacOS/localcanvas');
fs.copyFileSync(path.join(__dirname, 'src-tauri/icons/32x32.png'), path.join(root, '测试 图片.png'));
const result = spawnSync(bin, [], {
  env: { ...process.env, LIM_SMOKE: '1', LIM_HOME: root },
  timeout: 90000, stdio: 'inherit', killSignal: 'SIGKILL'
});
if (result.error) throw result.error;
if (result.status !== 0 || !fs.existsSync(path.join(root, 'smoke.ok'))) {
  throw new Error('WebView failed to initialize: exit ' + result.status);
}
console.log('WebView, database, asset and thumbnail protocols initialized');
