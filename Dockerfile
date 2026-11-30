# 飞星阁控制台（api）Docker 一键部署
#
# 用法：
#   docker compose up -d --build
#   国内网络加速：
#   docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
#
# 起好后：
#   控制台  http://127.0.0.1:9081  （admin 密码首次打印在 docker logs，或用 ADMIN_PASSWORD 预设）
#   网关    http://127.0.0.1:9080  （API Key 首次自动生成并打印，或用 API_KEY 预设）

ARG NPM_REGISTRY=

# ---------- 阶段 1：构建管理端前端 ----------
FROM node:20-alpine AS web
ARG NPM_REGISTRY=
WORKDIR /src
COPY vendor/api.zip /tmp/src.zip
RUN apk add --no-cache unzip \
 && unzip -q /tmp/src.zip -d /tmp/u \
 && mv /tmp/u/api-main/web /src/web \
 && rm -rf /tmp/u /tmp/src.zip
WORKDIR /src/web
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi \
 && npm install --no-audit --no-fund --loglevel=error \
 && npm run build

# ---------- 阶段 2：运行时 ----------
FROM node:20-alpine
ARG NPM_REGISTRY=
ENV NODE_ENV=production
WORKDIR /app

COPY vendor/api.zip /tmp/src.zip
RUN apk add --no-cache unzip \
 && unzip -q /tmp/src.zip -d /tmp/u \
 && mv /tmp/u/api-main/src /app/src \
 && mv /tmp/u/api-main/package.json /app/package.json \
 && mv /tmp/u/api-main/LICENSE /app/LICENSE \
 && rm -rf /tmp/u /tmp/src.zip

# 根依赖：playwright-core（管理端登录器顶层 require 需要；容器内不弹浏览器，登录走网页粘贴 cookie）
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi \
 && npm install --omit=dev --no-audit --no-fund --loglevel=error

# 管理端前端产物
COPY --from=web /src/web/dist /app/web/dist

# 启动脚本（去 CRLF，防 Windows 检出）
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 9080 9081
ENTRYPOINT ["docker-entrypoint.sh"]
