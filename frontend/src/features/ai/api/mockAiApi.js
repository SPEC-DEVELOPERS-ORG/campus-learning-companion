import { ApiError } from '../../../services/apiClient.js';
import { validateQuestion } from '../validation.js';

export const MOCK_MODE_LABEL = 'Demo Mode — Simulated Response';
export const MOCK_ANSWER_PREFIX = 'Simulated response — Demo Mode.';

const DEFAULT_MOCK_DELAY_MS = 800;

const DEFAULT_STREAM_CHUNK_SIZE = 120;
const DEFAULT_STREAM_CHUNK_DELAY_MS = 20;
export const MOCK_STREAM_REQUEST_ID = 'mock-stream-request';

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const error = new Error('Request aborted');
      error.name = 'AbortError';
      reject(error);
      return;
    }

    const timeoutId = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, ms);

    function handleAbort() {
      clearTimeout(timeoutId);
      const error = new Error('Request aborted');
      error.name = 'AbortError';
      reject(error);
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

/**
 * Builds the deterministic mock Markdown answer used by both the V1 and
 * streaming adapters. Keeping one source prevents the two modes from drifting.
 *
 * @param {string} question
 * @returns {string}
 */
function buildMockAnswer(question) {
  const safeQuestion = question.trim().slice(0, 300);

  return [
    `> ${MOCK_ANSWER_PREFIX} No backend or NVIDIA service was contacted.`,
    '',
    '## Mock explanation',
    '',
    `This deterministic answer was generated in the browser for: **${safeQuestion}**`,
    '',
    '### What this demo verifies',
    '',
    '1. The question is sent to the simulated adapter.',
    '2. The typing indicator reflects the active request.',
    '3. Formatted Markdown, lists, inline code, and code blocks render safely.',
    '',
    'For example, inline code such as `const answer = await askAi(question);` stays readable alongside longer explanations.',
    '',
    '```js',
    '// Example code block',
    'function explain(topic) {',
    '  return `A clear explanation of ${topic}`;',
    '}',
    '```',
    '',
    '- Disable `VITE_AI_MOCK_MODE` to call the real backend endpoint.',
    '- Mock mode is only available while running Vite in development.',
  ].join('\n');
}

/**
 * Development-only deterministic mock adapter. It never calls the network.
 * Kept separate from the real backend API client so failures never fall back here.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal, delayMs?: number }} options
 * @returns {Promise<{ answer: string }>}
 */
export async function askMockAi(question, { signal, delayMs = DEFAULT_MOCK_DELAY_MS } = {}) {
  await wait(delayMs, signal);

  return { answer: buildMockAnswer(question) };
}

function createAbortError() {
  const error = new Error('Request aborted');
  error.name = 'AbortError';
  return error;
}

function chunkAnswer(answer, size) {
  const chunks = [];
  for (let i = 0; i < answer.length; i += size) {
    chunks.push(answer.slice(i, i + size));
  }
  return chunks;
}

function emit(onEvent, signal, event, data) {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (typeof onEvent === 'function') {
    onEvent({ event, data });
  }
}

/**
 * Development-only deterministic streaming adapter. It never calls the
 * network and uses the same event contract as the backend SSE endpoint.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal, onEvent?: (event: object) => void, chunkSize?: number, chunkDelayMs?: number }} options
 * @returns {Promise<object>} the final stream result
 */
export async function askMockAiStream(
  question,
  {
    signal,
    onEvent,
    chunkSize = DEFAULT_STREAM_CHUNK_SIZE,
    chunkDelayMs = DEFAULT_STREAM_CHUNK_DELAY_MS,
  } = {}
) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const validation = validateQuestion(question);
  if (!validation.valid) {
    throw new ApiError(validation.message, { code: 'VALIDATION_ERROR', status: 400 });
  }

  emit(onEvent, signal, 'start', { requestId: MOCK_STREAM_REQUEST_ID });

  const answer = buildMockAnswer(validation.value);
  const safeChunkSize =
    Number.isInteger(chunkSize) && chunkSize > 0 ? chunkSize : DEFAULT_STREAM_CHUNK_SIZE;
  const chunks = chunkAnswer(answer, safeChunkSize);
  const tokens = [];

  for (const chunk of chunks) {
    await wait(chunkDelayMs, signal);
    if (signal?.aborted) {
      throw createAbortError();
    }
    tokens.push(chunk);
    emit(onEvent, signal, 'token', { text: chunk });
  }

  const finalAnswer = tokens.join('');
  emit(onEvent, signal, 'done', { answer: finalAnswer });

  return {
    terminal: 'done',
    requestId: MOCK_STREAM_REQUEST_ID,
    tokens,
    answer: finalAnswer,
  };
}
