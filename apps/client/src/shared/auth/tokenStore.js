/**
 * In-memory access-token store.
 *
 * Security: access tokens are kept in memory only (never localStorage/sessionStorage).
 * The refresh token is expected to be managed by the backend as an HttpOnly cookie
 * (contract to be confirmed with Fuad.S). This module does not handle refresh tokens.
 */

let accessToken = null;

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token) {
  accessToken = typeof token === 'string' && token.length > 0 ? token : null;
}

export function clearAccessToken() {
  accessToken = null;
}

export function hasAccessToken() {
  return accessToken !== null;
}
