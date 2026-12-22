import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

let ApiError;
let askMockAi;
let askMockAiStream;
let MOCK_STREAM_REQUEST_ID;
let askAssistant;
let askAssistantStream;
let hadTestEnv;
let previousTestEnv;

before(async () => {
  hadTestEnv = Object.prototype.hasOwnProperty.call(globalThis, '__NEXORA_TEST_ENV__');
  previousTestEnv = globalThis.__NEXORA_TEST_ENV__;
  globalThis.__NEXORA_TEST_ENV__ = {
    DEV: true,
    VITE_AI_MOCK_MODE: 'true',
  };

  ({ ApiError } = await import('../src/services/apiClient.js'));
  ({ askMockAi, askMockAiStream, MOCK_STREAM_REQUEST_ID } =
    await import('../src/features/ai/api/mockAiApi.js'));
  ({ askAssistant, askAssistantStream } = await import('../src/features/ai/api/aiService.js'));
});

after(() => {
  if (hadTestEnv) {
    globalThis.__NEXORA_TEST_ENV__ = previousTestEnv;
  } else {
    delete globalThis.__NEXORA_TEST_ENV__;
  }
});

test('askMockAiStream emits start, progressive tokens, and done in order', async () => {
  const events = [];

  const result = await askMockAiStream('Explain mock streaming.', {
    onEvent: (event) => events.push(event),
    chunkSize: 40,
    chunkDelayMs: 0,
  });

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', ...events.slice(1, -1).map(() => 'token'), 'done']
  );
  assert.ok(events.length > 3);
  assert.equal(events[0].data.requestId, MOCK_STREAM_REQUEST_ID);

  const tokens = events.slice(1, -1).map((event) => event.data.text);
  assert.deepEqual(result.tokens, tokens);
  assert.equal(result.answer, tokens.join(''));
  assert.equal(events.at(-1).data.answer, result.answer);
  assert.equal(result.terminal, 'done');
});

test('askMockAiStream stops when aborted and emits no later events', async () => {
  const controller = new AbortController();
  const events = [];
  const seen = [];

  await assert.rejects(
    () =>
      askMockAiStream('Explain cancellation.', {
        signal: controller.signal,
        chunkSize: 20,
        chunkDelayMs: 0,
        onEvent: (event) => {
          events.push(event);
          seen.push(event.event);
          if (event.event === 'token') {
            controller.abort();
          }
        },
      }),
    (error) => error.name === 'AbortError'
  );

  assert.equal(seen[0], 'start');
  assert.ok(seen.includes('token'));
  assert.equal(seen.includes('done'), false);
  assert.equal(events.at(-1).event, 'token');
});

test('askAssistantStream selects the mock adapter in mock mode', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('unexpected network call in mock mode');
  };

  try {
    const result = await askAssistantStream('Explain selection.', {
      chunkSize: 40,
      chunkDelayMs: 0,
    });
    assert.equal(result.terminal, 'done');
    assert.ok(result.answer.length > 0);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('V1 askAssistant keeps its deterministic mock behavior', async () => {
  const result = await askAssistant('Explain V1 mock.');
  assert.equal(typeof result.answer, 'string');
  assert.ok(result.answer.length > 0);
  assert.equal(typeof askMockAi, 'function');
});

function expectValidationError(promise) {
  return assert.rejects(
    promise,
    (error) =>
      error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.status === 400
  );
}

test('askMockAiStream rejects an undefined question with a safe validation error', async () => {
  await expectValidationError(askMockAiStream(undefined, { chunkDelayMs: 0 }));
});

test('askMockAiStream rejects empty and whitespace-only questions', async () => {
  await expectValidationError(askMockAiStream('', { chunkDelayMs: 0 }));
  await expectValidationError(askMockAiStream('   \n\t ', { chunkDelayMs: 0 }));
});

test('askMockAiStream uses the default chunk size for zero, negative, and non-integer sizes', async () => {
  for (const chunkSize of [0, -1, 20.5]) {
    const result = await askMockAiStream('Explain chunk protection.', {
      chunkSize,
      chunkDelayMs: 0,
    });

    assert.equal(result.terminal, 'done');
    assert.ok(result.tokens.length > 1);
    assert.ok(result.tokens.every((token) => token.length > 0 && token.length <= 120));
    assert.equal(result.answer, result.tokens.join(''));
  }
});

test('askMockAiStream honors an explicit 120-character chunk size', async () => {
  const result = await askMockAiStream('Explain normal chunks.', {
    chunkSize: 120,
    chunkDelayMs: 0,
  });

  assert.ok(result.tokens.length > 1);
  assert.ok(result.tokens.every((token) => token.length <= 120));
  assert.equal(result.answer, result.tokens.join(''));
});

test('askMockAiStream still produces the deterministic mock answer', async () => {
  const question = 'Explain parity after validation.';
  let streamed = '';

  await askMockAiStream(question, {
    chunkSize: 120,
    chunkDelayMs: 0,
    onEvent: (event) => {
      if (event.event === 'token') {
        streamed += event.data.text;
      }
    },
  });

  const v1 = await askMockAi(question);
  assert.equal(streamed, v1.answer);
});
