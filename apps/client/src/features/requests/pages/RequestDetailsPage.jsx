import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { EmptyState } from '../../../shared/components/EmptyState.jsx';
import { ErrorState } from '../../../shared/components/ErrorState.jsx';
import { LoadingState } from '../../../shared/components/LoadingState.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { getErrorMessage } from '../../../shared/utils/errors.js';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { VoteButton } from '../components/VoteButton.jsx';
import { getStatusLabel, getWantedTypeLabel } from '../requestConstants.js';
import { requestService, resolveCurrentUser } from '../services/requestService.js';
import { formatDate } from '../utils/format.js';
import './requests.css';

export function RequestDetailsPage({ service = requestService }) {
  const { id } = useParams();
  const { user } = useAuth();
  const currentUser = resolveCurrentUser(user);
  const viewerId = currentUser?.id || null;

  const [request, setRequest] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [votePending, setVotePending] = useState(false);
  const [voteError, setVoteError] = useState('');

  useEffect(() => {
    let active = true;
    service
      .listCourses()
      .then(({ data }) => {
        if (active) setCourses(data);
      })
      .catch(() => {
        // Course label falls back to "Unknown course".
      });
    return () => {
      active = false;
    };
  }, [service]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    service
      .getRequest(id, { viewerId })
      .then((data) => {
        if (active) setRequest(data);
      })
      .catch((err) => {
        if (active) setError(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [service, id, viewerId, reloadKey]);

  const courseLabel = useMemo(() => {
    const course = courses.find((item) => item.id === request?.courseId);
    return course ? `${course.code} · ${course.title}` : 'Unknown course';
  }, [courses, request?.courseId]);

  const handleVote = async () => {
    if (!currentUser) {
      setVoteError('Sign in to vote on requests.');
      return;
    }
    if (!request) return;

    setVotePending(true);
    setVoteError('');
    try {
      const updated = request.hasVoted
        ? await service.unvote(request.id, currentUser)
        : await service.vote(request.id, currentUser);
      setRequest(updated);
    } catch (err) {
      setVoteError(getErrorMessage(err, 'Could not update your vote.'));
    } finally {
      setVotePending(false);
    }
  };

  if (loading) {
    return (
      <div className="request-page">
        <LoadingState label="Loading request…" />
      </div>
    );
  }

  if (error) {
    if (error.code === 'NOT_FOUND') {
      return (
        <div className="request-page">
          <EmptyState
            title="Request not found"
            message="This request may have been removed, or the link is incorrect."
            action={
              <Link to="/requests" className="button button-secondary">
                Back to requests
              </Link>
            }
          />
        </div>
      );
    }

    return (
      <div className="request-page">
        <ErrorState
          title="Could not load request"
          message={getErrorMessage(error, 'Could not load this request. Please try again.')}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
      </div>
    );
  }

  if (!request) return null;

  const isOwner = Boolean(currentUser && request.requester.id === currentUser.id);
  const canEdit = isOwner && request.status === 'open';

  return (
    <div className="request-page">
      <nav className="request-breadcrumb" aria-label="Breadcrumb">
        <Link to="/requests">← All requests</Link>
      </nav>

      <div className="request-detail">
        <article className="detail-card">
          <header className="detail-header">
            <div className="request-card-top">
              <StatusBadge status={request.status} />
              <span className="request-type">{getWantedTypeLabel(request.wantedType)}</span>
            </div>
            <h1 className="detail-title">{request.title}</h1>
            <p className="detail-meta">
              Requested by <strong>{request.requester.fullName}</strong> on{' '}
              <time dateTime={request.createdAt}>{formatDate(request.createdAt)}</time>
            </p>
          </header>

          <p className="detail-description">{request.description}</p>

          <dl className="detail-facts">
            <div className="detail-fact">
              <dt>Course</dt>
              <dd>{courseLabel}</dd>
            </div>
            <div className="detail-fact">
              <dt>Wanted resource type</dt>
              <dd>{getWantedTypeLabel(request.wantedType)}</dd>
            </div>
            <div className="detail-fact">
              <dt>Status</dt>
              <dd>{getStatusLabel(request.status)}</dd>
            </div>
            <div className="detail-fact">
              <dt>Last updated</dt>
              <dd>
                <time dateTime={request.updatedAt}>{formatDate(request.updatedAt)}</time>
              </dd>
            </div>
          </dl>

          {request.fulfilledResourceId ? (
            <section className="fulfilled-resource" aria-label="Fulfilled resource">
              <p className="banner-title">Fulfilled resource</p>
              <p className="fulfilled-resource-id">{request.fulfilledResourceId}</p>
              <p className="form-note">
                Library resource details are not available in this phase.
              </p>
            </section>
          ) : null}
        </article>

        <aside className="detail-sidebar">
          <section className="detail-card" aria-label="Vote">
            <h2 className="section-title">Support this request</h2>
            <p className="form-note">Vote if you need this resource too.</p>
            <div className="vote-panel">
              <VoteButton
                count={request.voteCount}
                hasVoted={request.hasVoted}
                onVote={handleVote}
                onUnvote={handleVote}
                pending={votePending}
              />
            </div>
            {voteError ? <p className="field-error" role="alert">{voteError}</p> : null}
          </section>

          {canEdit ? (
            <section className="detail-card" aria-label="Owner actions">
              <h2 className="section-title">Owner actions</h2>
              <p className="form-note">
                You can edit the title and description while this request is open.
              </p>
              <Link to={`/requests/${request.id}/edit`} className="button button-secondary">
                Edit request
              </Link>
            </section>
          ) : null}

          {isOwner && !canEdit ? (
            <StatusBanner
              variant="info"
              title="Editing unavailable"
              message="Requests can only be edited by their owner while they are open."
            />
          ) : null}
        </aside>
      </div>
    </div>
  );
}
