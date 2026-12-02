// scripts/configure.mjs — 把网关写入本机 agent 的模型配置
//
// 用法：
//   node scripts/configure.mjs [--dir <安装目录>] [--target all|codebuddy|claude|codex|none]
//
// 行为：只**追加/合并**，不覆盖已有配置；改之前自动备份成 *.bak-<时间戳>。
// 目标是 none 时只打印通用配置片段，不动任何文件。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log, fail, emit, defaultInstallDir, readCreds } from './lib/common.mjs';

function parseArgs(argv) {
  const out = { dir: defaultInstallDir(), target: 'all' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = path.resolve(argv[++i]);
    else if (a === '--target') out.target = String(argv[++i]).toLowerCase();
  }
  return out;
}

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const bak = `${file}.bak-${Date.now()}`;
  fs.copyFileSync(file, bak);
  return bak;
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    // 去掉 UTF-8 BOM：Windows 上不少编辑器/命令会带上，JSON.parse 会直接报错
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    fail(`${file} 不是合法 JSON，已停止以免破坏原配置：${e.message}`);
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}

// ---------- CodeBuddy ----------
function configCodeBuddy(creds) {
  const file = path.join(os.homedir(), '.codebuddy', 'models.json');
  const cfg = readJson(file, { models: [] });
  if (!Array.isArray(cfg.models)) cfg.models = [];
  const want = [
    {
      id: 'model-text',
      name: 'DuMate (百度搭子)',
      vendor: 'Baidu',
      apiKey: creds.apiKey,
      url: `${creds.baseUrl}/v1/chat/completions`,
      maxInputTokens: 1048576,
      maxOutputTokens: 32768,
      supportsToolCall: true,
      supportsImages: true,
    },
    {
      id: 'glm-5',
      name: 'GLM-5.2 (百度搭子)',
      vendor: 'Baidu',
      apiKey: creds.apiKey,
      url: `${creds.baseUrl}/v1/chat/completions`,
      maxInputTokens: 1048576,
      maxOutputTokens: 32768,
      supportsToolCall: true,
      supportsImages: false,
    },
  ];
  const added = [];
  for (const m of want) {
    const idx = cfg.models.findIndex((x) => x && x.id === m.id);
    if (idx >= 0) {
      // 已存在则更新连接信息，保留用户自己改过的其它字段
      cfg.models[idx] = { ...cfg.models[idx], url: m.url, apiKey: m.apiKey };
    } else {
      cfg.models.push(m);
      added.push(m.id);
    }
  }
  const bak = backup(file);
  writeJson(file, cfg);
  return { file, added, backup: bak };
}

// ---------- Claude Code ----------
function configClaude(creds) {
  const file = path.join(os.homedir(), '.claude', 'settings.json');
  const cfg = readJson(file, {});
  cfg.env = cfg.env || {};
  cfg.env.ANTHROPIC_BASE_URL = creds.baseUrl;
  cfg.env.ANTHROPIC_AUTH_TOKEN = creds.apiKey;
  cfg.env.ANTHROPIC_MODEL = 'model-text';
  const bak = backup(file);
  writeJson(file, cfg);
  return { file, backup: bak };
}

// ---------- Codex ----------
// TOML 语义：顶层键必须出现在第一个 [表头] 之前，追加到文件尾会掉进最后一张表里
// 静默失效；同一顶层键重复出现则整个文件解析失败。所以顶层 model_provider
// 插在首个表头前（已有则替换），provider 表整块追加到末尾。
const CODEX_MARK_BEGIN = '# >>> api (installer) >>>';
const CODEX_MARK_END = '# <<< api (installer) <<<';

function configCodex(creds) {
  const file = path.join(os.homedir(), '.codex', 'config.toml');
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^﻿/, '') : '';

  // 去掉旧的托管块（重复执行时整块替换，保证 key / 端口更新能写进去）
  const blockRe = new RegExp(`\\n?${CODEX_MARK_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${CODEX_MARK_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`, 'g');
  text = text.replace(blockRe, '\n');
  if (/^\s*\[model_providers\.dumate\]\s*$/m.test(text)) {
    return { file, skipped: '已有用户自建的 [model_providers.dumate] 表，未改动（请手动核对 base_url / token）' };
  }

  const lines = text.split(/\r?\n/);
  let firstTable = lines.findIndex((l) => /^\s*\[/.test(l));
  if (firstTable < 0) firstTable = lines.length;
  const topLine = 'model_provider = "dumate" # api (installer)';
  const existing = lines.slice(0, firstTable).findIndex((l) => /^\s*model_provider\s*=/.test(l));
  if (existing >= 0) lines[existing] = topLine;
  else lines.splice(firstTable, 0, topLine);

  const block = [
    CODEX_MARK_BEGIN,
    '[model_providers.dumate]',
    'name = "DuMate local proxy"',
    `base_url = "${creds.baseUrl}/v1"`,
    'wire_api = "responses"',
    'requires_openai_auth = true',
    `experimental_bearer_token = "${creds.apiKey}"`,
    CODEX_MARK_END,
    '',
  ].join('\n');

  const out = lines.join('\n').replace(/\n+$/, '') + '\n\n' + block;
  const bak = backup(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out, 'utf8');
  return { file, backup: bak };
}

function snippet(creds) {
  return [
    `Base URL (OpenAI/Claude 通用): ${creds.baseUrl}`,
    `Base URL (Codex，要 /v1):      ${creds.baseUrl}/v1`,
    `API Key:                       ${creds.apiKey}`,
    `可用模型:                      ${creds.models.join(', ')}`,
    `Anthropic 端点:                ${creds.baseUrl}/v1/messages`,
    `Google 端点:                   ${creds.baseUrl}/v1beta/models`,
  ].join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const creds = readCreds(args.dir);
  const t = args.target;
  const result = { ok: true, target: t, done: [] };

  if (t === 'none') {
    log('未指定目标，仅输出通用配置：');
    process.stdout.write(snippet(creds) + '\n');
    emit({ ok: true, target: 'none', snippet: snippet(creds) });
    return;
  }

  if (t === 'all' || t === 'codebuddy') {
    const r = configCodeBuddy(creds);
    log(`CodeBuddy 已配置：${r.file}（新增 ${r.added.length ? r.added.join(', ') : '无，已更新连接信息'}）`);
    result.done.push({ client: 'codebuddy', ...r });
  }
  if (t === 'all' || t === 'claude') {
    const r = configClaude(creds);
    log(`Claude Code 已配置：${r.file}`);
    result.done.push({ client: 'claude', ...r });
  }
  if (t === 'all' || t === 'codex') {
    if (!fs.existsSync(path.join(os.homedir(), '.codex'))) {
      log('未检测到 Codex 配置目录，跳过');
      result.done.push({ client: 'codex', skipped: '未安装' });
    } else {
      const r = configCodex(creds);
      log(`Codex 已配置：${r.file}${r.skipped ? '（' + r.skipped + '）' : ''}`);
      result.done.push({ client: 'codex', ...r });
    }
  }

  process.stdout.write(snippet(creds) + '\n');
  result.snippet = snippet(creds);
  emit(result);
}

try {
  main();
} catch (e) {
  fail(e.stack || e.message);
}
