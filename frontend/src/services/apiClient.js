import { env } from '../config/env.js';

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

async function parseJson(response) {
  const text = await response.text();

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
      if (error?.name === 'AbortError') {
        throw new ApiError('The request was cancelled.', { code: 'REQUEST_ABORTED' });
      }

      throw new ApiError('Unable to reach the AI service. Please check your connection.', {
        code: 'NETWORK_ERROR',
      });
    }

    const payload = await parseJson(response);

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
};
