$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$env:NO_PROXY = "127.0.0.1,localhost"

Write-Host "[sfpm-opencode-studio] 正在启动独立 COSMIC 对话工作台（opencode serve :4096 / 桥接服务 :3300 / 前端 :5176）..." -ForegroundColor Cyan

$ocHealthy = $false
try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:4096/global/health" -TimeoutSec 2 -ErrorAction Stop
    if ($resp.healthy -ne $false) { $ocHealthy = $true }
} catch {}

if ($ocHealthy) {
    Write-Host "  [1/3] opencode serve (:4096) 已在线，直接复用" -ForegroundColor Green
} else {
    Write-Host "  [1/3] 拉起 opencode serve (:4096)..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-opencode-serve.ps1")
    Start-Sleep -Seconds 2
}

Write-Host "  [2/3] 拉起后端桥接与 MCP 服务 (:3300)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-server.ps1")
Start-Sleep -Seconds 3

Write-Host "  [3/3] 拉起前端对话界面 (:5176)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-web.ps1")
Start-Sleep -Seconds 2

Write-Host "`n启动完成！请在浏览器打开: http://127.0.0.1:5176" -ForegroundColor Green
