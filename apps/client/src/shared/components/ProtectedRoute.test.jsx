import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.jsx';
import { ProtectedRoute } from './ProtectedRoute.jsx';

function renderApp(initialAuth) {
  render(
    <MemoryRouter initialEntries={['/requests']}>
      <AuthProvider initialAuth={initialAuth}>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/requests" element={<div>Request center</div>} />
          </Route>
          <Route path="/login" element={<div>Login page</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute with a dev mock session', () => {
  it('renders protected content when initialAuth is authenticated', async () => {
    renderApp({
      status: 'authenticated',
      user: { id: 'user_demo', emailVerified: true },
      error: null,
    });

    expect(await screen.findByText('Request center')).toBeInTheDocument();
    expect(screen.queryByText('Login page')).not.toBeInTheDocument();
  });

  it('redirects to login when there is no session', async () => {
    renderApp(undefined);

    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });
});
