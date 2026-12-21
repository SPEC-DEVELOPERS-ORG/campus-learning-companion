/**
 * Auth service — the ONLY place that should know backend auth endpoint/field details.
 *
 * IMPORTANT: endpoint paths, payload shapes, and response shapes for auth are
 * not finalized in the approved contract. These functions are intentionally
 * conservative placeholders. Do not wire fake login/register flows in the UI
 * until Fuad.S confirms the backend contract.
 */

import { api, configureAuth } from '../../../shared/api/apiClient.js';
import { clearAccessToken, setAccessToken } from '../../../shared/auth/tokenStore.js';

/**
 * Configure the API client's refresh behavior.
 * Call once during app startup. The handler must be replaced with the real
 * contract-confirmed implementation.
 */
export function configureAuthRefresh(handler) {
  configureAuth({ refresh: handler });
}

/**
 * Contract TBD (Fuad.S): endpoint and response shape.
 * Expected responsibility: call refresh endpoint using HttpOnly cookie and
 * return the new access token string (or null).
 */
export async function refreshSession() {
  // Intentionally not implemented: backend contract not confirmed.
  // Returning null means "no active session".
  return null;
}

/**
 * Contract TBD. Should return the authenticated user/profile.
 * Endpoint may be /users/me or /auth/me depending on final contract.
 */
export async function getCurrentUser() {
  throw new Error('Auth contract not configured: current-user endpoint is pending confirmation.');
}

/**
 * Contract TBD.
 */
export async function login(_credentials) {
  throw new Error('Auth contract not configured: login is pending backend confirmation.');
}

/**
 * Contract TBD.
 */
export async function register(_payload) {
  throw new Error('Auth contract not configured: registration is pending backend confirmation.');
}

/**
 * Contract TBD.
 */
export async function logout() {
  // Best-effort local cleanup; server-side logout endpoint is contract-dependent.
  clearAccessToken();
}

/**
 * Contract TBD.
 */
export async function requestPasswordReset(_payload) {
  throw new Error('Auth contract not configured: password reset request is pending confirmation.');
}

/**
 * Contract TBD.
 */
export async function resetPassword(_payload) {
  throw new Error('Auth contract not configured: password reset is pending confirmation.');
}

/**
 * Contract TBD.
 */
export async function verifyEmail(_payload) {
  throw new Error('Auth contract not configured: email verification is pending confirmation.');
}

/**
 * Helper for future integration: store an access token returned by a confirmed
 * auth endpoint.
 */
export function applyAccessToken(token) {
  setAccessToken(token);
  return token;
}

/**
 * Placeholder export to keep service module as the integration point.
 * Real implementations will use `api` once contracts are confirmed.
 */
export const authApi = api;
