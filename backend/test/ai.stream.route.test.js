import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  abortActiveStreams,
  aiController,
  createAskStream,
  getActiveStreamCount,
} from '../src/modules/ai/ai.controller.js';
import { MOCK_ANSWER, MOCK_STREAM_CHUNKS } from '../src/modules/ai/providers/mock.provider.js';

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

function postStream(body, options = {}) {
  return fetch(`${baseUrl}/api/v1/ai/ask/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...options,
  });
}

function parseSse(text) {
  const events = [];
  for (const frame of text.split('\n\n')) {
    if (!frame.trim()) {
      continue;
    }
    const lines = frame.split('\n');
    const eventLine = lines.find((line) => line.startsWith('event: '));
    const dataLine = lines.find((line) => line.startsWith('data: '));
    events.push({
      event: eventLine?.slice('event: '.length),
      data: dataLine ? JSON.parse(dataLine.slice('data: '.length)) : undefined,
    });
  }
  return events;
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

test('POST /api/v1/ai/ask/stream emits start, token and done events', async () => {
  const previousProvider = env.aiProvider;
  env.aiProvider = 'mock';

  try {
    const response = await postStream({ question: 'Explain streaming.' });
    const text = await response.text();
    const events = parseSse(text);

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream');
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.equal(response.headers.get('connection'), 'keep-alive');
    assert.equal(response.headers.get('x-accel-buffering'), 'no');

    assert.deepEqual(events[0], { event: 'start', data: { requestId: events[0].data.requestId } });
    assert.ok(events[0].data.requestId);

    const tokenEvents = events.filter((event) => event.event === 'token');
    assert.deepEqual(
      tokenEvents.map((event) => event.data.text),
      [...MOCK_STREAM_CHUNKS]
    );

    assert.deepEqual(events.at(-1), { event: 'done', data: { answer: MOCK_ANSWER } });
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', ...MOCK_STREAM_CHUNKS.map(() => 'token'), 'done']
    );
  } finally {
    env.aiProvider = previousProvider;
  }
});

test('POST /api/v1/ai/ask/stream emits a safe error event for provider failures', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const secret = 'stream-route-secret-key-do-not-log';

  env.aiProvider = 'unknown-provider';
  env.aiApiKey = secret;

  try {
    const response = await postStream({ question: 'Explain streaming errors.' });
    const events = parseSse(await response.text());

    assert.equal(response.status, 200);
    assert.equal(events[0].event, 'start');
    assert.deepEqual(events.at(-1), {
      event: 'error',
      data: {
        code: 'AI_PROVIDER_ERROR',
        message: 'The AI service could not generate an answer. Please try again.',
      },
    });
    assert.doesNotMatch(JSON.stringify(events), /unknown-provider/);
    assert.doesNotMatch(JSON.stringify(events), new RegExp(secret));
  } finally {
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('POST /api/v1/ai/ask/stream returns the existing JSON validation error before streaming', async () => {
  const response = await postStream({ question: '   ' });
  const text = await response.text();

  assert.equal(response.status, 400);
  assert.equal(response.headers.get('content-type')?.includes('application/json'), true);
  assert.deepEqual(JSON.parse(text), {
    success: false,
    error: { code: 'VALIDATION_ERROR', message: 'A valid question is required.' },
  });
});

test('POST /api/v1/ai/ask/stream rejects production and missing NODE_ENV with 503', async () => {
  const previousNodeEnv = env.nodeEnv;

  try {
    for (const nodeEnv of ['production', '']) {
      env.nodeEnv = nodeEnv;
      const response = await postStream({ question: 'Explain guard behavior.' });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        success: false,
        error: {
          code: 'AI_UNAVAILABLE',
          message: 'The AI Assistant is not available in this environment.',
        },
      });
    }
  } finally {
    env.nodeEnv = previousNodeEnv;
  }
});

test('client disconnect aborts the provider signal and stops the stream', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'stream-abort-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start() {
          // Stall until the client disconnects.
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const clientController = new AbortController();

  try {
    // fetch resolves once SSE headers arrive; the body stays open.
    const response = await postStream(
      { question: 'Explain cancellation.' },
      { signal: clientController.signal }
    );
    assert.equal(response.status, 200);
    await delay(30);
    clientController.abort();

    for (let i = 0; i < 20 && !upstreamSignal?.aborted; i += 1) {
      await delay(10);
    }
    assert.equal(upstreamSignal?.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('request aborted event aborts the provider signal and removes its listener', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'request-abort-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start() {
          // Stall until the request is aborted.
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const req = new EventEmitter();
  req.body = { question: 'Explain request abort.' };
  req.requestId = 'request-abort-test';
  const res = createFakeRes();

  try {
    const pending = aiController.askStream(req, res, () => {});
    await delay(30);

    assert.equal(req.listenerCount('aborted'), 1);
    req.emit('aborted');

    for (let i = 0; i < 20 && !upstreamSignal?.aborted; i += 1) {
      await delay(10);
    }

    assert.equal(upstreamSignal?.aborted, true);
    await pending;

    assert.equal(req.listenerCount('aborted'), 0);
    assert.equal(res.writes.length, 1);
    assert.equal(res.ended, true);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('askStream respects backpressure and resumes after drain', async () => {
  const res = createFakeRes({ writeResult: (count) => count !== 1 });
  const req = { body: { question: 'Explain backpressure.' }, requestId: 'backpressure-test' };
  let nextCalls = 0;

  const pending = aiController.askStream(req, res, () => {
    nextCalls += 1;
  });

  await delay(10);
  assert.equal(res.writes.length, 1);
  assert.equal(res.headers['Content-Type'], 'text/event-stream');
  assert.equal(res.headersFlushed, true);

  res.emit('drain');
  await pending;

  assert.equal(nextCalls, 0);
  assert.deepEqual(
    parseSse(res.writes.join('')).map((event) => event.event),
    ['start', ...MOCK_STREAM_CHUNKS.map(() => 'token'), 'done']
  );
  assert.equal(res.ended, true);
});

test('askStream stops writing when the client disconnects while waiting for drain', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'drain-abort-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start() {
          // Stall until disconnect.
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const res = createFakeRes({ writeResult: () => false });
  const req = { body: { question: 'Explain drain cancellation.' }, requestId: 'drain-test' };

  try {
    const pending = aiController.askStream(req, res, () => {});
    await delay(10);
    assert.equal(res.writes.length, 1);

    res.emit('close');
    await pending;

    // The start event was backpressured, so the provider request never began.
    assert.equal(upstreamSignal, undefined);
    assert.equal(res.writes.length, 1);
    assert.equal(res.ended, true);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('askStream writes no events after a mid-token disconnect', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'mid-token-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\ndata: [DONE]\n\n')
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const res = createFakeRes();
  const originalWrite = res.write;
  res.write = (frame) => {
    const result = originalWrite(frame);
    if (frame.includes('event: token')) {
      res.emit('close');
    }
    return result;
  };
  const req = { body: { question: 'Explain disconnect.' }, requestId: 'disconnect-test' };

  try {
    await aiController.askStream(req, res, () => {});
    const events = parseSse(res.writes.join(''));
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token']
    );
    assert.equal(events.at(-1).data.text, 'first');
    assert.equal(res.ended, true);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('provider failure after partial tokens emits one safe error event and no done', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const secret = 'partial-failure-test-key-do-not-log';

  env.aiProvider = 'nvidia';
  env.aiApiKey = secret;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"choices":[{"delta":{"content":"first"}}]}\n\n' +
                'data: {"choices":[{"delta":{"content":"second"}}]}\n\n'
            )
          );
          controller.enqueue(encoder.encode('data: not-json\n\n'));
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  try {
    const response = await postStream({ question: 'Explain partial failure.' });
    const text = await response.text();
    const events = parseSse(text);

    assert.equal(response.status, 200);
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token', 'token', 'error']
    );
    assert.equal(events[0].event, 'start');
    assert.deepEqual(
      events.filter((event) => event.event === 'token').map((event) => event.data.text),
      ['first', 'second']
    );
    assert.deepEqual(events.at(-1), {
      event: 'error',
      data: {
        code: 'AI_PROVIDER_ERROR',
        message: 'The AI service could not generate an answer. Please try again.',
      },
    });
    assert.equal(
      events.some((event) => event.event === 'done'),
      false
    );
    assert.doesNotMatch(text, /not-json/);
    assert.doesNotMatch(text, new RegExp(secret));
    assert.doesNotMatch(text, /integrate\.api\.nvidia\.com/);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('normal response completion does not abort the provider signal or emit an error', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'normal-completion-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"Done"}}]}\n\ndata: [DONE]\n\n')
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  try {
    const response = await postStream({ question: 'Explain normal completion.' });
    const events = parseSse(await response.text());

    // Allow the response 'close' lifecycle event to fire after res.end().
    await delay(30);

    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token', 'done']
    );
    assert.deepEqual(events.at(-1), { event: 'done', data: { answer: 'Done' } });
    assert.equal(
      events.some((event) => event.event === 'error'),
      false
    );
    assert.equal(upstreamSignal?.aborted, false);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('askStream times out a stalled backpressured write, destroys res, and clears listeners', async () => {
  const shortDrainHandler = createAskStream({ drainTimeoutMs: 25 });
  const res = createFakeRes({ writeResult: () => false });
  const req = { body: { question: 'Explain drain timeout.' }, requestId: 'drain-timeout-test' };

  const startCount = getActiveStreamCount();
  await shortDrainHandler(req, res, () => {});

  assert.equal(res.writes.length, 1);
  assert.equal(res.destroyed, true);
  assert.equal(res.listenerCount('drain'), 0);
  assert.equal(res.listenerCount('close'), 0);
  assert.equal(res.listenerCount('error'), 0);
  assert.equal(getActiveStreamCount(), startCount);
});

test('askStream aborts upstream and cleans up when res emits error during backpressure', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'write-error-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\n')
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const res = createFakeRes({ writeResult: (count) => count === 1 });
  const req = { body: { question: 'Explain write error.' }, requestId: 'write-error-test' };
  const startCount = getActiveStreamCount();

  try {
    const pending = aiController.askStream(req, res, () => {});
    for (let i = 0; i < 20 && res.writes.length < 2; i += 1) {
      await delay(10);
    }
    assert.equal(res.writes.length, 2);
    assert.equal(res.listenerCount('drain'), 1);

    res.emit('error', new Error('EPIPE'));
    await pending;

    assert.equal(upstreamSignal?.aborted, true);
    assert.equal(res.listenerCount('drain'), 0);
    assert.equal(res.listenerCount('close'), 0);
    assert.equal(res.listenerCount('error'), 0);
    assert.equal(getActiveStreamCount(), startCount);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('abortActiveStreams cancels active backpressured SSE streams cleanly', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let upstreamSignal;

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'shutdown-abort-test-key';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }
    upstreamSignal = options.signal;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"part"}}]}\n\n')
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const res = createFakeRes({ writeResult: (count) => count === 1 });
  const req = { body: { question: 'Explain shutdown abort.' }, requestId: 'shutdown-abort-test' };
  const startCount = getActiveStreamCount();

  try {
    const pending = aiController.askStream(req, res, () => {});
    for (let i = 0; i < 20 && res.writes.length < 2; i += 1) {
      await delay(10);
    }
    assert.equal(getActiveStreamCount(), startCount + 1);
    assert.equal(res.writes.length, 2);

    abortActiveStreams();
    await pending;

    assert.equal(upstreamSignal?.aborted, true);
    assert.equal(res.ended, true);
    assert.equal(res.listenerCount('drain'), 0);
    assert.equal(res.listenerCount('close'), 0);
    assert.equal(res.listenerCount('error'), 0);
    assert.equal(getActiveStreamCount(), startCount);
  } finally {
    globalThis.fetch = originalFetch;
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
  }
});

test('askStream rejects immediately when res.write synchronously emits close and returns false', async () => {
  const shortDrainHandler = createAskStream({ drainTimeoutMs: 10000 });
  const res = createFakeRes();
  const originalWrite = res.write;
  res.write = (frame) => {
    originalWrite(frame);
    res.emit('close');
    return false;
  };
  const req = {
    body: { question: 'Explain synchronous close race.' },
    requestId: 'sync-close-false-test',
  };

  const startCount = getActiveStreamCount();
  const startedAt = Date.now();
  await shortDrainHandler(req, res, () => {});
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 1000, `expected immediate exit, took ${elapsedMs}ms`);
  assert.equal(res.writes.length, 1);
  assert.equal(res.destroyed, false);
  assert.equal(res.listenerCount('drain'), 0);
  assert.equal(res.listenerCount('close'), 0);
  assert.equal(res.listenerCount('error'), 0);
  assert.equal(getActiveStreamCount(), startCount);
});
