# 飞星阁控制台 · Docker 部署指南

把飞星阁控制台（api）部署到云服务器。网关（API）和控制台只监听本机回环，公网访问通过反代 + HTTPS。

本指南分两条路线，按需要选一条：

| 路线 | 适合 | 公网入口 | 篇幅 |
|---|---|---|---|
| **A · 裸 Docker 一键部署** | 只在内网/本机用；或已有自己的 nginx/Caddy | 自己决定（默认不暴露） | 第一节 |
| **B · Docker + 宝塔反代** | 需要 HTTPS 公网访问；已有宝塔面板 | 宝塔站点 → 反代到 9080/9081 | 第二～七节 |

两条路线**底座完全相同**（同一份 `Dockerfile` / `docker-compose.yml` / `data/` 卷），区别只在“谁来做 TLS 和反代”。

---

## 前置条件（两条路线通用）

| 项 | 要求 |
|---|---|
| 服务器 | Ubuntu 22.04 / Debian 12 推荐（任何 Docker 主机都行） |
| Docker | Docker 24+ 与 Compose v2（`docker compose version` 能跑） |
| 资源 | 最低 1C1G；`--build` 阶段约需 1.5GB 空闲内存 |
| 网络 | 构建时能访问 npm registry（国内可换镜像，见下） |

---

## 一、路线 A：裸 Docker 一键部署

### 1. 拉代码 + 配密码

```bash
git clone https://github.com/Mr-huzhifei/feixingge-api.git api
cd api

cp .env.example .env
vim .env
```

`.env` 两个值，**公网务必用强密码**：

```ini
# 管理员初始密码（>=12 位，含大小写+数字+符号）；留空则首次随机生成
ADMIN_PASSWORD=ChangeMe_Str0ng!

# 网关 API Key（可选，形如 dmk_xxx）；留空则首次自动生成并打印
API_KEY=
```

### 2. 一键构建 + 启动

```bash
docker compose up -d --build
```

> 国内网络慢的话：
>
> ```bash
> docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
> docker compose up -d
> ```

构建会做三件事：
1. 从 `vendor/api.zip` 解出源码；
2. 构建管理端前端（Vite + Vue）；
3. 装 `playwright-core` 运行依赖（容器内不弹浏览器，登录靠网页粘 cookie）。

### 3. 拿首次凭证

```bash
docker logs feixingge
```

日志里会出现：
- **管理员密码**：`.env` 里设了就只显示提示，没设就是一行随机口令（**只打印一次**）；
- **API Key**：形如 `dmk_...`，`.env` 里设了 `API_KEY` 就用你设的那个。

### 4. 验证

```bash
# 控制台（本机）
curl -fsS http://127.0.0.1:9081/api/admin/healthz

# 网关（本机），key 换成日志里的 dmk_...
curl http://127.0.0.1:9080/health
curl http://127.0.0.1:9080/v1/chat/completions \
  -H "Authorization: Bearer dmk_你的key" \
  -H "Content-Type: application/json" \
  -d '{"model":"model-text","messages":[{"role":"user","content":"ping"}]}'
```

返回 200 且 `channels.<通道>.ready=true` 才算真通。注意 `dumate`（百度搭子）通道需要先在控制台绑网页账号，否则返回 503，属于正常状态。

### 5. 公网入口

路线 A 默认**不暴露公网**（端口只绑 127.0.0.1）。要对外，两种做法：

- **已有 nginx / Caddy**：直接反代到 `127.0.0.1:9081`（控制台）与 `127.0.0.1:9080`（网关），并配好证书；
- **直接用 IP + 端口**（不推荐，会明文传 Key）：把 compose 的 `ports` 改成 `"9081:9081"` / `"9080:9080"`，并在安全组放行。**至少给网关套一层 HTTPS 反代**，否则 API Key 在公网裸奔。

---

## 二、路线 B：Docker + 宝塔反代（含 HTTPS）

假设你有：
- 一台已装 Docker 的云服务器；
- 已装宝塔面板（bt.cn 一键脚本）；
- 至少 1 个域名，能申请 SSL 证书。

下面用 `fxg.example.com`（控制台）和 `api.example.com`（网关）举例，替换成你自己的域名。

### 1. 服务器准备

```bash
# 宝塔装好后，先装 Docker（宝塔「软件商店 → Docker」，或官方脚本）
curl -fsSL https://get.docker.com | sh
docker compose version   # 确认是 v2
```

**安全组只放行 22 / 80 / 443**；9080 / 9081 **不要**在安全组打开——它们只给本机反代用。

### 2. 部署容器（同路线 A 第 1～2 步）

```bash
git clone https://github.com/Mr-huzhifei/feixingge-api.git /opt/api
cd /opt/api
cp .env.example .env
vim .env                 # 填 ADMIN_PASSWORD 强密码；API_KEY 可留空
docker compose up -d --build
docker logs feixingge    # 记下首次生成的密码 / API Key
```

### 3. 宝塔建站 + SSL

宝塔面板 → **网站 → 添加站点**：

| 站点 | 域名 | 根目录 | PHP |
|---|---|---|---|
| 控制台 | `fxg.example.com` | 任意空目录（不会用到） | 纯静态 |
| 网关 | `api.example.com` | 同上 | 纯静态 |

两个站点都去 **SSL → Let's Encrypt → 申请**，并开启「强制 HTTPS」。

> 只有一个域名也行：用 `fxg.example.com` 反代控制台，再用子路径 `/gateway/` 反代网关（需要在网关侧处理子路径，比较麻烦）。**建议两个域名**，省得跟路径打交道。

### 4. 宝塔反向代理

#### 4.1 控制台

站点 `fxg.example.com` → **反向代理 → 添加反向代理**：

```
代理名称:   dumate-admin
目标 URL:   http://127.0.0.1:9081
发送域名:   $host
```

同样在该反代的 `location /` 里补两行，让控制台拿到访客真实 IP 与协议（容器默认 `DUMATE_TRUST_PROXY=1`，只信任来自内网/回环的代理头）：

```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
```

不加的话，所有访客在控制台眼里都是同一个代理 IP：任何人连错 5 次密码就会把管理员一起锁 10 分钟，审计日志里的 IP 也没有意义。加了 `X-Forwarded-Proto` 后，HTTPS 访问时会话 cookie 自动带 `Secure`。

保存后访问 `https://fxg.example.com/` 应看到控制台登录页。

#### 4.2 网关（API）

站点 `api.example.com` → **反向代理 → 添加反向代理**：

```
代理名称:   dumate-gateway
目标 URL:   http://127.0.0.1:9080
发送域名:   $host
```

**必须额外改 nginx 配置**（宝塔反代默认不带这几项，流式响应会被缓冲成一次性吐出）：

```nginx
# 在 网站 → 配置文件 → 反代生成的 location / 里补充：
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 300s;
proxy_send_timeout 300s;
proxy_http_version 1.1;
proxy_set_header Connection "";
```

改完在宝塔里「重载配置」。

### 5. 客户端填什么

| 客户端 | Base URL | API Key | 模型 |
|---|---|---|---|
| Claude Code / 通用 Anthropic | `https://api.example.com`（**不加** `/v1`） | `dmk_...` | `model-text` |
| Codex CLI（responses） | `https://api.example.com/v1`（**要加** `/v1`） | `dmk_...` | `model-text` |
| OpenAI 兼容客户端 | `https://api.example.com/v1` | `dmk_...` | `model-text` |

Codex 的 `~/.codex/config.toml` 示例：

```toml
model_provider = "dumate"

[model_providers.dumate]
name = "DuMate (self-hosted)"
base_url = "https://api.example.com/v1"
wire_api = "responses"
requires_openai_auth = true
experimental_bearer_token = "dmk_你的key"
```

---

## 三、绑定百度账号（香港/海外云的大坑）

容器里**没有浏览器**，只能网页手动粘 cookie：

1. **在你本地电脑**的浏览器登录百度搭子（DuMate）；
2. 打开 `https://fxg.example.com` →「账号管理」→「添加」→「手动粘贴 cookie」；
3. 按页面提示，把浏览器里对应域名的 cookie 整段粘贴进去（需要包含 `BDUSS`、`bce-long-term-sessionid` 等）。

> **⚠ 异地登录风控**：海外服务器访问百度，等于你的账号从海外 IP 登录，百度大概率弹滑块/短信验证，甚至临时冻结。这是百度风控，不是本项目问题。建议：
> - 用一个不心疼的百度账号跑额度；
> - cookie 一般几周过期，过期后重复这一步；
> - 频繁被风控就换国内节点部署，或用国内中转。

**不绑也能用**：`workbuddy` / `traework` / `qoder` 通道有自己的 OAuth 登录态，在控制台「登录态」页扫码/设备码登录即可，跟百度无关。

---

## 四、登录控制台

1. 浏览器打开 `https://fxg.example.com`
2. 用户名 `huzf`，密码是 `.env` 里的（或 `docker logs feixingge` 里的）
3. 进去后立刻在「账户管理」里改一次密码

---

## 五、日常运维

```bash
docker compose ps                 # 状态
docker logs -f feixingge          # 实时日志
docker compose restart            # 重启
docker compose down               # 停止（数据在 ./data，不丢）
docker compose up -d --build      # 更新镜像后重建
```

- **数据全在 `./data/`**：管理员账号、API Key、各通道登录态都在这里，备份这个目录就够了；
- **务必定期备份 `./data/`**，尤其 `keys.json`、`*-accounts.json`、`web-accounts.json`；
- 日志已做轮转（10MB × 3），不会撑爆磁盘；
- 管理端进程挂了会被 entrypoint 自动拉起；网关挂了容器退出 → `restart: unless-stopped` 自动重启。

---

## 六、常见问题

| 现象 | 处理 |
|---|---|
| 域名 502 | 容器没起来：`docker compose ps` + `docker logs feixingge` |
| 控制台能开但登录 401 | 密码不对；`docker compose exec feixingge node src/admin/server.js --reset-admin --password=新密码` |
| 模型请求 401 | API Key 没配对；控制台「API Key」页查看/复制 |
| 模型请求 503（dumate） | 网页账号池没号或 cookie 过期，见第三节 |
| 流式回复卡住/一次性吐出 | 反代没关 `proxy_buffering`，见 4.2 |
| 搭子通道频繁冷却 | 百度异地风控，见第三节 |
| 端口冲突 | 改 `.env` 加 `GATEWAY_PORT` / `ADMIN_PORT`，同步改 compose 的 `ports` 和宝塔反代目标 |
| 构建很慢/超时 | 用 `--build-arg NPM_REGISTRY=https://registry.npmmirror.com` |

---

## 七、升级与回滚

```bash
git pull
docker compose up -d --build     # 数据在 ./data，升级不动凭证
```

回滚：`git checkout <旧提交> && docker compose up -d --build`。

> 升级前建议 `tar czf data-$(date +%F).tar.gz data/` 先打一份数据备份。
