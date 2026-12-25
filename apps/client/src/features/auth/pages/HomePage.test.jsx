import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HomePage } from './HomePage.jsx';

const mockUseAuth = vi.fn();

vi.mock('../../../shared/auth/AuthContext.jsx', () => ({
  useAuth: () => mockUseAuth(),
}));

function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
}

describe('HomePage', () => {
  it('renders the hero, CTAs, campus services, and Why NEXORA for guests', () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });

    renderHome();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Your Campus. Connected.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Jimma University')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Discover academic resources, connect with your university community, and make campus learning easier with NEXORA.',
      ),
    ).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Explore Resources' })).toHaveAttribute(
      'href',
      '#campus-services',
    );
    expect(screen.getByRole('link', { name: 'Get Started' })).toHaveAttribute('href', '/register');
    expect(screen.getByText('Foundation build')).toBeInTheDocument();

    const services = screen.getByRole('region', { name: 'Tools built for your coursework' });
    expect(within(services).getByText('Find the academic resources you need.')).toBeInTheDocument();
    expect(
      within(services).getByText("Don't let missing materials slow you down."),
    ).toBeInTheDocument();
    expect(within(services).getByText('Learn smarter with AI.')).toBeInTheDocument();

    expect(within(services).getByRole('link', { name: 'Open Request Center' })).toHaveAttribute(
      'href',
      '/requests',
    );
    expect(within(services).getAllByText('Coming soon')).toHaveLength(2);
    expect(within(services).getAllByText('Available in a later module')).toHaveLength(2);

    expect(screen.getByText('Academic resources in one place')).toBeInTheDocument();
    expect(screen.getByText('Student-to-student collaboration')).toBeInTheDocument();
    expect(screen.getByText('Easier access to campus learning support')).toBeInTheDocument();
  });

  it('shows the active session banner and links Get Started to Request Center when signed in', () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { displayName: 'Amina T.' },
    });

    renderHome();

    expect(screen.getByText('Signed in')).toBeInTheDocument();
    expect(screen.getByText(/Welcome, Amina T\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get Started' })).toHaveAttribute('href', '/requests');
  });
});
