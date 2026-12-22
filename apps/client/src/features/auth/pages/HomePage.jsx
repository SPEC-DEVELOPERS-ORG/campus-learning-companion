import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import './home.css';

// Inline SVG icons (the project has no icon library dependency).
function UniversityIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3L2 8l10 5 10-5-10-5z" />
      <path d="M6 10.5v5c0 1.66 2.69 3 6 3s6-1.34 6-3v-5" />
    </svg>
  );
}

function LibraryIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <line x1="8" y1="7" x2="16" y2="7" />
      <line x1="8" y1="11" x2="14" y2="11" />
    </svg>
  );
}

function RequestsIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="8" y1="9" x2="16" y2="9" />
      <line x1="8" y1="13" x2="13" y2="13" />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
    </svg>
  );
}

function LayersIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 12 12 17 22 12" />
      <polyline points="2 17 12 22 22 17" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function CompassIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

const SERVICES = [
  {
    id: 'library',
    label: 'Library',
    headline: 'Find the academic resources you need.',
    description: 'Browse notes, slides, books, and past exams.',
    status: 'Coming soon',
    available: false,
    tone: 'neutral',
    Icon: LibraryIcon,
  },
  {
    id: 'requests',
    label: 'Request Center',
    headline: "Don't let missing materials slow you down.",
    description: 'Request academic materials and connect with students who can help.',
    status: 'Available now',
    available: true,
    to: '/requests',
    actionLabel: 'Open Request Center',
    tone: 'active',
    Icon: RequestsIcon,
  },
  {
    id: 'ai',
    label: 'AI Assistant',
    headline: 'Learn smarter with AI.',
    description: 'Get academic assistance grounded in approved learning resources.',
    status: 'Coming soon',
    available: false,
    tone: 'neutral',
    Icon: SparkleIcon,
  },
];

const BENEFITS = [
  {
    title: 'Academic resources in one place',
    description: 'Keep notes, slides, books, and past exams organized around your courses.',
    Icon: LayersIcon,
  },
  {
    title: 'Student-to-student collaboration',
    description: 'Post requests for missing materials and upvote what classmates need most.',
    Icon: UsersIcon,
  },
  {
    title: 'Easier access to campus learning support',
    description: 'Built around Jimma University coursework so help stays focused and connected.',
    Icon: CompassIcon,
  },
];

export function HomePage() {
  const { isAuthenticated, user } = useAuth();

  return (
    <div className="home-page">
      {/* Hero section */}
      <section className="home-hero" aria-labelledby="home-hero-title">
        <div className="home-hero-decor" aria-hidden="true">
          <span className="home-hero-glow home-hero-glow-a" />
          <span className="home-hero-glow home-hero-glow-b" />
          <span className="home-hero-ring home-hero-ring-a" />
          <span className="home-hero-ring home-hero-ring-b" />
        </div>

        <div className="home-hero-grid">
          <div className="home-hero-content">
            <p className="home-hero-badge">
              <UniversityIcon />
              <span>Jimma University</span>
            </p>

            <h1 id="home-hero-title" className="home-hero-title">
              Your Campus. Connected.
            </h1>

            <p className="home-hero-lead">
              Discover academic resources, connect with your university community, and make campus
              learning easier with NEXORA.
            </p>

            <div className="home-hero-actions">
              <a href="#campus-services" className="home-btn home-btn-primary">
                <span>Explore Resources</span>
                <ArrowRightIcon />
              </a>
              <Link
                to={isAuthenticated ? '/requests' : '/register'}
                className="home-btn home-btn-secondary"
              >
                Get Started
              </Link>
            </div>
          </div>

          <aside className="home-hero-panel" aria-label="Platform module status">
            <p className="home-hero-panel-label">Campus modules</p>
            <ul className="home-module-list">
              {SERVICES.map(({ id, label, status, available, Icon }) => (
                <li key={id} className="home-module-item">
                  <span
                    className={`home-module-icon${available ? ' home-module-icon-active' : ''}`}
                    aria-hidden="true"
                  >
                    <Icon />
                  </span>
                  <span className="home-module-name">{label}</span>
                  <span
                    className={`home-module-pill${available ? ' home-module-pill-live' : ''}`}
                  >
                    {status}
                  </span>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </section>

      {/* Honest session / foundation status */}
      <div className="home-status">
        {isAuthenticated ? (
          <StatusBanner variant="success" title="Signed in">
            Welcome{user?.displayName ? `, ${user.displayName}` : ''}. Your account session is
            active.
          </StatusBanner>
        ) : (
          <StatusBanner variant="info" title="Foundation build">
            Authentication screens are being prepared. Sign-in and registration will be connected
            after the backend auth contract is confirmed.
          </StatusBanner>
        )}
      </div>

      {/* Campus services section */}
      <section
        id="campus-services"
        className="home-section"
        aria-labelledby="campus-services-title"
      >
        <div className="home-section-header">
          <p className="home-section-eyebrow">Campus services</p>
          <h2 id="campus-services-title" className="home-section-title">
            Tools built for your coursework
          </h2>
          <p className="home-section-lead">
            Explore what is available today and what is coming next to NEXORA.
          </p>
        </div>

        <div className="home-services-grid">
          {SERVICES.map(({ id, label, headline, description, status, available, to, actionLabel, Icon }) => (
            <article
              key={id}
              className={`home-service-card${available ? ' home-service-card-live' : ''}`}
            >
              <div className="home-service-top">
                <span
                  className={`home-service-icon${available ? ' home-service-icon-live' : ''}`}
                  aria-hidden="true"
                >
                  <Icon />
                </span>
                <span className={`home-badge${available ? ' home-badge-live' : ''}`}>
                  {status}
                </span>
              </div>

              <p className="home-service-kicker">{label}</p>
              <h3 className="home-service-title">{headline}</h3>
              <p className="home-service-description">{description}</p>

              <div className="home-service-footer">
                {available && to ? (
                  <Link to={to} className="home-service-link">
                    <span>{actionLabel}</span>
                    <ArrowRightIcon />
                  </Link>
                ) : (
                  <span className="home-service-muted">Available in a later module</span>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Why NEXORA section */}
      <section className="home-why" aria-labelledby="why-nexora-title">
        <div className="home-section-header">
          <p className="home-section-eyebrow">Why NEXORA</p>
          <h2 id="why-nexora-title" className="home-section-title">
            Designed around how students learn together
          </h2>
        </div>

        <div className="home-benefits-grid">
          {BENEFITS.map(({ title, description, Icon }) => (
            <div key={title} className="home-benefit-card">
              <span className="home-benefit-icon" aria-hidden="true">
                <Icon />
              </span>
              <h3 className="home-benefit-title">{title}</h3>
              <p className="home-benefit-text">{description}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
