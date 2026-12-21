import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="container page-container">
      <div className="state state-card">
        <p className="eyebrow">404</p>
        <h1 className="state-title">Page not found</h1>
        <p className="state-message">The page you asked for doesn&apos;t exist or may have moved.</p>
        <div className="state-action">
          <Link to="/" className="button button-primary">
            Go to home
          </Link>
        </div>
      </div>
    </div>
  );
}
