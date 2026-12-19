import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { AppError } from '../src/shared/errors/AppError.js';
import { resolveAiProvider } from '../src/modules/ai/ai.adapter.js';
import { aiService } from '../src/modules/ai/ai.service.js';
import { MOCK_ANSWER, generateAnswer } from '../src/modules/ai/providers/mock.provider.js';
import { nvidiaProvider } from '../src/modules/ai/providers/nvidia.provider.js';

test('mock provider is deterministic, non-empty, and performs no network call', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;

  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Unexpected network call in mock provider.');
  };

  try {
    const first = await generateAnswer({ question: 'Explain photosynthesis.' });
    const second = await generateAnswer({ question: 'Explain photosynthesis.' });

    assert.equal(typeof first, 'string');
    assert.ok(first.trim().length > 0);
    assert.equal(first, MOCK_ANSWER);
    assert.equal(first, second);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('adapter selects mock and nvidia explicitly and rejects unsupported providers without fallback', () => {
  const mockProvider = resolveAiProvider('mock');
  const nvidia = resolveAiProvider('nvidia');

  assert.equal(mockProvider.name, 'mock');
  assert.equal(mockProvider.generateAnswer, generateAnswer);
  assert.equal(nvidia.name, 'nvidia');
  assert.equal(nvidia.generateAnswer, nvidiaProvider.generateAnswer);
  assert.notEqual(nvidia.generateAnswer, mockProvider.generateAnswer);
  assert.throws(() => resolveAiProvider('unknown'), /Unsupported AI provider configuration\./);
});

test('aiService returns the mock provider answer for a valid question', async () => {
  const previousProvider = env.aiProvider;
  env.aiProvider = 'mock';

  try {
    const result = await aiService.ask({ question: 'Explain HTTP requests.' });
    assert.deepEqual(result, { answer: MOCK_ANSWER });
  } finally {
    env.aiProvider = previousProvider;
  }
});

test('aiService maps provider failures to a safe 502 and never logs sensitive input', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalWarn = console.warn;
  const logs = [];
  const sensitiveQuestion = 'SENSITIVE_QUESTION_SHOULD_NOT_BE_LOGGED';
  const fakeApiKey = 'fake-secret-key-value';

  env.aiProvider = 'unknown-provider';
  env.aiApiKey = fakeApiKey;
  console.warn = (...args) => {
    logs.push(args.join(' '));
  };

  try {
    await assert.rejects(
      () => aiService.ask({ question: sensitiveQuestion, requestId: 'test-request-id' }),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 502);
        assert.equal(error.code, 'AI_PROVIDER_ERROR');
        assert.equal(
          error.message,
          'The AI service could not generate an answer. Please try again.'
        );
        return true;
      }
    );

    assert.equal(logs.length, 1);
    assert.match(logs[0], /test-request-id/);
    assert.match(logs[0], /unknown-provider/);
    assert.doesNotMatch(logs[0], new RegExp(sensitiveQuestion));
    assert.doesNotMatch(logs[0], new RegExp(fakeApiKey));
  } finally {
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
    console.warn = originalWarn;
  }
});
