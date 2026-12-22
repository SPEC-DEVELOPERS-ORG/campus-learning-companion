import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import './pages.css';

export function HomePage() {
  const { isAuthenticated, user } = useAuth();

  return (
    <div className="page-stack">
      <section className="page-header">
        <p className="eyebrow">NEXORA</p>
        <h1 className="page-title">Student Resource Hub</h1>
        <p className="page-lead">
          A university platform for finding, sharing, and requesting academic resources.
        </p>
      </section>

      {isAuthenticated ? (
        <StatusBanner variant="success" title="Signed in">
          Welcome{user?.displayName ? `, ${user.displayName}` : ''}. Your account session is active.
        </StatusBanner>
      ) : (
        <StatusBanner variant="info" title="Foundation build">
          Authentication screens are being prepared. Sign-in and registration will be connected after
          the backend auth contract is confirmed.
        </StatusBanner>
      )}

      <section className="card-grid" aria-label="Main areas">
        <article className="info-card">
          <h2 className="info-card-title">Library</h2>
          <p className="info-card-text">
            Browse and share approved notes, slides, books, and past exams.
          </p>
          <p className="info-card-meta">Coming in a later module.</p>
        </article>
        <article className="info-card">
          <h2 className="info-card-title">Request Center</h2>
          <p className="info-card-text">Request missing materials and support requests from others.</p>
          <p className="info-card-meta">
            Available now — request missing materials and vote on what others need.
          </p>
        </article>
        <article className="info-card">
          <h2 className="info-card-title">AI Assistant</h2>
          <p className="info-card-text">Ask questions and get help grounded in approved resources.</p>
          <p className="info-card-meta">Coming in a later module.</p>
        </article>
      </section>

      {!isAuthenticated ? (
        <div className="page-actions">
          <Link to="/login" className="button button-primary">
            Go to login
          </Link>
          <Link to="/register" className="button button-secondary">
            Create account
          </Link>
        </div>
      ) : null}
    </div>
  );
}
