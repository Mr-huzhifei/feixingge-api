import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIGURE = path.join(ROOT, 'scripts', 'configure.mjs');

function fixture(t, toml) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'api-configure-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const installDir = path.join(home, 'install');
  const codexDir = path.join(home, '.codex');
  fs.mkdirSync(path.join(installDir, '.local'), { recursive: true });
  fs.mkdirSync(codexDir, { recursive: true });
  const credentials = path.join(installDir, '.local', 'credentials.json');
  fs.writeFileSync(credentials, JSON.stringify({
    apiKey: 'test-key', baseUrl: 'http://127.0.0.1:9080', models: ['model-text'],
  }));
  const config = path.join(codexDir, 'config.toml');
  if (toml !== null) fs.writeFileSync(config, toml);
  const env = { ...process.env, HOME: home, USERPROFILE: home, API_HOME: installDir };
  const run = (...args) => spawnSync(process.execPath, [CONFIGURE, '--target', 'codex', ...args], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  return { config, credentials, run };
}

test('Codex provider settings are written into the correct TOML scopes and updated idempotently', (t) => {
  const { config, run } = fixture(t, [
    'model = "other-model"',
    'model_provider = "old-provider"',
    '',
    '[model_providers.dumate]',
    'name = "Old name"',
    '',
    '[profiles.dev]',
    'model_provider = "profile-provider"',
    'custom = true',
    '',
  ].join('\n'));

  const first = run();
  assert.equal(first.status, 0, first.stderr || first.stdout);
  let text = fs.readFileSync(config, 'utf8');
  const firstTable = text.search(/^\s*\[/m);
  assert.match(text.slice(0, firstTable), /^model_provider = "dumate"$/m);
  assert.match(text, /^\[model_providers\.dumate\]\nname = "DuMate local proxy"\nbase_url = "http:\/\/127\.0\.0\.1:9080\/v1"\nwire_api = "responses"\nrequires_openai_auth = true\nexperimental_bearer_token = "test-key"$/m);
  assert.match(text, /^\[profiles\.dev\]\nmodel_provider = "profile-provider"\ncustom = true$/m);

  const second = run();
  assert.equal(second.status, 0, second.stderr || second.stdout);
  const unchanged = fs.readFileSync(config, 'utf8');
  assert.equal(unchanged, text, 'a second run with identical credentials must not rewrite the file');
  assert.equal((unchanged.match(/^model_provider = /gm) || []).length, 2, 'only the root and profile values should remain');
});

test('Codex provider settings migrate old installer block and refresh credentials', (t) => {
  const { config, credentials, run } = fixture(t, [
    '[profiles.dev]',
    'model_provider = "profile-provider"',
    '',
    '# >>> api (installer) >>>',
    'model_provider = "dumate"',
    '[model_providers.dumate]',
    'name = "Old name"',
    'base_url = "http://old.example/v1"',
    'wire_api = "responses"',
    'requires_openai_auth = true',
    'custom_timeout_ms = 45000',
    '# <<< api (installer) <<<',
    '',
    '[other]',
    'enabled = true',
    '',
  ].join('\n'));
  fs.writeFileSync(credentials, JSON.stringify({
    apiKey: 'rotated-key', baseUrl: 'http://127.0.0.1:9180', models: ['model-text'],
  }));

  const result = run();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const text = fs.readFileSync(config, 'utf8');
  assert.doesNotMatch(text, /api \(installer\)/);
  const firstTable = text.search(/^\s*\[/m);
  assert.match(text.slice(0, firstTable), /^model_provider = "dumate"$/m);
  assert.match(text, /^\[model_providers\.dumate\]\nname = "DuMate local proxy"\nbase_url = "http:\/\/127\.0\.0\.1:9180\/v1"\nwire_api = "responses"\nrequires_openai_auth = true\ncustom_timeout_ms = 45000\nexperimental_bearer_token = "rotated-key"$/m);
  assert.match(text, /^\[profiles\.dev\]\nmodel_provider = "profile-provider"$/m);
  assert.match(text, /^\[other\]\nenabled = true$/m);
});

test('configure rejects invalid targets before reading credentials or editing files', (t) => {
  const { config, run } = fixture(t, 'model = "untouched"\n');
  const result = run('--target', 'invalid');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /未知配置目标/);
  assert.equal(fs.readFileSync(config, 'utf8'), 'model = "untouched"\n');
});
