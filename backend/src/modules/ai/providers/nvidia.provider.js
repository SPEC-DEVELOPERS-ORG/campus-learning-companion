import { env } from '../../../config/env.js';
import { buildNexoraMessages } from '../ai.knowledge.js';
import { AppError } from '../../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../../shared/constants/statusCodes.js';

let activeProviderRequests = 0;

function acquireProviderSlot() {
  const limit = env.aiMaxConcurrentRequests || 10;
  if (activeProviderRequests >= limit) {
    throw new AppError(
      'AI provider is currently busy. Please try again later.',
      HTTP_STATUS.TOO_MANY_REQUESTS,
      'AI_PROVIDER_BUSY'
    );
  }
  activeProviderRequests += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeProviderRequests = Math.max(0, activeProviderRequests - 1);
  };
}

export const NVIDIA_MAX_TOKENS = 2048;
// 2048 output tokens can produce several hundred kilobytes of UTF-8 text.
// 1 MiB is a local aggregate transport budget for JSON and SSE bodies.
export const NVIDIA_RESPONSE_MAX_BYTES = 1024 * 1024;
const NVIDIA_TEMPERATURE = 1;
const NVIDIA_TOP_P = 0.95;

const PROVIDER_ERROR_NAMES = new Set([
  'NvidiaConfigurationError',
  'NvidiaPendingResponseError',
  'NvidiaHttpError',
  'NvidiaResponseValidationError',
  'NvidiaResponseParseError',
  'NvidiaResponseSizeError',
]);

function isProviderError(error) {
  return error instanceof Error && PROVIDER_ERROR_NAMES.has(error.name);
}

function createProviderError(message, name) {
  const error = new Error(message);
  error.name = name;
  return error;
}

function createTimeoutError() {
  return createProviderError('The NVIDIA API request timed out.', 'TimeoutError');
}

function createAbortError() {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function createResponseSizeError() {
  return createProviderError(
    'The NVIDIA API response exceeded the local response-size limit.',
    'NvidiaResponseSizeError'
  );
}

async function cancelResponseBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // Ignore cleanup errors for rejected upstream responses.
  }
}

function assertContentLengthWithinBudget(response) {
  const contentLength = response?.headers?.get?.('content-length');
  if (contentLength === null || contentLength === undefined) return;
  const parsed = Number(contentLength);
  if (Number.isFinite(parsed) && parsed > NVIDIA_RESPONSE_MAX_BYTES) {
    throw createResponseSizeError();
  }
}

async function readResponseJsonWithBudget(response, timeoutPromise) {
  assertContentLengthWithinBudget(response);

  if (
    (!response.body || typeof response.body.getReader !== 'function') &&
    typeof response.json === 'function'
  ) {
    return Promise.race([response.json(), timeoutPromise]);
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    throw createProviderError(
      'The NVIDIA API returned an empty or invalid response.',
      'NvidiaResponseValidationError'
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';

  try {
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), timeoutPromise]);
      if (done) break;
      if (!value) continue;

      bytes += value.byteLength;
      if (bytes > NVIDIA_RESPONSE_MAX_BYTES) {
        void reader.cancel().catch(() => {});
        reader.releaseLock?.();
        throw createResponseSizeError();
      }

      try {
        text += decoder.decode(value, { stream: true });
      } catch {
        throw createProviderError(
          'The NVIDIA API returned malformed JSON.',
          'NvidiaResponseParseError'
        );
      }
    }

    text += decoder.decode();
    return JSON.parse(text);
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release errors if the reader is already closed.
    }
  }
}

/**
 * Buffers SSE text across network chunks, supports LF/CRLF/CR line endings,
 * and emits complete `data` payloads (joined with newlines) as frames.
 * Heartbeats/comments and non-data fields are ignored.
 */
const MAX_SSE_LINE_LENGTH = 64 * 1024;
const MAX_SSE_FRAME_LENGTH = 256 * 1024;

function createSseLimitError() {
  return createProviderError(
    'The NVIDIA API returned an oversized stream frame.',
    'NvidiaResponseParseError'
  );
}

function createSseFrameParser(onFrame) {
  let buffer = '';
  let scanIndex = 0;
  let dataLines = [];
  let frameLength = 0;

  function consumeLine(line) {
    if (line.length > MAX_SSE_LINE_LENGTH) {
      throw createSseLimitError();
    }

    if (line === '') {
      if (dataLines.length > 0) {
        const payload = dataLines.join('\n');
        dataLines = [];
        frameLength = 0;
        onFrame(payload);
      }
      return;
    }

    if (line.startsWith(':')) {
      return;
    }

    const separatorIndex = line.indexOf(':');
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    if (field !== 'data') {
      return;
    }

    let value = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (dataLines.length > 0) {
      frameLength += 1;
    }
    frameLength += value.length;
    if (frameLength > MAX_SSE_FRAME_LENGTH) {
      throw createSseLimitError();
    }
    dataLines.push(value);
  }

  function processLines(final) {
    for (;;) {
      let breakIndex = -1;
      for (let i = scanIndex; i < buffer.length; i += 1) {
        if (buffer[i] === '\n' || buffer[i] === '\r') {
          breakIndex = i;
          break;
        }
      }

      if (breakIndex === -1) {
        if (buffer.length > MAX_SSE_LINE_LENGTH) {
          throw createSseLimitError();
        }
        scanIndex = buffer.length;
        return;
      }

      if (breakIndex > MAX_SSE_LINE_LENGTH) {
        throw createSseLimitError();
      }

      // Hold back a trailing CR because it may be the first half of CRLF split across chunks.
      if (!final && buffer[breakIndex] === '\r' && breakIndex === buffer.length - 1) {
        scanIndex = breakIndex;
        return;
      }

      const line = buffer.slice(0, breakIndex);
      let advance = breakIndex + 1;
      if (buffer[breakIndex] === '\r' && buffer[breakIndex + 1] === '\n') {
        advance += 1;
      }
      buffer = buffer.slice(advance);
      scanIndex = 0;
      consumeLine(line);
    }
  }

  return {
    push(text) {
      buffer += text;
      processLines(false);
    },
    flush() {
      processLines(true);
      if (buffer.length > 0) {
        consumeLine(buffer);
        buffer = '';
        scanIndex = 0;
      }
      if (dataLines.length > 0) {
        const payload = dataLines.join('\n');
        dataLines = [];
        onFrame(payload);
      }
    },
  };
}

/**
 * Validates the configured base URL and returns it. The NVIDIA API key is
 * only ever sent to an HTTPS endpoint, so any http:, non-https protocol,
 * malformed, or missing URL is rejected before fetch() is called.
 */
function assertSecureBaseUrl() {
  const baseUrl = typeof env.aiBaseUrl === 'string' ? env.aiBaseUrl.trim() : '';

  if (!baseUrl) {
    throw createProviderError(
      'The NVIDIA API base URL is not configured.',
      'NvidiaConfigurationError'
    );
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw createProviderError('The NVIDIA API base URL is invalid.', 'NvidiaConfigurationError');
  }

  if (parsed.protocol !== 'https:') {
    throw createProviderError(
      'The NVIDIA API base URL must use HTTPS.',
      'NvidiaConfigurationError'
    );
  }

  return baseUrl;
}

/**
 * Calls the NVIDIA-hosted Nemotron chat-completions endpoint with a single
 * user message and returns the answer string.
 *
 * @param {{ question: string, signal?: AbortSignal }} options
 * @returns {Promise<string>}
 */
export async function generateAnswer({ question, signal } = {}) {
  const apiKey = typeof env.aiApiKey === 'string' ? env.aiApiKey.trim() : '';

  if (!apiKey) {
    throw createProviderError('NVIDIA API key is not configured.', 'NvidiaConfigurationError');
  }

  const baseUrl = assertSecureBaseUrl();
  const releaseSlot = acquireProviderSlot();

  const controller = new AbortController();
  const timeoutError = createTimeoutError();
  let didTimeout = false;
  let didAbort = false;
  let timerId;

  let rejectAbort;
  const abortPromise = new Promise((_resolve, reject) => {
    rejectAbort = reject;
  });
  abortPromise.catch(() => {});

  const onExternalAbort = () => {
    if (didTimeout) {
      return;
    }
    didAbort = true;
    controller.abort();
    rejectAbort(createAbortError());
  };

  if (signal) {
    if (signal.aborted) {
      onExternalAbort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const overallTimeout = new Promise((_resolve, reject) => {
    timerId = setTimeout(() => {
      didTimeout = true;
      controller.abort();
      reject(timeoutError);
    }, env.aiTimeoutMs);
  });

  try {
    const response = await Promise.race([
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: env.aiModel,
          messages: buildNexoraMessages(question),
          temperature: NVIDIA_TEMPERATURE,
          top_p: NVIDIA_TOP_P,
          max_tokens: NVIDIA_MAX_TOKENS,
          stream: false,
        }),
        signal: controller.signal,
      }),
      overallTimeout,
      abortPromise,
    ]);

    try {
      assertContentLengthWithinBudget(response);
    } catch (error) {
      await cancelResponseBody(response);
      throw error;
    }

    if (response.status === 202) {
      await cancelResponseBody(response);
      throw createProviderError(
        'The NVIDIA API returned an unexpected pending response.',
        'NvidiaPendingResponseError'
      );
    }

    if (!response.ok) {
      await cancelResponseBody(response);
      throw createProviderError(
        `The NVIDIA API request failed with status ${response.status}.`,
        'NvidiaHttpError'
      );
    }

    let payload;
    try {
      payload = await Promise.race([
        readResponseJsonWithBudget(response, overallTimeout),
        overallTimeout,
        abortPromise,
      ]);
    } catch (error) {
      if (didTimeout) {
        throw timeoutError;
      }
      await cancelResponseBody(response);
      if (isProviderError(error)) {
        throw error;
      }
      if (error instanceof SyntaxError) {
        throw createProviderError(
          'The NVIDIA API returned malformed JSON.',
          'NvidiaResponseParseError'
        );
      }
      throw createProviderError(
        'The NVIDIA API returned malformed JSON.',
        'NvidiaResponseParseError'
      );
    }

    const content = Array.isArray(payload?.choices)
      ? payload.choices[0]?.message?.content
      : undefined;

    if (typeof content !== 'string' || content.trim().length === 0) {
      throw createProviderError(
        'The NVIDIA API returned an empty or invalid answer.',
        'NvidiaResponseValidationError'
      );
    }

    return content;
  } catch (error) {
    if (didTimeout) {
      throw timeoutError;
    }

    if (didAbort || error?.name === 'AbortError') {
      throw createAbortError();
    }

    if (isProviderError(error)) {
      throw error;
    }

    throw createProviderError('The NVIDIA API request failed.', 'NvidiaNetworkError');
  } finally {
    releaseSlot();
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Streams incremental answer text from the NVIDIA-hosted chat-completions
 * endpoint. V1 generateAnswer() is left unchanged; this is an additive,
 * async-generator API for V2 streaming. Only safe errors are exposed.
 *
 * @param {{ question: string, signal?: AbortSignal }} options
 * @returns {AsyncGenerator<string>}
 */
export async function* generateAnswerStream({ question, signal } = {}) {
  const apiKey = typeof env.aiApiKey === 'string' ? env.aiApiKey.trim() : '';

  if (!apiKey) {
    throw createProviderError('NVIDIA API key is not configured.', 'NvidiaConfigurationError');
  }

  const baseUrl = assertSecureBaseUrl();
  const releaseSlot = acquireProviderSlot();
  const controller = new AbortController();
  const timeoutError = createTimeoutError();
  let didTimeout = false;

  let rejectAbort;
  const abortPromise = new Promise((_resolve, reject) => {
    rejectAbort = reject;
  });
  // Mark the promise as handled so an unused rejection cannot become an
  // unhandledRejection while the stream is still running normally.
  abortPromise.catch(() => {});

  const onExternalAbort = () => {
    controller.abort();
    rejectAbort(createAbortError());
  };
  if (signal) {
    if (signal.aborted) {
      onExternalAbort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
    rejectAbort(timeoutError);
  }, env.aiTimeoutMs);

  let reader;
  let sawDone = false;
  let streamDone = false;

  try {
    const response = await Promise.race([
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: env.aiModel,
          messages: buildNexoraMessages(question),
          temperature: NVIDIA_TEMPERATURE,
          top_p: NVIDIA_TOP_P,
          max_tokens: NVIDIA_MAX_TOKENS,
          stream: true,
        }),
        signal: controller.signal,
      }),
      abortPromise,
    ]);

    if (response.status === 202) {
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore cleanup errors for rejected upstream responses.
      }
      throw createProviderError(
        'The NVIDIA API returned an unexpected pending response.',
        'NvidiaPendingResponseError'
      );
    }

    if (!response.ok) {
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore cleanup errors for rejected upstream responses.
      }
      throw createProviderError(
        `The NVIDIA API request failed with status ${response.status}.`,
        'NvidiaHttpError'
      );
    }

    try {
      assertContentLengthWithinBudget(response);
    } catch (error) {
      await cancelResponseBody(response);
      throw error;
    }

    if (!response.body || typeof response.body.getReader !== 'function') {
      throw createProviderError(
        'The NVIDIA API returned an empty or invalid stream.',
        'NvidiaResponseValidationError'
      );
    }

    const decoder = new TextDecoder('utf-8', { fatal: true });
    const decodeChunk = (value, options) => {
      try {
        return decoder.decode(value, options);
      } catch {
        throw createProviderError(
          'The NVIDIA API returned malformed stream data.',
          'NvidiaResponseParseError'
        );
      }
    };
    const pendingTokens = [];
    let receivedContent = false;
    let answer = '';

    const parser = createSseFrameParser((payload) => {
      if (sawDone) {
        return;
      }
      if (payload === '[DONE]') {
        sawDone = true;
        return;
      }
      if (!payload) {
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        throw createProviderError(
          'The NVIDIA API returned malformed stream data.',
          'NvidiaResponseParseError'
        );
      }

      if (!parsed || typeof parsed !== 'object') {
        throw createProviderError(
          'The NVIDIA API returned an unexpected stream payload.',
          'NvidiaResponseValidationError'
        );
      }

      // A frame without choices (for example a usage-only frame) carries no
      // answer text and is intentionally ignored.
      if (!Array.isArray(parsed.choices)) {
        return;
      }

      const content = parsed.choices[0]?.delta?.content;
      if (content === undefined || content === null) {
        return;
      }
      if (typeof content !== 'string') {
        throw createProviderError(
          'The NVIDIA API returned an unexpected content shape.',
          'NvidiaResponseValidationError'
        );
      }
      if (content.length === 0) {
        return;
      }

      // Whitespace-only deltas are legitimate inside Markdown answers (for
      // example a newline between blocks). Preserve them and validate the
      // complete answer only once the stream is finished.
      answer += content;
      receivedContent = true;
      pendingTokens.push(content);
    });

    reader = response.body.getReader();
    let responseBytes = 0;

    while (!sawDone && !streamDone) {
      const { value, done } = await Promise.race([reader.read(), abortPromise]);
      if (done) {
        streamDone = true;
        break;
      }
      if (!value) continue;

      responseBytes += value.byteLength;
      if (responseBytes > NVIDIA_RESPONSE_MAX_BYTES) {
        void reader.cancel().catch(() => {});
        throw createResponseSizeError();
      }

      parser.push(decodeChunk(value, { stream: true }));

      while (pendingTokens.length > 0) {
        if (didTimeout) {
          throw timeoutError;
        }
        if (signal?.aborted) {
          throw createAbortError();
        }
        yield pendingTokens.shift();
      }
    }

    // Flush decoder state so a trailing multibyte character is not dropped.
    const tail = decodeChunk();
    if (tail) {
      parser.push(tail);
    }
    parser.flush();
    while (pendingTokens.length > 0) {
      if (didTimeout) {
        throw timeoutError;
      }
      if (signal?.aborted) {
        throw createAbortError();
      }
      yield pendingTokens.shift();
    }

    // Policy: [DONE] is preferred. A clean EOF is accepted only when content
    // was received and no timeout/cancellation/read error occurred (those
    // paths throw in catch). Empty or interrupted streams are rejected.
    if (didTimeout) {
      throw timeoutError;
    }
    if (signal?.aborted) {
      throw createAbortError();
    }

    if (!sawDone && !streamDone) {
      throw createProviderError(
        'The NVIDIA API stream ended unexpectedly.',
        'NvidiaResponseValidationError'
      );
    }

    if (!receivedContent || answer.trim().length === 0) {
      throw createProviderError(
        'The NVIDIA API returned an empty or invalid answer.',
        'NvidiaResponseValidationError'
      );
    }
  } catch (error) {
    // Deterministic precedence: an explicit external cancellation wins over a
    // nearly simultaneous timeout.
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (didTimeout) {
      throw timeoutError;
    }
    if (error?.name === 'AbortError') {
      throw createAbortError();
    }
    if (isProviderError(error)) {
      throw error;
    }
    throw createProviderError('The NVIDIA API request failed.', 'NvidiaNetworkError');
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
    if (reader) {
      if (!streamDone) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancellation errors during cleanup.
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore release errors if the reader is already closed.
      }
      releaseSlot();
    }
  }
}

export const nvidiaProvider = Object.freeze({
  name: 'nvidia',
  generateAnswer,
  generateAnswerStream,
});
