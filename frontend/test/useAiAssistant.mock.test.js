import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { findAssistant, renderHook, waitFor } from './hookTestUtils.js';

let MOCK_ANSWER_PREFIX;
let useAiAssistant;
let hadTestEnv;
let previousTestEnv;

before(async () => {
  hadTestEnv = Object.prototype.hasOwnProperty.call(globalThis, '__NEXORA_TEST_ENV__');
  previousTestEnv = globalThis.__NEXORA_TEST_ENV__;
  globalThis.__NEXORA_TEST_ENV__ = {
    DEV: true,
    VITE_AI_MOCK_MODE: 'true',
  };

  ({ MOCK_ANSWER_PREFIX } = await import('../src/features/ai/api/mockAiApi.js'));
  ({ useAiAssistant } = await import('../src/features/ai/hooks/useAiAssistant.js'));
});

after(() => {
  if (hadTestEnv) {
    globalThis.__NEXORA_TEST_ENV__ = previousTestEnv;
  } else {
    delete globalThis.__NEXORA_TEST_ENV__;
  }
});

test('mock mode streams progressive token updates without fetch', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called in mock mode');
    };

    assert.equal(harness.current.submitQuestion('Mock streaming question?'), true);
    await waitFor(() => (findAssistant(harness.current.messages)?.content.length ?? 0) > 0);

    const snapshots = [];
    const startedAt = Date.now();

    while (harness.current.isLoading && Date.now() - startedAt < 2000) {
      const content = findAssistant(harness.current.messages)?.content ?? '';
      if (content && snapshots.at(-1) !== content) {
        snapshots.push(content);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    assert.equal(harness.current.isLoading, false);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.error, null);

    const finalContent = findAssistant(harness.current.messages)?.content ?? '';
    if (finalContent && snapshots.at(-1) !== finalContent) {
      snapshots.push(finalContent);
    }

    assert.ok(snapshots.length >= 2, 'expected multiple progressive assistant snapshots');
    assert.ok(snapshots[0].length < finalContent.length);
    assert.ok(finalContent.startsWith(`> ${MOCK_ANSWER_PREFIX}`));
    assert.match(finalContent, /Mock streaming question\?/);
    assert.equal(fetchCalls, 0);
    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Mock streaming question?' },
      { id: 'ai-message-2', role: 'assistant', content: finalContent },
    ]);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('mock mode stop keeps the partial answer and clears cancellation state', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called in mock mode');
    };

    assert.equal(harness.current.submitQuestion('Stop mock streaming?'), true);
    await waitFor(() => (findAssistant(harness.current.messages)?.content.length ?? 0) > 0);

    const partialMessage = { ...findAssistant(harness.current.messages) };

    assert.equal(harness.current.stopGenerating(), true);
    assert.equal(harness.current.stopGenerating(), false);
    await waitFor(() => harness.current.isLoading === false);

    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.deepEqual(findAssistant(harness.current.messages), partialMessage);
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.isStopping, false);
    assert.equal(fetchCalls, 0);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});
