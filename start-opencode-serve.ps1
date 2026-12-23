$ErrorActionPreference = "Stop"
$Port = if ($env:OPENCODE_SERVE_PORT) { $env:OPENCODE_SERVE_PORT } else { "4096" }
$Hostname = if ($env:OPENCODE_SERVE_HOST) { $env:OPENCODE_SERVE_HOST } else { "127.0.0.1" }
$env:NO_PROXY = "127.0.0.1,localhost"

try {
    $resp = Invoke-RestMethod -Uri "http://${Hostname}:${Port}/global/health" -TimeoutSec 2 -ErrorAction Stop
    if ($resp.healthy -ne $false) {
        Write-Host "[sfpm-opencode-studio] 检测到 opencode serve 已在 http://${Hostname}:${Port} 运行 (v$($resp.version))，直接复用。" -ForegroundColor Green
        exit 0
    }
} catch {}

$bundledOc = Join-Path $PSScriptRoot "bin\opencode.exe"
if (Test-Path $bundledOc) {
    Write-Host "[sfpm-opencode-studio] 使用内置便携版 bin\opencode.exe 启动 -> http://${Hostname}:${Port}" -ForegroundColor Cyan
    & $bundledOc serve --hostname $Hostname --port $Port
    exit $LASTEXITCODE
}

$oc = Get-Command opencode -ErrorAction SilentlyContinue
if (-not $oc) {
    Write-Host "[ERROR] 未检测到 opencode 命令（也未找到内置 bin\opencode.exe）。请先执行 npm install -g opencode-ai 或使用带 -IncludeOpenCodeExe 的离线包。" -ForegroundColor Red
    exit 1
}

Write-Host "[sfpm-opencode-studio] 启动常驻 opencode serve -> http://${Hostname}:${Port}" -ForegroundColor Cyan
& $oc.Source serve --hostname $Hostname --port $Port
