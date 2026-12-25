import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/apiClient.js';
import { askAi, askAiStream } from '../src/features/ai/api/aiApi.js';
import { askAssistant, askAssistantStream } from '../src/features/ai/api/aiService.js';

const encoder = new TextEncoder();

function frame(name, data) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function sseResponse(text) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('askAiStream validates the question before making a request', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('unexpected fetch');
  };

  try {
    await assert.rejects(
      () => askAiStream('   '),
      (error) =>
        error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.status === 400
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('askAiStream uses /ai/ask/stream and forwards signal and events', async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  const events = [];
  let captured;

  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    assert.equal(options.signal, controller.signal);
    return sseResponse(
      frame('start', { requestId: 'r' }) +
        frame('token', { text: 'ok' }) +
        frame('done', { answer: 'ok' })
    );
  };

  try {
    const result = await askAiStream('Explain streams.', {
      signal: controller.signal,
      onEvent: (event) => events.push(event),
    });

    assert.equal(captured.url, 'http://localhost:5000/api/v1/ai/ask/stream');
    assert.equal(captured.options.method, 'POST');
    assert.deepEqual(JSON.parse(captured.options.body), { question: 'Explain streams.' });
    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token', 'done']
    );
    assert.equal(result.answer, 'ok');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('askAssistantStream selects the real streaming adapter and never falls back', async () => {
  const originalFetch = globalThis.fetch;
  const events = [];

  globalThis.fetch = async () =>
    jsonResponse(
      { success: false, error: { code: 'AI_PROVIDER_ERROR', message: 'provider failed' } },
      502
    );

  try {
    await assert.rejects(
      () => askAssistantStream('Explain failure.', { onEvent: (e) => events.push(e) }),
      (error) => error instanceof ApiError && error.code === 'AI_PROVIDER_ERROR'
    );
    assert.deepEqual(events, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('V1 askAi and askAssistant keep their JSON behavior', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    jsonResponse({ success: true, data: { answer: ' json answer ' } }, 200);

  try {
    const result = await askAssistant('Explain V1.');
    assert.deepEqual(result, { answer: 'json answer' });
    assert.equal(typeof askAi, 'function');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
