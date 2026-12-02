'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const http = require('node:http');
const abort = require('../../src/provider-abort');

function fakeHttps() {
  const realRequest = https.request;
  const requests = [];
  https.request = function request(options, callback) {
    const req = new EventEmitter();
    req.destroyed = false;
    req.write = () => true;
    req.end = () => {};
    req.setTimeout = () => req;
    req.destroy = (error) => {
      if (req.destroyed) return req;
      req.destroyed = true;
      queueMicrotask(() => req.emit('error', error || new Error('socket destroyed')));
      return req;
    };
    req.upgrade = (response, socket) => { if (callback) callback(response, socket); };
    req.fakeOptions = options;
    requests.push(req);
    return req;
  };
  return {
    requests,
    restore() { https.request = realRequest; },
  };
}

function abortSoon(controller) {
  setImmediate(() => controller.abort(new Error('downstream closed')));
}

test('provider abort helper makes sleeps cancellable and preserves abort identity', async () => {
  const controller = new AbortController();
  const pending = abort.sleep(60000, controller.signal);
  controller.abort();
  await assert.rejects(pending, (err) => err.name === 'AbortError' && err.code === 'ABORT_ERR');
  assert.throws(() => abort.throwIfAborted(controller.signal), { name: 'AbortError', code: 'ABORT_ERR' });
});

test('Qwen chat POST destroys its socket on cancellation', async () => {
  const fake = fakeHttps();
  try {
    const chat = require('../../src/qwenwork/chat');
    const controller = new AbortController();
    const pending = chat.post('https://upstream.invalid/chat', '{}', {}, { signal: controller.signal });
    abortSoon(controller);
    await assert.rejects(pending, (err) => err.name === 'AbortError');
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
  } finally {
    fake.restore();
  }
});

test('Qwen ACP WebSocket handshake cancels its request socket', async () => {
  const fake = fakeHttps();
  const realHttpRequest = http.request;
  http.request = https.request;
  try {
    const { WsClient } = require('../../src/qwenwork/wsclient');
    const controller = new AbortController();
    const client = new WsClient('wss://upstream.invalid/socket', {}, { signal: controller.signal });
    const pending = client.connect();
    abortSoon(controller);
    await assert.rejects(pending, (err) => err.name === 'AbortError');
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
  } finally {
    fake.restore();
    http.request = realHttpRequest;
  }
});

test('Qwen ACP REST session creation destroys its socket on cancellation', async () => {
  const fake = fakeHttps();
  try {
    const acp = require('../../src/qwenwork/acp');
    const controller = new AbortController();
    const pending = acp.createSession('token', { signal: controller.signal });
    abortSoon(controller);
    await assert.rejects(pending, (err) => err.name === 'AbortError');
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
  } finally {
    fake.restore();
  }
});

test('Qoder streaming POST cancels promptly without converting cancellation to an upstream error', async () => {
  const fake = fakeHttps();
  try {
    const chat = require('../../src/qoder/chat');
    const controller = new AbortController();
    const pending = chat.postStream('https://upstream.invalid/chat', '{}', {}, () => {}, { signal: controller.signal });
    abortSoon(controller);
    const result = await pending;
    assert.equal(result.aborted, true);
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
  } finally {
    fake.restore();
  }
});

test('WorkBuddy POST destroys its request socket on cancellation', async () => {
  const fake = fakeHttps();
  try {
    const chat = require('../../src/workbuddy/chat');
    const controller = new AbortController();
    const pending = chat.postStream('cn', { uid: 'u1', accessToken: 'token' }, { messages: [{ role: 'user', content: 'hi' }] }, { signal: controller.signal });
    abortSoon(controller);
    const result = await pending;
    assert.equal(result.aborted, true);
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
  } finally {
    fake.restore();
  }
});

test('Qianfan raw cancellation does not mark the selected account failed', async () => {
  const fake = fakeHttps();
  const webPool = require('../../src/web-pool');
  const saved = {
    pick: webPool.pick,
    getToken: webPool.getToken,
    markFailure: webPool.markFailure,
    markSuccess: webPool.markSuccess,
  };
  let failures = 0;
  webPool.pick = () => ({ account: { id: 991, name: 'offline-test' } });
  webPool.getToken = async () => ({ ok: true, token: 'token' });
  webPool.markFailure = () => { failures++; };
  webPool.markSuccess = () => {};
  try {
    const qianfan = require('../../src/qianfan-raw');
    const controller = new AbortController();
    const pending = qianfan.send({ model: 'qianfan/qwen3.5-35b-a3b', messages: [] }, () => {}, { signal: controller.signal });
    abortSoon(controller);
    await assert.rejects(pending, (err) => err.name === 'AbortError');
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].destroyed, true);
    assert.equal(failures, 0, 'cancellation must not cool or penalize the selected account');
  } finally {
    fake.restore();
    webPool.pick = saved.pick;
    webPool.getToken = saved.getToken;
    webPool.markFailure = saved.markFailure;
    webPool.markSuccess = saved.markSuccess;
  }
});
