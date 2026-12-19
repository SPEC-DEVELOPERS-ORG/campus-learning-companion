import { API_BASE_URL, API_V1_PATH } from '../utils/config.js';
import { AppError, isAppError, normalizeError } from '../utils/errors.js';
import { clearAccessToken, getAccessToken, setAccessToken } from '../auth/tokenStore.js';

/**
 * Low-level API client for /api/v1.
 *
 * Responsibilities:
 * - build URLs
 * - attach Authorization header from in-memory token store
 * - include credentials for cookie-based auth flows (backend contract TBD)
 * - parse JSON / empty responses
 * - normalize errors
 * - single-flight refresh-and-retry on 401 when a refresh handler is configured
 *
 * IMPORTANT: refresh endpoint/payload/response are NOT assumed here. Configure
 * the refresh handler via `configureAuth()` once Fuad.S confirms the contract.
 */

let refreshAccessToken = null;
let refreshInFlight = null;

export function configureAuth({ refresh } = {}) {
  refreshAccessToken = typeof refresh === 'function' ? refresh : null;
}

export function resetAuthConfig() {
  refreshAccessToken = null;
  refreshInFlight = null;
}

export async function apiRequest(path, options = {}) {
  return requestWithAuth(path, options, { hasRetried: false });
}

async function requestWithAuth(path, options, { hasRetried }) {
  const response = await rawRequest(path, options);

  if (response.ok) {
    return parseResponseBody(response);
  }

  const payload = await safeParsePayload(response);
  const error = normalizeError({ status: response.status, payload });

  const shouldAttemptRefresh =
    response.status === 401 &&
    !hasRetried &&
    !options.skipAuthRefresh &&
    typeof refreshAccessToken === 'function';

  if (shouldAttemptRefresh) {
    const refreshed = await attemptRefresh();
    if (refreshed) {
      return requestWithAuth(path, options, { hasRetried: true });
    }
  }

  throw error;
}

async function rawRequest(path, options) {
  const url = buildUrl(path);
  const headers = new Headers(options.headers || {});

  const hasBody = options.body !== undefined && options.body !== null;
  const isJsonBody = hasBody && isJsonCompatible(options.body);

  // FormData and URLSearchParams carry their own Content-Type (the browser sets
  // the multipart boundary; URLSearchParams uses x-www-form-urlencoded).
  // The same predicate decides the default Content-Type and JSON.stringify.
  if (isJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const token = getAccessToken();
  if (token && !options.skipAuthHeader) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  // Serialize OUTSIDE the fetch error handler: a serialization failure (e.g. a
  // circular object) is a caller error and must not look like a network error.
  const body = serializeBody(options.body, isJsonBody);

  // `credentials: 'include'` is set so cookie-based refresh/logout can work when
  // the backend contract is finalized. SameSite/domain/CSRF are backend decisions.
  try {
    return await fetch(url, {
      ...options,
      headers,
      credentials: options.credentials ?? 'include',
      body,
    });
  } catch (error) {
    // Preserve AppError instances and abort/cancellation errors so callers can
    // tell cancellation from connectivity failure.
    if (isAppError(error) || isAbortError(error)) throw error;
    // fetch() rejects (usually with TypeError) on network failure. Normalize at
    // the API entry point so callers always get an AppError.
    throw new AppError('Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
      status: 0,
      cause: error,
    });
  }
}

/**
 * Only plain objects and arrays are treated as JSON bodies. Class instances
 * (Date, Blob, custom models, …) are passed through untouched.
 */
function isJsonCompatible(body) {
  if (Array.isArray(body)) return true;
  if (body === null || typeof body !== 'object') return false;
  const prototype = Object.getPrototypeOf(body);
  return prototype === Object.prototype || prototype === null;
}

function isAbortError(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
}

async function attemptRefresh() {
  if (!refreshAccessToken) return false;

  if (!refreshInFlight) {
    refreshInFlight = Promise.resolve()
      .then(() => refreshAccessToken())
      .then((result) => {
        // Contract TBD: refresh handler should return the new access token string (or null).
        // We only store it when explicitly returned; we do not guess response shapes.
        if (typeof result === 'string' && result.length > 0) {
          setAccessToken(result);
          return true;
        }

        // No token was produced. Treat as not refreshed so callers do not retry in a loop.
        clearAccessToken();
        return false;
      })
      .catch(() => {
        clearAccessToken();
        return false;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }

  return refreshInFlight;
}

export function buildUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const basePath = normalizedPath.startsWith('/api/') ? '' : API_V1_PATH;
  return `${API_BASE_URL}${basePath}${normalizedPath}`;
}

function serializeBody(body, isJsonBody = false) {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return body;
  if (isJsonBody) return JSON.stringify(body);
  return body;
}

async function parseResponseBody(response) {
  if (response.status === 204) return null;

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return response.json();
  }

  const text = await response.text();
  return text.length > 0 ? text : null;
}

async function safeParsePayload(response) {
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return await response.json();
    }
    const text = await response.text();
    return text ? { message: text } : null;
  } catch {
    return null;
  }
}

export const api = {
  get: (path, options) => apiRequest(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiRequest(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => apiRequest(path, { ...options, method: 'PATCH', body }),
  put: (path, body, options) => apiRequest(path, { ...options, method: 'PUT', body }),
  delete: (path, options) => apiRequest(path, { ...options, method: 'DELETE' }),
};
