import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ACCOUNTS = path.join(ROOT, 'scripts', 'accounts.mjs');

function fixture(t, accounts = [{ id: 7, uid: 'incoming', accessToken: 'token' }]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-accounts-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  const source = path.join(dir, 'accounts.json');
  fs.writeFileSync(source, JSON.stringify({
    format: 'api-accounts', version: 1, redacted: false,
    channels: { qoder: { accounts } },
  }));
  const runImport = (...args) => spawnSync(process.execPath, [ACCOUNTS, 'import', source, '--dir', dataDir, ...args], {
    cwd: ROOT, encoding: 'utf8',
  });
  return { dataDir, source, runImport };
}

test('merge refuses malformed existing account JSON without modifying it', (t) => {
  const { dataDir, runImport } = fixture(t);
  const target = path.join(dataDir, 'qoder-accounts.json');
  const original = '{broken json';
  fs.writeFileSync(target, original);

  const result = runImport('--merge');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /账号文件无法读取或不是合法 JSON/);
  assert.equal(fs.readFileSync(target, 'utf8'), original);
});

test('merge refuses invalid account-file shape instead of replacing it', (t) => {
  const { dataDir, runImport } = fixture(t);
  const target = path.join(dataDir, 'qoder-accounts.json');
  const original = JSON.stringify({ accounts: 'not-an-array', keep: 'this file' });
  fs.writeFileSync(target, original);

  const result = runImport('--merge');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /账号文件结构无效/);
  assert.equal(fs.readFileSync(target, 'utf8'), original);
});

test('replace can recover a malformed target file explicitly', (t) => {
  const { dataDir, runImport } = fixture(t);
  const target = path.join(dataDir, 'qoder-accounts.json');
  fs.writeFileSync(target, '{broken json');

  const result = runImport('--replace');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const saved = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.deepEqual(saved.accounts.map((account) => account.uid), ['incoming']);
});

test('replace clears the selected channel when exported channel is empty', (t) => {
  const { dataDir, runImport } = fixture(t, []);
  const target = path.join(dataDir, 'qoder-accounts.json');
  fs.writeFileSync(target, JSON.stringify({ accounts: [{ id: 1, uid: 'remove-me' }] }));

  const result = runImport('--replace');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { accounts: [] });
});

test('merge still imports valid accounts into an existing account file', (t) => {
  const { dataDir, runImport } = fixture(t);
  const target = path.join(dataDir, 'qoder-accounts.json');
  fs.writeFileSync(target, JSON.stringify({ accounts: [{ id: 1, uid: 'existing' }] }));

  const result = runImport('--merge');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const saved = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.deepEqual(saved.accounts.map((account) => account.uid), ['existing', 'incoming']);
});

test('merge allocates unique ids when incoming records collide in a different order', (t) => {
  const { dataDir, runImport } = fixture(t, [
    { id: 2, uid: 'incoming-two' },
    { id: 1, uid: 'incoming-one' },
  ]);
  const target = path.join(dataDir, 'qoder-accounts.json');
  fs.writeFileSync(target, JSON.stringify({ accounts: [{ id: 1, uid: 'existing' }] }));

  const result = runImport('--merge');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const accounts = JSON.parse(fs.readFileSync(target, 'utf8')).accounts;
  assert.deepEqual(accounts.map((account) => account.id), [1, 2, 3]);
  assert.equal(new Set(accounts.map((account) => account.id)).size, accounts.length);
});

test('concurrent merge imports preserve both account sets', async (t) => {
  const { dataDir, source } = fixture(t, [{ id: 2, uid: 'incoming-two' }]);
  const sourceTwo = path.join(path.dirname(source), 'accounts-two.json');
  fs.writeFileSync(sourceTwo, JSON.stringify({
    format: 'api-accounts', version: 1, redacted: false,
    channels: { qoder: { accounts: [{ id: 3, uid: 'incoming-three' }] } },
  }));
  const target = path.join(dataDir, 'qoder-accounts.json');
  fs.writeFileSync(target, JSON.stringify({ accounts: [{ id: 1, uid: 'existing' }] }));
  const env = { ...process.env };
  const launch = (input) => spawn(process.execPath, [ACCOUNTS, 'import', input, '--dir', dataDir, '--merge'], {
    cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const wait = (child) => new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `exit ${code}`)));
  });
  const first = launch(source);
  const second = launch(sourceTwo);
  await Promise.all([wait(first), wait(second)]);

  const accounts = JSON.parse(fs.readFileSync(target, 'utf8')).accounts;
  assert.deepEqual(accounts.map((account) => account.uid).sort(), ['existing', 'incoming-three', 'incoming-two']);
  assert.equal(new Set(accounts.map((account) => account.id)).size, accounts.length);
});

test('import rejects unsupported export versions before touching account files', (t) => {
  const { dataDir, source, runImport } = fixture(t);
  const target = path.join(dataDir, 'qoder-accounts.json');
  const original = JSON.stringify({ accounts: [{ id: 9, uid: 'keep' }] });
  fs.writeFileSync(target, original);
  const payload = JSON.parse(fs.readFileSync(source, 'utf8'));
  payload.version = 999;
  fs.writeFileSync(source, JSON.stringify(payload));

  const result = runImport('--merge');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /不支持的导出文件版本/);
  assert.equal(fs.readFileSync(target, 'utf8'), original);
});
