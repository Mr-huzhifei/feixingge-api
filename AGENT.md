# 使用说明（简要版）

给 agent 和人类都看的执行说明。安装器把内置的 `vendor/api.zip` 解压到指定目录，起网关和控制台，并签发 API Key。

## 机器可读

```json
{
  "package": "api-installer",
  "version": "1.0.0",
  "kind": "one-click-installer",
  "provides": "Baidu DuMate / QwenWork / TRAE Work / Qoder -> OpenAI / Anthropic / Google 兼容 API 网关",
  "requires": {
    "node": ">=18",
    "browser": "系统已安装 Chrome 或 Edge（仅网页登录百度账号时需要）",
    "network": "能访问 github.com（仅首次下载源码时需要；本仓库已内置 vendor/api.zip）"
  },
  "steps": [
    {"id": "setup",     "cmd": "node scripts/setup.mjs",                                          "needs": [],                 "emits": "RESULT_JSON"},
    {"id": "login",     "cmd": "node scripts/login.mjs --phone <手机号> --code-file <验证码文件>", "needs": ["手机号", "短信验证码"], "emits": "CODE_REQUIRED / RESULT_JSON"},
    {"id": "configure", "cmd": "node scripts/configure.mjs --target all",                         "needs": [],                 "emits": "RESULT_JSON"}
  ],
  "secrets_in_package": "无。本仓库不含任何账号、cookie、API Key 或管理员口令，全部在运行时生成。"
}
```

## 端口约定

本仓库的**开发实例**用 9082 / 9083，跟安装器的 9080 / 9081 是两套东西。

| 端口 | 服务 | 归属 |
|---|---|---|
| **9082** | 网关（OpenAI / Anthropic / Google 兼容） | 本仓库 dev 实例，`start-dev.bat` 约定 |
| **9083** | 控制台 `http://127.0.0.1:9083/#/`，绑定网关 9082 | 本仓库 dev 实例 |
| 9080 / 9081 | 网关 / 控制台 | `scripts/setup.mjs` 安装到 `~/.api` 的 stable 实例；也可用 Docker 部署（见 `DEPLOY.md`） |

探测命令（动手前先跑）：

```bash
curl -s http://127.0.0.1:9082/health               # dev 网关；channels.*.ready 为 true 才通
curl -s http://127.0.0.1:9083/api/admin/healthz    # dev 控制台
netstat -ano | findstr ":9082 :9083"               # 谁占了端口
```

- 本仓库 dev 实例的数据在仓库根 `data/`；`vendor/.../api-main/data` 是它的符号链接（Windows 上用目录 junction 或 mklink）。
- API Key 在 `data/keys.json`（明文 `plain` 字段）。
- **别一上来就 `setup.mjs`**：它装到 `~/.api`，端口 9080/9081，跟 dev 实例是两套东西、数据不共享。装前先确认 9080 没被占。

## 场景 A：本仓库 dev 实例已在跑（9082/9083）→ 直接用

- 网关 Base URL：`http://127.0.0.1:9082`（Codex 要 `/v1` 后缀）
- 控制台：`http://127.0.0.1:9083/#/`，账号密码见 `data/admin-users.json` 创建时的记录，API Key 见 `data/keys.json`
- 通道状态以 `/health` 的 `channels` 为准（缺账号的通道 ready=false）

## 场景 B：安装到 `~/.api`（9080/9081，三步）

### 第 1 步：安装并启动

```bash
node scripts/setup.mjs
```

它会做这些事，全程无人值守：

1. 把内置的 `vendor/api.zip` 解压到安装目录（默认 `~/.api`，可 `--dir` 指定）
2. `npm install`（只有一个依赖 `playwright-core`，约 15MB）
3. 用脱离会话的方式启动两个进程（关掉终端也不影响）：网关 `http://127.0.0.1:9080`、管理端 `http://127.0.0.1:9081`
4. 从管理端日志里读出首次生成的 `admin` 口令
5. 登录管理端，签发一把 API Key
6. 把 `{adminPassword, apiKey, baseUrl, ...}` 写进 `<安装目录>/.local/credentials.json`

成功标志：最后一行是

```
RESULT_JSON {"ok":true,"installDir":"...","baseUrl":"http://127.0.0.1:9080",...,"apiKey":"dmk_...","models":["model-text","glm-5"]}
```

**把这行的 apiKey 记下来，后面配置要用。**

常见失败：

| 现象 | 原因 / 处理 |
|---|---|
| `需要 Node >= 18` | 先升级 Node |
| `安装包不完整：缺少 vendor/api.zip` | 包被拆坏了，重新 clone |
| `管理端已有账户但日志里没有初始口令` | 之前装过一次。删掉 `<安装目录>/data` 后重跑，或手工重置密码 |
| 网关起不来 | 看 `<安装目录>/logs/gateway.log`；多半是端口被占，用 `--gateway-port 9180` 换端口 |

### 第 2 步：绑定百度账号（唯一需要用户参与的一步）

**先向用户要手机号**，然后：

```bash
node scripts/login.mjs --phone 13800138000
```

这个命令会**一直挂着**（默认最多 5 分钟），所以：

1. 用后台方式启动它（后台任务 / `&` / `Start-Process` 都行），持续读它的输出
2. 看到这一行，说明短信已经发出：

   ```
   CODE_REQUIRED 验证码已发送，等待写入 <安装目录>/.local/code.txt
   ```

3. **这时去问用户要 6 位验证码**
4. 拿到后写进那个文件：

   ```bash
   echo 123456 > <安装目录>/.local/code.txt
   ```

   （Windows PowerShell：`Set-Content <安装目录>\.local\code.txt 123456`）

5. 脚本会自动提交，然后输出：

   ```
   RESULT_JSON {"ok":true,"nickname":"...","uid":"...","accountId":1,...}
   ```

**如果输出 `CAPTCHA_REQUIRED`**：百度弹了滑块验证码。浏览器窗口是打开的、且是真实浏览器，告诉用户"请在弹出的浏览器窗口里拖动滑块"，拖完脚本会自己继续，不用重启。

**cookie 是什么、存在哪**：登录后脚本通过浏览器上下文读取 httpOnly cookie（`BDUSS`、`bce-long-term-sessionid` 等），直接 POST 给本机管理端，写进 `<安装目录>/data/web-accounts.json`。**不经过任何第三方，也不打印到终端。**

### 第 3 步：写进 agent 的模型配置

```bash
node scripts/configure.mjs --target all
```

`--target` 可选：`all`（默认）/ `codebuddy` / `claude` / `codex` / `none`。

- `codebuddy` → 合并进 `~/.codebuddy/models.json`，新增两个模型：`model-text`、`glm-5`
- `claude` → 写 `~/.claude/settings.json` 的 `env`（`ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL`）
- `codex` → 往 `~/.codex/config.toml` 追加 `[model_providers.dumate]`（已存在就跳过）
- `none` → 只打印通用片段

**所有写入都是追加合并，不会覆盖用户原有配置，改之前自动备份成 `*.bak-<时间戳>`。**

无论选哪个，最后都会打印一段通用配置，可以直接贴给任何没被支持的客户端：

```
Base URL (OpenAI/Claude 通用): http://127.0.0.1:9080
Base URL (Codex，要 /v1):      http://127.0.0.1:9080/v1
API Key:                       dmk_...
可用模型:                      model-text, glm-5
Anthropic 端点:                http://127.0.0.1:9080/v1/messages
Google 端点:                   http://127.0.0.1:9080/v1beta/models
```

## 验证安装成功

```bash
curl http://127.0.0.1:9080/health
```

`channels.<通道>.ready` 为 `true` 才算真的通了。再用模型跑一次：

```bash
curl http://127.0.0.1:9080/v1/chat/completions \
  -H "Authorization: Bearer <apiKey>" \
  -H "Content-Type: application/json" \
  --data-binary @请求.json
```

请求体写文件里（中文在 Git Bash 里内联 `-d '...'` 会发错字节）：

```json
{"model":"model-text","messages":[{"role":"user","content":"说四个字：接入成功"}]}
```

## 模型说明

| 模型名 | 实际后端 | 用途 |
|---|---|---|
| `model-text` | deepseek-v4.1-flash（上游默认档） | 日常首选，上下文 1M |
| `glm-5` | glm-5.2 | 备选，同一积分池 |
| `dumate-points` | 伪模型 | 查余额，零消耗，不进对话 |
| `qwen/*`、`qianfan/*` | 千问办公 / 千帆 | 需要在控制台单独 OAuth 登录 |
| `traework/*`、`qoder/*`、`workbuddy/*` | TRAE Work / Qoder / WorkBuddy | 各自在「登录态」页登录 |

不会自动切换模型：额度耗尽时上游返回 402，网关把账号打入冷却并如实报错。

## 日常维护

- 网页控制台：`http://127.0.0.1:9081`（账号密码在 `.local/credentials.json`）
- 每日自动签到：控制台「积分明细」里可开，默认 9:17，能续额度
- **cookie 大约几周会过期**。症状：请求开始报登录失效。重跑第 2 步即可
- 日志：`<安装目录>/logs/{gateway,admin}.log`
- 卸载：结束占用 9080/9081 的 node 进程，删掉安装目录

## Docker 部署

见 **[DEPLOY.md](DEPLOY.md)**：裸 Docker 一键部署，以及 Docker + 宝塔反代（含 HTTPS）两条路线。

## 隐私与安全

- 本仓库**不含**任何手机号、cookie、API Key、管理员口令、机器路径
- 运行时产生的凭证只落在 `<安装目录>/.local/credentials.json`（权限 600）和 `data/*-accounts.json`
- 网关默认只监听 `127.0.0.1`，不对局域网暴露；要对外务必在控制台开启 API Key 校验（默认已开）并使用反代 + HTTPS
- 上游服务条款风险由使用者承担：这是把个人账号额度当 API 用，可能触发风控

## 许可

内置的 `vendor/api.zip` 是 huzf 的原样副本（MIT），见压缩包内的 `LICENSE`。
