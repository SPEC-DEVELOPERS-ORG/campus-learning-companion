import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { EmptyState } from '../../../shared/components/EmptyState.jsx';
import { ErrorState } from '../../../shared/components/ErrorState.jsx';
import { LoadingState } from '../../../shared/components/LoadingState.jsx';
import { getErrorMessage } from '../../../shared/utils/errors.js';
import { RequestCard } from '../components/RequestCard.jsx';
import { RequestFilters } from '../components/RequestFilters.jsx';
import { Pagination } from '../components/Pagination.jsx';
import { requestService, resolveCurrentUser } from '../services/requestService.js';
import './requests.css';

export function RequestsListPage({ service = requestService }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const currentUser = resolveCurrentUser(user);
  const viewerId = currentUser?.id || null;

  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const search = searchParams.get('search') || '';
  const courseId = searchParams.get('courseId') || '';
  const status = searchParams.get('status') || '';

  const [result, setResult] = useState({ data: [], meta: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [courses, setCourses] = useState([]);
  const [filterResetKey, setFilterResetKey] = useState(0);

  useEffect(() => {
    let active = true;
    service
      .listCourses()
      .then(({ data }) => {
        if (active) setCourses(data);
      })
      .catch(() => {
        // The course filter is optional; failing to load it must not block the page.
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
      .listRequests({ page, search, courseId, status, viewerId })
      .then((response) => {
        if (active) setResult(response);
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
  }, [service, page, search, courseId, status, viewerId, reloadKey]);

  const courseById = useMemo(
    () => Object.fromEntries(courses.map((course) => [course.id, course])),
    [courses],
  );

  const updateParams = (changes) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(changes).forEach(([key, value]) => {
      if (value === '' || value === null || value === undefined) {
        next.delete(key);
      } else {
        next.set(key, String(value));
      }
    });
    setSearchParams(next);
  };

  const hasActiveFilters = Boolean(search || courseId || status);
  // Also resets the local search draft in RequestFilters when invoked from the
  // empty-state button (where the applied `search` prop may already be empty).
  const clearFilters = () => {
    setFilterResetKey((key) => key + 1);
    setSearchParams(new URLSearchParams());
  };

  return (
    <div className="request-page">
      <header className="request-page-header">
        <div className="request-page-heading">
          <p className="request-eyebrow">Request Center</p>
          <h1 className="request-page-title">Resource requests</h1>
          <p className="request-page-lead">
            Ask for missing materials and vote on what other students need.
          </p>
        </div>
        <Link to="/requests/create" className="button button-primary">
          New request
        </Link>
      </header>

      <RequestFilters
        key={filterResetKey}
        search={search}
        courseId={courseId}
        status={status}
        courses={courses}
        onSearch={(value) => updateParams({ search: value, page: null })}
        onChangeCourse={(value) => updateParams({ courseId: value, page: null })}
        onChangeStatus={(value) => updateParams({ status: value, page: null })}
        onClear={clearFilters}
        hasActiveFilters={hasActiveFilters}
      />

      {loading ? <LoadingState label="Loading requests…" /> : null}

      {!loading && error ? (
        <ErrorState
          title="Could not load requests"
          message={getErrorMessage(error, 'Could not load requests. Please try again.')}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
      ) : null}

      {!loading && !error && result.data.length === 0 ? (
        <EmptyState
          title="No requests found"
          message={
            hasActiveFilters
              ? 'No requests match your search or filters.'
              : 'No requests yet. Be the first to ask for a resource.'
          }
          action={
            hasActiveFilters ? (
              <button type="button" className="button button-secondary" onClick={clearFilters}>
                Clear filters
              </button>
            ) : (
              <Link to="/requests/create" className="button button-primary">
                Create a request
              </Link>
            )
          }
        />
      ) : null}

      {!loading && !error && result.data.length > 0 ? (
        <>
          <div className="request-grid">
            {result.data.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                courseLabel={
                  courseById[request.courseId]
                    ? `${courseById[request.courseId].code} · ${courseById[request.courseId].title}`
                    : ''
                }
              />
            ))}
          </div>
          <Pagination meta={result.meta} onPageChange={(nextPage) => updateParams({ page: nextPage })} />
        </>
      ) : null}
    </div>
  );
}
