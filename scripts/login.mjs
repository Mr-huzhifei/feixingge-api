// scripts/login.mjs — 百度账号登录，取 httpOnly cookie 并写入网关
//
// 用法：
//   node scripts/login.mjs --phone 13800138000 [--code-file <路径>] [--dir <安装目录>] [--timeout 300]
//
// 流程（agent 照做）：
//   1. 后台启动本脚本，读到 `CODE_REQUIRED` 这一行
//   2. 向用户索要 6 位验证码
//   3. 把验证码写进 --code-file（默认 <安装目录>/.local/code.txt），或直接 `echo 123456 > 文件`
//   4. 脚本自动提交，读到 `RESULT_JSON {...}` 即完成
//
// 若页面出现滑块验证码（阿里云），脚本会打印 `CAPTCHA_REQUIRED`，
// 此时浏览器窗口是打开着的，需要人工拖动滑块，完成后脚本会继续。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  log, fail, emit, defaultInstallDir, findBrowser, readCreds,
  httpJson, waitFor,
} from './lib/common.mjs';

function parseArgs(argv) {
  const out = {
    dir: defaultInstallDir(), phone: '', codeFile: '', timeout: 300, dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = path.resolve(argv[++i]);
    else if (a === '--phone') out.phone = String(argv[++i]).replace(/\s+/g, '');
    else if (a === '--code-file') out.codeFile = path.resolve(argv[++i]);
    else if (a === '--timeout') out.timeout = parseInt(argv[++i], 10);
    else if (a === '--dry-run') out.dryRun = true;
  }
  if (!out.codeFile) out.codeFile = path.join(out.dir, '.local', 'code.txt');
  return out;
}

const LOGIN_URL = 'https://login.bce.baidu.com/?redirect=' + encodeURIComponent('https://console.bce.baidu.com/');
const SETTLE_URLS = ['https://console.bce.baidu.com/', 'https://console.bce.baidu.com/ai/#/app/dumate/overview'];

function buildCookieString(cookies) {
  const keep = cookies.filter((c) => c.value && c.name && /\.?baidu\.com$/.test(c.domain || ''));
  const byName = new Map();
  for (const c of keep) {
    const prev = byName.get(c.name);
    if (!prev || (c.domain || '').length > (prev.domain || '').length) byName.set(c.name, c);
  }
  const names = byName;
  if (!names.get('BDUSS')) return { error: 'missing BDUSS' };
  if (!names.get('bce-long-term-sessionid')) return { error: 'missing bce-long-term-sessionid' };
  const str = [...names.values()].map((c) => `${c.name}=${c.value}`).join('; ');
  return { cookie: str, count: names.size };
}

async function pushToGateway(creds, cookie) {
  const base = `http://127.0.0.1:${creds.adminPort}/api/admin`;
  const login = await httpJson(`${base}/auth/login`, {
    method: 'POST', body: { username: creds.adminUser, password: creds.adminPassword },
  });
  if (login.status !== 200) fail(`管理端登录失败（口令可能已改）：${JSON.stringify(login.data).slice(0, 200)}`);
  const adminCookie = (login.setCookie[0] || '').split(';')[0];

  // 先校验 cookie 是否真的可用，再入库
  const verify = await httpJson(`${base}/web-accounts/verify`, { method: 'POST', cookie: adminCookie, body: { cookie } });
  if (!(verify.status === 200 && verify.data && verify.data.ok)) {
    return { ok: false, status: verify.status, detail: verify.data };
  }
  const created = await httpJson(`${base}/web-accounts`, { method: 'POST', cookie: adminCookie, body: { cookie } });
  if (created.status !== 200) {
    // 已存在同账号等情况，如实返回，但 cookie 是有效的
    return { ok: true, uid: verify.data.uid, nickname: verify.data.nickname, created: false, detail: created.data };
  }
  if (verify.data.nickname) {
    await httpJson(`${base}/web-accounts/${created.data.id}`, {
      method: 'PATCH', cookie: adminCookie, body: { name: verify.data.nickname },
    });
  }
  return { ok: true, id: created.data.id, uid: verify.data.uid, nickname: verify.data.nickname, created: true };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.phone || !/^1\d{10}$/.test(args.phone)) fail('--phone 必须是 11 位手机号');
  const creds = readCreds(args.dir);

  const exe = findBrowser();
  if (!exe) fail('没找到 Chrome/Edge。请安装其一，或用环境变量 DUMATE_BROWSER_PATH 指定浏览器可执行文件路径');
  log(`使用浏览器：${exe}`);

  const projectDir = args.dir;
  // Windows 上 `file://C:\...` 不是合法 URL（import 直接抛 Invalid URL），必须走 pathToFileURL
  const { chromium } = await import(pathToFileURL(path.join(projectDir, 'node_modules', 'playwright-core', 'index.mjs')).href);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dumate-login-'));
  fs.mkdirSync(path.dirname(args.codeFile), { recursive: true });
  try { fs.unlinkSync(args.codeFile); } catch (e) { /* 不存在无所谓 */ }

  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: exe,
    headless: false,
    viewport: null,
    args: ['--start-maximized', '--no-first-run', '--no-default-browser-check'],
  });

  let done = false;
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    log('登录页已打开');

    // 填手机号
    const phoneInput = page.locator('input[placeholder="手机号"]').first();
    await phoneInput.waitFor({ timeout: 20000 });
    await phoneInput.fill(args.phone);

    // 勾选协议（短信登录页的复选框）
    const agree = page.locator('input[name="smsIsAgree"]').first();
    if (await agree.count()) {
      if (!(await agree.isChecked())) await agree.click({ force: true }).catch(() => {});
    }

    if (args.dryRun) {
      process.stdout.write('DRY_RUN_OK 浏览器可用、登录页已打开、手机号已填入（未发送短信）\n');
      emit({ ok: true, dryRun: true, browser: exe, phone: args.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') });
      return;
    }

    // 点“发送验证码”
    await page.getByText('发送验证码', { exact: true }).first().click({ timeout: 15000 });
    await page.waitForTimeout(1500);

    // 滑块验证码检测：出现就等人拖
    const slider = page.locator('.slider-move, [class*=aliyunCaptcha]').first();
    if (await slider.count()) {
      process.stdout.write('CAPTCHA_REQUIRED 请在打开的浏览器窗口里拖动滑块完成验证\n');
      await slider.waitFor({ state: 'hidden', timeout: args.timeout * 1000 }).catch(() => {});
    }

    process.stdout.write('CODE_REQUIRED 验证码已发送，等待写入 ' + args.codeFile + '\n');
    log(`等待验证码文件（最长 ${args.timeout} 秒）…`);

    const code = await waitFor(() => {
      if (!fs.existsSync(args.codeFile)) return null;
      const v = fs.readFileSync(args.codeFile, 'utf8').trim().replace(/\D/g, '');
      return v.length >= 4 ? v : null;
    }, { timeout: args.timeout * 1000, interval: 1000, label: '验证码' });

    log('收到验证码，提交中…');
    const codeInput = page.locator('input[placeholder="短信验证码"]').first();
    await codeInput.fill(code);
    await page.locator('input[type=submit]').first().click({ timeout: 15000 }).catch(async () => {
      await page.getByText('登录', { exact: true }).last().click();
    });

    // 登录成功会跳到 console 域
    await waitFor(async () => /console\.bce\.baidu\.com/.test(page.url()), { timeout: 45000, label: '登录跳转' });
    log('登录成功，正在建立控制台会话…');

    for (const u of SETTLE_URLS) {
      try { await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch (e) { /* 换下一个 */ }
    }
    await page.waitForTimeout(1500);

    const cookies = await ctx.cookies();
    const built = buildCookieString(cookies);
    if (built.error) fail(`cookie 不完整：${built.error}`);
    log(`已取到 ${built.count} 条百度 cookie`);

    const result = await pushToGateway(creds, built.cookie);
    if (!result.ok) fail(`cookie 校验没通过：${JSON.stringify(result.detail).slice(0, 300)}`);

    log(`账号已绑定：${result.nickname || '(未取到昵称)'}`);
    emit({
      ok: true,
      nickname: result.nickname,
      uid: result.uid,
      accountId: result.id || null,
      gateway: `http://127.0.0.1:${creds.gatewayPort}`,
      next: '运行 configure.mjs 把网关写入 agent 配置',
    });
    done = true;
  } finally {
    await ctx.close().catch(() => {});
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* windows 上可能残留 */ }
    if (!done) log('登录流程未完成');
  }
}

main().catch((e) => fail(e.stack || e.message));
