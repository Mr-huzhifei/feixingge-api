// scripts/lib/common.mjs — 安装器公用工具
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const VENDOR_ZIP = path.join(ROOT, 'vendor', 'api.zip');

export function log(msg) {
  process.stdout.write(`[installer] ${msg}\n`);
}

export function fail(msg, code = 1) {
  process.stderr.write(`[installer][ERROR] ${msg}\n`);
  process.exit(code);
}

/** 输出一段机器可读结果，agent 直接解析最后一行 JSON */
export function emit(obj) {
  process.stdout.write(`RESULT_JSON ${JSON.stringify(obj)}\n`);
}

export function defaultInstallDir() {
  return process.env.API_HOME || path.join(os.homedir(), '.api');
}

export function findBrowser() {
  const env = process.env.DUMATE_BROWSER_PATH;
  if (env && fs.existsSync(env)) return env;
  const cands = [];
  if (process.platform === 'win32') {
    cands.push(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    cands.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    cands.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    );
  }
  for (const p of cands) if (p && fs.existsSync(p)) return p;
  return null;
}

export function credsPath(installDir) {
  return path.join(installDir, '.local', 'credentials.json');
}

export function readCreds(installDir) {
  const p = credsPath(installDir);
  if (!fs.existsSync(p)) fail(`找不到凭证文件 ${p}，请先运行 setup`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function writeCreds(installDir, obj) {
  const dir = path.join(installDir, '.local');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'credentials.json');
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), { mode: 0o600 });
  try { fs.chmodSync(p, 0o600); } catch (e) { /* windows 上无意义 */ }
  return p;
}

export async function httpJson(url, { method = 'GET', body, cookie, token, timeout = 30000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    return { status: res.status, data, setCookie };
  } finally {
    clearTimeout(timer);
  }
}

export async function waitFor(fn, { timeout = 60000, interval = 800, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    try {
      const r = await fn();
      if (r) return r;
    } catch (e) { /* 继续等 */ }
    if (Date.now() - started > timeout) fail(`等待超时：${label}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}
