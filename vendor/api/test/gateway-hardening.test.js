// HTTP regression coverage for gateway request validation, protocol errors,
// and cancelling an upstream request when its client goes away.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-hardening-'));
process.env.DUMATE_ADMIN_DATA = TMP;
process.env.DUMATE_POOL_STATE = path.join(TMP, 'pool-state.json');
process.env.DUMATE_DUMATE_SOURCE = 'auto';
process.env.DUMATE_AUTOSTART = 'off';
process.env.DUMATE_QWENWORK_AUTOSTART = 'off';
process.env.DUMATE_TRAEWORK_AUTOSTART = 'off';
process.env.DUMATE_QODER_AUTOSTART = 'off';
process.env.DUMATE_WORKBUDDY_AUTOSTART = 'off';
process.env.DUMATE_LAG_MONITOR = '0';
delete process.env.API_KEY;

// Stub only the provider boundary: this fixture returns an out-of-range Qwen
// business code so the HTTP adapter proves it never passes 4001 to writeHead.
const qwenPath = require.resolve('../src/qwenwork');
require.cache[qwenPath] = {
  id: qwenPath,
  filename: qwenPath,
  loaded: true,
  exports: {
    status: () => ({ ready: true, error: '', accounts: 1 }),
    warmup: () => {},
    send: async (payload, onChunk) => {
      if (payload.stream && onChunk && process.env.FAKE_QWEN_MODE !== 'pre') {
        onChunk(JSON.stringify({ choices: [{ delta: { content: 'partial' } }] }));
      }
      throw Object.assign(new Error('qwen business code'), { statusCode: 4001 });
    },
  },
};

let api;
let keys;
let gateway;
let upstream;
let upstreamPort;
let upstreamHits = 0;
let upstreamMode = 'success';
let pendingUpstreamClosed = null;
let resolvePendingClosed = null;

function send(port, route, body, token, options = {}) {
  return new Promise((resolve, reject) => {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port,
      method: options.method || 'POST', path: route,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload != null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(options.headers || {}),
      },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

function startStreamingClient(token) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'glm-5', stream: true,
      messages: [{ role: 'user', content: 'test disconnect' }],
    });
    const req = http.request({
      host: '127.0.0.1', port: gateway.address().port,
      method: 'POST', path: '/v1/chat/completions',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      res.once('data', () => resolve({ req, res }));
      res.on('error', () => {});
    });
    req.on('error', reject);
    req.end(body);
  });
}

 test.before(async () => {
  upstream = http.createServer((req, res) => {
    upstreamHits++;
    req.resume();
    req.on('end', () => {
      if (upstreamMode === 'pending') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"id":"chunk","choices":[{"delta":{"content":"x"}}]}\n\n');
        pendingUpstreamClosed = new Promise((resolve) => { resolvePendingClosed = resolve; });
        res.once('close', () => {
          if (!res.writableEnded && resolvePendingClosed) resolvePendingClosed();
        });
        return;
      }
      if (upstreamMode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '2' });
        return res.end(JSON.stringify({ error: { message: 'upstream rate limit' } }));
      }
      if (upstreamMode === 'bad-status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { code: 4001, message: 'qwen business code' } }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'mock', object: 'chat.completion', model: 'glm-5',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamPort = upstream.address().port;
  process.env.DUMATE_UPSTREAM_PORT = String(upstreamPort);
  api = require('../src/server');
  keys = require('../src/keys');
  gateway = api.server;
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
});

test.after(async () => {
  const close = (server) => new Promise((resolve) => server?.close(() => resolve()));
  await close(gateway);
  await close(upstream);
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('restricted keys cannot omit model; invalid JSON shapes get a 400 and leave server alive', async () => {
  const restricted = keys.create({ name: 'restricted', model_allowlist: ['glm-5'] });
  const before = upstreamHits;
  const missing = await send(gateway.address().port, '/v1/chat/completions', {
    messages: [{ role: 'user', content: 'hello' }],
  }, restricted.token);
  assert.equal(missing.status, 400);
  assert.match(JSON.parse(missing.body).error.message, /model is required/i);
  assert.equal(upstreamHits, before, 'missing model is rejected before upstream forwarding');

  const parent = keys.create({ name: 'limited-parent', daily_limit: { requests: 10 } });
  const allowlistedParent = keys.create({ name: 'allowlisted-parent', model_allowlist: ['glm-5'] });
  const restrictedKeys = [
    keys.create({ name: 'channel-only', channel: 'dumate' }),
    keys.create({ name: 'ip-only', ip_allowlist: ['127.0.0.1'] }),
    keys.create({ name: 'region-only', region: 'cn' }),
    keys.create({ name: 'quota-only', daily_limit: { requests: 10 } }),
    keys.create({ name: 'child-of-limited', parent_id: parent.key.id }),
    keys.create({ name: 'child-of-allowlisted', parent_id: allowlistedParent.key.id }),
  ];
  for (const item of restrictedKeys) {
    const response = await send(gateway.address().port, '/v1/chat/completions', {
      messages: [{ role: 'user', content: 'hello' }],
    }, item.token);
    assert.equal(response.status, 400, `Key ${item.key.name} has a restriction and must require model`);
    assert.match(JSON.parse(response.body).error.message, /model is required/i);
  }

  const mediaRestriction = await send(gateway.address().port, '/v1/images/generations', { prompt: 'test' }, restricted.token);
  assert.equal(mediaRestriction.status, 403, 'missing media model resolves to the endpoint default before allowlist validation');
  assert.equal(JSON.parse(mediaRestriction.body).error.code, 'model_not_allowed');

  for (const invalid of ['null', '[]', '"text"', 'false']) {
    const response = await send(gateway.address().port, '/v1/chat/completions', invalid, restricted.token);
    assert.equal(response.status, 400, `${invalid} should be a JSON object validation error`);
    assert.match(JSON.parse(response.body).error.message, /JSON object/i);
  }
  const health = await send(gateway.address().port, '/health', null, null, { method: 'GET' });
  assert.equal(health.status, 200, 'malformed request bodies must not terminate the gateway');
});

test('Anthropic HTTP upstream errors retain status, retry hint, and Anthropic error shape', async () => {
  const key = keys.create({ name: 'anthropic' });
  upstreamMode = '429';
  const response = await send(gateway.address().port, '/v1/messages', {
    model: 'glm-5', max_tokens: 64, messages: [{ role: 'user', content: 'hello' }],
  }, key.token);
  assert.equal(response.status, 429);
  assert.equal(response.headers['retry-after'], '2');
  const error = JSON.parse(response.body);
  assert.equal(error.type, 'error');
  assert.equal(error.error.type, 'rate_limit_error');
  assert.match(error.error.message, /upstream rate limit/i);
  upstreamMode = 'success';
});

test('valid chat request succeeds after malformed requests', async () => {
  const key = keys.create({ name: 'valid' });
  const response = await send(gateway.address().port, '/v1/chat/completions', {
    model: 'glm-5', messages: [{ role: 'user', content: 'hello' }],
  }, key.token);
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).choices[0].message.content, 'ok');
});

test('client disconnect aborts the pending upstream stream', async () => {
  const key = keys.create({ name: 'disconnect' });
  upstreamMode = 'pending';
  const client = await startStreamingClient(key.token);
  assert.ok(pendingUpstreamClosed, 'the upstream accepted the streaming request');
  client.res.destroy();
  client.req.destroy();
  await Promise.race([
    pendingUpstreamClosed,
    new Promise((_, reject) => setTimeout(() => reject(new Error('upstream socket was not cancelled')), 3000)),
  ]);
  upstreamMode = 'success';
});

test('Qwen business codes are clamped and a failed OpenAI stream closes promptly', async () => {
  const key = keys.create({ name: 'qwen-errors', channel: 'qwenwork' });
  const response = await send(gateway.address().port, '/v1/chat/completions', {
    model: 'qwen/pro', messages: [{ role: 'user', content: 'hello' }],
  }, key.token);
  assert.equal(response.status, 502, '4001 is not a valid HTTP response status');
  assert.match(JSON.parse(response.body).error.message, /qwen business code/i);

  const streaming = await send(gateway.address().port, '/v1/chat/completions', {
    model: 'qwen/pro', stream: true, messages: [{ role: 'user', content: 'hello' }],
  }, key.token);
  assert.equal(streaming.status, 200, 'after SSE headers are sent, status is immutable');
  assert.match(streaming.body, /partial/, 'first chunk stays intact');
  assert.match(streaming.body, /qwen business code/i, 'stream carries the actual error message');
  assert.match(streaming.body, /"code":502/, 'out-of-range business code is normalized in-band');
  assert.match(streaming.body, /data: \[DONE\]/, 'failed stream emits a terminal frame and closes');

  process.env.FAKE_QWEN_MODE = 'pre';
  const beforeFirstChunk = await send(gateway.address().port, '/v1/chat/completions', {
    model: 'qwen/pro', stream: true, messages: [{ role: 'user', content: 'hello' }],
  }, key.token);
  delete process.env.FAKE_QWEN_MODE;
  assert.equal(beforeFirstChunk.status, 502, 'pre-chunk errors must remain an HTTP error');
  assert.match(JSON.parse(beforeFirstChunk.body).error.message, /qwen business code/i);
});

test('HTTP status mapping rejects out-of-range upstream business codes', () => {
  assert.equal(api.upstreamErrorStatus(400), 400);
  assert.equal(api.upstreamErrorStatus('429'), 429);
  assert.equal(api.upstreamErrorStatus(599), 599);
  for (const value of [0, 200, 4001, 999, 'bad']) assert.equal(api.upstreamErrorStatus(value), 502);
});
