# Windows 本地安装：保留当前项目位置，不需要管理员权限，不执行远程脚本。
param([switch]$NoOpen, [switch]$DesktopShortcut)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw '请先安装 Node.js 18 或以上版本，再重新运行 install.ps1。'
}
$nodeMajor = [int]((& node --version) -replace '^v(\d+).*', '$1')
if ($nodeMajor -lt 18) { throw '需要 Node.js 18 或以上版本。' }
$oldNoOpen = $env:VIBE_LEARNING_NO_OPEN
$oldDesktop = $env:VIBE_LEARNING_DESKTOP
$oldData = $env:VIBE_LEARNING_HOME
try {
    if (-not $env:VIBE_LEARNING_HOME) { $env:VIBE_LEARNING_HOME = Join-Path $PSScriptRoot 'data' }
    if ($NoOpen) { $env:VIBE_LEARNING_NO_OPEN = '1' }
    if ($DesktopShortcut) { $env:VIBE_LEARNING_DESKTOP = [Environment]::GetFolderPath('Desktop') }
    & node (Join-Path $PSScriptRoot 'setup.mjs')
    if ($LASTEXITCODE -ne 0) { throw '安装未完成，请根据上方提示处理。' }
} finally {
    $env:VIBE_LEARNING_NO_OPEN = $oldNoOpen
    $env:VIBE_LEARNING_DESKTOP = $oldDesktop
    $env:VIBE_LEARNING_HOME = $oldData
}
