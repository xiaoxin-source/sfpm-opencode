param(
    [switch]$Rebuild
)
$ErrorActionPreference = "Stop"
$env:NO_PROXY = "127.0.0.1,localhost"
$serverDir = Join-Path $PSScriptRoot "server"
Set-Location $serverDir

$mainJs = Join-Path $serverDir "dist\src\main.js"
if ($Rebuild -or (-not (Test-Path $mainJs))) {
    Write-Host "[sfpm-opencode-studio] 编译 TypeScript 后端与 MCP Server..." -ForegroundColor Yellow
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$bundledNode = Join-Path $PSScriptRoot "bin\node.exe"
$nodeCmd = if (Test-Path $bundledNode) { $bundledNode } else { "node" }

Write-Host "[sfpm-opencode-studio] 启动服务（含内置静态前端与 MCP/模型代理）-> http://127.0.0.1:3300" -ForegroundColor Cyan
& $nodeCmd dist\src\main.js
