import { Link } from 'react-router-dom';
import { formatDate } from '../utils/format.js';
import { StatusBadge } from './StatusBadge.jsx';

/**
 * "Before you post" suggestions from GET /requests/similar.
 * Purely presentational; the page owns when/how to fetch.
 */
export function SimilarRequests({ items, loading, error, courseLabelFor }) {
  if (!loading && !error && items.length === 0) return null;

  return (
    <section className="similar-panel" aria-live="polite" aria-label="Similar requests">
      <h2 className="section-title">Similar requests</h2>

      {loading ? <p className="form-note">Checking for similar requests…</p> : null}

      {error ? <p className="field-error" role="alert">{error}</p> : null}

      {!loading && items.length > 0 ? (
        <>
          <p className="form-note">
            Someone may already be asking for this. Vote on an existing request instead of creating a
            duplicate.
          </p>
          <ul className="similar-list">
            {items.map((item) => (
              <li key={item.id}>
                <article className="similar-item">
                  <Link className="similar-item-title" to={`/requests/${item.id}`}>
                    {item.title}
                  </Link>
                  <p className="similar-item-meta">
                    <StatusBadge status={item.status} /> {courseLabelFor(item.courseId)} ·{' '}
                    {item.voteCount} {item.voteCount === 1 ? 'vote' : 'votes'} ·{' '}
                    {formatDate(item.createdAt)}
                  </p>
                </article>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
