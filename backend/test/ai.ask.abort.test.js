import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { aiController } from '../src/modules/ai/ai.controller.js';

let server;
let baseUrl;
let savedEnv;

function saveEnv() {
  return {
    aiProvider: env.aiProvider,
    aiModel: env.aiModel,
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiTimeoutMs: env.aiTimeoutMs,
    nodeEnv: env.nodeEnv,
  };
}

function restoreEnv(saved) {
  Object.assign(env, saved);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createFakeRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = undefined;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.setHeader = (name, value) => {
    res.headers[name] = value;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

before(async () => {
  savedEnv = saveEnv();
  env.aiProvider = 'mock';
  env.nodeEnv = 'test';

  server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  restoreEnv(savedEnv);

  if (!server) {
    return;
  }

  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

test('POST /api/v1/ai/ask does not call the provider when the request is already aborted', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'ask-preaborted-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    fetchCalls += 1;
    return originalFetch(url, options);
  };

  const req = new EventEmitter();
  req.body = { question: 'Explain pre-aborted handling.' };
  req.requestId = 'ask-preaborted-test';
  req.aborted = true;
  const res = createFakeRes();

  try {
    await aiController.ask(req, res, (error) => {
      res.error = error;
    });

    assert.equal(fetchCalls, 0);
    assert.equal(res.body, undefined);
    assert.equal(res.error, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('POST /api/v1/ai/ask aborts the upstream provider when the client disconnects', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'ask-abort-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }

    upstreamSignal = options.signal;
    return await new Promise((_resolve, reject) => {
      if (options.signal?.aborted) {
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      options.signal?.addEventListener(
        'abort',
        () => {
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true }
      );
    });
  };

  const req = new EventEmitter();
  req.body = { question: 'Explain disconnect handling.' };
  req.requestId = 'ask-abort-test';
  const res = createFakeRes();

  try {
    const pending = aiController.ask(req, res, (error) => {
      res.error = error;
    });

    for (let i = 0; i < 20 && !upstreamSignal; i += 1) {
      await delay(10);
    }

    assert.ok(upstreamSignal, 'expected upstream fetch to be called');
    req.emit('aborted');
    res.emit('close');

    await pending;

    assert.equal(upstreamSignal.aborted, true);
    assert.equal(res.body, undefined);
    assert.equal(res.error, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});
