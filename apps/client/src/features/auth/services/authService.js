/**
 * Auth service — the ONLY place that should know backend auth endpoint/field details.
 *
 * Uses the shared API client so error normalization and credentials handling stay
 * consistent across features.
 */

import { api, configureAuth } from '../../../shared/api/apiClient.js';
import { clearAccessToken, setAccessToken } from '../../../shared/auth/tokenStore.js';

export function configureAuthRefresh(handler) {
  configureAuth({ refresh: handler });
}

export async function refreshSession() {
  throw new Error('Auth contract not configured: refresh is pending backend confirmation.');
}

export async function getCurrentUser() {
  throw new Error('Auth contract not configured: current-user endpoint is pending confirmation.');
}

export async function login(_credentials) {
  throw new Error('Auth contract not configured: login is pending backend confirmation.');
}

export async function register(_payload) {
  throw new Error('Auth contract not configured: registration is pending backend confirmation.');
}

export async function logout() {
  clearAccessToken();
}

export async function requestPasswordReset({ email, universityId }) {
  const response = await api.post('/auth/forgot-password', { email, universityId });
  return response.data;
}

export async function resetPassword({ token, newPassword }) {
  const response = await api.post('/auth/reset-password', { token, newPassword });
  return response.data;
}

export async function verifyEmail({ token, password }) {
  const response = await api.post('/auth/verify-email', { token, password });
  return response.data;
}

export async function resendVerificationEmail({ email, universityId }) {
  const response = await api.post('/auth/resend-verification', { email, universityId });
  return response.data;
}

export function applyAccessToken(token) {
  setAccessToken(token);
  return token;
}

export const authApi = api;
