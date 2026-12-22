import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import app from '../../backend/src/app.js';
import { env } from '../../backend/src/config/env.js';
import { MOCK_ANSWER, MOCK_STREAM_CHUNKS } from '../../backend/src/modules/ai/providers/mock.provider.js';

let server;
let savedProvider;
let savedNodeEnv;

before(async () => {
  savedProvider = env.aiProvider;
  savedNodeEnv = env.nodeEnv;
  env.aiProvider = 'mock';
  env.nodeEnv = 'test';

  server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  const port = server.address().port;
  globalThis.__NEXORA_TEST_ENV__ = {
    VITE_API_BASE_URL: `http://127.0.0.1:${port}/api/v1`,
    DEV: false,
    VITE_AI_MOCK_MODE: 'false',
  };
});

after(async () => {
  env.aiProvider = savedProvider;
  env.nodeEnv = savedNodeEnv;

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

test('frontend askAiStream consumes the real Express SSE endpoint end-to-end', async () => {
  const { askAiStream } = await import('../src/features/ai/api/aiApi.js');
  const events = [];

  const result = await askAiStream('Explain photosynthesis.', {
    onEvent: (event) => events.push(event),
  });

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', ...MOCK_STREAM_CHUNKS.map(() => 'token'), 'done']
  );
  assert.ok(typeof events[0].data.requestId === 'string');
  assert.ok(events[0].data.requestId.length > 0);

  const tokens = events.filter((event) => event.event === 'token').map((event) => event.data.text);
  assert.deepEqual(tokens, [...MOCK_STREAM_CHUNKS]);
  assert.equal(tokens.join(''), MOCK_ANSWER);
  assert.equal(events.at(-1).data.answer, MOCK_ANSWER);
  assert.equal(result.terminal, 'done');
  assert.equal(result.answer, MOCK_ANSWER);
});

test('frontend askAiStream maps a real Express environment-guard error safely', async () => {
  const { askAiStream } = await import('../src/features/ai/api/aiApi.js');
  const { ApiError } = await import('../src/services/apiClient.js');
  const previousNodeEnv = env.nodeEnv;

  try {
    env.nodeEnv = 'production';
    await assert.rejects(
      () => askAiStream('Explain guard.'),
      (error) =>
        error instanceof ApiError &&
        error.code === 'AI_UNAVAILABLE' &&
        error.status === 503 &&
        error.message === 'The AI Assistant is not available in this environment.'
    );
  } finally {
    env.nodeEnv = previousNodeEnv;
  }
});

test('frontend V1 askAssistant still reads the real Express JSON endpoint', async () => {
  const { askAssistant } = await import('../src/features/ai/api/aiService.js');

  const result = await askAssistant('Explain V1.');
  assert.deepEqual(result, { answer: MOCK_ANSWER });
});
