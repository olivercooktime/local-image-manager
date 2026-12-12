$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
$cache = Join-Path $PWD 'node_modules/.lim-desktop'
$zip = Join-Path $cache 'win.zip'
$target = Join-Path $PWD 'release/Workspace'
$bundle = Join-Path $target 'resources/app'
$runtime = Join-Path $bundle 'runtime'
$node = "$env:NVM_HOME/v20.20.0/node.exe"
if ($env:GITHUB_ACTIONS -or !(Test-Path $node)) { $node = (Get-Command node.exe).Source }
& $node -e "require('better-sqlite3')(':memory:').close();require('sharp')"
if ($LASTEXITCODE) { throw 'Use the Node runtime matching better-sqlite3.' }
if (!(Test-Path $zip)) {
  New-Item -ItemType Directory -Force $cache | Out-Null
  curl.exe -fLsS --retry 2 https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip -o $zip
}
if ((Get-FileHash $zip).Hash -ne '911CF1D9F6F0AF55971F53A3E316B5C22706EABA6C54095F976446932C3CFD82') { throw 'Electron checksum mismatch' }
if (!(Test-Path "$target/Workspace.exe")) {
  New-Item -ItemType Directory -Force $target | Out-Null
  tar.exe -xf $zip -C $target
  if ($LASTEXITCODE) { throw 'Cannot unpack Electron' }
  Rename-Item -LiteralPath "$target/electron.exe" -NewName 'Workspace.exe'
}
& $node server/platform.js
if ($LASTEXITCODE) { throw 'Cannot build clipboard helper' }
New-Item -ItemType Directory -Force "$runtime/client","$runtime/node_modules" | Out-Null
Copy-Item desktop/main.cjs $bundle -Force
'{"name":"local-media-workspace","main":"main.cjs","version":"1.0.0"}' | Set-Content "$bundle/package.json" -Encoding ASCII
Copy-Item $node "$runtime/node.exe" -Force
Copy-Item server $runtime -Force -Recurse
Copy-Item client/dist "$runtime/client" -Force -Recurse
$deps = npm.cmd ls --omit=dev --parseable --all
if ($LASTEXITCODE) { throw 'Check npm dependencies' }
foreach ($dep in $deps) {
  if (!$dep.StartsWith("$PWD\node_modules\")) { continue }
  $rel = $dep.Substring($PWD.Path.Length+1)
  if ($rel -match '\\node_modules\\') { continue }
  $parent = Split-Path (Join-Path $runtime $rel)
  New-Item -ItemType Directory -Force $parent | Out-Null
  Copy-Item -LiteralPath $dep -Destination $parent -Recurse -Force
}
Write-Output "$target/Workspace.exe"
