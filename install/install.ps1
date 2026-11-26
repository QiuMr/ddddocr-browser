# 验证码助手 · 安装脚本（Windows）
# 用法：双击 一键安装.bat，或  powershell -ExecutionPolicy Bypass -File install.ps1
param(
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $here '验证码助手'
if (-not (Test-Path (Join-Path $src 'manifest.json'))) {
  throw "找不到扩展目录：$src （请把 验证码助手 文件夹和本脚本放在同一个目录）"
}

$dstRoot = Join-Path $env:LOCALAPPDATA 'ddddocr-browser'
$dst = Join-Path $dstRoot 'extension'
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
New-Item -ItemType Directory -Path $dst -Force | Out-Null
Copy-Item (Join-Path $src '*') -Destination $dst -Recurse -Force

$candidates = @(
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
)
$browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $browser) { throw '没找到 Edge 或 Chrome，请手动加载扩展' }

$launcher = Join-Path $here '试用-带助手启动.bat'
$lines = @(
  '@echo off',
  'chcp 65001 >nul',
  ('start "" "{0}" --user-data-dir="{1}\profile" --load-extension="{1}\extension" --disable-extensions-except="{1}\extension" --no-first-run --no-default-browser-check' -f $browser, $dstRoot)
)
Set-Content -Path $launcher -Value ($lines -join "`r`n") -Encoding UTF8

$uninst = Join-Path $here '一键卸载.bat'
$lines2 = @(
  '@echo off',
  'chcp 65001 >nul',
  'echo 正在移除 ddddocr-browser ...',
  ('rmdir /s /q "{0}"' -f $dstRoot),
  'echo 完成。别忘了到扩展页移除「验证码助手」。',
  'pause'
)
Set-Content -Path $uninst -Value ($lines2 -join "`r`n") -Encoding UTF8

Write-Host ''
Write-Host ('已复制到：' + $dst) -ForegroundColor Green
Write-Host ('浏览器：' + $browser) -ForegroundColor Green
Write-Host ''
Write-Host '接下来 3 步：' -ForegroundColor Cyan
Write-Host '  1. 在打开的扩展页右上角打开「开发者模式」'
Write-Host '  2. 点「加载已解压的扩展程序」'
Write-Host ('  3. 选中这个目录：' + $dst)
Write-Host ''
Write-Host '不想动现有浏览器？双击「试用-带助手启动.bat」用独立配置直接跑。'
Write-Host ''

if (-not $NoLaunch) {
  if ($browser -match 'msedge') { Start-Process $browser 'edge://extensions/' }
  else { Start-Process $browser 'chrome://extensions/' }
}
