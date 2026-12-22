import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import './layout.css';

const navItems = [
  { to: '/', label: 'Home', end: true },
  { to: '/requests', label: 'Requests' },
  { to: '/profile', label: 'Profile' },
];

export function AppLayout() {
  const { isAuthenticated, user, logout } = useAuth();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="app-header">
        <div className="container app-header-inner">
          <NavLink to="/" className="brand" aria-label="NEXORA home">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            <span className="brand-name">NEXORA</span>
          </NavLink>

          <nav className="app-nav" aria-label="Primary">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link${isActive ? ' nav-link-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="header-actions">
            {isAuthenticated ? (
              <>
                <span className="user-label" title={user?.email || ''}>
                  {user?.displayName || user?.name || 'Signed in'}
                </span>
                <button type="button" className="button button-secondary button-small" onClick={logout}>
                  Log out
                </button>
              </>
            ) : (
              <NavLink to="/login" className="button button-primary button-small">
                Log in
              </NavLink>
            )}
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
          <p>NEXORA Student Resource Hub</p>
          <p className="footer-muted">Built for Jimma University students.</p>
        </div>
      </footer>
    </div>
  );
}
