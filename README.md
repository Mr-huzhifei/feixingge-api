# 飞星阁 · API

把百度搭子（DuMate）、千问办公（QwenWork）、TRAE Work、Qoder 四条上游，统一转成 **OpenAI / Anthropic / Google 兼容 API**，自带网页控制台管理账号、签到、积分与请求埋点。

```
Codex CLI ──── OpenAI / Responses ─┐
Claude Code ──── Anthropic ────────┼──→ api ──┬──→ 百度搭子（网页凭证）
任意客户端 ──── Google ────────────┘                 ├──→ 千问办公
                                                    ├──→ TRAE Work
                                                    └──→ Qoder
```

## 特性

- **三协议 + Responses**：OpenAI / Anthropic / Google 全覆盖，含 Codex CLI 0.155+ 只认的 `responses` 线格式
- **四通道前缀分流**：靠模型名前缀显式路由，未知前缀直接 400，不静默回落
- **零客户端依赖**：四条通道凭证均自持，不需要安装官方客户端
- **零网关依赖**：网关进程运行时只有 Node 内置模块；控制台只多一个 `playwright-core`（仅用于本地扫码登录）
- **一键部署**：裸 Docker、Docker + 宝塔反代，见 [DEPLOY.md](DEPLOY.md)

## 三种跑法

| 方式 | 端口 | 适合 | 文档 |
|---|---|---|---|
| **Docker（裸）** | 9080 / 9081 | 服务器一键起，自己接反代 | [DEPLOY.md 第一节](DEPLOY.md#一路线-a裸-docker-一键部署) |
| **Docker + 宝塔反代** | 9080 / 9081 → HTTPS | 公网访问、要证书 | [DEPLOY.md 第二～七节](DEPLOY.md#二路线-bdocker--宝塔反代含-https) |
| **本地安装器** | 9080 / 9081 | Windows/macOS 本机用，装到 `~/.api` | [AGENT.md](AGENT.md) |
| **开发实例** | 9082 / 9083 | 改代码、调通道 | `vendor/.../start-dev.bat` |

### Docker 最快起步

```bash
git clone https://github.com/Mr-huzhifei/feixingge-api.git api && cd api
cp .env.example .env && vim .env        # 填 ADMIN_PASSWORD
docker compose up -d --build
docker logs feixingge                   # 拿首次生成的密码 / API Key
```

控制台 `http://127.0.0.1:9081`，网关 `http://127.0.0.1:9080`。

## 仓库结构

```
Dockerfile              Docker 一键部署（多阶段：构建控制台 + 运行时）
docker-compose.yml      compose 定义（端口只绑 127.0.0.1）
docker-entrypoint.sh    容器入口（管理端守护循环 + 网关前台）
.env.example            部署时的密码 / API Key 模板
DEPLOY.md               ★ 部署指南（裸 Docker / Docker + 宝塔反代）
AGENT.md                本地安装器的执行说明（含机器可读 JSON 头）
README.md               本文件
install.ps1 / install.sh  本地一键安装（macOS / Linux / Windows）
scripts/
  setup.mjs             解压 + 装依赖 + 起服务 + 签发 Key
  login.mjs             拉起真实浏览器登百度，取 httpOnly cookie 写入网关
  configure.mjs         写进 CodeBuddy / Claude Code / Codex 配置
  accounts.mjs          账号登录态导出 / 导入（跨机迁移凭证）
  lib/common.mjs        公用函数
vendor/
  api.zip               上游源码（MIT，Docker 构建用这个）
  api/                  dev 实例源码（从 zip 解出，目录名 api-main）
    src/server.js       网关
    src/admin/          控制台后端
    web/                控制台前端（Vue 3 + Vite）
    start-dev.bat       dev 实例启动器（9082 + 9083）
    stable/             stable 快照
    data -> ../../data  指向仓库根 data/（运行时状态，已 gitignore）
data/                   运行时状态（API Key / 账号 / 日志）——**不入库**
```

## 客户端配置

| 客户端 | API 格式 | Base URL | 模型 |
|---|---|---|---|
| Claude Code | `anthropic` | `http://127.0.0.1:9080`（**不加** `/v1`） | `model-text` |
| Codex CLI | `openai_responses` | `http://127.0.0.1:9080/v1`（**要加** `/v1`） | `model-text` |
| OpenAI 兼容 | `openai` | `http://127.0.0.1:9080/v1` | `model-text` / `glm-5` |

```toml
# ~/.codex/config.toml
model_provider = "dumate"

[model_providers.dumate]
name = "DuMate local proxy"
base_url = "http://127.0.0.1:9080/v1"
wire_api = "responses"
requires_openai_auth = true
experimental_bearer_token = "dmk_..."
```

## 端点

| 端点 | 协议 |
|---|---|
| `POST /v1/chat/completions` | OpenAI 聊天补全 |
| `POST /v1/responses` 或 `/responses` | Responses（Codex CLI） |
| `POST /v1/messages` 或 `/messages` | Anthropic Messages |
| `GET /v1beta/models` / `POST .../generateContent` | Google Generative Language |
| `GET /v1/models` / `GET /health` | 模型列表 / 健康检查 |

## 模型路由

| 调用方传的模型名 | 路由到 |
|---|---|
| `model-text` / `glm-5` 等（无前缀） | 百度搭子 |
| `qwen/pro` / `qwen/flash` | 千问办公 |
| `traework/glm-5.2` | TRAE Work |
| `qoder/gfmodel` | Qoder |
| `workbuddy/*` | WorkBuddy |
| 未知前缀（如 `qwn/pro`） | **400 报错，不静默回落** |

## 安全

- 仓库里**没有**任何真实 cookie / API Key / 管理员口令；`data/` 全部 gitignore
- 网关默认只监听 `127.0.0.1`，公网务必走反代 + HTTPS
- 这是拿个人账号额度当 API 用，上游条款风险自负，可能触发风控

## 许可

MIT。`vendor/api.zip` 是 huzf 的原样副本，版权声明见包内 `LICENSE`。
