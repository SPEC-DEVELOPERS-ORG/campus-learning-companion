import { Link, Outlet, useLocation } from 'react-router-dom';
import './layout.css';

const FULLSCREEN_AUTH_PATHS = new Set(['/login', '/register']);

export function AuthLayout() {
  const { pathname } = useLocation();
  const hideChrome = FULLSCREEN_AUTH_PATHS.has(pathname);

  return (
    <div className="auth-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <div className="container auth-shell-inner">
        {hideChrome ? null : (
          <header className="auth-header">
            <Link to="/" className="brand" aria-label="NEXORA home">
              <span className="brand-mark" aria-hidden="true">
                N
              </span>
              <span className="brand-name">NEXORA</span>
            </Link>
            <p className="auth-tagline">Student Resource Hub</p>
          </header>
        )}

        <main id="main-content" className="auth-main" tabIndex={-1}>
          <Outlet />
        </main>

        <footer className="auth-footer">
          <p>For Software Engineering students at Jimma University.</p>
        </footer>
      </div>
    </div>
  );
}
