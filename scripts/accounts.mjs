#!/usr/bin/env node
// scripts/accounts.mjs — 账号登录态导出 / 导入（跨机迁移凭证）
//
// 为什么是「文件级」而不是走管理端 API：
//   1. 管理端 API 按纪律一律不吐明文凭证（cookie/token 在 list() 里被脱敏或
//      抹掉，见 accounts.js / qoder|traework|workbuddy/auth.js 的 toPublic/list），
//      通过 HTTP 根本拿不到可移植的登录态；
//   2. 网关与管理端对 data/*.json 都是 **mtime 热读**（改动即时生效，无需重启），
//      直接原子写文件就是最快、最安全的导入路径（复用 vendor 的 filelock 做
//      跨进程互斥，不会和运行中的服务互相踩坏文件）；
//   3. 千问办公（qwenwork）没有可导出的文件：登录态在官方客户端的
//      auth-v2.dat 里（DPAPI 加密），且 refresh token 会过期——只能在新机器
//      上重新登录，本脚本会如实说明而不是假装导出了。
//
// 用法：
//   node scripts/accounts.mjs export [--out 文件.json] [--channels web,qoder,traework,workbuddy] [--redact] [--dir 数据目录]
//   node scripts/accounts.mjs import <文件.json> [--merge|--replace] [--dry-run] [--dir 数据目录]
//
// 说明：
//   - export 默认导出全部四条可移植通道；--redact 只留凭证首尾片段（用于分享
//     给别人看结构/人工核对，**不能**用来导入——导入时会拒绝）
//   - import 默认 --merge：按 (区域, uid) 去重，已有账号跳过、id 冲突自动重排；
//     --replace 直接覆盖目标文件
//   - 数据目录默认包根 data/（dev 实例），可用 DUMATE_ADMIN_DATA 或 --dir 覆盖
//   - keys.json（API Key）不在本脚本范围：它是网关自己签发的凭证，配置备份
//     走管理端 GET /api/admin/system/backup
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR_SRC = path.join(ROOT, 'vendor', 'api', 'src');

// 复用 vendor 的跨进程文件锁与原子 rename（EPERM 重试），与运行中的
// 网关/管理端共享同一套写盘纪律
const filelock = require(path.join(VENDOR_SRC, 'filelock.js'));
const fileperm = require(path.join(VENDOR_SRC, 'fileperm.js'));

const FORMAT = 'api-accounts';
const VERSION = 1;

const CHANNELS = {
  web: { file: 'web-accounts.json', label: '百度搭子（网页 cookie）' },
  qoder: { file: 'qoder-accounts.json', label: 'Qoder（device token）' },
  traework: { file: 'traework-accounts.json', label: 'TRAE Work（OAuth token）' },
  workbuddy: { file: 'workbuddy-accounts.json', label: 'WorkBuddy（client token）' },
};

const NOT_EXPORTABLE = {
  qwenwork: '千问办公：登录态在官方客户端 auth-v2.dat（DPAPI 加密，refresh token 会过期），不在 data/ 里，无法通过文件导出——请在新机器上重新登录',
};

// 需要脱敏的凭证字段（与各 auth.js 的 list() 外露纪律同一口径）
const SECRET_FIELDS = ['cookie', 'accessToken', 'refreshToken', 'machineToken'];

function log(msg) { process.stdout.write(`[accounts] ${msg}\n`); }
function fail(msg, code = 1) { process.stderr.write(`[accounts][ERROR] ${msg}\n`); process.exit(code); }
function emit(obj) { process.stdout.write(`RESULT_JSON ${JSON.stringify(obj)}\n`); }

function dataDir(args) {
  if (args.dir) return path.resolve(args.dir);
  return process.env.DUMATE_ADMIN_DATA || path.join(ROOT, 'data');
}

function channelPath(dir, key) { return path.join(dir, CHANNELS[key].file); }

function parseArgs(argv) {
  const out = { cmd: '', channels: 'all', out: '', redact: false, mode: 'merge', dryRun: false, dir: '', file: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'export' || a === 'import') out.cmd = a;
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--channels') out.channels = argv[++i];
    else if (a === '--redact') out.redact = true;
    else if (a === '--merge') out.mode = 'merge';
    else if (a === '--replace') out.mode = 'replace';
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--dir') out.dir = argv[++i];
    else if (!a.startsWith('-')) out.file = a;
  }
  return out;
}

function usage() {
  return [
    '用法：',
    '  node scripts/accounts.mjs export [--out 文件.json] [--channels web,qoder,traework,workbuddy] [--redact] [--dir 数据目录]',
    '  node scripts/accounts.mjs import <文件.json> [--merge|--replace] [--dry-run] [--dir 数据目录]',
    '',
    '  export   把可移植账号（含明文 cookie/token）打包成一个 JSON 文件',
    '  import   把导出文件写回 data/（mtime 热读，服务无需重启）',
    '  --redact 导出时把凭证换成首尾片段（只供人工核对结构，导入会拒绝）',
    '  --merge  默认：按 (区域, uid) 去重合并，id 冲突自动重排',
    '  --replace 直接覆盖目标账号文件',
  ].join('\n');
}

function mask(v) {
  const s = String(v || '');
  if (s.length <= 12) return `(长度 ${s.length}，已脱敏)`;
  return `${s.slice(0, 4)}****${s.slice(-4)} (长度 ${s.length})`;
}

function redactAccount(a) {
  const out = { ...a };
  for (const f of SECRET_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && out[f] !== '') out[f] = `REDACTED:${mask(out[f])}`;
  }
  return out;
}

// 与 accounts.js 的 cookieSummary 同口径：BDUSS 尾 6 位是账号身份锚
function bdussTail(cookie) {
  const m = String(cookie || '').match(/(?:^|;\s*)BDUSS=([^;]+)/);
  return m ? m[1].trim().slice(-6) : '';
}

// qoder 用 'global'、traework 用 'intl'、workbuddy 用 'global'——去重时归一
function normRegion(v) {
  const s = String(v || '').toLowerCase();
  if (s === 'global' || s === 'intl') return 'intl';
  return 'cn';
}

function accountLabel(key, a) {
  if (key === 'web') {
    const n = String(a.name || '').trim();
    return n && !/^账号\s*\d+$/.test(n) ? n : (a.nickname || `账号 ${a.id}`);
  }
  return a.nickname || a.uid || `账号 ${a.id}`;
}

function dedupKey(key, a) {
  if (key === 'web') return `bduss:${bdussTail(a.cookie)}`;
  return `uid:${normRegion(a.region)}:${a.uid || ''}`;
}

// 读某个通道的账号文件。仅「文件不存在」表示空池；损坏或结构错误必须
// 显式失败，不能在 import --merge 时误判为空池并覆盖掉现有数据。
function readChannel(dir, key) {
  const p = channelPath(dir, key);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Error(`账号文件无法读取或不是合法 JSON：${p}（${e.message}）`);
  }
  if (!raw || !Array.isArray(raw.accounts)) {
    throw new Error(`账号文件结构无效，缺少 accounts 数组：${p}`);
  }
  if (raw.accounts.some((account) => !account || typeof account !== 'object' || Array.isArray(account))) {
    throw new Error(`账号文件结构无效，accounts 中包含非法记录：${p}`);
  }
  return raw.accounts;
}

// 调用方必须已经持有目标文件锁。读-改-写全过程锁住，避免两个导入基于
// 同一份旧快照合并后互相覆盖；rename 保证读者不会看到半截 JSON。
function writeChannelLocked(dir, key, accounts) {
  const p = channelPath(dir, key);
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ accounts }, null, 2), { encoding: 'utf8', mode: 0o600 });
  fileperm.harden(tmp);
  filelock.renameAtomic(tmp, p);
}

// ── export ────────────────────────────────────────────────────────────

function doExport(args) {
  const dir = dataDir(args);
  const want = args.channels === 'all' ? Object.keys(CHANNELS) : args.channels.split(',').map((s) => s.trim()).filter(Boolean);
  const payload = { format: FORMAT, version: VERSION, exported_at: new Date().toISOString(), redacted: !!args.redact, channels: {}, not_exportable: NOT_EXPORTABLE };
  const summary = {};

  for (const key of want) {
    if (!CHANNELS[key]) { summary[key] = { skipped: `未知通道：${key}（可用：${Object.keys(CHANNELS).join(', ')}）` }; continue; }
    if (!fs.existsSync(channelPath(dir, key))) {
      summary[key] = { accounts: 0, skipped: '数据文件不存在（该通道还没有账号）' };
      continue;
    }
    const raw = readChannel(dir, key);
    payload.channels[key] = { accounts: args.redact ? raw.map(redactAccount) : raw };
    summary[key] = {
      accounts: raw.length,
      names: raw.map((a) => accountLabel(key, a)),
      redacted: args.redact,
    };
  }

  const out = args.out ? path.resolve(args.out)
    : path.join(process.cwd(), `accounts-export-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.writeFileSync(out, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(out, 0o600); } catch (e) { /* Windows 上无意义 */ }

  const counts = Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, v.accounts ?? v.skipped]));
  for (const [k, v] of Object.entries(summary)) {
    log(`${CHANNELS[k] ? CHANNELS[k].label : k}: ${v.accounts !== undefined ? `${v.accounts} 个账号${v.accounts ? `（${v.names.join(', ')}）` : ''}` : v.skipped}`);
  }
  for (const [k, v] of Object.entries(NOT_EXPORTABLE)) log(`${k}: ${v}`);
  log(`已导出到 ${out}${args.redact ? '（凭证已脱敏，仅供查看，不能导入）' : '（含明文凭证，请按密码级保管）'}`);
  emit({ ok: true, cmd: 'export', file: out, redacted: args.redact, summary: counts });
}

// ── import ────────────────────────────────────────────────────────────

function doImport(args) {
  const file = path.resolve(args.file);
  if (!fs.existsSync(file)) fail(`文件不存在：${file}`);
  let payload;
  try { payload = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { fail(`不是合法 JSON：${e.message}`); }
  if (!payload || payload.format !== FORMAT) fail('这不是本工具的导出文件（缺少 format 标记）');
  if (payload.version !== VERSION) fail(`不支持的导出文件版本：${payload.version}（当前支持 ${VERSION}）`);
  if (payload.redacted) fail('这是脱敏导出，凭证已被替换，不能导入——请用未脱敏的导出文件');
  if (!payload.channels || typeof payload.channels !== 'object' || Array.isArray(payload.channels)) {
    fail('导出文件里没有有效的 channels 对象');
  }
  for (const [key, entry] of Object.entries(payload.channels)) {
    if (!CHANNELS[key]) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Array.isArray(entry.accounts)) {
      fail(`导出文件中的 ${key} 通道结构无效，accounts 必须是数组`);
    }
    if (entry.accounts.some((account) => !account || typeof account !== 'object' || Array.isArray(account))) {
      fail(`导出文件中的 ${key} 通道包含无效账号记录`);
    }
  }

  const dir = dataDir(args);
  const report = {};

  for (const [key, entry] of Object.entries(payload.channels)) {
    if (!CHANNELS[key]) { report[key] = { skipped: `未知通道：${key}，已跳过` }; continue; }
    const incoming = Array.isArray(entry && entry.accounts) ? entry.accounts : [];
    if (!incoming.length && args.mode !== 'replace') {
      report[key] = { imported: 0, skipped: '导出文件里该通道没有账号' };
      continue;
    }

    const target = channelPath(dir, key);
    // The lock file sits beside the account file; create its parent before
    // acquiring so first import into a fresh data directory works as well.
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const out = filelock.withLock(target, () => {
      const exists = fs.existsSync(target);
      // --replace is the explicit recovery path for a damaged target, so it must
      // not parse the file it is about to replace.
      const existing = args.mode === 'replace' || !exists ? [] : readChannel(dir, key);
      const result = { imported: 0, skipped_dup: 0, remapped_ids: 0, mode: args.mode };

      if (args.mode === 'replace' || !exists) {
        // 覆盖 / 新装：原样保留导出时的 id（与同一台机器上的账本口径一致）
        if (!args.dryRun) {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          writeChannelLocked(dir, key, incoming);
        }
        result.imported = incoming.length;
        result.replace = true;
      } else {
        // 合并：按 (区域, uid)（web 按 BDUSS 尾）去重，id 冲突自动重排
        const seen = new Set(existing.map(dedupKey.bind(null, key)));
        const usedIds = new Set(existing.map((a) => Number(a.id) || 0));
        let next = existing.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0) + 1;
        const merged = [...existing];
        for (const a of incoming) {
          if (!a || typeof a !== 'object') { result.skipped_bad += 1; continue; }
          const k = dedupKey(key, a);
          // 没有身份锚（web 无 BDUSS、直连无 uid）的残缺记录不去重，放进来
          const hasIdentity = key === 'web' ? !!bdussTail(a.cookie) : !!a.uid;
          if (hasIdentity && seen.has(k)) { result.skipped_dup += 1; continue; }
          const copy = { ...a };
          if (usedIds.has(Number(copy.id) || 0)) {
            while (usedIds.has(next)) next++;
            copy.id = next++;
            result.remapped_ids += 1;
          }
          usedIds.add(Number(copy.id) || 0);
          seen.add(k);
          merged.push(copy);
          result.imported += 1;
        }
        if (!args.dryRun) writeChannelLocked(dir, key, merged);
      }
      return result;
    });

    const names = incoming.slice(0, 8).map((a) => accountLabel(key, a));
    report[key] = { ...out, names: names.slice(0, 8), file: target };
    log(`${CHANNELS[key].label}: ${out.imported} 个导入${out.skipped_dup ? `、${out.skipped_dup} 个已存在跳过` : ''}${out.remapped_ids ? `、${out.remapped_ids} 个 id 重排` : ''}${out.replace ? '（覆盖写入）' : ''}${args.dryRun ? '（dry-run，未写盘）' : ''}`);
  }

  if (!args.dryRun) log('写入完成：网关/管理端按 mtime 热读，无需重启');
  emit({ ok: true, cmd: 'import', mode: args.mode, dryRun: args.dryRun, report });
}

// ── main ──────────────────────────────────────────────────────────────

const args = parseArgs(process.argv.slice(2));
if (!args.cmd) { process.stdout.write(usage() + '\n'); process.exit(0); }
try {
  if (args.cmd === 'export') doExport(args);
  else if (args.cmd === 'import') {
    if (!args.file) fail('import 需要指定导出文件路径');
    doImport(args);
  }
} catch (e) {
  fail(e.stack || e.message);
}
