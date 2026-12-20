import { useEffect, useMemo, useState } from 'react';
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
const SIMILAR_MIN_TITLE_LENGTH = 3;

const initialValues = { title: '', description: '', courseId: '', wantedType: '' };

export function CreateRequestPage({ service = requestService }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const currentUser = resolveCurrentUser(user);
  const viewerId = currentUser?.id || null;

  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [courses, setCourses] = useState([]);
  const [similar, setSimilar] = useState({ loading: false, items: [], error: null });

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
      setSimilar({ loading: false, items: [], error: null });
      return undefined;
    }

    let active = true;
    setSimilar((previous) => ({ ...previous, loading: true, error: null }));

    const timer = setTimeout(() => {
      service
        .getSimilarRequests({ q, courseId: values.courseId, viewerId })
        .then(({ data }) => {
          if (active) setSimilar({ loading: false, items: data, error: null });
        })
        .catch(() => {
          if (active) {
            setSimilar({
              loading: false,
              items: [],
              error: 'Could not load similar requests.',
            });
          }
        });
    }, SIMILAR_DEBOUNCE_MS);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [service, values.title, values.courseId, viewerId]);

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
      navigate(`/requests/${created.id}`);
    } catch (err) {
      setFormError(getErrorMessage(err, 'Could not create the request.'));
    } finally {
      setSubmitting(false);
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
        message="Requests are stored in a temporary in-memory mock for UI review. Nothing is sent to the backend yet."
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
          <SimilarRequests
            items={similar.items}
            loading={similar.loading}
            error={similar.error}
            courseLabelFor={courseLabelFor}
          />
        </RequestForm>
      </section>
    </div>
  );
}
