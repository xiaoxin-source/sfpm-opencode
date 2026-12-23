param(
    [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$env:NO_PROXY = "127.0.0.1,localhost"

Write-Host "[sfpm-opencode-studio] 启动部署模式（拉取最新代码后自动重新编译前后端并启动）..." -ForegroundColor Cyan

$bundledNode = Join-Path $root "bin\node.exe"
$nodeCmd = if (Test-Path $bundledNode) { $bundledNode } else { "node" }
$npmCmd = Get-Command npm -ErrorAction SilentlyContinue

function Invoke-WebBuild {
    $webDir = Join-Path $root "web"
    Push-Location $webDir
    try {
        if (-not (Test-Path (Join-Path $webDir "node_modules"))) {
            if ($npmCmd) {
                Write-Host "  -> 未检测到 web/node_modules，正在执行 npm install..." -ForegroundColor Yellow
                & npm install
                if ($LASTEXITCODE -ne 0) { throw "web npm install 失败 (exit $LASTEXITCODE)" }
            } else {
                throw "未检测到 web/node_modules 且系统未安装 npm，请先安装 Node.js 或拷入 web/node_modules"
            }
        }
        $viteBin = Join-Path $webDir "node_modules\vite\bin\vite.js"
        if (Test-Path $viteBin) {
            & $nodeCmd $viteBin build
        } elseif ($npmCmd) {
            & npm run build
        } else {
            throw "未找到 vite 编译入口，请先在 web 目录执行 npm install"
        }
        if ($LASTEXITCODE -ne 0) { throw "前端 web 编译失败 (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

function Invoke-ServerBuild {
    $serverDir = Join-Path $root "server"
    Push-Location $serverDir
    try {
        if (-not (Test-Path (Join-Path $serverDir "node_modules"))) {
            if ($npmCmd) {
                Write-Host "  -> 未检测到 server/node_modules，正在执行 npm install..." -ForegroundColor Yellow
                & npm install
                if ($LASTEXITCODE -ne 0) { throw "server npm install 失败 (exit $LASTEXITCODE)" }
            } else {
                throw "未检测到 server/node_modules 且系统未安装 npm，请先安装 Node.js 或拷入 server/node_modules"
            }
        }
        $tscBin = Join-Path $serverDir "node_modules\typescript\bin\tsc"
        if (Test-Path $tscBin) {
            & $nodeCmd $tscBin
        } elseif ($npmCmd) {
            & npm run build
        } else {
            throw "未找到 tsc 编译入口，请先在 server 目录执行 npm install"
        }
        if ($LASTEXITCODE -ne 0) { throw "后端 server 编译失败 (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

if (-not $SkipBuild) {
    Write-Host "  [1/4] 重新编译前端生产资源 (web/dist)..." -ForegroundColor Cyan
    Invoke-WebBuild

    Write-Host "  [2/4] 重新编译后端与 MCP Server (server/dist)..." -ForegroundColor Cyan
    Invoke-ServerBuild
} else {
    Write-Host "  [1-2/4] 已指定 -SkipBuild，跳过前后端编译" -ForegroundColor Yellow
}

# Stop existing :3300 backend process if running so the new build binds cleanly
try {
    $existingConns = Get-NetTCPConnection -LocalPort 3300 -State Listen -ErrorAction SilentlyContinue
    if ($existingConns) {
        $pids = $existingConns | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($procId in $pids) {
            if ($procId -gt 0) {
                Write-Host "  -> 检测到旧的 :3300 服务进程 (PID $procId)，正在关闭以加载最新代码..." -ForegroundColor Yellow
                Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
            }
        }
        Start-Sleep -Seconds 1
    }
} catch {}

$ocHealthy = $false
try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:4096/global/health" -TimeoutSec 2 -ErrorAction Stop
    if ($resp.healthy -ne $false) { $ocHealthy = $true }
} catch {}

if ($ocHealthy) {
    Write-Host "  [3/4] opencode serve (:4096) 已在线，直接复用" -ForegroundColor Green
} else {
    Write-Host "  [3/4] 拉起 opencode serve (:4096)..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-opencode-serve.ps1")
    Start-Sleep -Seconds 2
}

Write-Host "  [4/4] 拉起最新版一体化前后端服务 (:3300)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $root "start-server.ps1")
Start-Sleep -Seconds 2

Write-Host "`n启动完成！请在浏览器打开: http://127.0.0.1:3300" -ForegroundColor Green
