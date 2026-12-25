import { REQUEST_LIMITS } from '../requestConstants.js';
import { TextField } from '../../../shared/components/TextField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

/**
 * Shared create/edit form for requests.
 * Only title and description are editable when `showCourseAndType` is false.
 */
export function RequestForm({
  values,
  errors = {},
  onChange,
  onSubmit,
  onCancel,
  submitting = false,
  submitLabel = 'Submit request',
  cancelLabel = 'Cancel',
  showCourseAndType = true,
  courseOptions = [],
  typeOptions = [],
  meta = null,
  formError = '',
  children = null,
}) {
  return (
    <form className="request-form" onSubmit={onSubmit} noValidate>
      <TextField
        id="request-title"
        label="Request title"
        value={values.title}
        onChange={(event) => onChange('title', event.target.value)}
        placeholder="e.g. Past exam papers for Data Structures midterm"
        required
        error={errors.title}
        hint={`${REQUEST_LIMITS.TITLE_MIN}–${REQUEST_LIMITS.TITLE_MAX} characters.`}
        disabled={submitting}
      />

      <div className="field">
        <label className="field-label" htmlFor="request-description">
          Description <span className="field-required">*</span>
        </label>
        <textarea
          id="request-description"
          name="description"
          className={`field-input field-textarea${errors.description ? ' field-input-invalid' : ''}`}
          value={values.description}
          onChange={(event) => onChange('description', event.target.value)}
          placeholder="What exactly do you need? Mention the topic, semester or edition if it helps."
          aria-invalid={Boolean(errors.description)}
          aria-describedby={errors.description ? 'request-description-error' : 'request-description-hint'}
          required
          disabled={submitting}
        />
        <p id="request-description-hint" className="field-hint">
          {REQUEST_LIMITS.DESCRIPTION_MIN}–{REQUEST_LIMITS.DESCRIPTION_MAX} characters.
        </p>
        {errors.description ? (
          <p id="request-description-error" className="field-error" role="alert">
            {errors.description}
          </p>
        ) : null}
      </div>

      {showCourseAndType ? (
        <div className="request-form-row">
          <div className="field">
            <label className="field-label" htmlFor="request-course">
              Course <span className="field-required">*</span>
            </label>
            <select
              id="request-course"
              name="courseId"
              className={`field-input${errors.courseId ? ' field-input-invalid' : ''}`}
              value={values.courseId}
              onChange={(event) => onChange('courseId', event.target.value)}
              aria-invalid={Boolean(errors.courseId)}
              aria-describedby={errors.courseId ? 'request-course-error' : undefined}
              required
              disabled={submitting}
            >
              <option value="">Select a course…</option>
              {courseOptions.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.code} · {course.title}
                </option>
              ))}
            </select>
            {errors.courseId ? (
              <p id="request-course-error" className="field-error" role="alert">
                {errors.courseId}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="request-wanted-type">
              Wanted resource type <span className="field-required">*</span>
            </label>
            <select
              id="request-wanted-type"
              name="wantedType"
              className={`field-input${errors.wantedType ? ' field-input-invalid' : ''}`}
              value={values.wantedType}
              onChange={(event) => onChange('wantedType', event.target.value)}
              aria-invalid={Boolean(errors.wantedType)}
              aria-describedby={errors.wantedType ? 'request-wanted-type-error' : undefined}
              required
              disabled={submitting}
            >
              <option value="">Select a resource type…</option>
              {typeOptions.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
            {errors.wantedType ? (
              <p id="request-wanted-type-error" className="field-error" role="alert">
                {errors.wantedType}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {!showCourseAndType && meta ? (
        <dl className="detail-facts">
          <div className="detail-fact">
            <dt>Course</dt>
            <dd>{meta.courseLabel || 'Unknown course'}</dd>
          </div>
          <div className="detail-fact">
            <dt>Wanted resource type</dt>
            <dd>{meta.wantedTypeLabel || 'Unknown type'}</dd>
          </div>
          <div className="detail-fact">
            <dt>Status</dt>
            <dd>{meta.statusLabel || 'Unknown status'}</dd>
          </div>
        </dl>
      ) : null}

      {children}

      {formError ? (
        <StatusBanner variant="error" title="Could not save" message={formError} />
      ) : null}

      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? 'Saving…' : submitLabel}
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={onCancel}
          disabled={submitting}
        >
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}
