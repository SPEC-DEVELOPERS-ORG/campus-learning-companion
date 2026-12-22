import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import './layout.css';

const navItems = [
  { to: '/', label: 'Home', end: true },
  { to: '/requests', label: 'Requests' },
  { to: '/profile', label: 'Profile' },
];

function MenuIcon({ open }) {
  return open ? (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  ) : (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

export function AppLayout() {
  const { isAuthenticated, user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const currentYear = new Date().getFullYear();

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="app-header">
        <div className="container app-header-inner">
          <NavLink to="/" className="brand" aria-label="NEXORA home" onClick={closeMenu}>
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            <span className="brand-wordmark">
              <span className="brand-name">NEXORA</span>
              <span className="brand-sub">Jimma University</span>
            </span>
          </NavLink>

          <nav
            id="primary-nav"
            className={`app-nav${menuOpen ? ' app-nav-open' : ''}`}
            aria-label="Primary"
          >
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={closeMenu}
                className={({ isActive }) => `nav-link${isActive ? ' nav-link-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}

            <div className="nav-mobile-actions">
              {isAuthenticated ? (
                <button
                  type="button"
                  className="button button-secondary button-small button-block"
                  onClick={() => {
                    closeMenu();
                    logout();
                  }}
                >
                  Log out
                </button>
              ) : (
                <>
                  <NavLink
                    to="/login"
                    className="button button-primary button-small button-block"
                    onClick={closeMenu}
                  >
                    Log in
                  </NavLink>
                  <NavLink
                    to="/register"
                    className="button button-secondary button-small button-block"
                    onClick={closeMenu}
                  >
                    Create account
                  </NavLink>
                </>
              )}
            </div>
          </nav>

          <div className="header-actions">
            {isAuthenticated ? (
              <>
                <span className="user-label" title={user?.email || ''}>
                  {user?.displayName || user?.name || 'Signed in'}
                </span>
                <button
                  type="button"
                  className="button button-secondary button-small header-auth-btn"
                  onClick={logout}
                >
                  Log out
                </button>
              </>
            ) : (
              <NavLink
                to="/login"
                className="button button-primary button-small header-auth-btn"
              >
                Log in
              </NavLink>
            )}

            <button
              type="button"
              className="menu-toggle"
              aria-expanded={menuOpen}
              aria-controls="primary-nav"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MenuIcon open={menuOpen} />
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="app-main" tabIndex={-1}>
        <div className="container page-container">
          <Outlet />
        </div>
      </main>

      <footer className="app-footer">
        <div className="container app-footer-inner">
          <div className="footer-brand-block">
            <NavLink to="/" className="brand footer-brand" aria-label="NEXORA home">
              <span className="brand-mark brand-mark-sm" aria-hidden="true">
                N
              </span>
              <span className="brand-name">NEXORA</span>
            </NavLink>
            <p className="footer-tagline">
              Built for Jimma University students to discover, request, and share academic
              resources.
            </p>
          </div>

          <nav className="footer-nav" aria-label="Footer">
            <NavLink to="/" end className="footer-link">
              Home
            </NavLink>
            <NavLink to="/requests" className="footer-link">
              Requests
            </NavLink>
            <NavLink to="/profile" className="footer-link">
              Profile
            </NavLink>
            {!isAuthenticated ? (
              <>
                <NavLink to="/login" className="footer-link">
                  Log in
                </NavLink>
                <NavLink to="/register" className="footer-link">
                  Create account
                </NavLink>
              </>
            ) : null}
          </nav>
        </div>

        <div className="container app-footer-bottom">
          <p className="footer-muted">© {currentYear} NEXORA · Jimma University</p>
          <p className="footer-muted">Student Learning Companion</p>
        </div>
      </footer>
    </div>
  );
}
