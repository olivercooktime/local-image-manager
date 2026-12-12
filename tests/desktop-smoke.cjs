const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const dir = path.resolve('release/LocalCanvas');
for (const file of ['data','library','uploads','.env.local']) {
  assert.ok(!fs.existsSync(path.join(dir,'resources/app/runtime',file)), 'Unexpected local data: ' + file);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(),'lim-smoke-'));
execFileSync(path.join(dir,'LocalCanvas.exe'), ['--smoke','--disable-gpu','--user-data-dir='+path.join(home,'profile')], {
  windowsHide: true, timeout: 90000, env: { ...process.env, LIM_HOME: home },
});
assert.equal(fs.readFileSync(path.join(home,'desktop-smoke.txt'),'utf8'),'true');
console.log('Desktop UI and local API are ready.');
