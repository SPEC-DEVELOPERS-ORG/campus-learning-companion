import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { MOCK_ANSWER } from '../src/modules/ai/providers/mock.provider.js';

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

async function postAsk(body) {
  const response = await fetch(`${baseUrl}/api/v1/ai/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  return { response, payload };
}

test('POST /api/v1/ai/ask returns the success envelope for a valid question', async () => {
  const { response, payload } = await postAsk({ question: '  Explain photosynthesis.  ' });

  assert.equal(response.status, 200);
  assert.ok(response.headers.get('x-request-id'));
  assert.deepEqual(payload, {
    success: true,
    data: { answer: MOCK_ANSWER },
  });
});

test('POST /api/v1/ai/ask returns safe validation errors', async (t) => {
  const invalidPayloads = [
    ['missing question', {}],
    ['non-string question', { question: 123 }],
    ['null question', { question: null }],
    ['empty question', { question: '' }],
    ['whitespace-only question', { question: '   \n\t ' }],
    ['over-length question', { question: 'a'.repeat(4001) }],
  ];

  for (const [name, payload] of invalidPayloads) {
    await t.test(name, async () => {
      const result = await postAsk(payload);

      assert.equal(result.response.status, 400);
      assert.deepEqual(result.payload, {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid question is required.',
        },
      });
    });
  }
});

test('POST /api/v1/ai/ask rejects production requests with 503 AI_UNAVAILABLE', async () => {
  const previousNodeEnv = env.nodeEnv;
  env.nodeEnv = 'production';

  try {
    const { response, payload } = await postAsk({ question: 'Explain HTTP requests.' });

    assert.equal(response.status, 503);
    assert.deepEqual(payload, {
      success: false,
      error: {
        code: 'AI_UNAVAILABLE',
        message: 'The AI Assistant is not available in this environment.',
      },
    });
  } finally {
    env.nodeEnv = previousNodeEnv;
  }
});

test('POST /api/v1/ai/ask returns 503 AI_UNAVAILABLE when NODE_ENV is missing', async () => {
  const previousNodeEnv = env.nodeEnv;
  env.nodeEnv = '';

  try {
    const { response, payload } = await postAsk({ question: 'Explain HTTP requests.' });

    assert.equal(response.status, 503);
    assert.deepEqual(payload, {
      success: false,
      error: {
        code: 'AI_UNAVAILABLE',
        message: 'The AI Assistant is not available in this environment.',
      },
    });
  } finally {
    env.nodeEnv = previousNodeEnv;
  }
});

test('POST /api/v1/ai/ask returns 502 AI_PROVIDER_ERROR without falling back to mock', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  env.aiProvider = 'nvidia';
  env.aiApiKey = '';
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }

    fetchCalls += 1;
    throw new Error('Unexpected network request.');
  };

  try {
    const { response, payload } = await postAsk({ question: 'Explain HTTP requests.' });

    assert.equal(fetchCalls, 0);
    assert.equal(response.status, 502);
    assert.deepEqual(payload, {
      success: false,
      error: {
        code: 'AI_PROVIDER_ERROR',
        message: 'The AI service could not generate an answer. Please try again.',
      },
    });
  } finally {
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/v1/ai/ask returns the nvidia answer through the unchanged public contract', async () => {
  const previousProvider = env.aiProvider;
  const previousApiKey = env.aiApiKey;
  const previousTimeout = env.aiTimeoutMs;
  const originalFetch = globalThis.fetch;
  const generatedAnswer = 'Synthetic NVIDIA answer for contract verification.';

  env.aiProvider = 'nvidia';
  env.aiApiKey = 'test-key';
  env.aiTimeoutMs = 1000;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(baseUrl)) {
      return originalFetch(url, options);
    }

    return new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: generatedAnswer } }],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  };

  try {
    const { response, payload } = await postAsk({ question: 'Explain photosynthesis.' });

    assert.equal(response.status, 200);
    assert.deepEqual(payload, {
      success: true,
      data: { answer: generatedAnswer },
    });
  } finally {
    env.aiProvider = previousProvider;
    env.aiApiKey = previousApiKey;
    env.aiTimeoutMs = previousTimeout;
    globalThis.fetch = originalFetch;
  }
});
