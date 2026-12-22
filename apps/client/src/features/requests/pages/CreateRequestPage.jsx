import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { getErrorMessage } from '../../../shared/utils/errors.js';
import { RequestForm } from '../components/RequestForm.jsx';
import { SimilarRequests } from '../components/SimilarRequests.jsx';
import { WANTED_TYPES } from '../requestConstants.js';
import { requestService, resolveCurrentUser } from '../services/requestService.js';
import { hasErrors, validateRequestForm } from '../utils/requestValidation.js';
import '../../../shared/components/form.css';
import './requests.css';

const SIMILAR_DEBOUNCE_MS = 350;
// UI heuristic only: the backend requires a non-empty q, not a 3-character one.
const SIMILAR_MIN_TITLE_LENGTH = 3;

const initialValues = { title: '', description: '', courseId: '', wantedType: '' };

const EMPTY_SIMILAR = {
  loading: false,
  similarRequests: [],
  existingResources: [],
  error: null,
};

export function CreateRequestPage({ service = requestService }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const currentUser = resolveCurrentUser(user);

  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [courses, setCourses] = useState([]);
  const [similar, setSimilar] = useState(EMPTY_SIMILAR);
  const mountedRef = useRef(true);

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
        // The course select stays empty; submission validation reports it.
      });
    return () => {
      active = false;
    };
  }, [service]);

  useEffect(() => {
    const q = values.title.trim();

    if (q.length < SIMILAR_MIN_TITLE_LENGTH) {
      setSimilar(EMPTY_SIMILAR);
      return undefined;
    }

    // `active` is the staleness guard: when the inputs change, this effect's
    // cleanup marks the previous response as stale so it cannot overwrite the
    // newer search results.
    let active = true;
    setSimilar((previous) => ({ ...previous, loading: true, error: null }));

    const timer = setTimeout(() => {
      service
        .getSimilarRequests({
          q,
          courseId: values.courseId,
          wantedType: values.wantedType,
        })
        .then(({ similarRequests, existingResources }) => {
          if (active) {
            setSimilar({ loading: false, similarRequests, existingResources, error: null });
          }
        })
        .catch(() => {
          if (active) {
            setSimilar({
              loading: false,
              similarRequests: [],
              existingResources: [],
              error: 'Could not load similar requests.',
            });
          }
        });
    }, SIMILAR_DEBOUNCE_MS);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [service, values.title, values.courseId, values.wantedType]);

  const courseById = useMemo(
    () => Object.fromEntries(courses.map((course) => [course.id, course])),
    [courses],
  );

  const courseLabelFor = (id) => {
    const course = courseById[id];
    return course ? `${course.code} · ${course.title}` : 'Unknown course';
  };

  const handleChange = (field, value) => {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const nextErrors = validateRequestForm(values);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) return;

    if (!currentUser) {
      setFormError('You must be signed in to create a request.');
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      const created = await service.createRequest(values, currentUser);
      if (!mountedRef.current) return;
      navigate(`/requests/${created.id}`);
    } catch (err) {
      if (mountedRef.current) {
        setFormError(getErrorMessage(err, 'Could not create the request.'));
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return (
    <div className="request-page">
      <header className="request-page-header">
        <div className="request-page-heading">
          <p className="request-eyebrow">Request Center</p>
          <h1 className="request-page-title">Create a request</h1>
          <p className="request-page-lead">
            Describe what you need. We will check for similar requests before you submit.
          </p>
        </div>
      </header>

      <StatusBanner
        variant="warning"
        title="Demonstration data"
        message="Request creation uses temporary in-memory mock storage for UI review. Similarity searches send your title, course, and resource type to the backend."
      />

      <section className="request-form-card">
        <RequestForm
          values={values}
          errors={errors}
          onChange={handleChange}
          onSubmit={handleSubmit}
          onCancel={() => navigate('/requests')}
          submitting={submitting}
          submitLabel="Create request"
          courseOptions={courses}
          typeOptions={WANTED_TYPES}
          formError={formError}
        >
          {values.title.trim().length >= SIMILAR_MIN_TITLE_LENGTH ? (
            <SimilarRequests
              similarRequests={similar.similarRequests}
              existingResources={similar.existingResources}
              loading={similar.loading}
              error={similar.error}
              courseLabelFor={courseLabelFor}
            />
          ) : null}
        </RequestForm>
      </section>
    </div>
  );
}
