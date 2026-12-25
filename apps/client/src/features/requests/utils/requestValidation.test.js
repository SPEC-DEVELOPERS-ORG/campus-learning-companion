import { describe, expect, it } from 'vitest';
import { hasErrors, validateRequestForm } from './requestValidation.js';
import { REQUEST_LIMITS } from '../requestConstants.js';

describe('validateRequestForm', () => {
  it('requires every field on create', () => {
    expect(validateRequestForm({ title: '', description: '', courseId: '', wantedType: '' })).toEqual({
      title: 'Title is required.',
      description: 'Description is required.',
      courseId: 'Select a course.',
      wantedType: 'Select the resource type you need.',
    });
  });

  it('rejects values below the minimum length', () => {
    const errors = validateRequestForm({
      title: 'a'.repeat(REQUEST_LIMITS.TITLE_MIN - 1),
      description: 'b'.repeat(REQUEST_LIMITS.DESCRIPTION_MIN - 1),
      courseId: 'course_se310',
      wantedType: 'notes',
    });

    expect(errors.title).toMatch(/at least/);
    expect(errors.description).toMatch(/at least/);
  });

  it('rejects values above the maximum length', () => {
    const errors = validateRequestForm({
      title: 'a'.repeat(REQUEST_LIMITS.TITLE_MAX + 1),
      description: 'b'.repeat(REQUEST_LIMITS.DESCRIPTION_MAX + 1),
      courseId: 'course_se310',
      wantedType: 'notes',
    });

    expect(errors.title).toMatch(/or less/);
    expect(errors.description).toMatch(/or less/);
  });

  it('does not require course or type when editing', () => {
    const errors = validateRequestForm(
      { title: 'Valid title', description: 'A valid description.' },
      { requireCourseAndType: false },
    );

    expect(errors).toEqual({});
  });

  it('detects whether there are errors', () => {
    expect(hasErrors({})).toBe(false);
    expect(hasErrors({ title: 'Required' })).toBe(true);
  });
});
