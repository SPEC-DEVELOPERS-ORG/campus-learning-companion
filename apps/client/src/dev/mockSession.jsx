/* eslint-disable react-refresh/only-export-components */
/**
 * Development-only mock session.
 *
 * Visiting any URL with `?demo=1` (in `vite dev` / test builds) signs you in as
 * a demonstration student so protected routes such as the Request Center can
 * be reviewed without a backend. Nothing here runs in a production build:
 * `isDevMockAuthEnabled` is a compile-time `false` for every `vite build`
 * (see `vite.config.js`) and the block is tree-shaken.
 *
 * The session is computed SYNCHRONOUSLY (`getDevMockAuth`) and passed to
 * AuthProvider as its initial state, so ProtectedRoute never sees an
 * unauthenticated first render.
 *
 * It does NOT touch the real auth service, tokens, or the backend. The session
 * lives only in AuthContext memory and disappears on refresh/logout.
 */

import { useEffect } from 'react';
import { AUTH_STATUS } from '../shared/auth/AuthContext.jsx';
import { DEMO_CURRENT_USER } from '../features/requests/data/mockRequests.js';
import { isDevMockAuthEnabled } from './mockAuthFlag.js';

export const MOCK_SESSION_QUERY_PARAM = 'demo';

/**
 * Shape matches what the UI reads from AuthContext (`id`, `fullName`,
 * `displayName`, `emailVerified`). The id matches the Request Center mock data
 * so ownership features (edit/closed guards) can be exercised.
 */
export const DEV_MOCK_USER = Object.freeze({
  id: DEMO_CURRENT_USER.id,
  fullName: DEMO_CURRENT_USER.fullName,
  displayName: DEMO_CURRENT_USER.fullName,
  email: 'demo.student@ju.edu.et',
  role: DEMO_CURRENT_USER.role,
  emailVerified: true,
});

/**
 * Initial AuthProvider state for a mock session, or `undefined` when the demo
 * param is absent (or outside development).
 */
export function getDevMockAuth() {
  if (!isDevMockAuthEnabled || typeof window === 'undefined') return undefined;

  const params = new URLSearchParams(window.location.search);
  if (!params.has(MOCK_SESSION_QUERY_PARAM)) return undefined;

  return { status: AUTH_STATUS.AUTHENTICATED, user: DEV_MOCK_USER, error: null };
}

/**
 * Removes `?demo=1` from the address bar once the session has been seeded.
 * Rendering only: it does not authenticate anyone.
 */
export function DevMockSession({ children }) {
  useEffect(() => {
    if (!isDevMockAuthEnabled) return;

    const params = new URLSearchParams(window.location.search);
    if (!params.has(MOCK_SESSION_QUERY_PARAM)) return;

    params.delete(MOCK_SESSION_QUERY_PARAM);
    const query = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, []);

  return children;
}
