# install.ps1 — Windows 一键安装
# 用法: .\install.ps1 [-Dir <安装目录>] [-GatewayPort 9080] [-AdminPort 9081]
param(
  [string]$Dir = "",
  [int]$GatewayPort = 9080,
  [int]$AdminPort = 9081
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "=== API 安装器 ===" -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "[ERROR] 未找到 node，请先安装 Node.js 18+" -ForegroundColor Red
  exit 1
}
$ver = (& node -v).TrimStart('v')
$major = [int]($ver.Split('.')[0])
if ($major -lt 18) {
  Write-Host "[ERROR] Node 版本过低（$ver），需要 >= 18" -ForegroundColor Red
  exit 1
}
Write-Host "Node $ver OK"

$setupArgs = @("scripts/setup.mjs", "--gateway-port", $GatewayPort, "--admin-port", $AdminPort)
if ($Dir -ne "") { $setupArgs += @("--dir", $Dir) }

& node @setupArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "安装完成。下一步：" -ForegroundColor Green
Write-Host "  1) node scripts/login.mjs --phone <手机号>   然后收到验证码后写入 .local/code.txt"
Write-Host "  2) node scripts/configure.mjs --target all"
