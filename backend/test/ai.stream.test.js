import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { AppError } from '../src/shared/errors/AppError.js';
import { resolveAiProvider } from '../src/modules/ai/ai.adapter.js';
import { aiService } from '../src/modules/ai/ai.service.js';
import {
  MOCK_ANSWER,
  MOCK_STREAM_CHUNKS,
  generateAnswerStream as generateMockStream,
} from '../src/modules/ai/providers/mock.provider.js';
import {
  NVIDIA_RESPONSE_MAX_BYTES,
  generateAnswerStream as generateNvidiaStream,
} from '../src/modules/ai/providers/nvidia.provider.js';

const TEST_API_KEY = 'nvapi-stream-test-key-do-not-log';
const TEST_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const TEST_QUESTION = 'Explain streaming safely.';
const SENSITIVE_UPSTREAM_DETAIL = 'SENSITIVE_STREAM_DETAIL_SHOULD_NOT_LEAK';

function saveEnv() {
  return {
    aiProvider: env.aiProvider,
    aiModel: env.aiModel,
    aiBaseUrl: env.aiBaseUrl,
    aiApiKey: env.aiApiKey,
    aiTimeoutMs: env.aiTimeoutMs,
  };
}

function restoreEnv(saved) {
  Object.assign(env, saved);
}

function configureNvidiaEnv() {
  env.aiProvider = 'nvidia';
  env.aiBaseUrl = TEST_BASE_URL;
  env.aiApiKey = TEST_API_KEY;
  env.aiTimeoutMs = 1000;
}

function dataFrame(payload) {
  return `data: ${JSON.stringify(payload)}`;
}

function delta(text) {
  return dataFrame({ choices: [{ delta: { content: text } }] });
}

function sse(frames, separator = '\n\n') {
  const framesArray = Array.isArray(frames) ? frames : [frames];
  return [...framesArray, 'data: [DONE]'].join(separator) + separator;
}

function sseResponse(text, { status = 200 } = {}) {
  const encoder = new TextEncoder();
  const chunks = Array.isArray(text) ? text : [text];
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function splitEvery(text, size) {
  const pieces = [];
  for (let i = 0; i < text.length; i += size) {
    pieces.push(text.slice(i, i + size));
  }
  return pieces;
}

async function collect(generator) {
  const chunks = [];
  for await (const chunk of generator) {
    chunks.push(chunk);
  }
  return chunks;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('nvidia stream yields multiple tokens and sends a streaming request', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let capturedUrl;
  let capturedOptions;

  configureNvidiaEnv();
  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return sseResponse(sse([delta('Hello '), delta('world')]));
  };

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Hello ', 'world']);

    assert.equal(capturedUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(capturedOptions.method, 'POST');
    assert.equal(capturedOptions.headers.Authorization, `Bearer ${TEST_API_KEY}`);
    assert.equal(capturedOptions.headers.Accept, 'text/event-stream');
    assert.ok(capturedOptions.signal instanceof AbortSignal);

    const body = JSON.parse(capturedOptions.body);
    assert.equal(body.stream, true);
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /Nexora/);
    assert.equal(body.messages[1].role, 'user');
    assert.equal(body.messages[1].content, TEST_QUESTION);
    assert.equal(body.max_tokens, 2048);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects an aggregate response over the byte budget', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  configureNvidiaEnv();

  let cancelled = false;
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('x'.repeat(NVIDIA_RESPONSE_MAX_BYTES + 1)));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    await assert.rejects(
      collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => error.name === 'NvidiaResponseSizeError'
    );
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects many valid frames that exceed the aggregate budget', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  configureNvidiaEnv();

  const piece = 'x'.repeat(8192);
  const frameCount = Math.ceil(NVIDIA_RESPONSE_MAX_BYTES / piece.length) + 2;
  const frames = Array.from({ length: frameCount }, () => delta(piece));

  globalThis.fetch = async () => sseResponse(splitEvery(sse(frames), 1024));

  try {
    await assert.rejects(
      collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => error.name === 'NvidiaResponseSizeError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream handles SSE frames split across network chunks', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const frames = sse([delta('Alpha '), delta('Beta '), delta('Gamma')]);

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(splitEvery(frames, 11));

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Alpha ', 'Beta ', 'Gamma']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream handles CRLF line endings', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(sse([delta('First '), delta('Second')], '\r\n\r\n'));

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['First ', 'Second']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream stops at [DONE] and ignores later frames', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse(`${delta('Kept')}\n\ndata: [DONE]\n\n${delta('IGNORED')}\n\n`);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Kept']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects an empty stream without leaking the API key', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(sse([]));

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseValidationError');
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects malformed upstream data safely', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse('data: not-json\n\ndata: [DONE]\n\n');

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseParseError');
        assert.match(error.message, /malformed stream data/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream maps upstream HTTP errors without exposing upstream details', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(SENSITIVE_UPSTREAM_DETAIL, {
      status: 500,
      headers: { 'Content-Type': 'text/event-stream' },
    });

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaHttpError');
        assert.match(error.message, /500/);
        assert.doesNotMatch(error.message, /SENSITIVE_STREAM_DETAIL/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream respects AbortSignal cancellation', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let streamController;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          streamController = controller;
          controller.enqueue(encoder.encode(`${delta('one')}\n\n`));
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );

  const controller = new AbortController();

  try {
    const iterator = generateNvidiaStream({ question: TEST_QUESTION, signal: controller.signal });
    const first = await iterator.next();
    assert.equal(first.value, 'one');

    controller.abort();
    await assert.rejects(
      () => iterator.next(),
      (error) => {
        assert.equal(error.name, 'AbortError');
        return true;
      }
    );
  } finally {
    if (streamController) {
      try {
        streamController.close();
      } catch {
        // Stream may already be closed by cleanup.
      }
    }
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream cancels and releases the upstream reader on abort', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let cancelCalls = 0;
  let releaseCalls = 0;

  configureNvidiaEnv();
  globalThis.fetch = async () => ({
    status: 200,
    ok: true,
    body: {
      getReader() {
        return {
          read() {
            return new Promise(() => {});
          },
          async cancel() {
            cancelCalls += 1;
          },
          releaseLock() {
            releaseCalls += 1;
          },
        };
      },
    },
  });

  const controller = new AbortController();

  try {
    const pending = collect(
      generateNvidiaStream({ question: TEST_QUESTION, signal: controller.signal })
    );
    await delay(5);
    controller.abort();

    await assert.rejects(
      () => pending,
      (error) => {
        assert.equal(error.name, 'AbortError');
        return true;
      }
    );

    assert.equal(cancelCalls, 1);
    assert.equal(releaseCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream times out safely', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let streamController;

  configureNvidiaEnv();
  env.aiTimeoutMs = 20;
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          streamController = controller;
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'TimeoutError');
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        return true;
      }
    );
  } finally {
    if (streamController) {
      try {
        streamController.close();
      } catch {
        // Stream may already be closed by cleanup.
      }
    }
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('mock stream yields deterministic chunks matching MOCK_ANSWER', async () => {
  const chunks = await collect(generateMockStream({ question: TEST_QUESTION }));

  assert.deepEqual(chunks, [...MOCK_STREAM_CHUNKS]);
  assert.equal(chunks.join(''), MOCK_ANSWER);
});

test('mock stream respects cancellation', async () => {
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () => collect(generateMockStream({ question: TEST_QUESTION, signal: controller.signal })),
    (error) => {
      assert.equal(error.name, 'AbortError');
      return true;
    }
  );
});

test('mock stream stops between chunks when aborted mid-stream', async () => {
  const controller = new AbortController();
  const received = [];

  await assert.rejects(
    async () => {
      for await (const chunk of generateMockStream({
        question: TEST_QUESTION,
        signal: controller.signal,
      })) {
        received.push(chunk);
        controller.abort();
      }
    },
    (error) => error.name === 'AbortError'
  );

  assert.deepEqual(received, [MOCK_STREAM_CHUNKS[0]]);
  assert.ok(received.length < MOCK_STREAM_CHUNKS.length);
});

test('adapter exposes the streaming method for both providers', () => {
  for (const name of ['mock', 'nvidia']) {
    const provider = resolveAiProvider(name);
    assert.equal(typeof provider.generateAnswerStream, 'function');
    assert.equal(typeof provider.generateAnswer, 'function');
  }
});

test('aiService.askStream yields provider chunks and maps failures safely', async () => {
  const savedEnv = saveEnv();
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const sensitiveQuestion = 'SENSITIVE_STREAM_QUESTION_DO_NOT_LOG';

  try {
    env.aiProvider = 'mock';
    const chunks = await collect(aiService.askStream({ question: sensitiveQuestion }));
    assert.deepEqual(chunks, [...MOCK_STREAM_CHUNKS]);
    assert.equal(chunks.join(''), MOCK_ANSWER);

    env.aiProvider = 'unknown-provider';
    env.aiApiKey = 'stream-test-secret-key';
    await assert.rejects(
      () => collect(aiService.askStream({ question: sensitiveQuestion })),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 502);
        assert.equal(error.code, 'AI_PROVIDER_ERROR');
        assert.equal(
          error.message,
          'The AI service could not generate an answer. Please try again.'
        );
        assert.doesNotMatch(error.message, /SENSITIVE_STREAM_QUESTION/);
        assert.doesNotMatch(error.message, /stream-test-secret-key/);
        return true;
      }
    );
  } finally {
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
    restoreEnv(savedEnv);
  }
});

test('aiService.askStream rethrows AbortError without mapping it to a provider error', async () => {
  const savedEnv = saveEnv();
  const controller = new AbortController();
  controller.abort();

  try {
    env.aiProvider = 'mock';
    await assert.rejects(
      () => collect(aiService.askStream({ question: TEST_QUESTION, signal: controller.signal })),
      (error) => {
        assert.equal(error.name, 'AbortError');
        return true;
      }
    );
  } finally {
    restoreEnv(savedEnv);
  }
});

test('nvidia stream cancels rejected non-OK response body before throwing', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let cancelCalls = 0;

  configureNvidiaEnv();
  globalThis.fetch = async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('upstream error body'));
      },
      cancel() {
        cancelCalls += 1;
      },
    });
    return new Response(body, { status: 500, headers: { 'Content-Type': 'text/plain' } });
  };

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaHttpError');
        assert.match(error.message, /status 500/);
        return true;
      }
    );
    assert.equal(cancelCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream cancels unexpected 202 pending response body before throwing', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let cancelCalls = 0;

  configureNvidiaEnv();
  globalThis.fetch = async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('pending'));
      },
      cancel() {
        cancelCalls += 1;
      },
    });
    return new Response(body, { status: 202, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaPendingResponseError');
        return true;
      }
    );
    assert.equal(cancelCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream processes a final buffered frame without trailing newline', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(`${delta('Tail')}\n\ndata: [DONE]`);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Tail']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream joins multi-line data fields', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse('data: {"choices":[{"delta":\ndata: {"content":"Multi"}}]}\n\ndata: [DONE]\n\n');

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Multi']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream aborts while fetch is pending', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener(
        'abort',
        () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true }
      );
    });

  const controller = new AbortController();

  try {
    const pending = generateNvidiaStream({
      question: TEST_QUESTION,
      signal: controller.signal,
    }).next();
    controller.abort();
    await assert.rejects(
      () => pending,
      (error) => {
        assert.equal(error.name, 'AbortError');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream cancels the reader and releases its lock after [DONE]', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`${delta('ok')}\n\ndata: [DONE]\n\n`));
    },
    cancel() {
      cancelled = true;
    },
  });

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['ok']);
    assert.equal(cancelled, true);
    assert.equal(stream.locked, false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream preserves newline-only deltas', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse(`${delta('\n')}\n\n${delta('After newline')}\n\ndata: [DONE]\n\n`);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['\n', 'After newline']);
    assert.equal(chunks.join(''), '\nAfter newline');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream preserves whitespace-only deltas when the final answer has content', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse(`${delta('  ')}\n\n${delta('kept ')}\n\n${delta('\t')}\n\ndata: [DONE]\n\n`);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['  ', 'kept ', '\t']);
    assert.equal(chunks.join(''), '  kept \t');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects a completely whitespace-only final answer', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse(`${delta('   ')}\n\n${delta('\n')}\n\ndata: [DONE]\n\n`);

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseValidationError');
        assert.match(error.message, /empty or invalid answer/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects an unexpected non-empty content shape', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse('data: {"choices":[{"delta":{"content":42}}]}\n\ndata: [DONE]\n\n');

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseValidationError');
        assert.match(error.message, /unexpected content shape/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream accepts a clean EOF without [DONE] when content was received', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(`${delta('Clean EOF')}\n\n`);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Clean EOF']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects an empty EOF without [DONE]', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse('');

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseValidationError');
        assert.match(error.message, /empty or invalid answer/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream prefers explicit user abort over a nearly simultaneous timeout', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  env.aiTimeoutMs = 1;
  globalThis.fetch = () => new Promise(() => {});

  const controller = new AbortController();
  controller.abort();

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION, signal: controller.signal })),
      (error) => {
        assert.equal(error.name, 'AbortError');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream handles CRLF split across chunks including event boundaries', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    sseResponse([
      `${delta('First ')}\r`,
      `\n\r`,
      `\n${delta('Second')}\r`,
      `\n\r`,
      `\ndata: [DONE]\r`,
      `\n\r`,
      `\n`,
    ]);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['First ', 'Second']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream preserves standalone CR line endings', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(sse([delta('One '), delta('Two')], '\r\r'));

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['One ', 'Two']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream decodes valid multi-byte UTF-8 characters split across byte chunks', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const bytes = encoder.encode(sse([delta('Hello 😀')]));
  const emojiStart = bytes.indexOf(0xf0);
  assert.ok(emojiStart > 0);

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, emojiStart + 1));
          controller.enqueue(bytes.slice(emojiStart + 1, emojiStart + 3));
          controller.enqueue(bytes.slice(emojiStart + 3));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['Hello 😀']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects invalid UTF-8 bytes with a safe parse error', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0xc3, 0x28]));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseParseError');
        assert.equal(error.message, 'The NVIDIA API returned malformed stream data.');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects an incomplete trailing UTF-8 sequence at EOF', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const prefix = encoder.encode(`${delta('ok')}\n\n`);

  configureNvidiaEnv();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(prefix);
          controller.enqueue(new Uint8Array([0xf0, 0x9f]));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseParseError');
        assert.equal(error.message, 'The NVIDIA API returned malformed stream data.');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream parses a long line across many small chunks with mixed line endings', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const longText = 'segment-'.repeat(600);
  const payload =
    `${delta(longText)}\r\n\r\n` +
    `${delta('after-crlf')}\r\r` +
    `${delta('after-cr')}\n\n` +
    'data: [DONE]\n\n';
  const chunksToSend = splitEvery(payload, 17);

  configureNvidiaEnv();
  globalThis.fetch = async () => sseResponse(chunksToSend);

  try {
    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, [longText, 'after-crlf', 'after-cr']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream rejects oversized unterminated line with trailing CR', async () => {
  const savedEnv = saveEnv();
  configureNvidiaEnv();
  const originalFetch = globalThis.fetch;
  const oversizedLine = `${'a'.repeat(64 * 1024 + 1)}\r`;

  globalThis.fetch = async () => sseResponse([oversizedLine]);

  try {
    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (err) => err?.name === 'NvidiaResponseParseError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia stream releases provider slot when fetch rejects before reader acquisition', async () => {
  const savedEnv = saveEnv();
  configureNvidiaEnv();
  const prevLimit = env.aiMaxConcurrentRequests;
  env.aiMaxConcurrentRequests = 1;
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => {
      throw new Error('network down');
    };

    await assert.rejects(
      () => collect(generateNvidiaStream({ question: TEST_QUESTION })),
      (err) => err?.name === 'NvidiaNetworkError'
    );

    globalThis.fetch = async () =>
      sseResponse(['data: {"choices":[{"delta":{"content":"recovered"}}]}\n\n', 'data: [DONE]\n\n']);

    const chunks = await collect(generateNvidiaStream({ question: TEST_QUESTION }));
    assert.deepEqual(chunks, ['recovered']);
  } finally {
    env.aiMaxConcurrentRequests = prevLimit;
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});
