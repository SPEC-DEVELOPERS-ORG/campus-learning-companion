import { env } from '../../config/env.js';

export const REFRESH_COOKIE_NAME = 'refreshToken';
export const CSRF_COOKIE_NAME = 'csrfToken';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const AUTH_COOKIE_PATH = '/api/v1/auth';

function cookieBaseOptions(nodeEnv = env.nodeEnv) {
  return {
    secure: nodeEnv === 'production',
    sameSite: nodeEnv === 'production' ? 'none' : 'lax',
    path: AUTH_COOKIE_PATH,
  };
}

export function getRefreshCookieOptions(expiresAt, nodeEnv = env.nodeEnv) {
  const options = {
    ...cookieBaseOptions(nodeEnv),
    httpOnly: true,
  };

  if (expiresAt) {
    const maxAge = new Date(expiresAt).getTime() - Date.now();
    if (Number.isFinite(maxAge) && maxAge > 0) {
      options.maxAge = maxAge;
    }
  }

  return options;
}

export function getCsrfCookieOptions(nodeEnv = env.nodeEnv) {
  return {
    ...cookieBaseOptions(nodeEnv),
    httpOnly: false,
  };
}

export function setRefreshCookie(res, token, expiresAt) {
  res.cookie(REFRESH_COOKIE_NAME, token, getRefreshCookieOptions(expiresAt));
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    ...cookieBaseOptions(),
    httpOnly: true,
  });
}

export function setCsrfCookie(res, token) {
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
}

export function clearCsrfCookie(res) {
  res.clearCookie(CSRF_COOKIE_NAME, getCsrfCookieOptions());
}
