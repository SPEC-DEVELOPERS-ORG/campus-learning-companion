import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AuthLayout } from './AuthLayout.jsx';

function renderAt(pathname) {
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <Routes>
        <Route element={<AuthLayout />}>
          <Route path={pathname} element={<div>Route content for {pathname}</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('AuthLayout', () => {
  it.each(['/login', '/register'])(
    'omits the header brand link on full-screen route %s so it cannot be focused behind the overlay',
    (pathname) => {
      renderAt(pathname);

      expect(screen.queryByRole('link', { name: 'NEXORA home' })).not.toBeInTheDocument();
      expect(screen.queryByRole('banner')).not.toBeInTheDocument();
      expect(screen.getByText(`Route content for ${pathname}`)).toBeInTheDocument();
    },
  );

  it.each(['/forgot-password', '/verify-email', '/reset-password'])(
    'keeps the header brand link on %s',
    (pathname) => {
      renderAt(pathname);

      const brandLink = screen.getByRole('link', { name: 'NEXORA home' });
      expect(brandLink).toBeInTheDocument();
      expect(brandLink).toHaveAttribute('href', '/');
      expect(screen.getByText(`Route content for ${pathname}`)).toBeInTheDocument();
    },
  );
});
