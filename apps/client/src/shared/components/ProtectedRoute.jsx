import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { LoadingState } from './LoadingState.jsx';

export function ProtectedRoute({ requireVerified = true }) {
  const { isLoading, isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingState label="Checking your session…" fullPage />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  // Verification enforcement depends on backend contract. When the user object
  // explicitly indicates unverified status, route to verification notice.
  const isUnverified = user?.isVerified === false || user?.emailVerified === false;
  if (requireVerified && isUnverified) {
    return <Navigate to="/verify-email" replace />;
  }

  return <Outlet />;
}

export function PublicOnlyRoute() {
  const { isLoading, isAuthenticated } = useAuth();

  if (isLoading) {
    return <LoadingState label="Loading…" fullPage />;
  }

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
