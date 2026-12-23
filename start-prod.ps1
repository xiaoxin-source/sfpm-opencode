$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$env:NO_PROXY = "127.0.0.1,localhost"

Write-Host "[sfpm-opencode-studio] 启动精简部署模式（仅需 opencode serve :4096 + 一体化前后端服务 :3300）..." -ForegroundColor Cyan

$ocHealthy = $false
try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:4096/global/health" -TimeoutSec 2 -ErrorAction Stop
    if ($resp.healthy -ne $false) { $ocHealthy = $true }
} catch {}

if ($ocHealthy) {
    Write-Host "  [1/2] opencode serve (:4096) 已在线，直接复用" -ForegroundColor Green
} else {
    Write-Host "  [1/2] 拉起 opencode serve (:4096)..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-opencode-serve.ps1")
    Start-Sleep -Seconds 2
}

Write-Host "  [2/2] 拉起一体化前后端服务 (:3300)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-server.ps1")
Start-Sleep -Seconds 2

Write-Host "`n启动完成！请在公司电脑浏览器直接打开: http://127.0.0.1:3300" -ForegroundColor Green
