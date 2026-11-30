#!/bin/sh
set -e

GATEWAY_PORT="${GATEWAY_PORT:-9080}"
ADMIN_PORT="${ADMIN_PORT:-9081}"
mkdir -p /app/data

# 管理端守护循环：容器主进程是网关，管理端是后台进程，挂了不能让容器假死——
# 退出了就自动拉起。首次启动若设了 ADMIN_PASSWORD 则用它预设密码。
admin_loop() {
  ARGS=""
  if [ -n "$ADMIN_PASSWORD" ] && [ ! -f /app/data/admin-users.json ]; then
    ARGS="--reset-admin --password=$ADMIN_PASSWORD"
    echo "[entrypoint] 首次启动，使用 ADMIN_PASSWORD 预设管理员密码"
  fi
  while true; do
    DUMATE_ADMIN_HOST=0.0.0.0 \
    DUMATE_ADMIN_PORT="$ADMIN_PORT" \
    DUMATE_ADMIN_GATEWAY_PORT="$GATEWAY_PORT" \
    DUMATE_ADMIN_DATA=/app/data \
    node src/admin/server.js $ARGS
    echo "[entrypoint] 管理端退出，5 秒后自动重启…"
    sleep 5
    ARGS=""   # 首次 reset 之后不再重复 reset
  done
}
admin_loop &
ADMIN_LOOP_PID=$!

# 可选预设 API Key（留空则网关首次自动生成并打印到日志）
# .env 里的 API_KEY 就是网关读的 API_KEY，这里原样透传。
if [ -n "$API_KEY" ]; then
  export API_KEY="$API_KEY"
  echo "[entrypoint] 使用 API_KEY 预设网关鉴权"
fi

# 网关前台（容器主进程，退出则容器退出并触发 restart: unless-stopped）
API_HOST=0.0.0.0 \
API_PORT="$GATEWAY_PORT" \
node src/server.js

# 网关退出后收尾管理端守护循环
kill "$ADMIN_LOOP_PID" 2>/dev/null || true
wait "$ADMIN_LOOP_PID" 2>/dev/null || true
