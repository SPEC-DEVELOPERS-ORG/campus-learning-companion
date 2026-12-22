import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  aiController,
  beginShutdown,
  createAskStream,
  getActiveStreamCount,
} from '../src/modules/ai/ai.controller.js';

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

function createFakeRes({ writeResult = () => true } = {}) {
  const res = new EventEmitter();
  res.writes = [];
  res.headers = {};
  res.destroyed = false;
  res.writableEnded = false;
  res.status = () => res;
  res.setHeader = (name, value) => {
    res.headers[name] = value;
  };
  res.flushHeaders = () => {
    res.headersFlushed = true;
  };
  res.write = (frame) => {
    res.writes.push(frame);
    return typeof writeResult === 'function' ? writeResult(res.writes.length) : writeResult;
  };
  res.end = () => {
    res.writableEnded = true;
    res.ended = true;
  };
  res.destroy = () => {
    res.destroyed = true;
    res.emit('close');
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

test('beginShutdown aborts active streams and rejects new admissions', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'shutdown-admission-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"active"}}]}\n\n')
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const res = createFakeRes({ writeResult: (count) => count === 1 });
  const req = {
    body: { question: 'Explain shutdown admission.' },
    requestId: 'shutdown-admission-test',
  };
  const startCount = getActiveStreamCount();

  try {
    const pending = aiController.askStream(req, res, () => {});
    for (let i = 0; i < 20 && res.writes.length < 2; i += 1) {
      await delay(10);
    }
    assert.equal(getActiveStreamCount(), startCount + 1);

    beginShutdown();
    await pending;

    assert.equal(upstreamSignal?.aborted, true);
    assert.equal(getActiveStreamCount(), startCount);

    const lateRes = createFakeRes();
    let lateError;
    await aiController.askStream(
      { body: { question: 'Late request after shutdown.' }, requestId: 'late-after-shutdown' },
      lateRes,
      (error) => {
        lateError = error;
      }
    );

    assert.equal(lateError?.statusCode, 503);
    assert.equal(lateError?.code, 'AI_UNAVAILABLE');
    assert.deepEqual(lateRes.writes, []);
    assert.equal(getActiveStreamCount(), startCount);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});
