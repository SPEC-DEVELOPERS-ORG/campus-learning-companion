import crypto from 'crypto';
import { env } from '../../config/env.js';
import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  setCsrfCookie,
} from '../../modules/auth/auth.cookies.js';

function csrfSecret() {
  return env.csrfSecret || env.jwtAccessSecret;
}

function signNonce(nonce) {
  return crypto
    .createHmac('sha256', csrfSecret())
    .update(nonce)
    .digest('hex');
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function generateCsrfToken() {
  const nonce = crypto.randomBytes(16).toString('hex');
  return `${nonce}.${signNonce(nonce)}`;
}

export function isValidCsrfToken(token) {
  if (typeof token !== 'string') {
    return false;
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return false;
  }

  return safeEqual(parts[1], signNonce(parts[0]));
}

export function ensureCsrfToken(req, res, { rotate = false } = {}) {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  const token = !rotate && isValidCsrfToken(existing)
    ? existing
    : generateCsrfToken();

  setCsrfCookie(res, token);
  req.csrfToken = token;
  return token;
}

function allowedOrigins() {
  return [env.clientUrl, env.dashboardUrl].filter(Boolean);
}

function requestOrigin(req) {
  const origin = req.get('origin');
  if (origin) {
    return origin;
  }

  const referer = req.get('referer');
  if (!referer) {
    return null;
  }

  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function validateOrigin(req) {
  const origin = requestOrigin(req);

  if (!origin) {
    if (env.nodeEnv === 'test') {
      return;
    }
    throw new AppError(
      'Origin or Referer header is required',
      HTTP_STATUS.FORBIDDEN,
      'CSRF_ORIGIN_REQUIRED'
    );
  }

  if (!allowedOrigins().includes(origin)) {
    throw new AppError(
      'Request origin is not allowed',
      HTTP_STATUS.FORBIDDEN,
      'CSRF_ORIGIN_INVALID'
    );
  }
}

export function csrfProtection(req, res, next) {
  try {
    validateOrigin(req);

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.get(CSRF_HEADER_NAME);

    if (!cookieToken || !headerToken) {
      throw new AppError(
        'CSRF token is required',
        HTTP_STATUS.FORBIDDEN,
        'CSRF_TOKEN_MISSING'
      );
    }

    if (!safeEqual(cookieToken, headerToken) || !isValidCsrfToken(cookieToken)) {
      throw new AppError(
        'CSRF token is invalid',
        HTTP_STATUS.FORBIDDEN,
        'CSRF_TOKEN_INVALID'
      );
    }

    return next();
  } catch (error) {
    return next(error);
  }
}
