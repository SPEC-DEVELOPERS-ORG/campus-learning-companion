/**
 * Normalized application error used across the UI.
 * Keeps rendering logic independent of backend error envelope details.
 */
export class AppError extends Error {
  constructor(message, { code = 'UNKNOWN_ERROR', status = 0, details = null, cause = null } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.cause = cause;
  }
}

export function isAppError(value) {
  return value instanceof AppError;
}

/**
 * Normalize unknown errors (fetch failures, API envelopes, plain Errors) into AppError.
 *
 * Supports both documented envelope shapes seen in project docs:
 * - { success:false, message, error:{ code } }
 * - { success:false, error:{ code, message } }
 * The canonical shape must be confirmed with Fuad.S; this parser is tolerant.
 */
export function normalizeError(error, fallbackMessage = 'Something went wrong. Please try again.') {
  if (error instanceof AppError) return error;

  if (error instanceof TypeError) {
    // fetch() network failures surface as TypeError in browsers.
    return new AppError('Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
      status: 0,
      cause: error,
    });
  }

  if (error && typeof error === 'object') {
    const status = typeof error.status === 'number' ? error.status : 0;
    const payload = error.payload && typeof error.payload === 'object' ? error.payload : null;

    const code =
      (payload?.error && typeof payload.error === 'object' && payload.error.code) ||
      payload?.code ||
      error.code ||
      statusToCode(status);

    const message =
      (payload?.error && typeof payload.error === 'object' && payload.error.message) ||
      payload?.message ||
      error.message ||
      fallbackMessage;

    const details =
      (payload?.error && typeof payload.error === 'object' && payload.error.details) ||
      payload?.details ||
      null;

    return new AppError(String(message || fallbackMessage), {
      code: String(code || 'UNKNOWN_ERROR'),
      status,
      details,
      cause: error,
    });
  }

  if (error instanceof Error) {
    return new AppError(error.message || fallbackMessage, {
      code: 'UNKNOWN_ERROR',
      status: 0,
      cause: error,
    });
  }

  return new AppError(fallbackMessage, { code: 'UNKNOWN_ERROR', status: 0, cause: error });
}

function statusToCode(status) {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    case 500:
      return 'SERVER_ERROR';
    default:
      return status > 0 ? `HTTP_${status}` : 'UNKNOWN_ERROR';
  }
}

export function getErrorMessage(error, fallbackMessage) {
  return normalizeError(error, fallbackMessage).message;
}
