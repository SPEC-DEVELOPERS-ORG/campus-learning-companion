import { generateAnswerStream } from "../src/modules/ai/providers/nvidia.provider.js";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { AppError } from '../src/shared/errors/AppError.js';
import { aiService } from '../src/modules/ai/ai.service.js';
import { NEXORA_SYSTEM_PROMPT } from '../src/modules/ai/ai.knowledge.js';
import { MOCK_ANSWER } from '../src/modules/ai/providers/mock.provider.js';
import {
  NVIDIA_MAX_TOKENS,
  NVIDIA_RESPONSE_MAX_BYTES,
  generateAnswer,
} from '../src/modules/ai/providers/nvidia.provider.js';

const TEST_API_KEY = 'nvapi-test-secret-key-do-not-log';
const TEST_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const TEST_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const TEST_QUESTION = 'Explain the difference between a process and a thread.';
const SENSITIVE_UPSTREAM_DETAIL = 'SENSITIVE_UPSTREAM_DETAIL_SHOULD_NOT_LEAK';

function createJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createSuccessBody(content) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 1,
    model: TEST_MODEL,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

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
  env.aiModel = TEST_MODEL;
  env.aiBaseUrl = TEST_BASE_URL;
  env.aiApiKey = TEST_API_KEY;
  env.aiTimeoutMs = 1000;
}

test('nvidia provider rejects JSON responses over the aggregate byte budget', async () => {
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
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    await assert.rejects(
      generateAnswer({ question: TEST_QUESTION }),
      (error) => error.name === 'NvidiaResponseSizeError'
    );
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider protects JSON responses without a reliable Content-Length', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  configureNvidiaEnv();

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('x'.repeat(NVIDIA_RESPONSE_MAX_BYTES + 1)));
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    await assert.rejects(
      generateAnswer({ question: TEST_QUESTION }),
      (error) => error.name === 'NvidiaResponseSizeError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider sends the documented request and extracts the answer', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const expectedAnswer =
    'A process is an executing program; a thread is a unit of execution within a process.';
  let capturedUrl;
  let capturedOptions;

  configureNvidiaEnv();

  globalThis.fetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return createJsonResponse(createSuccessBody(expectedAnswer));
  };

  try {
    const answer = await generateAnswer({ question: TEST_QUESTION });

    assert.equal(answer, expectedAnswer);
    assert.equal(capturedUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(capturedOptions.method, 'POST');
    assert.deepEqual(capturedOptions.headers, {
      Authorization: `Bearer ${TEST_API_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
    assert.ok(capturedOptions.signal instanceof AbortSignal);

    const body = JSON.parse(capturedOptions.body);
    assert.deepEqual(body, {
      model: TEST_MODEL,
      messages: [
        { role: 'system', content: NEXORA_SYSTEM_PROMPT },
        { role: 'user', content: TEST_QUESTION },
      ],
      temperature: 1,
      top_p: 0.95,
      max_tokens: NVIDIA_MAX_TOKENS,
      stream: false,
    });
    assert.equal(body.max_tokens, 2048);
    assert.equal(body.stream, false);
    assert.equal(Object.hasOwn(body, 'chat_template_kwargs'), false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider accepts an HTTPS base URL and requests from it', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let capturedUrl;

  configureNvidiaEnv();
  env.aiBaseUrl = 'https://integrate.api.nvidia.com/v1';

  globalThis.fetch = async (url) => {
    capturedUrl = url;
    return createJsonResponse(createSuccessBody('HTTPS OK'));
  };

  try {
    const answer = await generateAnswer({ question: TEST_QUESTION });
    assert.equal(answer, 'HTTPS OK');
    assert.equal(capturedUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects a non-HTTPS base URL without calling fetch', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();
  env.aiBaseUrl = 'http://integrate.api.nvidia.com/v1';

  globalThis.fetch = async () => {
    fetchCalls += 1;
    return createJsonResponse(createSuccessBody('should not be called'));
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaConfigurationError');
        assert.match(error.message, /HTTPS/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects a malformed base URL without calling fetch', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();
  env.aiBaseUrl = 'not-a-valid-url';

  globalThis.fetch = async () => {
    fetchCalls += 1;
    return createJsonResponse(createSuccessBody('should not be called'));
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaConfigurationError');
        assert.match(error.message, /base URL is invalid/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects a missing base URL without calling fetch', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();
  env.aiBaseUrl = '';

  globalThis.fetch = async () => {
    fetchCalls += 1;
    return createJsonResponse(createSuccessBody('should not be called'));
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaConfigurationError');
        assert.match(error.message, /base URL is not configured/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects a missing API key without making a network request', async (t) => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();

  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Unexpected network request.');
  };

  try {
    for (const [name, apiKey] of [
      ['empty key', ''],
      ['whitespace-only key', '   '],
    ]) {
      await t.test(name, async () => {
        env.aiApiKey = apiKey;

        await assert.rejects(
          () => generateAnswer({ question: TEST_QUESTION }),
          (error) => {
            assert.equal(error.name, 'NvidiaConfigurationError');
            assert.match(error.message, /API key is not configured/);
            assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
            return true;
          }
        );
      });
    }

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider aborts timed-out requests and reports a safe timeout error', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let capturedSignal;

  configureNvidiaEnv();
  env.aiTimeoutMs = 15;

  globalThis.fetch = async (_url, options) => {
    capturedSignal = options.signal;
    return new Promise(() => {});
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'TimeoutError');
        assert.equal(error.message, 'The NVIDIA API request timed out.');
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );

    assert.equal(capturedSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider maps network failures to a safe error', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();

  globalThis.fetch = async () => {
    throw new TypeError(`fetch failed with ${TEST_API_KEY}`);
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaNetworkError');
        assert.equal(error.message, 'The NVIDIA API request failed.');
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

test('nvidia provider treats non-success HTTP statuses as provider failures', async (t) => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();

  try {
    for (const status of [401, 403, 422, 429, 500]) {
      await t.test(`HTTP ${status}`, async () => {
        globalThis.fetch = async () =>
          createJsonResponse(
            { detail: SENSITIVE_UPSTREAM_DETAIL, requestId: 'upstream-request-id' },
            status
          );

        await assert.rejects(
          () => generateAnswer({ question: TEST_QUESTION }),
          (error) => {
            assert.equal(error.name, 'NvidiaHttpError');
            assert.match(error.message, new RegExp(String(status)));
            assert.doesNotMatch(error.message, /SENSITIVE_UPSTREAM_DETAIL/);
            assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
            assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
            return true;
          }
        );
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects malformed JSON responses', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();

  globalThis.fetch = async () =>
    new Response('not valid json', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaResponseParseError');
        assert.match(error.message, /malformed JSON/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects unexpected or empty response structures', async (t) => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;

  configureNvidiaEnv();

  const invalidPayloads = [
    ['missing choices', {}],
    ['empty choices', { choices: [] }],
    ['missing message', { choices: [{ index: 0 }] }],
    ['missing content', { choices: [{ message: { role: 'assistant' } }] }],
    ['empty answer', createSuccessBody('')],
    ['whitespace-only answer', createSuccessBody('  \n\t ')],
    ['non-string answer', createSuccessBody(123)],
  ];

  try {
    for (const [name, payload] of invalidPayloads) {
      await t.test(name, async () => {
        globalThis.fetch = async () => createJsonResponse(payload);

        await assert.rejects(
          () => generateAnswer({ question: TEST_QUESTION }),
          (error) => {
            assert.equal(error.name, 'NvidiaResponseValidationError');
            assert.match(error.message, /empty or invalid answer/);
            assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
            return true;
          }
        );
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider rejects unexpected 202 pending responses without retrying', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();

  globalThis.fetch = async () => {
    fetchCalls += 1;
    return createJsonResponse({ requestId: 'pending-request-id' }, 202);
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaPendingResponseError');
        assert.match(error.message, /unexpected pending response/);
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        return true;
      }
    );

    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('aiService maps nvidia failures to safe 502 and does not log sensitive data', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalLog = console.log;
  const logs = [];

  configureNvidiaEnv();
  env.aiProvider = 'nvidia';

  console.warn = (...args) => {
    logs.push(args.join(' '));
  };
  console.log = (...args) => {
    logs.push(args.join(' '));
  };

  try {
    globalThis.fetch = async () => createJsonResponse({ detail: SENSITIVE_UPSTREAM_DETAIL }, 500);

    await assert.rejects(
      () => aiService.ask({ question: TEST_QUESTION, requestId: 'nvidia-failure-request' }),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 502);
        assert.equal(error.code, 'AI_PROVIDER_ERROR');
        assert.equal(
          error.message,
          'The AI service could not generate an answer. Please try again.'
        );
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        assert.doesNotMatch(error.message, /SENSITIVE_UPSTREAM_DETAIL/);
        return true;
      }
    );

    assert.equal(logs.length, 1);
    assert.match(logs[0], /nvidia-failure-request/);
    assert.match(logs[0], /nvidia/);
    assert.doesNotMatch(logs[0], new RegExp(TEST_API_KEY));
    assert.doesNotMatch(logs[0], new RegExp(TEST_QUESTION));
    assert.doesNotMatch(logs[0], /SENSITIVE_UPSTREAM_DETAIL/);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    console.log = originalLog;
    restoreEnv(savedEnv);
  }
});

test('aiService selects nvidia without calling mock and does not log question or answer', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalLog = console.log;
  const logs = [];
  const generatedAnswer = 'SENSITIVE_GENERATED_ANSWER_SHOULD_NOT_BE_LOGGED';
  let fetchCalls = 0;

  configureNvidiaEnv();
  env.aiProvider = 'nvidia';

  console.warn = (...args) => {
    logs.push(args.join(' '));
  };
  console.log = (...args) => {
    logs.push(args.join(' '));
  };

  try {
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return createJsonResponse(createSuccessBody(generatedAnswer));
    };

    const result = await aiService.ask({
      question: TEST_QUESTION,
      requestId: 'nvidia-success-request',
    });

    assert.deepEqual(result, { answer: generatedAnswer });
    assert.notEqual(result.answer, MOCK_ANSWER);
    assert.equal(fetchCalls, 1);
    assert.equal(logs.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    console.log = originalLog;
    restoreEnv(savedEnv);
  }
});

test('aiService maps a missing nvidia API key to safe 502 without a network request', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  configureNvidiaEnv();
  env.aiProvider = 'nvidia';
  env.aiApiKey = '';

  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Unexpected network request.');
  };

  try {
    await assert.rejects(
      () => aiService.ask({ question: TEST_QUESTION, requestId: 'nvidia-missing-key-request' }),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 502);
        assert.equal(error.code, 'AI_PROVIDER_ERROR');
        assert.equal(
          error.message,
          'The AI service could not generate an answer. Please try again.'
        );
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('fetch succeeds but JSON parsing takes longer than the remaining overall timeout', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  let jsonRelease;

  configureNvidiaEnv();
  env.aiTimeoutMs = 50;

  const jsonPromise = new Promise((resolve) => {
    jsonRelease = resolve;
  });

  globalThis.fetch = async () => ({
    status: 200,
    ok: true,
    json: () => jsonPromise,
  });

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'TimeoutError');
        assert.equal(error.message, 'The NVIDIA API request timed out.');
        assert.doesNotMatch(error.message, new RegExp(TEST_API_KEY));
        assert.doesNotMatch(error.message, new RegExp(TEST_QUESTION));
        return true;
      }
    );
  } finally {
    if (jsonRelease) {
      jsonRelease();
    }
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('timer is cleared after successful completion', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let clearTimeoutCalls = 0;

  configureNvidiaEnv();
  env.aiTimeoutMs = 5000;

  globalThis.setTimeout = (callback, ms) => {
    return originalSetTimeout(callback, ms);
  };
  globalThis.clearTimeout = (id) => {
    clearTimeoutCalls += 1;
    return originalClearTimeout(id);
  };

  globalThis.fetch = async () => createJsonResponse(createSuccessBody('OK'));

  try {
    const answer = await generateAnswer({ question: TEST_QUESTION });
    assert.equal(answer, 'OK');
    assert.equal(clearTimeoutCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    restoreEnv(savedEnv);
  }
});

test('timer is cleared after network failure', async () => {
  const savedEnv = saveEnv();
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let clearTimeoutCalls = 0;

  configureNvidiaEnv();
  env.aiTimeoutMs = 5000;

  globalThis.setTimeout = (callback, ms) => {
    return originalSetTimeout(callback, ms);
  };
  globalThis.clearTimeout = (id) => {
    clearTimeoutCalls += 1;
    return originalClearTimeout(id);
  };

  globalThis.fetch = async () => {
    throw new TypeError('network failure');
  };

  try {
    await assert.rejects(
      () => generateAnswer({ question: TEST_QUESTION }),
      (error) => {
        assert.equal(error.name, 'NvidiaNetworkError');
        return true;
      }
    );

    assert.equal(clearTimeoutCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider classifies HTTP 503 empty/HTML and HTTP 202 non-JSON before JSON parsing', async () => {
  const savedEnv = saveEnv();
  configureNvidiaEnv();
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(
      () => generateAnswer({ question: 'test' }),
      (err) => err?.name === 'NvidiaHttpError'
    );

    globalThis.fetch = async () => new Response('<html>503</html>', { status: 503 });
    await assert.rejects(
      () => generateAnswer({ question: 'test' }),
      (err) => err?.name === 'NvidiaHttpError'
    );

    globalThis.fetch = async () => new Response('pending', { status: 202 });
    await assert.rejects(
      () => generateAnswer({ question: 'test' }),
      (err) => err?.name === 'NvidiaPendingResponseError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider reports NvidiaResponseSizeError even if reader.cancel never settles', async () => {
  const savedEnv = saveEnv();
  configureNvidiaEnv();
  const originalFetch = globalThis.fetch;

  try {
    const oversized = new Uint8Array(1024 * 1024 + 10);
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: {
        getReader() {
          return {
            async read() {
              return { value: oversized, done: false };
            },
            cancel() {
              return new Promise(() => {});
            },
            releaseLock() {},
          };
        },
      },
    });

    await assert.rejects(
      () => generateAnswer({ question: 'test' }),
      (err) => err?.name === 'NvidiaResponseSizeError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});

test('nvidia provider enforces shared admission control across JSON and SSE and releases capacity', async () => {
  const savedEnv = saveEnv();
  configureNvidiaEnv();
  const prevLimit = env.aiMaxConcurrentRequests;
  env.aiMaxConcurrentRequests = 1;
  const originalFetch = globalThis.fetch;

  let resolveFirst;
  const firstGate = new Promise((r) => {
    resolveFirst = r;
  });

  try {
    globalThis.fetch = async () => {
      await firstGate;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const p1 = generateAnswer({ question: 'first' });

    await assert.rejects(
      () => generateAnswer({ question: 'second-json' }),
      (err) => err?.statusCode === 429 && err?.code === 'AI_PROVIDER_BUSY'
    );

    const streamIter = generateAnswerStream({ question: 'second-sse' });
    await assert.rejects(
      () => streamIter.next(),
      (err) => err?.statusCode === 429 && err?.code === 'AI_PROVIDER_BUSY'
    );

    resolveFirst();
    assert.equal(await p1, 'ok');

    // Capacity should be released now
    const p2 = generateAnswer({ question: 'after-release' });
    assert.equal(await p2, 'ok');
  } finally {
    env.aiMaxConcurrentRequests = prevLimit;
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  }
});
