/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { configureAuthRefresh, getCurrentUser, logout as logoutService, refreshSession } from '../../features/auth/services/authService.js';
import { isDevMockAuthEnabled } from '../../dev/mockAuthFlag.js';
import { clearAccessToken, getAccessToken } from './tokenStore.js';

const AuthContext = createContext(null);

export const AUTH_STATUS = {
  LOADING: 'loading',
  ANONYMOUS: 'anonymous',
  AUTHENTICATED: 'authenticated',
};

const initialState = {
  status: AUTH_STATUS.LOADING,
  user: null,
  error: null,
};

export function AuthProvider({ children, initialAuth = initialState }) {
  const [state, setState] = useState(initialAuth);

  const clearSession = useCallback((status = AUTH_STATUS.ANONYMOUS) => {
    clearAccessToken();
    setState({ status, user: null, error: null });
  }, []);

  const bootstrap = useCallback(async () => {
    // The real bootstrap flow is: refresh (cookie) -> store access token -> fetch current user.
    // It is disabled until the backend contract is confirmed to avoid fake auth behavior.
    setState((prev) => ({ ...prev, status: AUTH_STATUS.LOADING, error: null }));

    try {
      const accessToken = await refreshSession();
      if (!accessToken && !getAccessToken()) {
        clearSession(AUTH_STATUS.ANONYMOUS);
        return;
      }

      const user = await getCurrentUser();
      setState({ status: AUTH_STATUS.AUTHENTICATED, user, error: null });
    } catch (error) {
      // No confirmed contract / no active session / failed refresh -> remain anonymous.
      clearSession(AUTH_STATUS.ANONYMOUS);
      if (import.meta.env.DEV) {
        // Keep console quiet in production; this is only useful during integration.
        console.info('[auth] bootstrap ended without an active session');
      }
      void error;
    }
  }, [clearSession]);

  useEffect(() => {
    configureAuthRefresh(refreshSession);
    // Development-only mock sessions (see dev/mockSession.jsx) are seeded before
    // the first render and must survive this reset. `isDevMockAuthEnabled` is
    // statically false in every production build, so this branch is tree-shaken
    // there and production behavior is unchanged.
    if (isDevMockAuthEnabled && initialAuth?.status === AUTH_STATUS.AUTHENTICATED) {
      return;
    }
    // Avoid calling an unconfigured contract on startup. Bootstrap becomes active
    // once auth service methods are implemented with confirmed endpoints.
    setState({ status: AUTH_STATUS.ANONYMOUS, user: null, error: null });
  }, [initialAuth]);

  const logout = useCallback(async () => {
    try {
      await logoutService();
    } finally {
      clearSession(AUTH_STATUS.ANONYMOUS);
    }
  }, [clearSession]);

  const value = useMemo(
    () => ({
      ...state,
      isLoading: state.status === AUTH_STATUS.LOADING,
      isAuthenticated: state.status === AUTH_STATUS.AUTHENTICATED,
      isAnonymous: state.status === AUTH_STATUS.ANONYMOUS,
      hasRole: (role) => Boolean(state.user?.role) && state.user.role === role,
      refreshSession: bootstrap,
      clearSession,
      logout,
      // Exposed for future Phase 3 integration after contract confirmation.
      setAuthenticatedUser: (user) =>
        setState({ status: AUTH_STATUS.AUTHENTICATED, user, error: null }),
    }),
    [state, bootstrap, clearSession, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
