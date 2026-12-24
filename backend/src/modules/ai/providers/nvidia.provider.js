import { env } from '../../../config/env.js';
import { buildNexoraMessages } from '../ai.knowledge.js';

export const NVIDIA_MAX_TOKENS = 2048;
const NVIDIA_TEMPERATURE = 1;
const NVIDIA_TOP_P = 0.95;

const PROVIDER_ERROR_NAMES = new Set([
  'NvidiaConfigurationError',
  'NvidiaPendingResponseError',
  'NvidiaHttpError',
  'NvidiaResponseValidationError',
  'NvidiaResponseParseError',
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
        if (buffer.length - scanIndex > MAX_SSE_LINE_LENGTH) {
          throw createSseLimitError();
        }
        scanIndex = buffer.length;
        return;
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

    let payload;
    try {
      payload = await Promise.race([response.json(), overallTimeout]);
    } catch {
      if (didTimeout) {
        throw timeoutError;
      }
      throw createProviderError(
        'The NVIDIA API returned malformed JSON.',
        'NvidiaResponseParseError'
      );
    }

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

    while (!sawDone && !streamDone) {
      const { value, done } = await Promise.race([reader.read(), abortPromise]);
      if (done) {
        streamDone = true;
        break;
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
    }
  }
}

export const nvidiaProvider = Object.freeze({
  name: 'nvidia',
  generateAnswer,
  generateAnswerStream,
});
