import { Link } from 'react-router-dom';
import { getWantedTypeLabel } from '../requestConstants.js';
import { formatDate } from '../utils/format.js';
import { StatusBadge } from './StatusBadge.jsx';

export function RequestCard({ request, courseLabel }) {
  return (
    <article className="request-card">
      <div className="request-card-top">
        <StatusBadge status={request.status} />
        <span className="request-type">{getWantedTypeLabel(request.wantedType)}</span>
      </div>

      <h3 className="request-card-title">
        <Link to={`/requests/${request.id}`}>{request.title}</Link>
      </h3>

      <p className="request-card-excerpt">{request.description}</p>

      <dl className="request-card-meta">
        <div>
          <dt>Course</dt>
          <dd>{courseLabel || 'Unknown course'}</dd>
        </div>
        <div>
          <dt>Requested</dt>
          <dd>
            <time dateTime={request.createdAt}>{formatDate(request.createdAt)}</time>
          </dd>
        </div>
      </dl>

      <div className="request-card-footer">
        <span className="request-votes" aria-label={`${request.voteCount} votes`}>
          ▲ {request.voteCount} {request.voteCount === 1 ? 'vote' : 'votes'}
        </span>
        <Link className="button button-secondary button-small" to={`/requests/${request.id}`}>
          View details
        </Link>
      </div>
    </article>
  );
}
