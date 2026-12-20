import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext.jsx';

function SessionProbe() {
  const { isAuthenticated, user } = useAuth();
  return <p>{isAuthenticated ? `authenticated:${user.id}` : 'anonymous'}</p>;
}

describe('AuthProvider initial state', () => {
  it('preserves a dev-provided authenticated initialAuth', async () => {
    render(
      <AuthProvider initialAuth={{ status: 'authenticated', user: { id: 'user_demo' }, error: null }}>
        <SessionProbe />
      </AuthProvider>,
    );

    expect(await screen.findByText('authenticated:user_demo')).toBeInTheDocument();
  });

  it('still resets to anonymous without a provided session', async () => {
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    expect(await screen.findByText('anonymous')).toBeInTheDocument();
  });
});
