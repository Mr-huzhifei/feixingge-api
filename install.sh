#!/usr/bin/env bash
# install.sh — macOS / Linux 一键安装
# 用法: bash install.sh [安装目录]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

echo "=== API 安装器 ==="

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] 未找到 node，请先安装 Node.js 18+" >&2
  exit 1
fi

VER="$(node -v | sed 's/^v//')"
MAJOR="${VER%%.*}"
if [ "$MAJOR" -lt 18 ]; then
  echo "[ERROR] Node 版本过低（$VER），需要 >= 18" >&2
  exit 1
fi
echo "Node $VER OK"

if [ $# -ge 1 ]; then
  node scripts/setup.mjs --dir "$1"
else
  node scripts/setup.mjs
fi

echo ""
echo "安装完成。下一步："
echo "  1) node scripts/login.mjs --phone <手机号>   收到验证码后写入 .local/code.txt"
echo "  2) node scripts/configure.mjs --target all"
