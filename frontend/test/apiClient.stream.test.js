import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient, ApiError } from '../src/services/apiClient.js';

const PATH = '/ai/ask/stream';
const encoder = new TextEncoder();

function frame(name, data) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function splitEvery(text, size) {
  const pieces = [];
  for (let i = 0; i < text.length; i += size) {
    pieces.push(text.slice(i, i + size));
  }
  return pieces;
}

function sseResponse(chunks, { status = 200, contentType = 'text/event-stream', onCancel } = {}) {
  const pieces = Array.isArray(chunks) ? chunks : [chunks];
  const stream = new ReadableStream({
    start(controller) {
      for (const piece of pieces) {
        controller.enqueue(typeof piece === 'string' ? encoder.encode(piece) : piece);
      }
      controller.close();
    },
    cancel: onCancel,
  });
  return new Response(stream, { status, headers: { 'Content-Type': contentType } });
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function expectApiError(promise, code, status) {
  return assert.rejects(
    promise,
    (error) =>
      error instanceof ApiError &&
      error.code === code &&
      (status === undefined || error.status === status)
  );
}

test('stream returns the final result and forwards start/token/done events', async () => {
  const originalFetch = globalThis.fetch;
  const events = [];

  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'http://localhost:5000/api/v1/ai/ask/stream');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Accept, 'text/event-stream');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { question: 'Explain streaming.' });
    return sseResponse(
      frame('start', { requestId: 'r' }) +
        frame('token', { text: 'a' }) +
        frame('done', { answer: 'a' })
    );
  };

  try {
    const result = await apiClient.stream(
      PATH,
      { question: 'Explain streaming.' },
      {
        onEvent: (event) => events.push(event),
      }
    );

    assert.equal(result.terminal, 'done');
    assert.equal(result.answer, 'a');
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token', 'done']
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream handles multiple network chunks', async () => {
  const originalFetch = globalThis.fetch;
  const text =
    frame('start', { requestId: 'r' }) +
    frame('token', { text: 'multi' }) +
    frame('done', { answer: 'multi' });

  globalThis.fetch = async () => sseResponse(splitEvery(text, 11));

  try {
    const result = await apiClient.stream(PATH, { question: 'q' });
    assert.equal(result.answer, 'multi');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream maps HTTP 400 JSON validation errors like the JSON client', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    jsonResponse(
      {
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'A valid question is required.' },
      },
      400
    );

  try {
    await expectApiError(apiClient.stream(PATH, { question: '' }), 'VALIDATION_ERROR', 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream maps HTTP 503 environment guard errors safely', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    jsonResponse(
      {
        success: false,
        error: {
          code: 'AI_UNAVAILABLE',
          message: 'The AI Assistant is not available in this environment.',
        },
      },
      503
    );

  try {
    await expectApiError(apiClient.stream(PATH, { question: 'q' }), 'AI_UNAVAILABLE', 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream rejects a wrong content type without reading the body', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    sseResponse(frame('start', { requestId: 'r' }), { contentType: 'application/json' });

  try {
    await expectApiError(apiClient.stream(PATH, { question: 'q' }), 'INVALID_RESPONSE');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream rejects a missing response body', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(null, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

  try {
    await expectApiError(apiClient.stream(PATH, { question: 'q' }), 'INVALID_RESPONSE');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream rejects an already-aborted signal before fetching', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('unexpected fetch');
  };

  const controller = new AbortController();
  controller.abort();

  try {
    await expectApiError(
      apiClient.stream(PATH, { question: 'q' }, { signal: controller.signal }),
      'REQUEST_ABORTED'
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream aborts during a pending read and cancels the reader', async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let cancelled = false;
  let stream;
  const events = [];

  globalThis.fetch = async () => {
    stream = new ReadableStream({
      start() {
        // Stall until aborted.
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  };

  try {
    const pending = apiClient.stream(
      PATH,
      { question: 'q' },
      {
        signal: controller.signal,
        onEvent: (event) => events.push(event),
      }
    );
    await delay(10);
    controller.abort();

    await expectApiError(pending, 'REQUEST_ABORTED');
    assert.equal(cancelled, true);
    assert.equal(stream.locked, false);
    assert.deepEqual(events, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream aborts between chunks and delivers no terminal event', async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  const events = [];
  let streamController;

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          streamController = controller;
          controller.enqueue(
            encoder.encode(frame('start', { requestId: 'r' }) + frame('token', { text: 'first' }))
          );
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    const pending = apiClient.stream(
      PATH,
      { question: 'q' },
      {
        signal: controller.signal,
        onEvent: (event) => events.push(event),
      }
    );
    await delay(10);
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token']
    );

    controller.abort();
    await expectApiError(pending, 'REQUEST_ABORTED');
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token']
    );
  } finally {
    if (streamController) {
      try {
        streamController.close();
      } catch {
        // Already closed by cleanup.
      }
    }
    globalThis.fetch = originalFetch;
  }
});

test('stream converts parser failures into a safe ApiError', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    sseResponse(frame('start', { requestId: 'r' }) + 'event: token\ndata: SECRET_PAYLOAD\n\n');

  try {
    await assert.rejects(
      () => apiClient.stream(PATH, { question: 'q' }),
      (error) =>
        error instanceof ApiError &&
        error.code === 'INVALID_RESPONSE' &&
        !error.message.includes('SECRET_PAYLOAD')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream converts reader failures into a safe ApiError', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('upstream boom'));
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    await assert.rejects(
      () => apiClient.stream(PATH, { question: 'q' }),
      (error) =>
        error instanceof ApiError &&
        error.code === 'INVALID_RESPONSE' &&
        !error.message.includes('upstream boom')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream converts onEvent failures into a safe ApiError', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    sseResponse(frame('start', { requestId: 'r' }) + frame('done', { answer: '' }));

  try {
    await assert.rejects(
      () =>
        apiClient.stream(
          PATH,
          { question: 'q' },
          {
            onEvent() {
              throw new Error('callback boom');
            },
          }
        ),
      (error) =>
        error instanceof ApiError &&
        error.code === 'INVALID_RESPONSE' &&
        !error.message.includes('callback boom')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stream releases the reader lock on normal completion without cancelling', async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  let stream;

  globalThis.fetch = async () => {
    stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(frame('start', { requestId: 'r' }) + frame('done', { answer: '' }))
        );
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  };

  try {
    const result = await apiClient.stream(PATH, { question: 'q' });
    assert.equal(result.terminal, 'done');
    assert.equal(stream.locked, false);
    assert.equal(cancelled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('request and stream map response.text() failures to NETWORK_ERROR and REQUEST_ABORTED', async () => {
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async text() {
        throw new TypeError('connection dropped');
      },
    });
    await expectApiError(apiClient.post('/ai/ask', { question: 'q' }), 'NETWORK_ERROR');

    const customAbort = new AbortController();
    customAbort.abort(new Error('stop'));
    globalThis.fetch = async () => {
      throw new Error('stop');
    };
    await expectApiError(
      apiClient.post('/ai/ask', { question: 'q' }, { signal: customAbort.signal }),
      'REQUEST_ABORTED'
    );

    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    globalThis.fetch = async () => ({
      ok: false,
      status: 500,
      async text() {
        throw abortError;
      },
    });
    await expectApiError(apiClient.stream(PATH, { question: 'q' }), 'REQUEST_ABORTED');

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async text() {
        return '{not-json';
      },
    });
    await expectApiError(apiClient.post('/ai/ask', { question: 'q' }), 'INVALID_RESPONSE', 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
