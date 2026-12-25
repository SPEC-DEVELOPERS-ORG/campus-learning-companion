import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppLayout } from './AppLayout.jsx';
import layoutCss from './layout.css?raw';

const mockUseAuth = vi.fn();

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => mockUseAuth(),
}));

function renderLayout(initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="*" element={<div>Page body</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppLayout branding and navigation', () => {
  it('renders the NEXORA geometric brand mark in header and footer without duplicate SVG IDs', () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null, logout: vi.fn() });

    const { container } = renderLayout('/');

    const header = screen.getByRole('banner');
    const brandLink = within(header).getByRole('link', { name: 'NEXORA home' });
    expect(brandLink).toHaveAttribute('href', '/');
    expect(within(brandLink).getByText('NEXORA')).toBeInTheDocument();
    expect(within(brandLink).getByText('Jimma University')).toBeInTheDocument();
    expect(brandLink.querySelector('svg.brand-emblem')).not.toBeNull();

    const footer = screen.getByRole('contentinfo');
    const footerBrand = within(footer).getByRole('link', { name: 'NEXORA home' });
    expect(footerBrand.querySelector('svg.brand-emblem')).not.toBeNull();

    const ids = Array.from(container.querySelectorAll('svg [id]')).map((el) => el.id);
    expect(ids).toHaveLength(new Set(ids).size);
  });

  it('keeps mobile menu toggle before the primary nav in DOM order and toggles aria-expanded', async () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null, logout: vi.fn() });
    const user = userEvent.setup();

    renderLayout('/');

    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    const nav = document.getElementById('primary-nav');
    expect(nav).not.toBeNull();
    expect(toggle.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(nav).toHaveClass('app-nav-open');
  });

  it('renders active navigation links and guest/authenticated actions', async () => {
    const logout = vi.fn();
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { displayName: 'Amina T.', email: 'amina@ju.edu.et' },
      logout,
    });
    const user = userEvent.setup();

    renderLayout('/requests');

    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getByRole('link', { name: 'Requests' })).toHaveClass('nav-link-active');
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveClass('nav-link-active');

    const header = screen.getByRole('banner');
    expect(within(header).getByText('Amina T.')).toBeInTheDocument();
  });

  it('uses a responsive ~80% centered header container and right-aligned desktop nav', () => {
    expect(layoutCss).toMatch(/\.container\.app-header-inner\s*\{\s*width:\s*min\(80%,\s*1440px\);/);
    expect(layoutCss).toMatch(/\.app-nav\s*\{[\s\S]*margin-left:\s*auto;/);
    expect(layoutCss).toMatch(/\.header-actions\s*\{[\s\S]*margin-left:\s*0;/);
  });
});
