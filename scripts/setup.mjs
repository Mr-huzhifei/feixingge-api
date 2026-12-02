// scripts/setup.mjs — 下载/解压 + 装依赖 + 起服务 + 建 API Key
//
// 用法：
//   node scripts/setup.mjs [--dir <安装目录>] [--gateway-port 9080] [--admin-port 9081] [--no-start]
//
// 结束后把凭证写进 <安装目录>/.local/credentials.json（本机私有，权限 600），
// 并在最后一行打印 RESULT_JSON，agent 直接解析即可。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  ROOT, VENDOR_ZIP, log, fail, emit, defaultInstallDir, writeCreds, httpJson, waitFor,
} from './lib/common.mjs';

function parseArgs(argv) {
  const out = { dir: defaultInstallDir(), gatewayPort: 9080, adminPort: 9081, start: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = path.resolve(argv[++i]);
    else if (a === '--gateway-port') out.gatewayPort = parseInt(argv[++i], 10);
    else if (a === '--admin-port') out.adminPort = parseInt(argv[++i], 10);
    else if (a === '--no-start') out.start = false;
  }
  return out;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', shell: process.platform === 'win32', ...opts });
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || '').trim().slice(0, 800);
    fail(`${cmd} 执行失败（exit ${r.status}）：${msg}`);
  }
  return r.stdout;
}

function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (process.platform === 'win32') {
    // Win10+ 自带 bsdtar，能直接解 zip。
    // 用完整路径调用，避免 PATH 里混入 GNU tar 时把 Windows 盘符（D:\...）当远程主机。
    const bsdtar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    run(fs.existsSync(bsdtar) ? bsdtar : 'tar', ['-xf', zip, '-C', dest]);
  } else {
    const has = spawnSync('unzip', ['-v'], { stdio: 'ignore' });
    if (has.status === 0) run('unzip', ['-q', '-o', zip, '-d', dest]);
    else run('tar', ['-xf', zip, '-C', dest]);
  }
  // 压缩包带一层 api-main/，展开成安装根
  const entries = fs.readdirSync(dest).filter((n) => !n.startsWith('.'));
  if (entries.length === 1) {
    const inner = path.join(dest, entries[0]);
    if (fs.statSync(inner).isDirectory()) {
      for (const n of fs.readdirSync(inner)) fs.renameSync(path.join(inner, n), path.join(dest, n));
      fs.rmdirSync(inner);
    }
  }
}

function parseAdminPassword(logFile) {
  if (!fs.existsSync(logFile)) return null;
  const txt = fs.readFileSync(logFile, 'utf8');
  // 日志是追加写（'a'），多次启动会留下多条口令，取最后一条才是当前有效的
  const all = [...txt.matchAll(/密码[:：]\s*(\S+)/g)];
  return all.length ? all[all.length - 1][1].trim() : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const installDir = args.dir;
  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
  if (nodeMajor < 18) fail(`需要 Node >= 18，当前 ${process.versions.node}`);
  log(`Node ${process.versions.node}，安装目录 ${installDir}`);

  // 1) 解压源码
  const alreadyInstalled = fs.existsSync(path.join(installDir, 'src', 'server.js'));
  if (alreadyInstalled) {
    log('检测到已安装的项目，跳过解压（如需重装请先删除该目录）');
  } else {
    if (!fs.existsSync(VENDOR_ZIP)) {
      fail(`安装包不完整：缺少 ${VENDOR_ZIP}。请从 GitHub 重新获取完整安装包。`);
    }
    log('解压项目源码…');
    extractZip(VENDOR_ZIP, installDir);
    if (!fs.existsSync(path.join(installDir, 'src', 'server.js'))) fail('解压后找不到 src/server.js，安装包可能损坏');
  }

  // 2) 装依赖（只有 playwright-core 一个）
  if (!fs.existsSync(path.join(installDir, 'node_modules', 'playwright-core'))) {
    log('安装依赖（约 15MB，首次可能 1-2 分钟）…');
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: installDir });
  } else {
    log('依赖已存在，跳过 npm install');
  }

  // 2.5) 构建管理端前端（Vite + Vue），否则控制台 http://127.0.0.1:9081 会 404
  const webDir = path.join(installDir, 'web');
  if (fs.existsSync(webDir) && !fs.existsSync(path.join(webDir, 'dist', 'index.html'))) {
    if (!fs.existsSync(path.join(webDir, 'node_modules'))) {
      log('安装前端依赖（Vue 前端，首次约 2-3 分钟）…');
      run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: webDir });
    }
    log('构建管理端前端…');
    run('npm', ['run', 'build'], { cwd: webDir });
  }

  if (!args.start) {
    log('已指定 --no-start，安装完成但未启动服务');
    emit({ ok: true, installDir, started: false });
    return;
  }

  // 3) 起服务（脱离当前进程，关掉终端也不影响）
  const logsDir = path.join(installDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const gwLog = path.join(logsDir, 'gateway.log');
  const adLog = path.join(logsDir, 'admin.log');

  const up = async (port) => {
    try {
      const r = await httpJson(`http://127.0.0.1:${port}/health`, { timeout: 2000 });
      return r.status === 200;
    } catch (e) { return false; }
  };

  const spawnDetached = (script, logFile, env) => {
    const out = fs.openSync(logFile, 'a');
    const child = spawn(process.execPath, [script], {
      cwd: installDir,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, ...env },
    });
    child.unref();
    return child.pid;
  };

  let gwPid = null;
  let adPid = null;
  if (!(await up(args.gatewayPort))) {
    log(`启动网关（端口 ${args.gatewayPort}）…`);
    gwPid = spawnDetached('src/server.js', gwLog, { API_PORT: String(args.gatewayPort) });
  } else {
    log('网关已在运行，复用');
  }

  await waitFor(() => up(args.gatewayPort), { timeout: 60000, label: '网关健康检查' });
  log('网关已就绪');

  const adminAlive = await (async () => {
    try {
      const r = await httpJson(`http://127.0.0.1:${args.adminPort}/api/admin/healthz`, { timeout: 2000 });
      return r.status === 200;
    } catch (e) { return false; }
  })();

  if (!adminAlive) {
    log(`启动管理端（端口 ${args.adminPort}）…`);
    adPid = spawnDetached('src/admin/server.js', adLog, {
      DUMATE_ADMIN_PORT: String(args.adminPort),
      DUMATE_ADMIN_GATEWAY_PORT: String(args.gatewayPort),
    });
  }

  await waitFor(async () => {
    try {
      const r = await httpJson(`http://127.0.0.1:${args.adminPort}/api/admin/healthz`, { timeout: 2000 });
      return r.status === 200;
    } catch (e) { return false; }
  }, { timeout: 60000, label: '管理端健康检查' });
  log('管理端已就绪');

  // 4) 取管理员口令（首次启动会打印在 admin.log；已存在则读不到，需用户自己提供）
  let adminUser = 'huzf';
  let adminPass = parseAdminPassword(adLog);
  if (!adminPass) {
    const existing = path.join(installDir, 'data', 'admin-users.json');
    if (fs.existsSync(existing)) {
      fail('管理端已有账户但日志里没有初始口令（之前装过）。请手动登录控制台重置密码，或删除 '
        + `${path.join(installDir, 'data')} 后重装。`);
    }
    fail('没能从管理端日志里取到初始口令，请查看 ' + adLog);
  }
  log(`管理员口令已获取（${adminUser} / ${'*'.repeat(adminPass.length)}）`);

  // 5) 登录管理端，签发 API Key
  const login = await httpJson(`http://127.0.0.1:${args.adminPort}/api/admin/auth/login`, {
    method: 'POST', body: { username: adminUser, password: adminPass },
  });
  if (login.status !== 200) fail(`管理员登录失败：${JSON.stringify(login.data).slice(0, 200)}`);
  const adminCookie = (login.setCookie[0] || '').split(';')[0];
  if (!adminCookie) fail('管理员会话 cookie 未下发');

  const keyRes = await httpJson(`http://127.0.0.1:${args.adminPort}/api/admin/keys`, {
    method: 'POST', cookie: adminCookie, body: { name: 'agent' },
  });
  if (keyRes.status !== 200) fail(`创建 API Key 失败：${JSON.stringify(keyRes.data).slice(0, 200)}`);
  const plainKey = (keyRes.data && keyRes.data.key && keyRes.data.key.plain) || keyRes.data.plain;
  if (!plainKey) fail('API Key 未返回明文，无法继续');

  // 6) 落盘凭证
  const creds = {
    installDir,
    gatewayPort: args.gatewayPort,
    adminPort: args.adminPort,
    baseUrl: `http://127.0.0.1:${args.gatewayPort}`,
    adminUser,
    adminPassword: adminPass,
    apiKey: plainKey,
    models: ['model-text', 'glm-5'],
    createdAt: new Date().toISOString(),
  };
  const credsFile = writeCreds(installDir, creds);
  log(`凭证已保存 ${credsFile}（仅本机，权限 600）`);

  emit({
    ok: true,
    installDir,
    baseUrl: creds.baseUrl,
    adminUrl: `http://127.0.0.1:${args.adminPort}`,
    apiKey: plainKey,
    models: creds.models,
    next: '运行 login.mjs 绑定百度账号',
  });
}

main().catch((e) => fail(e.stack || e.message));
