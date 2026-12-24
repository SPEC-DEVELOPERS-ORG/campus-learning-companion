import { env } from '../config/env.js';
import { createNexoraSseParser, SseStreamError } from './sseParser.js';

/**
 * Error thrown by the shared API client. Messages are safe to show to users.
 */
export class ApiError extends Error {
  constructor(message, { code = 'API_ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.isApiError = true;
  }
}

async function parseJson(response, { signal } = {}) {
  let text;
  try {
    text = await response.text();
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') {
      throw new ApiError('The request was cancelled.', { code: 'REQUEST_ABORTED' });
    }
    throw new ApiError('Unable to reach the AI service. Please check your connection.', {
      code: 'NETWORK_ERROR',
    });
  }

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('The server returned an invalid response.', {
      code: 'INVALID_RESPONSE',
      status: response.status,
    });
  }
}

function buildUrl(path) {
  const baseUrl = String(env.apiBaseUrl).replace(/\/+$/, '');
  const normalizedPath = String(path).replace(/^\/+/, '');
  return `${baseUrl}/${normalizedPath}`;
}

// Shared HTTP client for communicating with the centralized backend API.
export const apiClient = {
  baseUrl: env.apiBaseUrl,

  /**
   * Sends a JSON request and returns the `data` field of a successful envelope.
   *
   * @param {string} path
   * @param {{ method?: string, body?: unknown, signal?: AbortSignal, headers?: Record<string, string> }} options
   * @returns {Promise<unknown>}
   */
  async request(path, { method = 'GET', body, signal, headers = {} } = {}) {
    let response;

    try {
      response = await fetch(buildUrl(path), {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw new ApiError('The request was cancelled.', { code: 'REQUEST_ABORTED' });
      }

      throw new ApiError('Unable to reach the AI service. Please check your connection.', {
        code: 'NETWORK_ERROR',
      });
    }

    const payload = await parseJson(response, { signal });

    if (!response.ok) {
      const apiError = payload && typeof payload === 'object' ? payload.error : null;
      const code = typeof apiError?.code === 'string' ? apiError.code : 'API_ERROR';
      const message =
        typeof apiError?.message === 'string' && apiError.message.trim()
          ? apiError.message
          : 'The request could not be completed. Please try again.';

      throw new ApiError(message, { code, status: response.status });
    }

    if (!payload || typeof payload !== 'object' || payload.success !== true) {
      throw new ApiError('The server returned an invalid response.', {
        code: 'INVALID_RESPONSE',
        status: response.status,
      });
    }

    return payload.data;
  },

  /**
   * Sends a JSON POST request and returns the `data` field of the response envelope.
   *
   * @param {string} path
   * @param {unknown} body
   * @param {{ signal?: AbortSignal, headers?: Record<string, string> }} options
   * @returns {Promise<unknown>}
   */
  post(path, body, options = {}) {
    return this.request(path, { ...options, method: 'POST', body });
  },

  /**
   * Sends a JSON POST request and reads a Nexora SSE response. The existing
   * JSON request()/post() behavior is unchanged.
   *
   * @param {string} path
   * @param {unknown} body
   * @param {{ signal?: AbortSignal, onEvent?: (event: object) => void }} options
   * @returns {Promise<object>} the parser's final stream result
   */
  async stream(path, body, { signal, onEvent } = {}) {
    const abortedError = () =>
      new ApiError('The request was cancelled.', { code: 'REQUEST_ABORTED' });

    if (signal?.aborted) {
      throw abortedError();
    }

    let response;
    try {
      response = await fetch(buildUrl(path), {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw abortedError();
      }
      throw new ApiError('Unable to reach the AI service. Please check your connection.', {
        code: 'NETWORK_ERROR',
      });
    }

    if (!response.ok) {
      const payload = await parseJson(response, { signal });
      const apiError = payload && typeof payload === 'object' ? payload.error : null;
      const code = typeof apiError?.code === 'string' ? apiError.code : 'API_ERROR';
      const message =
        typeof apiError?.message === 'string' && apiError.message.trim()
          ? apiError.message
          : 'The request could not be completed. Please try again.';

      throw new ApiError(message, { code, status: response.status });
    }

    const contentType = String(response.headers?.get?.('content-type') ?? '');
    if (!contentType.toLowerCase().includes('text/event-stream')) {
      throw new ApiError('The server returned an invalid response.', {
        code: 'INVALID_RESPONSE',
        status: response.status,
      });
    }

    if (!response.body || typeof response.body.getReader !== 'function') {
      throw new ApiError('The server returned an invalid response.', {
        code: 'INVALID_RESPONSE',
        status: response.status,
      });
    }

    const reader = response.body.getReader();
    let rejectAbort;
    const abortPromise = new Promise((_resolve, reject) => {
      rejectAbort = reject;
    });
    abortPromise.catch(() => {});

    const onAbort = () => rejectAbort(abortedError());
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const parser = createNexoraSseParser((event) => {
      if (signal?.aborted) {
        return;
      }
      if (typeof onEvent === 'function') {
        onEvent(event);
      }
    });

    let completed = false;

    try {
      for (;;) {
        const { value, done } = await Promise.race([reader.read(), abortPromise]);
        if (done) {
          completed = true;
          break;
        }
        if (signal?.aborted) {
          throw abortedError();
        }
        // The transport supplies Uint8Array chunks only; never mix strings.
        parser.push(value);
      }
      return parser.end();
    } catch (error) {
      if (signal?.aborted || error?.code === 'REQUEST_ABORTED' || error?.name === 'AbortError') {
        throw abortedError();
      }
      if (error instanceof ApiError) {
        throw error;
      }
      if (error instanceof SseStreamError) {
        throw new ApiError(error.message, { code: error.code || 'INVALID_RESPONSE' });
      }
      // Reader failures and callback failures are never exposed verbatim.
      throw new ApiError('The server returned an invalid response.', {
        code: 'INVALID_RESPONSE',
        status: response.status,
      });
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (!completed) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cleanup errors.
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore release errors if the reader is already closed.
      }
    }
  },
};
