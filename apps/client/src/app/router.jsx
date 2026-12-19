import { createElement } from 'react';
import { Navigate } from 'react-router-dom';
import { AppLayout } from '../shared/components/AppLayout.jsx';
import { AuthLayout } from '../shared/components/AuthLayout.jsx';
import { ProtectedRoute, PublicOnlyRoute } from '../shared/components/ProtectedRoute.jsx';
import { LoginPage } from '../features/auth/pages/LoginPage.jsx';
import { RegisterPage } from '../features/auth/pages/RegisterPage.jsx';
import { VerifyEmailPage } from '../features/auth/pages/VerifyEmailPage.jsx';
import { ForgotPasswordPage } from '../features/auth/pages/ForgotPasswordPage.jsx';
import { ResetPasswordPage } from '../features/auth/pages/ResetPasswordPage.jsx';
import { HomePage } from '../features/auth/pages/HomePage.jsx';
import { ProfilePage } from '../features/profile/pages/ProfilePage.jsx';
import { NotFoundPage } from '../features/auth/pages/NotFoundPage.jsx';

export const appRoutes = [
  {
    element: createElement(AppLayout),
    children: [
      { path: '/', element: createElement(HomePage) },
      { path: '/profile/:id', element: createElement(ProfilePage) },
      {
        element: createElement(ProtectedRoute),
        children: [{ path: '/profile', element: createElement(ProfilePage) }],
      },
      { path: '/home', element: createElement(Navigate, { to: '/', replace: true }) },
    ],
  },
  {
    element: createElement(AuthLayout),
    children: [
      {
        element: createElement(PublicOnlyRoute),
        children: [
          { path: '/login', element: createElement(LoginPage) },
          { path: '/register', element: createElement(RegisterPage) },
          { path: '/forgot-password', element: createElement(ForgotPasswordPage) },
        ],
      },
      // Verification/reset are reachable regardless of auth state.
      { path: '/verify-email', element: createElement(VerifyEmailPage) },
      { path: '/reset-password', element: createElement(ResetPasswordPage) },
    ],
  },
  { path: '*', element: createElement(NotFoundPage) },
];
