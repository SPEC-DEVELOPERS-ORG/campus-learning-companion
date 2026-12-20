/**
 * Client-side validation for Request Center forms.
 *
 * These limits mirror `REQUEST_LIMITS` and are UI hints only; the mock service
 * (and later the backend) re-validates every payload.
 */

import { REQUEST_LIMITS } from '../requestConstants.js';

export function validateRequestForm(values, { requireCourseAndType = true } = {}) {
  const errors = {};
  const title = String(values.title || '').trim();
  const description = String(values.description || '').trim();

  if (!title) {
    errors.title = 'Title is required.';
  } else if (title.length < REQUEST_LIMITS.TITLE_MIN) {
    errors.title = `Title must be at least ${REQUEST_LIMITS.TITLE_MIN} characters.`;
  } else if (title.length > REQUEST_LIMITS.TITLE_MAX) {
    errors.title = `Title must be ${REQUEST_LIMITS.TITLE_MAX} characters or less.`;
  }

  if (!description) {
    errors.description = 'Description is required.';
  } else if (description.length < REQUEST_LIMITS.DESCRIPTION_MIN) {
    errors.description = `Description must be at least ${REQUEST_LIMITS.DESCRIPTION_MIN} characters.`;
  } else if (description.length > REQUEST_LIMITS.DESCRIPTION_MAX) {
    errors.description = `Description must be ${REQUEST_LIMITS.DESCRIPTION_MAX} characters or less.`;
  }

  if (requireCourseAndType) {
    if (!values.courseId) errors.courseId = 'Select a course.';
    if (!values.wantedType) errors.wantedType = 'Select the resource type you need.';
  }

  return errors;
}

export function hasErrors(errors) {
  return Object.values(errors || {}).some(Boolean);
}
