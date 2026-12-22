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
  // Synchronized during render so stale saves cannot act after a route change.
  const currentIdRef = useRef(id);
  currentIdRef.current = id;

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
    setSubmitting(true);
    setFormError('');
    try {
      await service.updateRequest(
        savedId,
        { title: values.title, description: values.description },
        currentUser,
      );
      if (!mountedRef.current || currentIdRef.current !== savedId) return;
      navigate(`/requests/${savedId}`);
    } catch (err) {
      if (mountedRef.current && currentIdRef.current === savedId) {
        setFormError(getErrorMessage(err, 'Could not update the request.'));
      }
    } finally {
      // Keep clearing the pending state so a form re-used for another route is
      // never left disabled, even if the save belonged to a previous request.
      if (mountedRef.current) setSubmitting(false);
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
