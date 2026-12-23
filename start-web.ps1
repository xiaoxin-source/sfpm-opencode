$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "web")

Write-Host "[sfpm-opencode-studio] 启动 Vue 3 对话工作台 -> http://127.0.0.1:5176" -ForegroundColor Cyan
npm run dev
