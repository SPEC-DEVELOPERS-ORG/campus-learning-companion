import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useAiAssistant } from '../src/features/ai/hooks/useAiAssistant.js';
import { apiClient } from '../src/services/apiClient.js';
import {
  createControllableSseResponse,
  findAssistant,
  renderHook,
  sseFrame,
  sseResponse,
  streamFrames,
  waitFor,
} from './hookTestUtils.js';

test('streams tokens progressively, commits the final answer, and preserves history', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const calls = [];
  const firstAnswer = 'Hello streamed world with several tokens.';
  const firstTokens = ['Hello ', 'streamed ', 'world ', 'with ', 'several ', 'tokens.'];

  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return sseResponse(streamFrames('first-request', firstTokens), { intervalMs: 25 });
    };

    assert.equal(harness.current.submitQuestion('  First question?  '), true);

    await waitFor(() => findAssistant(harness.current.messages)?.content.length > 0);

    const partial = findAssistant(harness.current.messages).content;
    assert.ok(partial.length > 0);
    assert.ok(partial.length < firstAnswer.length);
    assert.equal(harness.current.isLoading, true);
    assert.equal(harness.current.isStreaming, true);

    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages).content, firstAnswer);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.error, null);
    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'First question?' },
      { id: 'ai-message-2', role: 'assistant', content: firstAnswer },
    ]);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://localhost:5000/api/v1/ai/ask/stream');
    assert.equal(JSON.parse(calls[0].options.body).question, 'First question?');

    globalThis.fetch = async () =>
      sseResponse(streamFrames('second-request', ['Second answer']), { intervalMs: 5 });

    assert.equal(harness.current.submitQuestion('Second question?'), true);
    await waitFor(() => harness.current.isLoading === false);

    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'First question?' },
      { id: 'ai-message-2', role: 'assistant', content: firstAnswer },
      { id: 'ai-message-3', role: 'user', content: 'Second question?' },
      { id: 'ai-message-4', role: 'assistant', content: 'Second answer' },
    ]);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('trims final answer edges while preserving internal whitespace', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const tokens = ['  First line.\n\n', 'Second line.  '];
  const answerWithEdges = tokens.join('');

  try {
    globalThis.fetch = async () =>
      sseResponse(
        [
          sseFrame('start', { requestId: 'trim-request' }),
          ...tokens.map((text) => sseFrame('token', { text })),
          sseFrame('done', { answer: answerWithEdges }),
        ],
        { intervalMs: 5 }
      );

    assert.equal(harness.current.submitQuestion('Format carefully.'), true);
    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages).content, 'First line.\n\nSecond line.');
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.error, null);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('removes a confirmed partial message when an SSE error arrives', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let stream;

  try {
    globalThis.fetch = async () => {
      stream = createControllableSseResponse();
      return stream.response;
    };

    assert.equal(harness.current.submitQuestion('Explain the error path.'), true);
    await waitFor(() => stream);

    stream.push('start', { requestId: 'error-request' });
    stream.push('token', { text: 'Partial answer' });

    await waitFor(() => findAssistant(harness.current.messages)?.content === 'Partial answer');
    assert.equal(harness.current.isLoading, true);
    assert.equal(harness.current.isStreaming, true);

    stream.push('error', {
      code: 'AI_UNAVAILABLE',
      message: 'Internal detail that must not be shown.',
    });
    stream.close();

    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages), undefined);
    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Explain the error path.' },
    ]);
    assert.equal(
      harness.current.error?.message,
      'The AI Assistant is not available in this environment.'
    );
    assert.equal(harness.current.error?.question, 'Explain the error path.');
    assert.equal(harness.current.isStreaming, false);
    assert.doesNotMatch(JSON.stringify(harness.current), /Internal detail/);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('maps an HTTP error before streaming to a safe error', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let requestSignal;

  try {
    globalThis.fetch = async (_url, options) => {
      requestSignal = options.signal;
      return new Response(
        JSON.stringify({
          success: false,
          error: { code: 'AI_UNAVAILABLE', message: 'Disabled in production.' },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    };

    assert.equal(harness.current.submitQuestion('Explain the guard.'), true);
    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages), undefined);
    assert.equal(
      harness.current.error?.message,
      'The AI Assistant is not available in this environment.'
    );
    assert.equal(requestSignal?.aborted, false);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('newChat prevents late old stream events from changing a newer conversation', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const originalApiStream = apiClient.stream;
  let callCount = 0;
  let streamOptionsCaptured = false;
  let oldStream;
  let oldOnEvent;
  let oldSignal;

  try {
    apiClient.stream = async (path, body, options) => {
      if (!streamOptionsCaptured) {
        oldOnEvent = options.onEvent;
        oldSignal = options.signal;
        streamOptionsCaptured = true;
      }
      return originalApiStream.call(apiClient, path, body, options);
    };

    globalThis.fetch = async () => {
      callCount += 1;

      if (callCount === 1) {
        oldStream = createControllableSseResponse();
        return oldStream.response;
      }

      return sseResponse(streamFrames('new-request', ['New answer']), { intervalMs: 5 });
    };

    assert.equal(harness.current.submitQuestion('Old question?'), true);
    await waitFor(() => oldStream);

    oldStream.push('start', { requestId: 'old-request' });
    oldStream.push('token', { text: 'Old partial ' });
    await waitFor(() => findAssistant(harness.current.messages)?.content === 'Old partial ');
    assert.equal(oldSignal?.aborted, false);

    harness.current.newChat();

    assert.deepEqual(harness.current.messages, []);
    assert.equal(harness.current.isLoading, false);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.error, null);
    assert.equal(oldSignal?.aborted, true);

    assert.equal(harness.current.submitQuestion('New question?'), true);
    await waitFor(() => harness.current.isLoading === false);

    const newerConversation = [
      { id: 'ai-message-3', role: 'user', content: 'New question?' },
      { id: 'ai-message-4', role: 'assistant', content: 'New answer' },
    ];
    assert.deepEqual(harness.current.messages, newerConversation);
    assert.ok(oldOnEvent);

    oldOnEvent({ event: 'token', data: { text: ' LATE OLD TOKEN' } });
    oldOnEvent({ event: 'done', data: { answer: 'Old partial  LATE OLD TOKEN' } });
    oldOnEvent({
      event: 'error',
      data: { code: 'AI_PROVIDER_ERROR', message: 'Late old error detail.' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(harness.current.messages, newerConversation);
    assert.equal(harness.current.isLoading, false);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.error, null);
    assert.equal(callCount, 2);
  } finally {
    harness.unmount();
    apiClient.stream = originalApiStream;
    globalThis.fetch = originalFetch;
  }
});

test('unmounting during a stream aborts it and blocks later hook events', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const originalApiStream = apiClient.stream;
  let stream;
  let streamOnEvent;
  let streamSignal;

  try {
    apiClient.stream = async (path, body, options) => {
      streamOnEvent = options.onEvent;
      streamSignal = options.signal;
      return originalApiStream.call(apiClient, path, body, options);
    };

    globalThis.fetch = async () => {
      stream = createControllableSseResponse();
      return stream.response;
    };

    assert.equal(harness.current.submitQuestion('Unmount during streaming.'), true);
    await waitFor(() => stream);

    stream.push('start', { requestId: 'unmount-request' });
    stream.push('token', { text: 'Partial before unmount' });
    await waitFor(
      () => findAssistant(harness.current.messages)?.content === 'Partial before unmount'
    );

    const messagesBeforeUnmount = harness.current.messages.map((message) => ({ ...message }));
    const stateUpdateCallsAtUnmount = harness.stateUpdateCalls;

    harness.unmount();

    assert.equal(streamSignal?.aborted, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.stateUpdateCalls, stateUpdateCallsAtUnmount);

    assert.ok(streamOnEvent);

    streamOnEvent({ event: 'token', data: { text: ' LATE AFTER UNMOUNT' } });
    streamOnEvent({ event: 'done', data: { answer: 'Partial before unmount LATE AFTER UNMOUNT' } });
    streamOnEvent({
      event: 'error',
      data: { code: 'AI_PROVIDER_ERROR', message: 'Late unmounted error detail.' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(harness.stateUpdateCalls, stateUpdateCallsAtUnmount);
    assert.deepEqual(harness.current.messages, messagesBeforeUnmount);
    assert.equal(harness.current.isLoading, true);
    assert.equal(harness.current.isStreaming, true);
    assert.equal(harness.current.error, null);
  } finally {
    apiClient.stream = originalApiStream;
    globalThis.fetch = originalFetch;
  }
});

test('rejects invalid questions before starting a stream', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called');
    };

    assert.equal(harness.current.submitQuestion('   '), false);
    assert.equal(harness.current.validationError, 'Enter a question before sending.');
    assert.deepEqual(harness.current.messages, []);
    assert.equal(harness.current.isLoading, false);
    assert.equal(fetchCalls, 0);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('stop before the first token cancels without creating an assistant message', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const originalApiStream = apiClient.stream;
  let stream;
  let streamOnEvent;
  let requestSignal;

  try {
    apiClient.stream = async (path, body, options) => {
      streamOnEvent = options.onEvent;
      return originalApiStream.call(apiClient, path, body, options);
    };

    globalThis.fetch = async (_url, options) => {
      requestSignal = options.signal;
      stream = createControllableSseResponse();
      return stream.response;
    };

    assert.equal(harness.current.submitQuestion('Stop before tokens.'), true);
    await waitFor(() => stream && requestSignal);

    assert.equal(harness.current.isLoading, true);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(findAssistant(harness.current.messages), undefined);

    assert.equal(harness.current.stopGenerating(), true);
    assert.equal(requestSignal.aborted, true);
    assert.equal(harness.current.isStopping, true);
    assert.equal(harness.current.stopGenerating(), false);
    assert.equal(harness.current.submitQuestion('Conflicting question?'), false);

    await waitFor(() => harness.current.isLoading === false);

    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Stop before tokens.' },
    ]);
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.isStopping, false);
    assert.ok(streamOnEvent);

    streamOnEvent({ event: 'token', data: { text: ' Late token' } });
    streamOnEvent({ event: 'done', data: { answer: 'Late answer' } });
    streamOnEvent({
      event: 'error',
      data: { code: 'AI_PROVIDER_ERROR', message: 'Late stop error detail.' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Stop before tokens.' },
    ]);
    assert.equal(harness.current.error, null);
  } finally {
    harness.unmount();
    apiClient.stream = originalApiStream;
    globalThis.fetch = originalFetch;
  }
});

test('stop after partial text keeps the partial answer and clears state', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  const originalApiStream = apiClient.stream;
  let stream;
  let streamOnEvent;
  let requestSignal;

  try {
    apiClient.stream = async (path, body, options) => {
      streamOnEvent = options.onEvent;
      requestSignal = options.signal;
      return originalApiStream.call(apiClient, path, body, options);
    };

    globalThis.fetch = async () => {
      stream = createControllableSseResponse();
      return stream.response;
    };

    assert.equal(harness.current.submitQuestion('Stop after partial text.'), true);
    await waitFor(() => stream);

    stream.push('start', { requestId: 'stop-request' });
    stream.push('token', { text: 'Partial answer' });
    await waitFor(() => findAssistant(harness.current.messages)?.content === 'Partial answer');

    const partialMessage = { ...findAssistant(harness.current.messages) };
    assert.equal(harness.current.isStreaming, true);

    assert.equal(harness.current.stopGenerating(), true);
    assert.equal(requestSignal.aborted, true);
    assert.equal(harness.current.stopGenerating(), false);
    assert.equal(harness.current.submitQuestion('Conflicting question?'), false);

    await waitFor(() => harness.current.isLoading === false);

    assert.deepEqual(findAssistant(harness.current.messages), partialMessage);
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.isStopping, false);
    assert.ok(streamOnEvent);

    streamOnEvent({ event: 'token', data: { text: ' LATE TOKEN' } });
    streamOnEvent({ event: 'done', data: { answer: 'Partial answer LATE TOKEN' } });
    streamOnEvent({
      event: 'error',
      data: { code: 'AI_PROVIDER_ERROR', message: 'Late stop error detail.' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Stop after partial text.' },
      partialMessage,
    ]);
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isLoading, false);
    assert.equal(harness.current.isStreaming, false);
  } finally {
    harness.unmount();
    apiClient.stream = originalApiStream;
    globalThis.fetch = originalFetch;
  }
});

test('stop racing with stream completion does not commit the final answer', async () => {
  const harness = renderHook(useAiAssistant);
  const originalApiStream = apiClient.stream;
  let streamOptions;
  let resolveStream;

  try {
    apiClient.stream = async (_path, _body, options) => {
      streamOptions = options;
      return new Promise((resolve) => {
        resolveStream = resolve;
      });
    };

    assert.equal(harness.current.submitQuestion('Race stop with completion.'), true);
    await waitFor(() => streamOptions && resolveStream);

    streamOptions.onEvent({ event: 'token', data: { text: 'Partial text' } });
    await waitFor(() => findAssistant(harness.current.messages)?.content === 'Partial text');

    assert.equal(harness.current.stopGenerating(), true);
    assert.equal(streamOptions.signal.aborted, true);

    resolveStream({
      terminal: 'done',
      requestId: 'race-request',
      tokens: ['Partial text'],
      answer: 'Partial text full final answer',
    });
    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages).content, 'Partial text');
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isStreaming, false);
    assert.equal(harness.current.isStopping, false);
  } finally {
    harness.unmount();
    apiClient.stream = originalApiStream;
  }
});

test('retry after an SSE error recovers and appends the assistant message', async () => {
  const harness = renderHook(useAiAssistant);
  const originalFetch = globalThis.fetch;
  let attempt = 0;

  try {
    globalThis.fetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        const stream = createControllableSseResponse();
        stream.push('start', { requestId: 'fail-req' });
        stream.push('token', { text: 'Partial before failure' });
        stream.push('error', { code: 'AI_PROVIDER_ERROR', message: 'Upstream failed.' });
        stream.close();
        return stream.response;
      }
      return sseResponse(streamFrames('retry-req', ['Recovered ', 'answer.']), { intervalMs: 5 });
    };

    assert.equal(harness.current.submitQuestion('Retry this question.'), true);
    await waitFor(() => harness.current.isLoading === false);

    assert.equal(findAssistant(harness.current.messages), undefined);
    assert.equal(harness.current.error?.question, 'Retry this question.');

    harness.current.retry();
    await waitFor(() => harness.current.isLoading === false);

    assert.equal(attempt, 2);
    assert.equal(harness.current.error, null);
    assert.equal(harness.current.isStreaming, false);
    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Retry this question.' },
      { id: 'ai-message-3', role: 'assistant', content: 'Recovered answer.' },
    ]);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});

test('retry removes a failed partial answer when functional updates are deferred', async () => {
  const harness = renderHook(useAiAssistant, { deferUpdates: true });
  const originalFetch = globalThis.fetch;
  let attempt = 0;

  try {
    globalThis.fetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        const stream = createControllableSseResponse();
        stream.push('start', { requestId: 'fail-req' });
        stream.push('token', { text: 'Partial before failure' });
        stream.push('error', { code: 'AI_PROVIDER_ERROR', message: 'Upstream failed.' });
        stream.close();
        return stream.response;
      }
      return sseResponse(streamFrames('retry-req', ['Recovered ', 'answer.']), { intervalMs: 5 });
    };

    assert.equal(harness.current.submitQuestion('Retry this question.'), true);
    harness.flush();
    await waitFor(() => {
      harness.flush();
      return harness.current.isLoading === false && harness.current.error;
    });

    assert.equal(findAssistant(harness.current.messages), undefined);
    assert.equal(harness.current.error?.question, 'Retry this question.');

    harness.current.retry();
    harness.flush();
    await waitFor(() => {
      harness.flush();
      return harness.current.isLoading === false && harness.current.error === null;
    });

    assert.equal(attempt, 2);
    assert.equal(harness.current.error, null);
    assert.deepEqual(harness.current.messages, [
      { id: 'ai-message-1', role: 'user', content: 'Retry this question.' },
      { id: 'ai-message-3', role: 'assistant', content: 'Recovered answer.' },
    ]);
  } finally {
    harness.unmount();
    globalThis.fetch = originalFetch;
  }
});
