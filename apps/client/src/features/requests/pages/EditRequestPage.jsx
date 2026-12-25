import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { EmptyState } from '../../../shared/components/EmptyState.jsx';
import { ErrorState } from '../../../shared/components/ErrorState.jsx';
import { LoadingState } from '../../../shared/components/LoadingState.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { getErrorMessage } from '../../../shared/utils/errors.js';
import { RequestForm } from '../components/RequestForm.jsx';
import { getStatusLabel, getWantedTypeLabel } from '../requestConstants.js';
import { requestService, resolveCurrentUser } from '../services/requestService.js';
import { hasErrors, validateRequestForm } from '../utils/requestValidation.js';
import '../../../shared/components/form.css';
import './requests.css';

export function EditRequestPage({ service = requestService }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const currentUser = resolveCurrentUser(user);

  const [request, setRequest] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [values, setValues] = useState({ title: '', description: '', courseId: '', wantedType: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(true);
  // Incremented synchronously on every route-ID transition so stale saves
  // cannot act even after navigating A -> B -> A.
  const visitRef = useRef({ id, token: 0 });
  if (visitRef.current.id !== id) {
    visitRef.current = { id, token: visitRef.current.token + 1 };
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
    setLoadError(null);
    setErrors({});
    setFormError('');
    setSubmitting(false);

    service
      .getRequest(id)
      .then((data) => {
        if (!active) return;
        setRequest(data);
        setValues({
          title: data.title,
          description: data.description,
          courseId: data.courseId,
          wantedType: data.wantedType,
        });
      })
      .catch((err) => {
        if (active) setLoadError(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [service, id, reloadKey]);

  const courseLabel = useMemo(() => {
    const course = courses.find((item) => item.id === request?.courseId);
    return course ? `${course.code} · ${course.title}` : 'Unknown course';
  }, [courses, request?.courseId]);

  const handleChange = (field, value) => {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const nextErrors = validateRequestForm(values, { requireCourseAndType: false });
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) return;

    if (!currentUser) {
      setFormError('You must be signed in to edit a request.');
      return;
    }

    const savedId = request.id;
    const savedVisitToken = visitRef.current.token;
    setSubmitting(true);
    setFormError('');
    try {
      await service.updateRequest(
        savedId,
        { title: values.title, description: values.description },
        currentUser,
      );
      if (!mountedRef.current || visitRef.current.token !== savedVisitToken) return;
      navigate(`/requests/${savedId}`);
    } catch (err) {
      if (mountedRef.current && visitRef.current.token === savedVisitToken) {
        setFormError(getErrorMessage(err, 'Could not update the request.'));
      }
    } finally {
      if (mountedRef.current && visitRef.current.token === savedVisitToken) {
        setSubmitting(false);
      }
    }
  };

  if (loading) {
    return (
      <div className="request-page">
        <LoadingState label="Loading request…" />
      </div>
    );
  }

  if (loadError) {
    if (loadError.code === 'NOT_FOUND') {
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
          message={getErrorMessage(loadError, 'Could not load this request. Please try again.')}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
      </div>
    );
  }

  if (!request) return null;

  const isOwner = Boolean(currentUser && request.requester.id === currentUser.id);
  const isOpen = request.status === 'open';

  return (
    <div className="request-page">
      <nav className="request-breadcrumb" aria-label="Breadcrumb">
        <Link to={`/requests/${request.id}`}>← Back to request</Link>
      </nav>

      <header className="request-page-header">
        <div className="request-page-heading">
          <p className="request-eyebrow">Request Center</p>
          <h1 className="request-page-title">Edit request</h1>
          <p className="request-page-lead">Only the title and description can be changed.</p>
        </div>
      </header>

      {!isOwner ? (
        <StatusBanner
          variant="error"
          title="Not allowed"
          message="You can only edit requests that you created."
        />
      ) : null}

      {isOwner && !isOpen ? (
        <StatusBanner
          variant="warning"
          title="Request is not open"
          message="This request is no longer open, so it cannot be edited."
        />
      ) : null}

      {isOwner && isOpen ? (
        <section className="request-form-card">
          <RequestForm
            values={values}
            errors={errors}
            onChange={handleChange}
            onSubmit={handleSubmit}
            onCancel={() => navigate(`/requests/${request.id}`)}
            submitting={submitting}
            submitLabel="Save changes"
            showCourseAndType={false}
            meta={{
              courseLabel,
              wantedTypeLabel: getWantedTypeLabel(request.wantedType),
              statusLabel: getStatusLabel(request.status),
            }}
            formError={formError}
          />
        </section>
      ) : null}
    </div>
  );
}
