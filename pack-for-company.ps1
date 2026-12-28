param(
    [switch]$IncludeOpenCodeExe,
    [switch]$IncludeNodeExe,
    [string]$OutZip = "G:\sfpm-opencode-studio-portable.zip"
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

Write-Host "=== [1/4] 编译前端生产静态资源 (web/dist) ===" -ForegroundColor Cyan
Push-Location (Join-Path $root "web")
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Write-Host "=== [2/4] 编译后端与 MCP Server (server/dist) ===" -ForegroundColor Cyan
Push-Location (Join-Path $root "server")
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

$stageRoot = Join-Path $env:TEMP ("sfpm-studio-pack-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$stageDir = Join-Path $stageRoot "sfpm-opencode-studio"
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

try {
    Write-Host "=== [3/4] 组装免配置离线可移植目录（自动剔除本地历史对话与个人 API Key） ===" -ForegroundColor Cyan
    Copy-Item (Join-Path $root "opencode-assets") (Join-Path $stageDir "opencode-assets") -Recurse
    Copy-Item (Join-Path $root "*.ps1") $stageDir
    Copy-Item (Join-Path $root "*.bat") $stageDir -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $root "README.md") $stageDir

    # Copy web/dist (无需携带庞大的 web/node_modules，:3300 直接托管前端页面)
    New-Item -ItemType Directory -Force -Path (Join-Path $stageDir "web") | Out-Null
    Copy-Item (Join-Path $root "web\dist") (Join-Path $stageDir "web\dist") -Recurse
    Copy-Item (Join-Path $root "web\src") (Join-Path $stageDir "web\src") -Recurse
    Copy-Item (Join-Path $root "web\index.html") (Join-Path $stageDir "web\")
    Copy-Item (Join-Path $root "web\package.json") (Join-Path $stageDir "web\")
    Copy-Item (Join-Path $root "web\tsconfig.json") (Join-Path $stageDir "web\")
    Copy-Item (Join-Path $root "web\vite.config.ts") (Join-Path $stageDir "web\")

    # Copy server (携带纯 JS 的 server/node_modules 与编译好的 server/dist，不含 server/data 个人数据)
    $stageServer = Join-Path $stageDir "server"
    New-Item -ItemType Directory -Force -Path $stageServer | Out-Null
    Copy-Item (Join-Path $root "server\dist") (Join-Path $stageServer "dist") -Recurse
    Copy-Item (Join-Path $root "server\src") (Join-Path $stageServer "src") -Recurse
    Copy-Item (Join-Path $root "server\test") (Join-Path $stageServer "test") -Recurse
    Copy-Item (Join-Path $root "server\node_modules") (Join-Path $stageServer "node_modules") -Recurse
    Copy-Item (Join-Path $root "server\package.json") $stageServer
    Copy-Item (Join-Path $root "server\package-lock.json") $stageServer -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $root "server\tsconfig.json") $stageServer

    # 可选打包共享 .opencode 离线依赖种子（不含个人对话/API Key），让公司内网首个新会话也能秒级离线建会话
    $seedSrc = Join-Path $root "server\data\opencode-deps-seed"
    if (-not (Test-Path (Join-Path $seedSrc "node_modules"))) {
        $wsRoot = Join-Path $root "server\data\workspaces"
        if (Test-Path $wsRoot) {
            foreach ($d in (Get-ChildItem $wsRoot -Directory -ErrorAction SilentlyContinue)) {
                $cand = Join-Path $d.FullName ".opencode"
                if ((Test-Path (Join-Path $cand "package.json")) -and (Test-Path (Join-Path $cand "node_modules"))) {
                    $seedSrc = $cand
                    break
                }
            }
        }
    }
    if ((Test-Path (Join-Path $seedSrc "package.json")) -and (Test-Path (Join-Path $seedSrc "node_modules"))) {
        $seedDst = Join-Path $stageServer "data\opencode-deps-seed"
        New-Item -ItemType Directory -Force -Path $seedDst | Out-Null
        foreach ($fn in @("package.json", "package-lock.json", "bun.lock", "bun.lockb")) {
            $fp = Join-Path $seedSrc $fn
            if (Test-Path $fp) { Copy-Item $fp $seedDst }
        }
        Copy-Item (Join-Path $seedSrc "node_modules") (Join-Path $seedDst "node_modules") -Recurse
        Write-Host "  -> 已打包离线 .opencode 依赖种子（新会话免联网秒启）" -ForegroundColor Green
    }

    if ($IncludeOpenCodeExe -or $IncludeNodeExe) {
        $binDir = Join-Path $stageDir "bin"
        New-Item -ItemType Directory -Force -Path $binDir | Out-Null

        if ($IncludeOpenCodeExe) {
            $ocCmd = Get-Command opencode -ErrorAction SilentlyContinue
            $ocExe = $null
            if ($ocCmd) {
                if ($ocCmd.Source -like "*.exe") {
                    $ocExe = $ocCmd.Source
                } else {
                    $candidate = Join-Path (Split-Path $ocCmd.Source -Parent) "node_modules\opencode-ai\bin\opencode.exe"
                    if (Test-Path $candidate) { $ocExe = $candidate }
                }
            }
            if ($ocExe -and (Test-Path $ocExe)) {
                Write-Host "  -> 已打包内置 opencode.exe ($ocExe)" -ForegroundColor Green
                Copy-Item $ocExe (Join-Path $binDir "opencode.exe")
            } else {
                Write-Warning "未自动定位到 opencode.exe，公司电脑需提前安装 opencode-ai"
            }
        }

        if ($IncludeNodeExe) {
            $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
            if ($nodeCmd -and (Test-Path $nodeCmd.Source)) {
                Write-Host "  -> 已打包内置 node.exe ($($nodeCmd.Source))" -ForegroundColor Green
                Copy-Item $nodeCmd.Source (Join-Path $binDir "node.exe")
            }
        }
    }

    Write-Host "=== [4/4] 压缩生成便携包 -> $OutZip ===" -ForegroundColor Cyan
    if (Test-Path $OutZip) { Remove-Item $OutZip -Force }
    Compress-Archive -Path $stageDir -DestinationPath $OutZip -CompressionLevel Optimal
    $sizeMb = [Math]::Round((Get-Item $OutZip).Length / 1MB, 2)
    Write-Host "`n打包成功！文件位置: $OutZip ($sizeMb MB)" -ForegroundColor Green
} finally {
    if (Test-Path $stageRoot) {
        Remove-Item $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
